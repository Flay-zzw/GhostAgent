import { countdownLabel } from './public/usage.js';
import { quotaRefreshMs } from './quota.ts';
import { action, escape, icon, workspace } from './ui.ts';
import type { WorkspaceBadges } from './ui.ts';
import type { QuotaSnapshot, QuotaWindow } from './quota.ts';

const dates = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const clocks = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });
const windows = [['short', '5 小时'], ['week', '一周']] as const;
const services = [
  { id: 'codex', name: 'Codex', symbol: 'gauge', tone: 'mint' },
  { id: 'antigravity', name: 'Antigravity', symbol: 'spark', tone: 'violet' }
] as const;
const groupNames = new Map([['Codex 共享额度', '账号共享额度'], ['Gemini Models', 'Gemini 模型'], ['Claude and GPT models', 'Claude 和 GPT 模型']]);
const showGroup = (name: string) => groupNames.get(name) ?? name;
const ratio = (remaining: number) => percent.format(remaining / 100);
const time = (value: number, formatter: Intl.DateTimeFormat) => `<time datetime="${new Date(value).toISOString()}">${formatter.format(value)}</time>`;

function quotaLevel(remaining: number | null | undefined) {
  if (remaining == null || !Number.isFinite(remaining)) return 'unknown';
  if (remaining <= 5) return 'critical';
  if (remaining <= 15) return 'low';
  return 'healthy';
}

function quotaRows(snapshot: QuotaSnapshot) {
  return services.flatMap(service => {
    const provider = snapshot.providers[service.id];
    const groups: typeof provider.groups = provider.groups.length ? provider.groups : [{ name: '', windows: {} }];
    return groups.map(group => ({ service, provider, group }));
  });
}

type QuotaRows = ReturnType<typeof quotaRows>;
type QuotaTableOptions = { now: number; loading: boolean; demo: boolean; compact: boolean };

function activeWindows(rows: QuotaRows, now: number) {
  return rows.filter(({ provider }) => !provider.error).flatMap(({ service, group }) =>
    windows.flatMap(([key, label]) => {
      const window = group.windows[key];
      return window && (!window.resetAt || window.resetAt > now)
        ? [{ service, group, label, ...window }] : [];
    }));
}

function quotaAlerts(rows: QuotaRows, now: number) {
  const alerts = activeWindows(rows, now)
    .filter((window): window is typeof window & { remaining: number } => window.remaining !== null)
    .filter(window => ['low', 'critical'].includes(quotaLevel(window.remaining)))
    .sort((a, b) => a.remaining - b.remaining);
  if (!alerts.length) return '';
  const critical = alerts[0].remaining <= 5;
  return `<aside class="quota-alert${critical ? ' quota-alert-critical' : ''}" aria-label="额度提醒">
    <span class="quota-alert-icon">${icon('alert')}</span><div><strong>${critical ? '有额度即将耗尽' : '有额度偏低'}</strong>
      <ul>${alerts.map(({ service, group, label, remaining }) => `<li>${escape(service.name)}${service.id === 'antigravity'
        ? ` · ${escape(showGroup(group.name))}` : ''} · ${label}剩余 <b>${ratio(remaining)}</b></li>`).join('')}</ul></div>
  </aside>`;
}

function quotaCell(rowLabel: string, label: string, window: QuotaWindow | undefined, now: number) {
  const remaining = window?.remaining;
  const resetAt = window?.resetAt;
  const known = remaining != null && Number.isFinite(remaining);
  const level = quotaLevel(remaining);
  const badge = level === 'critical' ? '接近用尽' : level === 'low' ? '额度偏低' : '';
  return `<td class="quota-cell quota-cell-${level}"><div class="quota-cell-body">
    <div class="quota-amount"><strong>${known ? ratio(remaining) : '—'}</strong>
      <span>${known ? '剩余' : window ? '未提供比例' : '未返回'}</span>
      ${badge ? `<span class="quota-badge">${badge}</span>` : ''}</div>
    ${known ? `<meter min="0" max="100" value="${remaining}" aria-label="${escape(rowLabel)} ${label}剩余比例"></meter>` : '<div class="quota-meter-empty"></div>'}
    ${resetAt ? `<div class="quota-reset"><span><span class="quota-reset-label">距重置</span>
      <span class="quota-countdown" data-reset-at="${resetAt}">${countdownLabel(resetAt, now)}</span></span>
      <span class="quota-absolute">${time(resetAt, dates)}</span></div>`
      : '<p class="quota-reset quota-unavailable">重置时间尚未提供</p>'}
  </div></td>`;
}

function quotaRow({ service, provider, group }: QuotaRows[number], { now, loading, demo, compact }: QuotaTableOptions) {
  const { error, checkedAt } = provider;
  const note = demo ? '演示模式' : error ? checkedAt ? '查询失败 · 上次结果' : '查询失败'
    : checkedAt ? '已连接' : loading ? '查询中' : '尚未查询';
  const tone = error ? 'failed' : checkedAt ? 'final' : 'review';
  const groupLabel = showGroup(group.name) || (service.id === 'codex' ? '账号额度' : '模型组额度');
  const rowLabel = `${service.name} ${groupLabel}`;
  return `<tr><th scope="row"><div class="quota-service">
      <span class="metric-icon ${service.tone}">${icon(service.symbol)}</span><div class="quota-service-copy">
        <strong>${service.name}</strong><span>${escape(groupLabel)}</span>
        ${!compact && group.models ? `<details><summary>包含模型</summary><p>${escape(group.models)}</p></details>` : ''}
      </div></div>
      ${error ? `<p class="quota-row-error" title="${escape(error)}">${note}</p>` : ''}
    </th>
    ${windows.map(([key, label]) => quotaCell(rowLabel, label, group.windows[key], now)).join('')}
    ${compact ? '' : `<td class="quota-query"><span class="tag tag-${tone}">${note}</span>
      ${checkedAt ? `<small>更新于 ${time(checkedAt, clocks)}</small>` : ''}
      ${error ? `<small class="quota-query-error">${escape(error)}</small>` : ''}</td>`}
  </tr>`;
}

function quotaTable(rows: QuotaRows, options: QuotaTableOptions) {
  return `<div class="quota-table-scroll" tabindex="0" role="region" aria-label="剩余额度表，可横向滚动"><table class="quota-table">
    <caption class="visually-hidden">Codex 和 Antigravity 的 5 小时及一周剩余额度，重置时刻为北京时间</caption>
    <colgroup><col class="quota-tool-col"><col><col>${options.compact ? '' : '<col class="quota-query-col">'}</colgroup>
    <thead><tr><th scope="col">工具 / 模型组</th><th scope="col">5 小时额度</th><th scope="col">一周额度</th>
      ${options.compact ? '' : '<th scope="col">查询状态</th>'}</tr></thead>
    <tbody>${rows.map(row => quotaRow(row, options)).join('')}</tbody>
  </table></div>`;
}

export function renderQuotaOverview(snapshot: QuotaSnapshot, { demo = false, now = Date.now() } = {}) {
  const { revision, loading } = snapshot;
  const rows = quotaRows(snapshot);
  const hasData = rows.some(({ provider }) => provider.checkedAt);
  const subtitle = demo ? '示例额度与重置时间'
    : hasData ? '剩余比例、重置时间与倒计时 · 北京时间' : loading ? '正在读取本机工具的额度。' : '等待额度查询。';
  return `<section class="panel quota-home" aria-labelledby="quota-home-heading"
    ${demo ? '' : ` data-quota-view="overview" data-quota-revision="${revision}" data-loading="${loading}" data-refresh-ms="${quotaRefreshMs}"`}>
    <div class="panel-header"><div><h2 id="quota-home-heading">额度概览</h2><p>${subtitle}</p></div>
      <a class="text-action" href="/usage">额度监控${icon('chevron')}</a></div>
    ${quotaAlerts(rows, now)}${quotaTable(rows, { now, loading, demo, compact: true })}
  </section>`;
}

export function renderQuotaPage(snapshot: QuotaSnapshot, { token, demo = false, badges = {} }: { token: string; demo?: boolean; badges?: WorkspaceBadges }) {
  const now = Date.now();
  const { revision, loading, providers } = snapshot;
  const rows = quotaRows(snapshot);
  const usableProviders = services.filter(({ id }) => providers[id].checkedAt && !providers[id].error).length;
  const next = activeWindows(rows, now).filter((window): window is typeof window & { resetAt: number } => Boolean(window.resetAt))
    .sort((a, b) => a.resetAt - b.resetAt)[0];
  const headerAction = demo ? '' : action('/usage/refresh', token, `${icon('refresh')}${loading ? '正在刷新' : '刷新额度'}`, { style: 'secondary', disabled: loading });
  const metrics = `<div class="quota-overview"><div class="quota-overview-item"><span class="quota-overview-icon">${icon('gauge')}</span><div><span>额度来源</span>
    <strong>${demo ? '2 个示例工具' : `${usableProviders} / 2 已连接`}</strong><small>${demo ? '示例数据' : '打开页面时每分钟自动查询'}</small></div></div>
    <div class="quota-overview-item"><span class="quota-overview-icon">${icon('clock')}</span><div><span>下一个额度重置</span>
    <strong>${next ? time(next.resetAt, dates) : '暂无重置计划'}</strong>
    <small>${next ? `${escape(next.service.name)} · ${escape(showGroup(next.group.name))} · ${next.label}` : '重置时刻以服务返回为准'}</small></div></div></div>`;
  const content = `<div class="quota-page"${demo ? '' : ` data-quota-revision="${revision}" data-loading="${loading}" data-refresh-ms="${quotaRefreshMs}"`}>
    <section class="workspace-heading"><div><h1>额度监控</h1><p>查看 Codex 和 Antigravity 的剩余额度与重置时间。</p></div>
      <span class="date-chip">${icon('clock')}北京时间 UTC+8</span></section>
    ${metrics}<section class="panel quota-detail" aria-labelledby="quota-detail-heading"><div class="panel-header">
      <div><h2 id="quota-detail-heading">额度明细</h2><p class="quota-scroll-hint">左右滑动可查看完整表格</p></div></div>
      ${quotaAlerts(rows, now)}${quotaTable(rows, { now, loading, demo, compact: false })}</section>
  </div>`;
  return workspace('额度监控', content, { demo, current: 'usage', headerAction, module: demo ? '' : '/usage.js', badges });
}
