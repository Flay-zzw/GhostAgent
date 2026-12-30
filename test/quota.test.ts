import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countdownLabel } from '../public/usage.js';
import { parseAntigravityModels, validateModelSettings } from '../src/agents/model-settings.ts';
import { renderQuotaOverview, renderQuotaPage } from '../src/web/quota-page.ts';
import { antigravityQuotaGroups, codexQuotaGroups, createQuotaMonitor } from '../src/agents/quota.ts';
import type { QuotaSnapshot } from '../src/agents/quota.ts';

test('额度归一化区分 Codex 已用比例与 Antigravity 剩余比例', () => {
  const reset = '2026-12-21T02:55:52Z';
  const resetAt = Date.parse(reset);
  const codex = codexQuotaGroups({ rateLimits: {
    primary: { windowDurationMins: 10_080, usedPercent: 7, resetsAt: resetAt / 1000 },
    secondary: { windowDurationMins: 300, usedPercent: 43, resetsAt: null }
  } });
  assert.deepEqual(codex[0].windows, {
    week: { remaining: 93, resetAt }, short: { remaining: 57, resetAt: null }
  });
  const antigravity = antigravityQuotaGroups({ status: 'SUCCESS', command: { data: { groups: [
    { name: 'Gemini Models', buckets: [
      { window: 'weekly', remaining_fraction: 0.07, reset_time: reset },
      { window: '5h', remaining_fraction: 0.97, reset_time: '' }
    ] },
    { name: 'Claude and GPT models', buckets: [{ window: '5h', remaining_fraction: 1 }] }
  ] } } });
  assert.equal(antigravity.length, 2);
  assert.equal(Math.round(antigravity[0].windows.week?.remaining ?? NaN), 7);
  assert.equal(antigravity[0].windows.short?.resetAt, null);
  assert.equal(antigravity[1].windows.short?.remaining, 100);
  assert.equal(antigravity[1].windows.week, undefined);
  assert.equal(countdownLabel(resetAt, resetAt - 90 * 60_000), '1 小时 30 分钟');
  assert.equal(countdownLabel(resetAt, resetAt), '已到重置时间');
});

test('合并并发刷新，单个服务失败时保留上一次成功数据', async () => {
  let codexCalls = 0;
  let agyCalls = 0;
  const monitor = createQuotaMonitor({ readers: {
    async codex() {
      codexCalls++;
      return [{ name: 'Codex', windows: { week: { remaining: 100 - codexCalls, resetAt: null } } }];
    },
    async antigravity() {
      agyCalls++;
      if (agyCalls === 2) throw new Error('测试网络错误');
      return [{ name: 'Gemini', windows: { week: { remaining: 7, resetAt: null } } }];
    }
  } });
  const first = monitor.refresh();
  assert.equal(monitor.snapshot().loading, true);
  assert.equal(monitor.refresh({ force: true }), undefined);
  await first;
  const firstUpdate = monitor.snapshot().providers.antigravity.checkedAt;
  assert.equal(monitor.refresh(), undefined);
  await monitor.refresh({ force: true });
  const { providers } = monitor.snapshot();
  assert.equal(providers.antigravity.checkedAt, firstUpdate);
  assert.equal(providers.antigravity.groups[0].windows.week?.remaining, 7);
  assert.equal(providers.antigravity.error, '测试网络错误');
  assert.equal(providers.codex.groups[0].windows.week?.remaining, 98);
  await monitor.close();
});

test('首页和监控页复用额度表，低额度按等级提示，失败时标记旧数据', () => {
  const now = Date.now();
  const providers: QuotaSnapshot['providers'] = {
    codex: { checkedAt: now, error: null, groups: [{ name: 'Codex 共享额度', windows: {
      short: { remaining: 15, resetAt: now + 3_600_000 }, week: { remaining: 80, resetAt: null }
    } }] },
    antigravity: { checkedAt: now, error: null, groups: [{ name: 'Gemini Models', windows: {
      week: { remaining: 5, resetAt: now + 86_400_000 }
    } }] }
  };
  const snapshot = { revision: 1, loading: false, providers };
  const home = renderQuotaOverview(snapshot, { now });
  assert.match(home, /额度概览/);
  assert.match(home, /quota-alert-critical/);
  assert.match(home, /Antigravity · Gemini 模型 · 一周剩余 <b>5%/);
  assert.match(home, /Codex · 5 小时剩余 <b>15%/);
  assert.match(home, /data-reset-at=/);
  assert.match(home, /重置时间尚未提供/);
  const page = renderQuotaPage(snapshot, { token: 'test-token' });
  assert.match(page, /<th scope="col">查询状态<\/th>/);
  assert.match(page, /本机账号额度/);
  assert.match(page, /action="\/usage\/refresh"/);

  providers.antigravity.error = '测试查询失败';
  const stale = renderQuotaOverview(snapshot, { now });
  assert.match(stale, /查询失败 · 上次结果/);
  assert.doesNotMatch(stale, /quota-alert-critical/);
  assert.match(stale, /有额度偏低/);
});

test('模型设置合并 Antigravity 强度变体，并校验账号支持的组合', () => {
  const options = parseAntigravityModels('Fetching available models...\r\nmodel-a-high\tModel A (High)\r\nmodel-a-low\tModel A (Low)\r\nmodel-b\tModel B\r\n');
  assert.deepEqual(options, [
    { id: 'model-a', name: 'Model A', efforts: ['low', 'high'] },
    { id: 'model-b', name: 'Model B', efforts: [] }
  ]);
  const catalog = { antigravity: { options }, codex: { options: [{ id: 'codex-one', name: 'Codex One', efforts: ['medium'] }] } };
  const current = { antigravity: {}, codex: {} };
  const form = new URLSearchParams({ 'antigravity-model': 'model-a', 'antigravity-effort': 'low', 'codex-model': 'codex-one', 'codex-effort': 'medium' });
  assert.deepEqual(validateModelSettings(form, catalog, current), {
    antigravity: { model: 'model-a', effort: 'low' }, codex: { model: 'codex-one', effort: 'medium' }
  });
  form.set('antigravity-model', 'model-b');
  assert.equal(validateModelSettings(form, catalog, current), null);
});
