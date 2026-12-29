import { lookup } from 'node:dns';
import { readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { load } from 'cheerio/slim';
import ipaddr from 'ipaddr.js';
import { canonicalUrl, parseFeed } from './feed.ts';
import type { LookupFunction } from 'node:net';
import type { SourceLink } from './store.ts';

export const maxSupplementalSources = 3;
const maxPageBytes = 2 * 1024 * 1024;
const maxSourceText = 9_000;
const redirects = [301, 302, 303, 307, 308];
export type ReadableSource = SourceLink & { title: string; text: string };

function localNetworkUsesFakeIp() {
  try {
    return JSON.parse(readFileSync(new URL('./data/article-sources-network.json', import.meta.url), 'utf8'))?.httpsFakeIp === true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[查源] 无法读取网页网络配置。');
    return false;
  }
}

const httpsFakeIp = localNetworkUsesFakeIp();

export function publicSourceUrl(value: string, base?: string) {
  const url = URL.parse(value.trim(), base);
  if (!url || url.href.length > 2048 || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port ||
      !/^(?:[a-z\d-]+\.)+[a-z]{2,}$/i.test(url.hostname) || /\.(?:local|localhost|internal|test|invalid|onion)$/i.test(url.hostname)) return null;
  url.hash = '';
  return url;
}

function publicLookup(allowFakeIp: boolean): LookupFunction {
  return (host, options, callback) => {
    lookup(host, { all: true, family: options.family, hints: options.hints }, (error, addresses) => {
      if (error) return callback(error, '', 0);
      const allowed = addresses.filter(({ address }) => {
        const ip = ipaddr.process(address);
        const [first, second] = ip.toByteArray();
        // Local TUN proxies map real hostnames into this benchmarking range. The HTTPS connection still verifies the original hostname.
        if (allowFakeIp && ip.kind() === 'ipv4' && first === 198 && (second === 18 || second === 19)) return true;
        return ip.range() === 'unicast' && (ip.kind() === 'ipv4' || (first & 0xe0) === 0x20);
      });
      if (!allowed.length) return callback(new Error('来源地址不是公网地址'), '', 0);
      if (options.all) return callback(null, allowed);
      return callback(null, allowed[0].address, allowed[0].family);
    });
  };
}

function requestPage(url: URL, signal: AbortSignal) {
  const secure = url.protocol === 'https:';
  const request = secure ? httpsRequest : httpRequest;
  return new Promise<{ html: string } | { location: string }>((resolve, reject) => {
    const req = request(url, { signal, agent: false, lookup: publicLookup(secure && httpsFakeIp), rejectUnauthorized: true, headers: {
      'user-agent': 'GhostAgent/1.0', accept: 'text/html, application/xhtml+xml', 'accept-encoding': 'identity'
    } }, res => {
      const status = res.statusCode ?? 0;
      if (redirects.includes(status) && res.headers.location) {
        res.destroy();
        return resolve({ location: res.headers.location });
      }
      if (status !== 200 || !/^(?:text\/html|application\/xhtml\+xml)\b/i.test(res.headers['content-type'] ?? '') ||
          (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity')) {
        res.destroy();
        return reject(new Error(status === 200 ? '网页格式无法读取' : `HTTP ${status}`));
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('error', reject);
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxPageBytes) return res.destroy(new Error('网页超过读取大小上限'));
        chunks.push(chunk);
      });
      res.on('end', () => {
        const charset = res.headers['content-type']?.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] ?? 'utf-8';
        let decoder: TextDecoder;
        try { decoder = new TextDecoder(charset); } catch { decoder = new TextDecoder(); }
        resolve({ html: decoder.decode(Buffer.concat(chunks, size)) });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

export function extractSourceText(html: string) {
  const $ = load(html);
  const restricted = $('script[type="application/ld+json"]').toArray().some(script =>
    /"isAccessibleForFree"\s*:\s*(?:false|"false")/i.test($(script).text()));
  if (restricted || $('.paywall-content, .decoder-paywall, .paywall-hidden, [itemprop="isAccessibleForFree"][content="false"]').length) {
    throw new Error('全文需要订阅');
  }
  $('script, style, template, noscript, iframe, nav, footer, aside, form, [hidden], [aria-hidden="true"]').remove();
  const scope = $('article').first().length ? $('article').first() : $('main, [role="main"]').first();
  const body = scope.length ? scope : $('body');
  const title = (body.find('h1').first().text() || $('title').first().text()).replace(/\s+/g, ' ').trim().slice(0, 300);
  const blocks = body.find('h1, h2, h3, p, li, blockquote, dd, figcaption').toArray()
    .filter(block => !$(block).find('p, li, blockquote').length)
    .map(block => $(block).text().replace(/\s+/g, ' ').trim()).filter(Boolean);
  const text = [...new Set(blocks)].join('\n').slice(0, maxSourceText);
  if (text.length < 160 || /^(access denied|just a moment|verify you are human|attention required)/i.test(title)) {
    throw new Error('未读到足够的正文');
  }
  return { title, text };
}

export async function readPublicSources(links: SourceLink[], signal: AbortSignal) {
  const unique = new Set<string>();
  const selected = links.filter(link => {
    const key = canonicalUrl(link.url);
    if (!key || unique.has(key)) return false;
    unique.add(key);
    return true;
  }).slice(0, 4);
  const reads = await Promise.allSettled(selected.map(async (source): Promise<ReadableSource> => {
    let url = publicSourceUrl(source.url);
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
    for (let hop = 0; url && hop <= 4; hop++) {
      const page = await requestPage(url, deadline);
      if ('html' in page) return { name: source.name, url: url.href, ...extractSourceText(page.html) };
      url = publicSourceUrl(page.location, url.href);
    }
    throw new Error('链接或跳转地址无法读取');
  }));
  signal.throwIfAborted();
  const sources: ReadableSource[] = [];
  const unavailable: string[] = [];
  reads.forEach((read, index) => {
    if (read.status === 'fulfilled') sources.push(read.value);
    else {
      const reason = read.reason instanceof Error && read.reason.name === 'AbortError' ? '读取超时' : String(read.reason?.message ?? '读取失败');
      unavailable.push(`${selected[index].name}（${reason.slice(0, 100)}）`);
    }
  });
  return { sources, unavailable };
}

export async function searchPublicNews(title: string, signal: AbortSignal): Promise<SourceLink[]> {
  const words = title.trim().split(/\s+/);
  const secondary = words.length > 7 ? words.slice(0, 7).join(' ') : title.split(/[：:｜—]/)[0];
  const queries = [...new Set([title, secondary].map(query => query.trim()).filter(Boolean))];
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(9000)]);
  const results = await Promise.allSettled(queries.map(async query => {
    const url = new URL('https://www.bing.com/news/search');
    url.search = new URLSearchParams({ q: query, format: 'rss' }).toString();
    const response = await fetch(url, { signal: deadline, redirect: 'error', headers: { accept: 'application/rss+xml, application/xml, text/xml' } });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error(`公开新闻搜索返回 HTTP ${response.status}`);
    }
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > 256 * 1024) throw new Error('公开新闻搜索返回的 RSS 过大');
      chunks.push(chunk);
    }
    const items = parseFeed(Buffer.concat(chunks, bytes).toString('utf8'), url.href);
    return items.slice(0, 6).flatMap(item => {
      const result = new URL(item.url);
      const direct = result.hostname === 'www.bing.com' && result.pathname === '/news/apiclick.aspx'
        ? result.searchParams.get('url') : result.href;
      const link = direct && publicSourceUrl(direct);
      return link ? [{ name: link.hostname, url: link.href }] : [];
    });
  }));
  signal.throwIfAborted();
  if (results.length && results.every(result => result.status === 'rejected')) throw new Error('公开新闻搜索暂不可用');
  return results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
}
