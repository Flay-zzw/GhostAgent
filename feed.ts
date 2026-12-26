import { SaxesParser } from 'saxes';
import { decodeHTML } from 'entities';

const MAX_FEED_BYTES = 4 * 1024 * 1024;
const TRACKING = /^(utm_.+|fbclid|gclid|igshid|mc_cid|mc_eid|ref_src)$/i;

export type FeedSource = { id: string; name: string; url: string; publisher?: string; official?: unknown };
type FeedArticle = { url: string; title: string; summary: string; publishedAt: number };
type FeedValidators = { etag: string | null; modified: string | null };
export type FeedResult = { source: FeedSource } & (
  { data: FeedValidators & { articles: FeedArticle[] }; error?: undefined } |
  { error: string; data?: undefined }
);

export function canonicalUrl(value?: string, base?: string) {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim(), base);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/+$/, '');
    return url.href;
  } catch {
    return null;
  }
}

function plainText(value = '') {
  return decodeHTML(value.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

export function parseFeed(xml: string, feedUrl: string, now = Date.now()) {
  const parser = new SaxesParser();
  const stack: { name: string; base: string }[] = [];
  const articles: FeedArticle[] = [];
  let root = '';
  let entry: { depth: number; values: Map<string, string>; links: (string | null)[] } | undefined;
  let field: { name: string; depth: number; value: string; base: string } | undefined;
  parser.on('opentag', ({ name, attributes }) => {
    const base = attributes['xml:base'] ? new URL(attributes['xml:base'], stack.at(-1)?.base ?? feedUrl).href
      : stack.at(-1)?.base ?? feedUrl;
    if (!stack.length) root = name.toLowerCase();
    stack.push({ name, base });
    if (!entry && ((root === 'feed' && name === 'entry') || (['rss', 'rdf:rdf'].includes(root) && name === 'item'))) {
      entry = { depth: stack.length, values: new Map(), links: [] };
    } else if (entry && stack.length === entry.depth + 1) {
      if (name === 'link' && attributes.href && (!attributes.rel || attributes.rel === 'alternate')) {
        entry.links.push(canonicalUrl(attributes.href, base));
      }
      field = { name, depth: stack.length, value: '', base };
    } else if (field) {
      field.value += ' ';
    }
  });
  const appendText = (value: string) => { if (field) field.value += value; };
  parser.on('text', appendText);
  parser.on('cdata', appendText);
  parser.on('closetag', () => {
    if (entry && field?.depth === stack.length) {
      if (field.name === 'link') entry.links.push(canonicalUrl(field.value, field.base));
      if (field.value.trim() && !entry.values.has(field.name)) entry.values.set(field.name, field.value);
      field = undefined;
    } else if (entry?.depth === stack.length) {
      const { values } = entry;
      const value = (...names: string[]) => names.map(name => values.get(name)).find(Boolean);
      const title = plainText(value('title')).slice(0, 350);
      const publishedAt = Date.parse(value('pubDate', 'published', 'dc:date', 'updated') ?? '');
      const url = entry.links.find(Boolean) ?? canonicalUrl(value('guid')?.match(/^https?:\/\/\S+$/i)?.[0], feedUrl);
      if (url && title && Number.isFinite(publishedAt) && publishedAt <= now + 5 * 60_000) {
        const summary = plainText(value('description', 'summary', 'content:encoded', 'content'));
        articles.push({ url, title, publishedAt, summary: summary.length > 260 ? `${summary.slice(0, 257).trimEnd()}…` : summary });
      }
      entry = undefined;
    } else if (field) {
      field.value += ' ';
    }
    stack.pop();
  });
  parser.write(xml).close();
  if (!['rss', 'feed', 'rdf:rdf'].includes(root)) throw new Error('不是可识别的 RSS 或 Atom');
  return articles.sort((a, b) => b.publishedAt - a.publishedAt).slice(0, 60);
}

export async function fetchFeed(source: FeedSource, previous: FeedValidators | undefined, now: number) {
  const headers: Record<string, string> = { 'user-agent': 'AIPulseRSS/1.0', accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' };
  if (previous?.etag) headers['if-none-match'] = previous.etag;
  if (previous?.modified) headers['if-modified-since'] = previous.modified;
  const response = await fetch(source.url, { headers, signal: AbortSignal.timeout(12_000) });
  if (response.status === 304) return { articles: [], etag: previous?.etag ?? null, modified: previous?.modified ?? null };
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status}`);
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > MAX_FEED_BYTES) throw new Error('RSS 超过 4 MB');
    chunks.push(chunk);
  }
  return {
    articles: parseFeed(Buffer.concat(chunks, bytes).toString('utf8'), response.url, now),
    etag: response.headers.get('etag'),
    modified: response.headers.get('last-modified'),
  };
}
