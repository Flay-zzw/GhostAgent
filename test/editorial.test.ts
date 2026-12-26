import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { demoEngines, demoFeed, demoSources } from '../demo.ts';
import { parseFeed } from '../feed.ts';
import { latestEdition, openStore } from '../store.ts';
import { startWorkflow } from '../workflow.ts';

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

test('本地演示从日报选题、审核编辑、生成 PNG 到定稿入库', async t => {
  const server = spawn(process.execPath, ['--experimental-strip-types', '--experimental-sqlite', 'server.ts', '--demo'], {
    env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
  const exited = once(server, 'close');
  t.after(async () => {
    server.kill();
    await exited;
  });
  let logs = '';
  server.stdout.setEncoding('utf8').on('data', chunk => { logs += chunk; });
  server.stderr.setEncoding('utf8').on('data', chunk => { logs += chunk; });
  const origin = await until(() => logs.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]);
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
  assert.doesNotMatch(archived, /定稿入库/);
  assert.match(await (await get('/library')).text(), /已审核的 &lt;AI&gt; 标题/);
  assert.match(await (await get('/')).text(), /AI 日报/);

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
  assert.doesNotMatch(blocked, /定稿入库/);
});

test('排版失败保留已写稿件，重试只调用排版阶段', async () => {
  const sources = demoSources('http://127.0.0.1:3000');
  const store = openStore(':memory:', sources);
  const now = Date.now();
  const { day } = latestEdition(now);
  store.ingest(sources.map((source, index) => ({ source, data: {
    articles: parseFeed(demoFeed(index, now), source.url, now), etag: null, modified: null
  } })), now);
  store.publish(now);
  let writes = 0;
  let layouts = 0;
  const workflow = startWorkflow(store, { onChange: () => {}, engines: {
    screen: demoEngines.screen,
    async write(event) { writes++; return demoEngines.write(event); },
    async layout() {
      if (++layouts === 1) throw new Error('模拟 Codex 不可用');
      return demoEngines.layout();
    }
  } });
  try {
    workflow.queueLatest(now);
    const candidate = await until(() => store.editorial.day(day)?.candidates?.[0]);
    const id = store.editorial.pick(day, candidate.eventId);
    assert.ok(id);
    workflow.wake();
    const failed = await until(() => {
      const article = store.editorial.article(id);
      return article?.state === 'failed' ? article : null;
    });
    assert.equal(failed.stage, 'layout');
    assert.equal(failed.error, '模拟 Codex 不可用');
    assert.equal(failed.draft?.title, candidate.title);
    assert.equal(store.editorial.retryArticle(id), true);
    workflow.wake();
    await until(() => store.editorial.article(id)?.state === 'review');
    assert.equal(writes, 1);
    assert.equal(layouts, 2);
  } finally {
    await workflow.close();
    store.close();
  }
});
