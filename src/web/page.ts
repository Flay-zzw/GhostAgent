import { latestEdition } from '../news/store.ts';
import { renderQuotaOverview } from './quota-page.ts';
import { action, candidateRows, escape, icon, sourceLink, workspace } from './ui.ts';
import type { EditorialCounts, EditorialDay } from '../editorial/editorial.ts';
import type { QuotaSnapshot } from '../agents/quota.ts';
import type { Edition, NewsEvent, SourceStatus } from '../news/store.ts';

type HomePage = {
  hot: NewsEvent[]; edition: Edition | null; editions: string[]; status: SourceStatus[];
  running: boolean; now: number; revision: number; todayEdition: Edition | null;
  daily: EditorialDay | null; editorialCounts: EditorialCounts; token: string; quota: QuotaSnapshot;
};

const timeZone = 'Asia/Shanghai';
const dateFormat = new Intl.DateTimeFormat('zh-CN', { timeZone, month: 'long', day: 'numeric', weekday: 'long' });
const timeFormat = new Intl.DateTimeFormat('zh-CN', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dateAndTime = new Intl.DateTimeFormat('zh-CN', { timeZone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const link = (url: string, name: string) => sourceLink({ url, name });

function mastheadArt() {
  return `<svg class="masthead-art" aria-hidden="true" viewBox="0 0 420 260" fill="none">
    <g class="masthead-grid" stroke="currentColor" stroke-width="0.75">
      <line x1="40" y1="20" x2="40" y2="240"/>
      <line x1="120" y1="20" x2="120" y2="240"/>
      <line x1="200" y1="20" x2="200" y2="240"/>
      <line x1="280" y1="20" x2="280" y2="240"/>
      <line x1="360" y1="20" x2="360" y2="240"/>
      <line x1="20" y1="60" x2="400" y2="60"/>
      <line x1="20" y1="130" x2="400" y2="130"/>
      <line x1="20" y1="200" x2="400" y2="200"/>
    </g>
    <g class="masthead-orbits" stroke="currentColor">
      <circle cx="290" cy="128" r="108" stroke-width="1" stroke-dasharray="3 5"/>
      <circle cx="290" cy="128" r="76" stroke-width="1.15"/>
      <circle cx="290" cy="128" r="44" stroke-width="1.25"/>
      <ellipse cx="290" cy="128" rx="124" ry="42" transform="rotate(-22 290 128)" stroke-width="1"/>
      <line x1="290" y1="128" x2="362" y2="68" stroke-width="1.4" stroke-linecap="round"/>
    </g>
    <g class="masthead-nodes" fill="currentColor">
      <circle cx="290" cy="128" r="4.5"/>
      <circle cx="362" cy="68" r="3.2"/>
      <circle cx="216" cy="144" r="2.6" opacity="0.65"/>
      <circle cx="324" cy="196" r="2.4" opacity="0.5"/>
    </g>
  </svg>`;
}

function dailySchematic() {
  return `<svg class="panel-schematic" aria-hidden="true" viewBox="0 0 180 110" fill="none">
    <path d="M88 18h76M88 44h76M88 70h76" stroke="currentColor" stroke-width="0.8" opacity="0.32"/>
    <rect x="108" y="14" width="52" height="66" rx="8" stroke="currentColor" stroke-width="1.1" opacity="0.52"/>
    <path d="M118 30h32M118 42h24M118 54h28" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" opacity="0.45"/>
    <circle cx="148" cy="66" r="3" fill="currentColor" opacity="0.75"/>
  </svg>`;
}

function eventRow(event: NewsEvent, index: number) {
  const sources = event.sources.map(source => link(source.url, source.name)).join('');
  const rank = index + 1;
  const bars = Math.min(4, Math.max(1, event.sourceCount));
  const heatBars = Array.from({ length: 4 }, (_, i) =>
    `<i class="heat-bar${i < bars ? ' is-lit' : ''}" aria-hidden="true"></i>`
  ).join('');
  return `<li class="event${rank <= 3 ? ' event-leading' : ''}" data-hot-item data-search="${escape([event.title, event.name, event.summary, ...event.sources.map(source => source.name)].join(' ').toLowerCase())}">
    <span class="rank${rank <= 3 ? ' rank-leading' : ''}" aria-label="第 ${rank} 名">${String(rank).padStart(2, '0')}</span>
    <div class="event-content">
      <div class="event-meta">
        <span class="publisher-pill">${escape(event.name)}</span>
        <time datetime="${new Date(event.latest).toISOString()}">${dateAndTime.format(event.latest)}</time>
      </div>
      <h3>${link(event.url, event.title)}</h3>
      ${event.summary ? `<p>${escape(event.summary)}</p>` : ''}
      <details class="source-details"><summary>报道来源 (${event.sources.length})</summary><div class="coverage">${sources}</div></details>
    </div>
    <div class="source-count${event.sourceCount >= 3 ? ' source-count-hot' : ''}" aria-label="${event.sourceCount} 家独立来源">
      <strong>${event.sourceCount}</strong>
      <span>信源</span>
      <span class="source-heat" aria-hidden="true">${heatBars}</span>
    </div>
  </li>`;
}

function dailyPanel(edition: Edition | null, editions: string[], now: number) {
  const day = edition?.day ?? latestEdition(now).day;
  const date = new Date(`${day}T00:00:00Z`);
  const row = (event: NewsEvent, index: number) => `<li>
    <span class="daily-index">${String(index + 1).padStart(2, '0')}</span>
    <span class="daily-item-link">${link(event.url, event.title)}</span>
  </li>`;
  const lead = edition?.items.slice(0, 3) ?? [];
  const rest = edition?.items.slice(3) ?? [];
  return `<aside class="daily" id="daily" aria-labelledby="daily-title">
    <div class="daily-head">
      ${dailySchematic()}
      <div class="daily-head-copy">
        <span class="panel-stage-label">08:00 定时出刊</span>
        <div class="daily-title-row">
          <span class="daily-icon">${icon('newspaper')}</span>
          <h2 id="daily-title">AI 日报</h2>
        </div>
        <time datetime="${day}">${dateFormat.format(date)}</time>
      </div>
      <span class="daily-issue-chip">${day}</span>
    </div>
    ${lead.length ? `<ol class="daily-list">${lead.map((item, i) => row(item, i)).join('')}</ol>
      ${rest.length ? `<details class="daily-more"><summary>展开其余 ${rest.length} 条精选</summary><ol class="daily-list">${rest.map((item, i) => row(item, i + lead.length)).join('')}</ol></details>` : ''}`
      : '<p class="daily-empty">本期暂无报道。采集到刊期内的内容后会自动出刊。</p>'}
    <div class="daily-bottom">
      ${editions.length > 1 ? `<form class="archive" action="/#daily" method="get"><label for="edition">往期</label>
        <select id="edition" name="edition">${editions.map(d => `<option${d === day ? ' selected' : ''}>${d}</option>`).join('')}</select>
        <button class="studio-button secondary compact" type="submit">查看</button></form>` : ''}
      <p class="daily-footer">${icon('clock')}每日 08:00 出刊 · 北京时间</p>
    </div>
  </aside>`;
}

function mastheadStats(hotCount: number, sourceCount: number, healthy: number, daily: EditorialDay | null, editorialCounts: EditorialCounts) {
  const reviewCount = daily?.articles.filter(article => article.state === 'review').length ?? 0;
  const cards = [
    { name: '近 48 小时热点', value: hotCount, note: '实时聚合', tone: 'accent', href: '/#hot' },
    { name: '在线信源', value: `${healthy}/${sourceCount}`, note: healthy === sourceCount && sourceCount ? '全线畅通' : '自动巡检', tone: 'jade', href: '/#sources' },
    { name: '今日待审核', value: reviewCount, note: reviewCount ? '等待审校' : '队列清空', tone: 'amber', href: '/studio?state=review' },
    { name: '已归档定稿', value: editorialCounts.final ?? 0, note: '文章库', tone: 'iris', href: '/library' }
  ] as const;
  return `<div class="masthead-stats" aria-label="工作台核心指标">${cards.map(card => `<a class="stat-cell stat-${card.tone}" href="${card.href}">
    <span class="stat-top"><span class="stat-label"><i class="stat-pip" aria-hidden="true"></i>${card.name}</span><span class="stat-note">${card.note}</span></span>
    <span class="stat-value-row"><strong>${card.value}</strong><span class="stat-arrow">${icon('chevron')}</span></span>
  </a>`).join('')}</div>`;
}

function editorialPanel(todayEdition: Edition | null, daily: EditorialDay | null, token: string) {
  const candidates = daily?.candidates ?? [];
  let items;
  if (todayEdition && daily && candidates.length) {
    items = candidateRows(candidates.slice(0, 3), todayEdition, daily, token, { compact: true });
  } else {
    const message = daily?.state === 'failed' ? '候选筛选需要重试'
      : daily?.state === 'ready' ? '本期没有入选的热点'
        : todayEdition ? '候选清单正在准备' : '本期日报尚未生成';
    const hint = daily?.state === 'failed' ? '进入编辑台查看原因并重试。'
      : daily?.state === 'ready' ? '可在热点榜查看原始报道。'
        : todayEdition ? 'Antigravity 会从本期日报中整理候选。' : '采集到刊期内的报道后会自动出刊。';
    items = `<div class="dashboard-empty"><span class="metric-icon violet">${icon('radar')}</span><div><strong>${message}</strong><p>${hint}</p></div></div>`;
  }
  return `<section class="panel panel-accent-iris dashboard-candidates" aria-labelledby="candidate-heading"><div class="panel-header">
    <div><span class="panel-stage-label tone-iris">Antigravity 策展</span><h2 id="candidate-heading">今日选题</h2>${candidates.length ? `<p>${candidates.length} 条精选候选</p>` : ''}</div>
    <a class="text-action" href="/studio">进入编辑台${icon('chevron')}</a>
  </div>${items}</section>`;
}

function productionPanel(collection: string, running: boolean, daily: EditorialDay | null, editorialCounts: EditorialCounts) {
  const inProgress = (editorialCounts.running ?? 0) + (editorialCounts.queued ?? 0);
  const review = editorialCounts.review ?? 0;
  const finalCount = editorialCounts.final ?? 0;
  const pipeline = [
    ['01', 'rss', 'RSS 采集', collection, 'blue', running ? 'active' : 'done', running ? '采集中' : '已同步'],
    ['02', 'spark', 'Antigravity 筛选与写稿', daily?.state === 'ready' ? '候选已生成 · 点选后开始写稿' : daily?.state === 'failed' ? '筛选失败 · 可在编辑台重试' : '等待本期候选', 'violet', daily?.state === 'failed' ? 'error' : daily?.state === 'ready' ? 'done' : 'idle', daily?.state === 'failed' ? '异常' : daily?.state === 'ready' ? '就绪' : '待命'],
    ['03', 'wand', 'Codex 排版与封面', inProgress ? `制作队列中有 ${inProgress} 篇稿件` : '等待已核实的稿件', 'amber', inProgress ? 'active' : 'idle', inProgress ? '进行中' : '待命'],
    ['04', 'check', '审核与定稿', review ? `${review} 篇等待审核` : finalCount ? `累计已入库 ${finalCount} 篇定稿` : '定稿后进入文章库', 'mint', review ? 'active' : finalCount ? 'done' : 'idle', review ? '待审核' : finalCount ? '已入库' : '待命']
  ] as const;
  return `<section class="panel panel-accent-jade production-panel" aria-labelledby="production-heading"><div class="panel-header">
    <div><span class="panel-stage-label tone-jade">自动化编排</span><h2 id="production-heading">制作流程</h2><p>从信源抓取到成稿入库</p></div>
  </div><ol class="pipeline">${pipeline.map(([step, glyph, name, hint, tone, stageState, badge]) => `<li class="pipeline-item pipeline-${stageState}">
    <span class="pipeline-node ${tone}" aria-hidden="true">${icon(glyph)}</span>
    <div class="pipeline-copy">
      <div class="pipeline-title-row"><strong><span class="pipeline-step-no">${step}</span>${name}</strong><span class="pipeline-badge">${badge}</span></div>
      <p>${hint}</p>
    </div>
  </li>`).join('')}</ol></section>`;
}

export function renderPage({ hot, edition, editions, status, running, now, revision, todayEdition, daily, editorialCounts, token, quota }: HomePage) {
  const checked = status.map(source => source.checked_at ?? 0);
  const last = Math.max(0, ...checked);
  const healthy = status.filter(source => source.checked_at && !source.error).length;
  const failures = status.filter(source => source.error);
  const collection = running ? '正在采集' : last ? `采集于 ${timeFormat.format(last)}` : '等待采集';
  const healthPct = status.length ? Math.round((healthy / status.length) * 100) : 0;
  const content = `
    <div class="lead-grid">
      <section class="masthead" aria-labelledby="hero-title">
        ${mastheadArt()}
        <div class="masthead-body">
          <div class="masthead-meta">
            <span class="masthead-date">${icon('calendar')}<time datetime="${new Date(now).toISOString()}">${dateFormat.format(now)}</time></span>
            <span class="masthead-pulse${running ? ' is-running' : ''}"><i class="pulse-dot" aria-hidden="true"></i>${collection}</span>
          </div>
          <h1 id="hero-title">AI 热点工作台</h1>
          <p class="masthead-lead">追踪近 48 小时的 AI 行业动态，聚合多源报道并挑选值得深挖的图文选题。</p>
          <div class="masthead-actions">
            <a class="studio-button primary-glow" href="/studio">进入编辑台${icon('arrow')}</a>
            <a class="studio-button secondary" href="#hot">浏览实时热点${icon('chevron')}</a>
          </div>
        </div>
        ${mastheadStats(hot.length, status.length, healthy, daily, editorialCounts)}
      </section>
      ${dailyPanel(edition, editions, now)}
    </div>

    <div class="layout">
      <section id="hot" class="panel panel-accent-cobalt hot" aria-labelledby="hot-title">
        <div class="section-head">
          <div>
            <span class="panel-stage-label">48 小时聚合监测</span>
            <div class="section-title-row">
              <h2 id="hot-title">实时热点榜</h2>
              ${hot.length ? `<span class="count-pill" data-hot-badge>${hot.length} 条</span>` : ''}
            </div>
            <p>按独立信源覆盖度排序 · ${collection}</p>
          </div>
          ${hot.length ? `<label class="search-field">${icon('search')}<input type="search" aria-label="筛选热点" placeholder="搜索标题或信源" data-hot-filter><button class="search-clear" type="button" data-hot-clear aria-label="清空搜索" hidden>${icon('close')}</button></label>` : ''}
        </div>
        ${hot.length ? `<span class="visually-hidden" aria-live="polite" data-hot-count>${hot.length} 条热点</span><ol class="events" data-hot-list>${hot.map(eventRow).join('')}</ol><p class="hot-empty-filter" data-hot-empty hidden>没有匹配的热点，试试其他关键词。</p>` : `<div class="empty"><strong>${running ? '正在读取 RSS' : '最近 48 小时暂无热点'}</strong><p>${running ? '采集结束后页面会自动刷新。' : '可在下方查看各信源的最近采集状态。'}</p></div>`}
      </section>
      <div class="dashboard-stack">${editorialPanel(todayEdition, daily, token)}${productionPanel(collection, running, daily, editorialCounts)}</div>
    </div>

    ${renderQuotaOverview(quota, { now })}

    <section class="panel panel-accent-jade sources" id="sources" aria-labelledby="sources-title">
      <div class="section-head">
        <div>
          <span class="panel-stage-label tone-jade">信号采集通道</span>
          <h2 id="sources-title">采集信源状态</h2>
          <p>${healthy} / ${status.length} 个信源最近采集成功${failures.length ? ` · ${failures.length} 个异常，下轮自动重试` : ' · 全部运行正常'}</p>
        </div>
        <div class="sources-health" aria-label="信源健康率 ${healthPct}%">
          <span class="sources-health-pct">${healthPct}% 在线</span>
          <meter min="0" max="${Math.max(status.length, 1)}" value="${healthy}" aria-label="信源在线比例"></meter>
        </div>
      </div>
      <ul>${status.map(source => {
        const state = source.error ? 'failed' : source.checked_at ? 'ok' : 'pending';
        const stateLabel = source.error ? '失败' : source.checked_at ? '正常' : '待采集';
        return `<li class="source-item source-${state}"${source.error ? ` title="${escape(source.error)}"` : ''}>
          <span class="source-name"><i class="status-dot ${state}" aria-hidden="true"></i>${link(source.feed_url, source.name)}</span>
          <span class="source-badge ${state}">${stateLabel}</span>
        </li>`;
      }).join('')}</ul>
    </section>
  `;
  const busy = running || daily?.state === 'queued' || daily?.state === 'running' || !!(editorialCounts.running || editorialCounts.queued);
  const headerAction = action('/collect', token, `${icon('refresh')}<span>${running ? '正在采集' : '立即采集'}</span>`, { style: 'secondary', disabled: running });
  return workspace('工作台', content, {
    revision, current: 'home', poll: true, collecting: busy, headerAction, module: '/usage.js',
    badges: { review: editorialCounts.review || '', final: editorialCounts.final || '' }
  });
}
