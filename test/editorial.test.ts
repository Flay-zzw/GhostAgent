import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { antigravityTelemetry } from '../src/agents/agents.ts';
import { extractSourceText, publicSourceUrl, sourceNetworkPolicy } from '../src/editorial/article-sources.ts';
import { parseFeed } from '../src/news/feed.ts';
import { latestEdition, openStore } from '../src/news/store.ts';
import { handleStudio } from '../src/web/studio.ts';
import { createArticleWriter, startWorkflow } from '../src/editorial/workflow.ts';
import { fixtureEngines, fixtureFeed, fixtureSources } from './editorial-fixtures.ts';
import type { AddressInfo } from 'node:net';
import type { AgentTelemetry } from '../src/agents/agents.ts';
import type { NewsEvent } from '../src/news/store.ts';

async function until<T>(read: () => T | Promise<T>) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const result = await read();
    if (result) return result;
    await delay(50);
  }
  assert.fail('未等到预期状态');
}

function capture(html: string, pattern: RegExp) {
  const match = html.match(pattern);
  assert.ok(match, `页面没有匹配 ${pattern}`);
  return match[1];
}

function editorialFixture(now: number) {
  const sources = fixtureSources();
  const store = openStore(':memory:', sources);
  store.ingest(sources.map((source, index) => ({ source, data: {
    articles: parseFeed(fixtureFeed(index, now), source.url, now), etag: null, modified: null
  } })), now);
  store.publish(now);
  return store;
}

test('从日报选题、审核编辑、生成 PNG 到定稿入库', async t => {
  const now = Date.now();
  const store = editorialFixture(now);
  let revision = 0;
  const onChange = () => { revision++; };
  const workflow = startWorkflow(store, { engines: fixtureEngines, onChange });
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    void handleStudio(request, response, url, {
      store, workflow, onChange, revision, token: 'fixture-token',
      send(_request, target, status, type, body) {
        target.writeHead(status, { 'Content-Type': type });
        target.end(body);
      }
    }).catch(error => {
      response.writeHead(500);
      response.end(String(error));
    });
  });
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await workflow.close();
    store.close();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  workflow.queueLatest(now);
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = (path: string) => fetch(origin + path, { signal: AbortSignal.timeout(2000) });
  const post = (path: string, fields: Record<string, string>) => fetch(origin + path, {
    method: 'POST', redirect: 'manual', body: new URLSearchParams(fields), signal: AbortSignal.timeout(2000)
  });
  const daily = await until(async () => {
    const html = await (await get('/studio')).text();
    return html.includes('制作图文') ? html : null;
  });
  const pickPath = capture(daily, /<form action="(\/studio\/days\/[^/]+\/pick)"/);
  const token = capture(daily, /name="token" value="([^"]+)"/);
  const event = capture(daily, /name="event" value="(\d+)"/);
  assert.equal((await post(pickPath, { token: 'wrong', event })).status, 403);
  const picked = await post(pickPath, { token, event });
  assert.equal(picked.status, 303);
  const path = picked.headers.get('location');
  assert.ok(path);
  assert.equal((await post(pickPath, { token, event })).headers.get('location'), path);

  const draft = await until(async () => {
    const html = await (await get(path)).text();
    return html.includes('定稿入库') ? html : null;
  });
  assert.match(draft, /<progress value="3" max="3"/);
  assert.match(draft, /测试写稿模型/);
  assert.match(draft, /测试排版模型/);
  assert.match(draft, /测试封面模型/);
  assert.match(draft, /2,740/);
  const progress = await (await get(`${path}/progress.json`)).json();
  assert.equal(progress.working, false);
  assert.equal(progress.state, 'review');
  assert.match(progress.html, /100%/);
  const version = capture(draft, /name="version" value="(\d+)"/);
  const cover = await get(`${path}/cover.png`);
  assert.equal(cover.headers.get('content-type'), 'image/png');
  const original = Buffer.from(await cover.arrayBuffer());
  assert.equal(original.subarray(1, 4).toString(), 'PNG');
  assert.equal(original.readUInt32BE(16), 1200);
  assert.equal(original.readUInt32BE(20), 630);
  const edits = { token, version, title: '已审核的 <AI> 标题', lead: '已审核的导语',
    'heading-0': '发生了什么', 'body-0': '核对事实后的新正文。',
    'heading-1': '为什么值得关注', 'body-1': '已审核的影响段落。' };
  assert.equal((await post(`${path}/review`, { ...edits, action: 'cover' })).status, 303);
  const newCover = Buffer.from(await (await get(`${path}/cover.png`)).arrayBuffer());
  assert.notDeepEqual(newCover, original);
  assert.equal((await post(`${path}/review`, { ...edits, action: 'finalize' })).status, 409);
  const reviewed = await (await get(path)).text();
  const nextVersion = capture(reviewed, /name="version" value="(\d+)"/);
  assert.equal((await post(`${path}/review`, { ...edits, version: nextVersion, action: 'finalize' })).status, 303);
  const archived = await (await get(path)).text();
  assert.match(archived, /已审核的 &lt;AI&gt; 标题/);
  assert.match(archived, /核对事实后的新正文/);
  assert.match(archived, /2,740/);
  assert.doesNotMatch(archived, /定稿入库/);
  assert.match(await (await get('/library')).text(), /已审核的 &lt;AI&gt; 标题/);

  const lastEvent = [...daily.matchAll(/name="event" value="(\d+)"/g)].at(-1);
  assert.ok(lastEvent);
  const unverified = await post(pickPath, { token, event: lastEvent[1] });
  const unverifiedPath = unverified.headers.get('location');
  assert.ok(unverifiedPath);
  const blocked = await until(async () => {
    const html = await (await get(unverifiedPath)).text();
    return html.includes('待核实') ? html : null;
  });
  assert.match(blocked, /模拟原文无法访问/);
  assert.match(blocked, /data-step-state="unverified"/);
  assert.match(blocked, /<progress value="0" max="3"/);
  assert.doesNotMatch(blocked, /定稿入库/);
  assert.match(blocked, /补充公开来源/);
  const retry = `${unverifiedPath}/retry`;
  assert.equal((await post(retry, { token, sources: 'http://127.0.0.1/private' })).status, 422);
  const source = 'https://research.example.com/project/report';
  assert.equal((await post(retry, { token, sources: source })).status, 303);
  const recovered = await until(async () => {
    const html = await (await get(unverifiedPath)).text();
    return html.includes('定稿入库') ? html : null;
  });
  assert.match(recovered, /research\.example\.com\/project\/report/);
  assert.match(recovered, /1 次历史执行/);
});

test('排版与封面失败时只重试对应阶段，并保留此前阶段的成果', async () => {
  const now = Date.now();
  const store = editorialFixture(now);
  const { day } = latestEdition(now);
  const antigravity = { model: 'test-writer', effort: 'low' };
  const codex = { model: 'test-layout', effort: 'medium' };
  store.saveModelSettings({ antigravity, codex });
  let writes = 0;
  let layouts = 0;
  let covers = 0;
  let releaseLayout = () => {};
  const continueLayout = new Promise<void>(resolve => { releaseLayout = resolve; });
  const workflow = startWorkflow(store, { onChange: () => {}, engines: {
    async screen(items, _signal, selection) {
      assert.deepEqual(selection, antigravity);
      return fixtureEngines.screen(items);
    },
    async write(event, links, signal, report, selection) {
      assert.deepEqual(selection, antigravity);
      writes++;
      return fixtureEngines.write(event, links, signal, report);
    },
    async layout(draft, signal, report, selection) {
      assert.deepEqual(selection, codex);
      if (++layouts === 1) {
        report({ model: '初次排版模型', usage: { total: 12 }, complete: false });
        await continueLayout;
        throw new Error('模拟 Codex 不可用');
      }
      return fixtureEngines.layout(draft, signal, report);
    },
    async cover(draft, layout, signal, report, selection) {
      assert.deepEqual(selection, codex);
      if (++covers === 1) throw new Error('模拟 Codex 封面不可用');
      return fixtureEngines.cover(draft, layout, signal, report);
    }
  } });
  try {
    workflow.queueLatest(now);
    const candidate = await until(() => store.editorial.day(day)?.candidates?.[0]);
    const id = store.editorial.pick(day, candidate.eventId);
    assert.ok(id);
    workflow.wake();
    const running = await until(() => {
      const attempt = store.editorial.attempts(id).at(-1);
      return attempt?.stage === 'layout' && attempt.state === 'running' ? attempt : null;
    });
    assert.equal(running.telemetry?.model, '初次排版模型');
    assert.equal(running.telemetry?.usage?.total, 12);
    assert.equal(running.finished_at, null);
    releaseLayout();
    const failed = await until(() => {
      const article = store.editorial.article(id);
      return article?.state === 'failed' ? article : null;
    });
    assert.equal(failed.stage, 'layout');
    assert.equal(failed.error, '模拟 Codex 不可用');
    assert.equal(failed.draft?.title, candidate.title);
    assert.equal(store.editorial.retryArticle(id), true);
    workflow.wake();
    const coverFailure = await until(() => {
      const article = store.editorial.article(id);
      return article?.state === 'failed' && article.stage === 'cover' ? article : null;
    });
    assert.equal(coverFailure.layout?.category, '产品');
    assert.equal(coverFailure.error, '模拟 Codex 封面不可用');
    assert.equal(store.editorial.retryArticle(id), true);
    workflow.wake();
    await until(() => store.editorial.article(id)?.state === 'review');
    assert.equal(writes, 1);
    assert.equal(layouts, 2);
    assert.equal(covers, 2);
    assert.equal(store.editorial.article(id)?.layout?.coverGraphic?.layers.length, 2);
    const attempts = store.editorial.attempts(id);
    assert.deepEqual(attempts.map(attempt => [attempt.stage, attempt.state]),
      [['write', 'done'], ['layout', 'failed'], ['layout', 'done'], ['cover', 'failed'], ['cover', 'done']]);
    assert.deepEqual(attempts.map(attempt => attempt.telemetry?.usage?.total), [1600, 12, 690, undefined, 450]);
    assert.ok(attempts.every(attempt => attempt.finished_at != null && attempt.finished_at >= attempt.started_at));
  } finally {
    releaseLayout();
    await workflow.close();
    store.close();
  }
});

test('Antigravity 的实时步骤按索引更新，最终 Token 采用工具上报的合计', () => {
  const totals: (number | undefined)[] = [];
  const observe = antigravityTelemetry(data => totals.push(data.usage?.total));
  for (const [index, total] of [[2, 8], [2, 10], [3, 4]]) {
    observe(JSON.stringify({ event: 'step_update', step_update: { state: 'DONE', step_index: index, usage: { total_tokens: total } } }));
  }
  observe(JSON.stringify({ event: 'result', result: { usage: { total_tokens: 16 } } }));
  assert.deepEqual(totals, [8, 10, 14, 16]);
});

test('查源提取公开正文并拒绝带订阅标记的网页', () => {
  const body = `<main><h1>公开项目报告</h1><nav>首页导航</nav><p>${'这是技术报告的公开正文。'.repeat(18)}</p></main>`;
  assert.equal(extractSourceText(body).title, '公开项目报告');
  assert.doesNotMatch(extractSourceText(body).text, /首页导航/);
  assert.throws(() => extractSourceText(`<script type="application/ld+json">{"isAccessibleForFree":false}</script>${body}`), /全文需要订阅/);
  assert.equal(publicSourceUrl('http://127.0.0.1/report'), null);
  assert.equal(publicSourceUrl('https://news.example.com:444/report'), null);
  assert.equal(publicSourceUrl('https://news.example.com/report#summary')?.href, 'https://news.example.com/report');
});

test('只在 HTTPS 的代理路由中接受虚拟地址，仍拒绝本机和内网', () => {
  const interfaces = { FlClash: [{
    address: '198.18.0.1', netmask: '255.255.255.252', mac: '00:00:00:00:00:00',
    family: 'IPv4' as const, internal: false, cidr: '198.18.0.1/30'
  }] };
  const allowed = sourceNetworkPolicy(true, interfaces);
  assert.equal(allowed('198.18.0.76'), true);
  assert.equal(allowed('93.184.216.34'), true);
  for (const address of ['198.18.0.1', '127.0.0.1', '192.168.1.4', '::1', 'fd00::1']) assert.equal(allowed(address), false);
  assert.equal(sourceNetworkPolicy(false, interfaces)('198.18.0.76'), false);
  assert.equal(sourceNetworkPolicy(true, {})('198.18.0.76'), false);
  assert.equal(sourceNetworkPolicy(true, interfaces, false)('198.18.0.76'), false);
});

test('原文不可读时自动找替代来源，模型仅使用实际读取的正文', async () => {
  const original = { name: '订阅媒体', url: 'https://press.example.com/story' };
  const official = { name: '项目公告', url: 'https://research.example.org/release' };
  const unavailable = { name: '另一则报道', url: 'https://other.example.com/story' };
  const event: NewsEvent = { ...original, id: 21, title: '新研究工具公开', summary: '研究团队发布了新工具。', sourceCount: 1, latest: Date.now(), sources: [original] };
  const readBatches: string[][] = [];
  const reported: AgentTelemetry[] = [];
  const writer = createArticleWriter({
    news: async () => [official, unavailable],
    async read(links) {
      readBatches.push(links.map(link => link.url));
      return links.some(link => link.url === official.url)
        ? { sources: [{ ...official, title: '项目公告', text: '此处是发布方公开正文。' }], unavailable: [`${unavailable.name}（HTTP 403）`] }
        : { sources: [], unavailable: ['订阅媒体（全文需要订阅）'] };
    },
    async discover() { assert.fail('新闻索引已提供足够的可核实资料'); },
    async compose(_event, sources, _signal, report) {
      assert.deepEqual(sources.map(source => source.url), [official.url]);
      report({ model: '写稿模型', usage: { input: 120, output: 40, total: 160 }, complete: true });
      return { verdict: 'verified', sources: [{ ...official, kind: 'primary', evidence: '发布方公告说明工具已经公开。' }] };
    }
  });
  const result = await writer(event, event.sources, new AbortController().signal, value => reported.push(structuredClone(value)));
  assert.equal(result.result.verdict, 'verified');
  assert.deepEqual(readBatches, [[original.url], [official.url, unavailable.url]]);
  const final = reported.at(-1);
  assert.equal(final?.usage?.total, 160);
  assert.equal(final?.complete, true);
  assert.deepEqual(final?.operations?.map(step => step.kind), ['read-original', 'discover-news', 'read-alternatives', 'draft']);
});

test('可读原文证据不足时自动补查，仍无正文时保留待核实', async () => {
  const link = { name: '首发报道', url: 'https://press.example.com/story' };
  const event: NewsEvent = { ...link, id: 22, title: '测试选题', summary: '摘要', sourceCount: 1, latest: Date.now(), sources: [link] };
  let searches = 0;
  let drafts = 0;
  const writer = createArticleWriter({
    news: async () => [],
    async read() { return { sources: [{ ...link, title: '简报', text: '只包含初步消息。' }], unavailable: [] }; },
    async discover() { searches++; return [{ ...link, url: `${link.url}/` }, { name: '本机地址', url: 'http://127.0.0.1/' }]; },
    async compose() { drafts++; return { verdict: 'unverified', reason: '没有发布方或可靠报道确认。', sources: [] }; }
  });
  const result = await writer(event, [link], new AbortController().signal, () => {});
  assert.equal(result.result.verdict, 'unverified');
  assert.match(result.result.reason ?? '', /自动搜索未找到可用的公开替代来源/);
  assert.equal(searches, 1);
  assert.equal(drafts, 1);
});
