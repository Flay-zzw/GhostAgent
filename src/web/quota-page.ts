import { countdownLabel } from '../../public/usage.js';
import { quotaRefreshMs } from '../agents/quota.ts';
import { effortNames, modelProviders } from '../agents/model-settings.ts';
import { action, csrf, escape, icon, workspace } from './ui.ts';
import type { ModelCatalog, ModelProvider, ModelSettings } from '../agents/model-settings.ts';
import type { WorkspaceBadges } from './ui.ts';
import type { QuotaSnapshot, QuotaWindow } from '../agents/quota.ts';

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
type QuotaTableOptions = { now: number; loading: boolean; compact: boolean };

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

function quotaRow({ service, provider, group }: QuotaRows[number], { now, loading, compact }: QuotaTableOptions) {
  const { error, checkedAt } = provider;
  const note = error ? checkedAt ? '查询失败 · 上次结果' : '查询失败'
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

function quotaHeroSchematic() {
  return `<svg class="hero-schematic" aria-hidden="true" viewBox="0 0 280 150" fill="none">
    <path d="M56 124 A 92 92 0 0 1 240 124" stroke="currentColor" stroke-width="1" stroke-dasharray="3 4" opacity="0.45"/>
    <path d="M84 124 A 64 64 0 0 1 212 124" stroke="currentColor" stroke-width="1.2" opacity="0.6"/>
    <path d="M112 124 A 36 36 0 0 1 184 124" stroke="currentColor" stroke-width="1" opacity="0.4"/>
    <line x1="148" y1="124" x2="196" y2="74" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity="0.8"/>
    <circle cx="148" cy="124" r="4" fill="currentColor" opacity="0.85"/>
    <circle cx="196" cy="74" r="3" fill="currentColor" opacity="0.7"/>
  </svg>`;
}

export function renderQuotaOverview(snapshot: QuotaSnapshot, { now = Date.now() } = {}) {
  const { revision, loading } = snapshot;
  const rows = quotaRows(snapshot);
  const hasData = rows.some(({ provider }) => provider.checkedAt);
  const subtitle = hasData ? '剩余比例、重置时间与倒计时 · 北京时间' : loading ? '正在读取本机工具的额度。' : '等待额度查询。';
  return `<section class="panel panel-accent-cobalt quota-home" aria-labelledby="quota-home-heading"
    data-quota-view="overview" data-quota-revision="${revision}" data-loading="${loading}" data-refresh-ms="${quotaRefreshMs}">
    <div class="panel-header"><div><span class="panel-stage-label">双引擎配额遥测</span><h2 id="quota-home-heading">额度概览</h2><p>${subtitle}</p></div>
      <a class="text-action" href="/usage">查看详情${icon('chevron')}</a></div>
    ${quotaAlerts(rows, now)}${quotaTable(rows, { now, loading, compact: true })}
  </section>`;
}

export function renderQuotaPage(snapshot: QuotaSnapshot, { token, badges = {} }: { token: string; badges?: WorkspaceBadges }) {
  const now = Date.now();
  const { revision, loading, providers } = snapshot;
  const rows = quotaRows(snapshot);
  const usableProviders = services.filter(({ id }) => providers[id].checkedAt && !providers[id].error).length;
  const next = activeWindows(rows, now).filter((window): window is typeof window & { resetAt: number } => Boolean(window.resetAt))
    .sort((a, b) => a.resetAt - b.resetAt)[0];
  const headerAction = action('/usage/refresh', token, `${icon('refresh')}<span>${loading ? '正在刷新' : '刷新额度'}</span>`, { style: 'secondary', disabled: loading });
  const metrics = `<div class="quota-overview">
    <div class="quota-overview-item overview-jade">
      <span class="quota-overview-icon">${icon('gauge')}</span>
      <div class="quota-overview-copy">
        <span class="overview-kicker">额度来源</span>
        <strong>${usableProviders} / 2 已连接</strong>
        <small>本机账号额度 · 每分钟自动查询</small>
      </div>
      <span class="engine-status ${usableProviders === 2 ? 'engine-status-online' : 'engine-status-offline'}"><i class="engine-status-dot" aria-hidden="true"></i>${loading ? '同步中' : usableProviders === 2 ? '在线' : '部分离线'}</span>
    </div>
    <div class="quota-overview-item overview-iris">
      <span class="quota-overview-icon">${icon('clock')}</span>
      <div class="quota-overview-copy">
        <span class="overview-kicker">下一个额度重置</span>
        <strong>${next ? time(next.resetAt, dates) : '暂无重置计划'}</strong>
        <small>${next ? `${escape(next.service.name)} · ${escape(showGroup(next.group.name))} · ${next.label}` : '重置时刻以服务返回为准'}</small>
      </div>
      ${next ? `<span class="reset-countdown-pill" data-reset-at="${next.resetAt}">${countdownLabel(next.resetAt, now)}</span>` : ''}
    </div>
  </div>`;
  const content = `<div class="quota-page" data-quota-revision="${revision}" data-loading="${loading}" data-refresh-ms="${quotaRefreshMs}">
    <header class="page-hero quota-hero">
      ${quotaHeroSchematic()}
      <div class="page-hero-copy">
        <span class="hero-stage-pill">${icon('gauge')}实时配额遥测</span>
        <h1>额度监控</h1>
        <p>实时掌握 Codex 与 Antigravity 的剩余额度、窗口余量与北京时间重置倒计时。</p>
      </div>
      <div class="page-hero-actions">
        <a class="studio-button primary-glow" href="/usage/models">${icon('spark')}模型设置</a>
      </div>
    </header>
    ${metrics}<section class="panel panel-accent-cobalt quota-detail" aria-labelledby="quota-detail-heading"><div class="panel-header">
      <div><span class="panel-stage-label">账号与模型组明细</span><h2 id="quota-detail-heading">额度明细</h2><p class="quota-scroll-hint">左右滑动可查看完整表格</p></div></div>
      ${quotaAlerts(rows, now)}${quotaTable(rows, { now, loading, compact: false })}</section>
  </div>`;
  return workspace('额度监控', content, { current: 'usage', context: '额度监控', headerAction, module: '/usage.js', badges });
}

const editorProviders = {
  antigravity: {
    name: 'Antigravity',
    stage: '01 · 采编与核实引擎',
    stages: '选题筛选、多源核实与中文写稿',
    capabilities: ['热点筛选', '多源查证', '深度写稿'],
    icon: 'spark',
    tone: 'violet'
  },
  codex: {
    name: 'Codex',
    stage: '02 · 视觉与排版引擎',
    stages: '版面结构编排与封面插画绘制',
    capabilities: ['版面编排', '矢量插画', '封面渲染'],
    icon: 'layers',
    tone: 'mint'
  }
} as const;

function engineSchematic(provider: ModelProvider) {
  if (provider === 'antigravity') {
    return `<svg class="engine-schematic" aria-hidden="true" viewBox="0 0 220 140" fill="none">
      <circle cx="164" cy="64" r="56" stroke="currentColor" stroke-width="0.9" stroke-dasharray="3 4" opacity="0.45"/>
      <circle cx="164" cy="64" r="36" stroke="currentColor" stroke-width="1" opacity="0.6"/>
      <ellipse cx="164" cy="64" rx="68" ry="22" transform="rotate(-24 164 64)" stroke="currentColor" stroke-width="1" opacity="0.5"/>
      <path d="M164 46v36M146 64h36" stroke="currentColor" stroke-width="0.9" opacity="0.45"/>
      <circle cx="164" cy="64" r="3.5" fill="currentColor" opacity="0.85"/>
      <circle cx="204" cy="40" r="2.5" fill="currentColor" opacity="0.65"/>
      <circle cx="122" cy="86" r="2" fill="currentColor" opacity="0.5"/>
    </svg>`;
  }
  return `<svg class="engine-schematic" aria-hidden="true" viewBox="0 0 220 140" fill="none">
    <path d="M110 22h90M110 54h90M110 86h90M110 118h90" stroke="currentColor" stroke-width="0.8" opacity="0.32"/>
    <path d="M126 14v112M158 14v112M190 14v112" stroke="currentColor" stroke-width="0.8" opacity="0.32"/>
    <rect x="130" y="30" width="56" height="56" rx="10" stroke="currentColor" stroke-width="1.2" opacity="0.65"/>
    <rect x="142" y="42" width="56" height="56" rx="10" stroke="currentColor" stroke-width="1" stroke-dasharray="3 3" opacity="0.5"/>
    <circle cx="158" cy="58" r="3.2" fill="currentColor" opacity="0.85"/>
    <circle cx="186" cy="86" r="2.4" fill="currentColor" opacity="0.6"/>
  </svg>`;
}

function modelFields(provider: ModelProvider, catalog: ModelCatalog, settings: ModelSettings) {
  const { name, stage, stages, capabilities, icon: symbol, tone } = editorProviders[provider];
  const { options, unavailable } = catalog[provider];
  const { model, effort } = settings[provider];
  const selected = options.find(option => option.id === model);
  const enabledEfforts = new Set(selected?.efforts);
  if (effort) enabledEfforts.add(effort);
  const missingModel = model && !selected
    ? `<option value="${escape(model)}" data-efforts="${escape(effort)}" selected>${escape(model)}（当前列表未提供）</option>` : '';
  const activeModelName = selected?.name || model || '跟随工具默认';
  const activeEffortName = effort ? (effortNames[effort] ?? effort) : '自动';
  const hasSelectableEfforts = enabledEfforts.size > 0;
  const syncStatus = unavailable
    ? `<span class="engine-status engine-status-offline"><i class="engine-status-dot" aria-hidden="true"></i>列表离线</span>`
    : `<span class="engine-status engine-status-online"><i class="engine-status-dot" aria-hidden="true"></i>${options.length} 个可用模型</span>`;

  return `<section class="panel model-settings-provider ${tone}" aria-labelledby="${provider}-settings-heading" data-model-fields>
    <header class="model-provider-header">
      ${engineSchematic(provider)}
      <div class="engine-top-row">
        <div class="engine-identity">
          <span class="engine-emblem">${icon(symbol)}</span>
          <div>
            <span class="engine-stage-label">${stage}</span>
            <h2 id="${provider}-settings-heading">${name}</h2>
          </div>
        </div>
        ${syncStatus}
      </div>
      <p class="engine-desc">${stages}</p>
      <ul class="engine-capabilities" aria-label="负责环节">${capabilities.map(cap => `<li>${cap}</li>`).join('')}</ul>
    </header>

    <div class="model-provider-body">
      ${unavailable ? `<div class="model-catalog-warning">
        <span class="warning-lead">${icon('alert')}<span>暂时无法拉取本机模型列表，当前沿用默认配置。</span></span>
        <a class="warning-retry" href="/usage/models?refresh=1">${icon('refresh')}重试</a>
      </div>` : ''}

      <div class="control-block">
        <label class="form-field model-select-label">
          <span class="control-head">
            <span>首选模型</span>
            <span class="control-readout" data-active-model>${escape(activeModelName)}</span>
          </span>
          <span class="model-select-control">
            <span class="select-prefix-icon" aria-hidden="true">${icon(symbol)}</span>
            <select name="${provider}-model" data-model-select>
              <option value="">跟随工具默认</option>
              ${options.map(option => `<option value="${escape(option.id)}" data-efforts="${escape(option.efforts.join(' '))}"${option.id === model ? ' selected' : ''}>${escape(option.name)}</option>`).join('')}
              ${missingModel}
            </select>
            <span class="select-chevron" aria-hidden="true">${icon('chevron')}</span>
          </span>
        </label>
      </div>

      <div class="control-block">
        <fieldset class="model-effort-field" aria-describedby="${provider}-effort-help">
          <div class="control-head">
            <legend>推理强度</legend>
            <span class="control-readout" data-active-effort>${escape(activeEffortName)}</span>
          </div>
          <div class="effort-deck">
            <div class="model-effort-options">
              <label class="model-effort-choice">
                <input class="visually-hidden" type="radio" name="${provider}-effort" value=""${effort ? '' : ' checked'}>
                <span>自动</span>
              </label>
              ${Object.entries(effortNames).map(([value, label]) => {
                const enabled = enabledEfforts.has(value);
                return `<label class="model-effort-choice"${enabled ? '' : ' hidden'}>
                  <input class="visually-hidden" type="radio" name="${provider}-effort" value="${value}"${value === effort ? ' checked' : ''}${enabled ? '' : ' disabled'}>
                  <span>${label}</span>
                </label>`;
              }).join('')}
              <span class="effort-ghost-slots" data-effort-ghost aria-hidden="true"${hasSelectableEfforts ? ' hidden' : ''}>
                <span>低</span><span>中</span><span>高</span>
              </span>
            </div>
          </div>
          <p id="${provider}-effort-help" class="model-effort-help">
            <span data-effort-help="pick"${model ? ' hidden' : ''}>选择具体模型后解锁精细推理档位调节。</span>
            <span data-effort-help="auto"${model && enabledEfforts.size ? '' : ' hidden'}>自动模式将沿用所选模型的默认推理强度。</span>
            <span data-effort-help="fixed"${model && !enabledEfforts.size ? '' : ' hidden'}>当前模型采用固定推理档位。</span>
          </p>
        </fieldset>
      </div>
    </div>

    <footer class="engine-readout">
      <span class="engine-readout-label"><i class="engine-readout-dot" aria-hidden="true"></i>当前策略</span>
      <span class="engine-readout-value">
        <strong data-summary-model>${escape(activeModelName)}</strong>
        <span class="readout-sep" aria-hidden="true">/</span>
        <span data-summary-effort>推理强度：${escape(activeEffortName)}</span>
      </span>
    </footer>
  </section>`;
}

export function renderModelSettings(catalog: ModelCatalog, settings: ModelSettings, { token, saved = false, invalid = false, badges = {} }: {
  token: string; saved?: boolean; invalid?: boolean; badges?: WorkspaceBadges;
}) {
  const agyModel = catalog.antigravity.options.find(o => o.id === settings.antigravity.model)?.name || settings.antigravity.model || '默认模型';
  const codexModel = catalog.codex.options.find(o => o.id === settings.codex.model)?.name || settings.codex.model || '默认模型';
  const content = `<div class="model-settings-view">
    <header class="model-settings-header">
      <div class="model-header-copy">
        <a class="back-link" href="/usage">${icon('back')}返回额度监控</a>
        <h1>模型设置</h1>
        <p>编排双引擎工作流，为采编核实与视觉排版分别指定首选模型及推理强度。</p>
        <div class="engine-relay" aria-label="双引擎协作链路">
          <span class="relay-node relay-violet">${icon('spark')}<b>Antigravity</b><small>${escape(agyModel)}</small></span>
          <span class="relay-arrow" aria-hidden="true">${icon('arrow')}</span>
          <span class="relay-node relay-mint">${icon('layers')}<b>Codex</b><small>${escape(codexModel)}</small></span>
        </div>
      </div>
      <div class="model-header-actions">
        <a class="studio-button secondary" href="/usage/models?refresh=1">${icon('refresh')}刷新模型列表</a>
      </div>
    </header>
    ${invalid ? `<p class="model-settings-feedback model-catalog-warning" role="alert">${icon('alert')}该模型或推理强度当前不可用，请重新选择。</p>` : ''}
    <form action="/usage/models" method="post" class="model-settings-form" data-model-settings-form>
      ${csrf(token)}
      <div class="model-settings-grid">${modelProviders.map(provider => modelFields(provider, catalog, settings)).join('')}</div>
      <footer class="model-settings-actions">
        <div class="model-settings-summary">
          <p>${icon('clock')}保存后将在下一阶段启动或手动重试时立即生效。</p>
          <p class="model-settings-saved" role="status" data-model-saved${saved ? '' : ' hidden'}>${icon('check')}已保存模型设置。</p>
          <p class="model-settings-dirty" role="status" data-model-dirty hidden>有未保存的更改，请点击右侧按钮保存</p>
        </div>
        <button class="studio-button primary-glow" type="submit">${icon('check')}保存设置</button>
      </footer>
    </form>
  </div>`;
  return workspace('模型设置', content, { current: 'models', context: '模型设置', badges });
}
