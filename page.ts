import { latestEdition } from './store.ts';
import { renderQuotaOverview } from './quota-page.ts';
import { action, candidateRows, escape, icon, sourceLink, workspace } from './ui.ts';
import type { EditorialCounts, EditorialDay } from './editorial.ts';
import type { QuotaSnapshot } from './quota.ts';
import type { Edition, NewsEvent, SourceStatus } from './store.ts';

type HomePage = {
  hot: NewsEvent[]; edition: Edition | null; editions: string[]; status: SourceStatus[];
  running: boolean; demo: boolean; now: number; revision: number; todayEdition: Edition | null;
  daily: EditorialDay | null; editorialCounts: EditorialCounts; token: string; quota: QuotaSnapshot;
};

const timeZone = 'Asia/Shanghai';
const dateFormat = new Intl.DateTimeFormat('zh-CN', { timeZone, year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
const timeFormat = new Intl.DateTimeFormat('zh-CN', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dateAndTime = new Intl.DateTimeFormat('zh-CN', { timeZone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const link = (url: string, name: string) => sourceLink({ url, name });

function eventRow(event: NewsEvent, index: number) {
  const sources = event.sources.map(source => link(source.url, source.name)).join('');
  const rank = index + 1;
  const podium = rank <= 3 ? ` rank-top-${rank}` : '';
  return `<li class="event" data-hot-item data-search="${escape(`${event.title} ${event.name} ${event.summary ?? ''}`).toLowerCase()}">
    <span class="rank${podium}" aria-hidden="true">${String(rank).padStart(2, '0')}</span>
    <div class="event-content">
      <div class="event-meta">
        <span class="publisher-pill">${escape(event.name)}</span>
        <time datetime="${new Date(event.latest).toISOString()}">${dateAndTime.format(event.latest)}</time>
      </div>
      <h3>${link(event.url, event.title)}</h3>
      ${event.summary ? `<p>${escape(event.summary)}</p>` : ''}
      <details class="source-details"><summary>报道来源 (${event.sources.length})</summary><div class="coverage">${sources}</div></details>
    </div>
    <div class="source-count" aria-label="${event.sourceCount} 家独立来源"><strong>${event.sourceCount}</strong><span>信源</span></div>
  </li>`;
}

function dailyPanel(edition: Edition | null, editions: string[], now: number) {
  const day = edition?.day ?? latestEdition(now).day;
  const date = new Date(`${day}T00:00:00Z`);
  return `<aside class="daily" id="daily" aria-labelledby="daily-title">
    <div class="daily-head">
      <div class="daily-head-top">
        <span class="daily-label">${icon('newspaper')}每日 08:00 · 北京时间</span>
        <span class="daily-issue">No. ${day.slice(5)}</span>
      </div>
      <h2 id="daily-title">AI 日报</h2>
      <time datetime="${day}">${dateFormat.format(date)}</time>
    </div>
    ${edition ? `<ol class="daily-list">${edition.items.map(event => `<li><span>${escape(event.name)}</span>${link(event.url, event.title)}</li>`).join('')}</ol>`
      : '<p class="daily-empty">暂无可出刊的报道。采集到上一刊期的内容后，这里会生成首份日报。</p>'}
    ${editions.length > 1 ? `<form class="archive" action="/#daily" method="get"><label for="edition">往期日报</label>
      <select id="edition" name="edition">${editions.map(d => `<option${d === day ? ' selected' : ''}>${d}</option>`).join('')}</select>
      <button class="studio-button secondary compact" type="submit">查看</button></form>` : ''}
  </aside>`;
}

function metrics(status: SourceStatus[], healthy: number, daily: EditorialDay | null, editorialCounts: EditorialCounts) {
  const reviewCount = daily?.articles.filter(article => article.state === 'review').length ?? 0;
  const cards = [
    { name: 'RSS 信源', value: status.length, icon: 'rss', tone: 'blue', hint: `${healthy} / ${status.length} 个最近采集成功`, href: '/#sources' },
    { name: '今日候选', value: daily?.candidates?.length ?? '—', icon: 'radar', tone: 'violet', hint: daily?.state === 'ready' ? 'Antigravity 已完成筛选' : '等待本期选题', href: '/studio' },
    { name: '今日待审核', value: reviewCount, icon: 'edit', tone: 'amber', hint: reviewCount ? '点击进入修改正文与封面' : '暂无待审核图文', href: '/studio?state=review' },
    { name: '文章库定稿', value: editorialCounts.final ?? 0, icon: 'library', tone: 'mint', hint: '本地持久化图文归档', href: '/library' }
  ] as const;
  return `<div class="metrics" aria-label="工作台统计">${cards.map(card => `<a class="metric metric-${card.tone}" href="${card.href}">
    <span class="metric-top"><span class="metric-icon ${card.tone}">${icon(card.icon)}</span><span class="metric-arrow">${icon('chevron')}</span></span>
    <span class="metric-label">${card.name}</span><strong>${card.value}</strong><span class="metric-hint">${card.hint}</span>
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
  return `<section class="panel dashboard-candidates" aria-labelledby="candidate-heading"><div class="panel-header">
    <div><h2 id="candidate-heading">今日选题</h2><p>从 AI 日报候选中一键挑选并制作站内图文</p></div>
    <a class="text-action" href="/studio">全部选题${icon('chevron')}</a>
  </div>${items}</section>`;
}

function productionPanel(collection: string, running: boolean, daily: EditorialDay | null, editorialCounts: EditorialCounts) {
  const inProgress = (editorialCounts.running ?? 0) + (editorialCounts.queued ?? 0);
  const review = editorialCounts.review ?? 0;
  const finalCount = editorialCounts.final ?? 0;
  const pipeline = [
    ['rss', 'RSS 采集', collection, 'blue', running ? 'active' : 'done'],
    ['spark', 'Antigravity 筛选与写稿', daily?.state === 'ready' ? '候选已生成 · 点选后开始写稿' : daily?.state === 'failed' ? '筛选失败 · 可在编辑台重试' : '等待本期候选', 'violet', daily?.state === 'failed' ? 'error' : daily?.state === 'ready' ? 'done' : 'idle'],
    ['wand', 'Codex 排版与封面', inProgress ? `制作队列中有 ${inProgress} 篇稿件` : '等待已核实的稿件', 'amber', inProgress ? 'active' : 'idle'],
    ['check', '审核与定稿', review ? `${review} 篇等待审核` : finalCount ? `累计已入库 ${finalCount} 篇定稿` : '定稿后进入文章库', 'mint', review ? 'active' : finalCount ? 'done' : 'idle']
  ] as const;
  return `<aside class="panel production-panel" aria-labelledby="production-heading"><div class="panel-header">
    <div><h2 id="production-heading">制作流程</h2><p>全链路自动采集、写稿与视觉排版</p></div>
  </div><ol class="pipeline">${pipeline.map(([glyph, name, hint, tone, stageState]) => `<li class="pipeline-${stageState}">
    <span class="metric-icon ${tone}">${icon(glyph)}</span><div><strong>${name}</strong><p>${hint}</p></div>
  </li>`).join('')}</ol></aside>`;
}

export function renderPage({ hot, edition, editions, status, running, demo, now, revision, todayEdition, daily, editorialCounts, token, quota }: HomePage) {
  const checked = status.map(source => source.checked_at ?? 0);
  const last = Math.max(0, ...checked);
  const healthy = status.filter(source => source.checked_at && !source.error).length;
  const failures = status.filter(source => source.error);
  const collection = running ? '正在采集' : last ? `采集于 ${timeFormat.format(last)}` : '等待采集';
  const healthPct = status.length ? Math.round((healthy / status.length) * 100) : 0;
  const content = `
    <section class="workspace-heading"><div><h1>内容工作台</h1><p>追踪全球 AI 产业热点，一键查源、写稿、配图与审核归档。</p></div>
      <span class="date-chip">${icon('calendar')}<time datetime="${new Date(now).toISOString()}">${dateFormat.format(now)}</time></span></section>
    <section class="hero" aria-labelledby="hero-title">
      <div class="hero-content">
        <div class="hero-status"><span class="hero-pulse${running ? ' is-running' : ''}"></span>${demo ? '本地演示模式' : running ? '正在采集 RSS 信源' : 'RSS 自动采集运行中'}</div>
        <h2 id="hero-title">每日 AI 选题中心</h2>
        <p>北京时间每日 08:00 自动出刊，Antigravity 筛选高价值热点，Codex 智能排版与封面生成。</p>
        <div class="hero-actions">
          <a class="studio-button hero-primary" href="/studio">进入编辑台${icon('arrow')}</a>
          <a class="hero-link" href="#daily">浏览今日日报${icon('chevron')}</a>
        </div>
        <div class="hero-telemetry" aria-label="实时采集概要">
          <span><strong>${hot.length}</strong> 条近 48h 热点</span>
          <span><strong>${healthy}/${status.length}</strong> 信源在线</span>
          <span>${collection}</span>
        </div>
      </div>
    </section>
    ${metrics(status, healthy, daily, editorialCounts)}
    ${renderQuotaOverview(quota, { demo, now })}
    <div class="dashboard-grid">${editorialPanel(todayEdition, daily, token)}${productionPanel(collection, running, daily, editorialCounts)}</div>
    <div class="layout">
      <section id="hot" class="hot" aria-labelledby="hot-title">
        <div class="section-head">
          <div><h2 id="hot-title">实时热点榜</h2><p>按近 48 小时独立发布方覆盖度排序 · ${collection}</p></div>
          ${hot.length ? `<label class="search-field" aria-label="筛选热点">${icon('search')}<input type="search" placeholder="筛选热点标题或来源…" data-hot-filter></label>` : `<span>${collection}</span>`}
        </div>
        ${hot.length ? `<ol class="events" data-hot-list>${hot.map(eventRow).join('')}</ol><p class="hot-empty-filter" data-hot-empty hidden>没有匹配的热点，试试其他关键词。</p>` : `<div class="empty"><strong>${running ? '正在读取 RSS' : '最近 48 小时暂无热点'}</strong><p>${running ? '采集结束后页面会自动刷新。' : '可在下方查看各信源的最近采集状态。'}</p></div>`}
      </section>
      ${dailyPanel(edition, editions, now)}
    </div>
    <section class="sources" id="sources" aria-labelledby="sources-title">
      <div class="section-head">
        <div><h2 id="sources-title">采集信源状态</h2><p>${healthy} / ${status.length} 个信源最近采集成功${failures.length ? ` · ${failures.length} 个异常，下轮自动重试` : ' · 全部运行正常'}</p></div>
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
  const headerAction = action('/collect', token, `${icon('refresh')}${running ? '正在采集' : '立即采集'}`, { style: 'secondary', disabled: running });
  return workspace('工作台', content, {
    demo, revision, current: 'home', poll: true, collecting: busy, headerAction,
    module: demo ? '' : '/usage.js',
    badges: { review: editorialCounts.review || '', final: editorialCounts.final || '' }
  });
}
