import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalUrl, fetchFeed } from './news/feed.ts';
import { HOUR, latestEdition, openStore } from './news/store.ts';
import { createModelCatalog, validateModelSettings } from './agents/model-settings.ts';
import { renderPage } from './web/page.ts';
import { renderModelSettings, renderQuotaOverview, renderQuotaPage } from './web/quota-page.ts';
import { createQuotaMonitor } from './agents/quota.ts';
import { createOfficialQQ } from './qq/qq-adapter.ts';
import { handleQQ } from './web/qq-page.ts';
import { handleStudio, readForm } from './web/studio.ts';
import { startWorkflow } from './editorial/workflow.ts';
import type { AddressInfo } from 'node:net';
import type { FeedResult, FeedSource } from './news/feed.ts';
import type { Store } from './news/store.ts';
import type { SendResponse } from './web/studio.ts';
import type { WorkspaceBadges } from './web/ui.ts';

const port = Number(process.env.PORT ?? 3000);
const intervalMs = Number(process.env.POLL_MINUTES ?? 30) * 60_000;
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT 必须是 0–65535 的整数');
if (!Number.isFinite(intervalMs) || intervalMs < 1000 || intervalMs > 24 * HOUR) throw new Error('POLL_MINUTES 换算后必须在 1 秒到 24 小时之间');
const config = process.env.SOURCES_FILE ?? fileURLToPath(new URL('../sources.json', import.meta.url));
const sources: FeedSource[] = JSON.parse(readFileSync(config, 'utf8'));
if (!Array.isArray(sources) || sources.length === 0) throw new Error('sources.json 必须包含至少一个 RSS 信源');
const seen = new Set();
for (const source of sources) {
  if (!source || typeof source.id !== 'string' || !source.id.trim() || seen.has(source.id) ||
      typeof source.name !== 'string' || !source.name.trim() || typeof source.url !== 'string' || !canonicalUrl(source.url) ||
      (source.publisher !== undefined && (typeof source.publisher !== 'string' || !source.publisher.trim()))) {
    throw new Error('每个信源需要唯一 id、名称和有效的 HTTP(S) URL；publisher 若填写必须是字符串');
  }
  seen.add(source.id);
}

const assets = new Map<string, [type: string, body: Buffer]>([
  ['/style.css', ['text/css; charset=utf-8', readFileSync(new URL('../public/style.css', import.meta.url))]],
  ['/theme.js', ['text/javascript; charset=utf-8', readFileSync(new URL('../public/theme.js', import.meta.url))]],
  ['/ui.js', ['text/javascript; charset=utf-8', readFileSync(new URL('../public/ui.js', import.meta.url))]],
  ['/status.js', ['text/javascript; charset=utf-8', readFileSync(new URL('../public/status.js', import.meta.url))]],
  ['/usage.js', ['text/javascript; charset=utf-8', readFileSync(new URL('../public/usage.js', import.meta.url))]],
  ['/qq.js', ['text/javascript; charset=utf-8', readFileSync(new URL('../public/qq.js', import.meta.url))]]
]);
const heroAsset = new URL('../public/workspace-hero.webp', import.meta.url);
if (existsSync(heroAsset)) assets.set('/workspace-hero.webp', ['image/webp', readFileSync(heroAsset)]);
const dbPath = resolve(process.env.DB_PATH ?? fileURLToPath(new URL('../data/ai-pulse.sqlite', import.meta.url)));
mkdirSync(dirname(dbPath), { recursive: true });

let running = true;
let closing = false;
let timer: NodeJS.Timeout | undefined;
let dailyTimer: NodeJS.Timeout | undefined;
let store: Store;
let workflow: ReturnType<typeof startWorkflow>;
let qq: ReturnType<typeof createOfficialQQ>;
let activeCollection: Promise<void> | undefined;
let revision = 0;
let collectedSuccessfully = false;
const token = randomUUID();
const quotaMonitor = createQuotaMonitor();
const modelCatalog = createModelCatalog();
const onChange = () => { revision++; };

function publishEdition(now: number) {
  store.publish(now);
  if (collectedSuccessfully && !closing) workflow.queueLatest(now);
}

async function collect() {
  running = true;
  const now = Date.now();
  try {
    const results = await Promise.all(sources.map(async (source): Promise<FeedResult> => {
      try {
        return { source, data: await fetchFeed(source, store.sourceState(source.id), now) };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const code = error instanceof Error ? (error.cause as NodeJS.ErrnoException | undefined)?.code : undefined;
        return { source, error: code ? `${message} (${code})` : message };
      }
    }));
    const added = store.ingest(results, now);
    const failed = results.filter(result => result.error);
    console.log(`[RSS] 新增 ${added} 条，成功 ${results.length - failed.length}/${results.length}`);
    for (const { source, error } of failed) console.warn(`[RSS] ${source.name} · ${error}`);
    collectedSuccessfully ||= failed.length < results.length;
    publishEdition(Date.now());
  } finally {
    revision++;
    running = false;
  }
}

function scheduleCollection() {
  if (closing) return;
  activeCollection = collect().catch(error => console.error('[采集]', error.message)).finally(() => {
    if (!closing) timer = setTimeout(scheduleCollection, intervalMs);
  });
}

function scheduleDaily() {
  const nextCutoff = (Math.floor(Date.now() / (24 * HOUR)) + 1) * 24 * HOUR;
  dailyTimer = setTimeout(() => {
    try {
      if (!running) {
        publishEdition(Date.now());
        revision++;
      }
    } catch (error) {
      console.error('[日报]', error instanceof Error ? error.message : String(error));
    } finally {
      if (!closing) scheduleDaily();
    }
  }, nextCutoff - Date.now() + 100);
}

const send: SendResponse = (request, response, status, type, body) => {
  response.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
  });
  response.end(request.method === 'HEAD' ? undefined : body);
};

const server = createServer(async (request, response) => {
  try {
    const localPort = (server.address() as AddressInfo | null)?.port;
    const portSuffix = localPort === 80 ? '' : `:${localPort}`;
    if (![ `127.0.0.1${portSuffix}`, `localhost${portSuffix}` ].includes(request.headers.host ?? '')) {
      return send(request, response, 403, 'text/plain; charset=utf-8', '请从本机地址打开 GhostAgent');
    }
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (request.method === 'POST' && url.pathname === '/collect') {
      const form = await readForm(request);
      if (!form) return send(request, response, 400, 'text/plain; charset=utf-8', '表单格式无效');
      if (form.get('token') !== token) return send(request, response, 403, 'text/plain; charset=utf-8', '表单已失效，请刷新页面。');
      if (!running && !closing) {
        clearTimeout(timer);
        onChange();
        scheduleCollection();
      }
      response.setHeader('Location', '/');
      return send(request, response, 303, 'text/plain; charset=utf-8', '正在采集');
    }
    if (url.pathname === '/studio' || url.pathname.startsWith('/studio/') || url.pathname === '/library') {
      return await handleStudio(request, response, url, { store, workflow, send, token, revision, onChange });
    }
    if (url.pathname === '/qq' || url.pathname === '/qq/status.json') {
      const counts = store.editorial.counts();
      return await handleQQ(request, response, url.pathname, { qq, send, token, badges: { review: counts.review, final: counts.final } });
    }
    if (url.pathname === '/usage/models') {
      const counts = store.editorial.counts();
      const badges: WorkspaceBadges = { review: counts.review || '', final: counts.final || '' };
      if (request.method === 'POST') {
        const form = await readForm(request);
        if (!form) return send(request, response, 400, 'text/plain; charset=utf-8', '表单格式无效');
        if (form.get('token') !== token) return send(request, response, 403, 'text/plain; charset=utf-8', '表单已失效，请刷新页面。');
        const catalog = await modelCatalog.load();
        const current = store.modelSettings();
        const settings = validateModelSettings(form, catalog, current);
        if (!settings) return send(request, response, 422, 'text/html; charset=utf-8', renderModelSettings(catalog, current, { token, invalid: true, badges }));
        store.saveModelSettings(settings);
        response.setHeader('Location', '/usage/models?saved=1');
        return send(request, response, 303, 'text/plain; charset=utf-8', '已保存模型设置');
      }
      if (request.method === 'GET' || request.method === 'HEAD') {
        const catalog = await modelCatalog.load(url.searchParams.has('refresh'));
        return send(request, response, 200, 'text/html; charset=utf-8',
          renderModelSettings(catalog, store.modelSettings(), { token, saved: url.searchParams.has('saved'), badges }));
      }
    }
    if (request.method === 'POST' && url.pathname === '/usage/refresh') {
      const form = await readForm(request);
      if (!form) return send(request, response, 400, 'text/plain; charset=utf-8', '表单格式无效');
      if (form.get('token') !== token) return send(request, response, 403, 'text/plain; charset=utf-8', '表单已失效，请刷新页面。');
      quotaMonitor.refresh({ force: true });
      response.setHeader('Location', '/usage');
      return send(request, response, 303, 'text/plain; charset=utf-8', '正在刷新额度');
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.setHeader('Allow', 'GET, HEAD');
      return send(request, response, 405, 'text/plain; charset=utf-8', '仅支持 GET 和 HEAD');
    }
    const asset = assets.get(url.pathname);
    if (asset) return send(request, response, 200, ...asset);
    if (url.pathname === '/status.json') return send(request, response, 200, 'application/json', JSON.stringify({ revision, running }));
    if (url.pathname === '/usage/overview') {
      return send(request, response, 200, 'text/html; charset=utf-8', renderQuotaOverview(quotaMonitor.snapshot()));
    }
    if (url.pathname === '/usage' || url.pathname === '/usage/status.json') {
      if (request.method === 'GET') quotaMonitor.refresh();
      const snapshot = quotaMonitor.snapshot();
      const counts = store.editorial.counts();
      const badges: WorkspaceBadges = { review: counts.review || '', final: counts.final || '' };
      if (url.pathname === '/usage') return send(request, response, 200, 'text/html; charset=utf-8', renderQuotaPage(snapshot, { token, badges }));
      const { revision: quotaRevision, loading } = snapshot;
      return send(request, response, 200, 'application/json', JSON.stringify({ revision: quotaRevision, loading }));
    }
    if (url.pathname !== '/') return send(request, response, 404, 'text/plain; charset=utf-8', '页面不存在');
    const now = Date.now();
    const editions = store.editions();
    const edition = store.edition(url.searchParams.get('edition')) ?? store.edition(editions[0]);
    const today = latestEdition(now).day;
    if (request.method === 'GET') quotaMonitor.refresh();
    const page = renderPage({ hot: store.hot(now), edition, editions, status: store.status(), running, now, revision,
      todayEdition: store.edition(today), daily: store.editorial.day(today), editorialCounts: store.editorial.counts(), token, quota: quotaMonitor.snapshot() });
    return send(request, response, 200, 'text/html; charset=utf-8', page);
  } catch (error) {
    console.error('[HTTP]', error instanceof Error ? error.message : String(error));
    return send(request, response, 500, 'text/plain; charset=utf-8', '页面暂不可用');
  }
});

server.listen(port, '127.0.0.1', () => {
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  store = openStore(dbPath, sources);
  workflow = startWorkflow(store, { onChange });
  workflow.wake();
  qq = createOfficialQQ({ store, workflow, quota: quotaMonitor, modelCatalog, onChange });
  console.log(`GhostAgent ${origin}`);
  scheduleCollection();
  scheduleDaily();
});

function shutdown() {
  if (closing) return;
  closing = true;
  clearTimeout(timer);
  clearTimeout(dailyTimer);
  const closed = new Promise<void>(resolve => server.close(() => resolve()));
  void Promise.allSettled([closed, activeCollection, workflow?.close(), quotaMonitor.close(), modelCatalog.close(), qq?.close()]).then(() => store?.close());
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
