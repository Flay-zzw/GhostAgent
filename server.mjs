import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalUrl, fetchFeed } from './feed.mjs';
import { HOUR, openStore } from './store.mjs';
import { demoFeed, demoSources } from './demo.mjs';
import { renderPage } from './page.mjs';

const startedAt = Date.now();
const demo = process.argv.includes('--demo');
const port = Number(process.env.PORT ?? 3000);
const intervalMs = Number(process.env.POLL_MINUTES ?? 30) * 60_000;
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT 必须是 0–65535 的整数');
if (!Number.isFinite(intervalMs) || intervalMs < 1000 || intervalMs > 24 * HOUR) throw new Error('POLL_MINUTES 换算后必须在 1 秒到 24 小时之间');
const config = process.env.SOURCES_FILE ?? fileURLToPath(new URL('./sources.json', import.meta.url));
const configured = demo ? [] : JSON.parse(readFileSync(config, 'utf8'));
if (!Array.isArray(configured) || (!demo && configured.length === 0)) throw new Error('sources.json 必须包含至少一个 RSS 信源');
const seen = new Set();
for (const source of configured) {
  if (!source || typeof source.id !== 'string' || !source.id.trim() || seen.has(source.id) ||
      typeof source.name !== 'string' || !source.name.trim() || typeof source.url !== 'string' || !canonicalUrl(source.url) ||
      (source.publisher !== undefined && (typeof source.publisher !== 'string' || !source.publisher.trim()))) {
    throw new Error('每个信源需要唯一 id、名称和有效的 HTTP(S) URL；publisher 若填写必须是字符串');
  }
  seen.add(source.id);
}

const assets = new Map([
  ['/style.css', ['text/css; charset=utf-8', readFileSync(new URL('./public/style.css', import.meta.url))]],
  ['/status.js', ['text/javascript; charset=utf-8', readFileSync(new URL('./public/status.js', import.meta.url))]]
]);
const dbPath = demo ? ':memory:' : resolve(process.env.DB_PATH ?? fileURLToPath(new URL('./data/ai-pulse.sqlite', import.meta.url)));
if (!demo) mkdirSync(dirname(dbPath), { recursive: true });

let running = true;
let closing = false;
let timer;
let dailyTimer;
let sources;
let store;
let activeCollection;
let revision = 0;

async function collect() {
  running = true;
  const now = Date.now();
  try {
    const results = await Promise.all(sources.map(async source => {
      try {
        return { source, data: await fetchFeed(source, store.sourceState(source.id), now) };
      } catch (error) {
        return { source, error: error.cause?.code ? `${error.message} (${error.cause.code})` : error.message };
      }
    }));
    const added = store.ingest(results, now);
    const failed = results.filter(result => result.error);
    console.log(`[RSS] 新增 ${added} 条，成功 ${results.length - failed.length}/${results.length}`);
    for (const { source, error } of failed) console.warn(`[RSS] ${source.name} · ${error}`);
    store.publish(Date.now());
  } finally {
    revision++;
    running = false;
  }
}

function scheduleCollection() {
  activeCollection = collect().catch(error => console.error('[采集]', error.message)).finally(() => {
    if (!closing) timer = setTimeout(scheduleCollection, intervalMs);
  });
}

function scheduleDaily() {
  const nextCutoff = (Math.floor(Date.now() / (24 * HOUR)) + 1) * 24 * HOUR;
  dailyTimer = setTimeout(() => {
    try {
      if (!running) {
        store.publish(Date.now());
        revision++;
      }
    } catch (error) {
      console.error('[日报]', error.message);
    } finally {
      if (!closing) scheduleDaily();
    }
  }, nextCutoff - Date.now() + 100);
}

function send(request, response, status, type, body) {
  response.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
  });
  response.end(request.method === 'HEAD' ? undefined : body);
}

const server = createServer((request, response) => {
  try {
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.setHeader('Allow', 'GET, HEAD');
      return send(request, response, 405, 'text/plain; charset=utf-8', '仅支持 GET 和 HEAD');
    }
    const url = new URL(request.url, 'http://localhost');
    const asset = assets.get(url.pathname);
    if (asset) return send(request, response, 200, ...asset);
    if (demo && /^\/demo-feed\/[0-3]$/.test(url.pathname)) {
      return send(request, response, 200, 'application/rss+xml; charset=utf-8', demoFeed(Number(url.pathname.at(-1)), startedAt));
    }
    if (url.pathname === '/status.json') return send(request, response, 200, 'application/json', JSON.stringify({ revision, running }));
    if (url.pathname !== '/') return send(request, response, 404, 'text/plain; charset=utf-8', '页面不存在');
    const now = Date.now();
    const editions = store.editions();
    const edition = store.edition(url.searchParams.get('edition')) ?? store.edition(editions[0]);
    const page = renderPage({ hot: store.hot(now), edition, editions, status: store.status(), running, demo, now, revision });
    return send(request, response, 200, 'text/html; charset=utf-8', page);
  } catch (error) {
    console.error('[HTTP]', error.message);
    return send(request, response, 500, 'text/plain; charset=utf-8', '页面暂不可用');
  }
});

server.listen(port, '127.0.0.1', () => {
  const origin = `http://127.0.0.1:${server.address().port}`;
  sources = demo ? demoSources(origin) : configured;
  store = openStore(dbPath, sources);
  console.log(`AI 脉冲 ${demo ? '· 演示 ' : ''}${origin}`);
  scheduleCollection();
  scheduleDaily();
});

function shutdown() {
  if (closing) return;
  closing = true;
  clearTimeout(timer);
  clearTimeout(dailyTimer);
  server.close();
  void activeCollection?.finally(() => store.close());
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
