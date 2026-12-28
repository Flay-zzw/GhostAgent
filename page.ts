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
const dateFormat = new Intl.DateTimeFormat('zh-CN', { timeZone, month: 'long', day: 'numeric', weekday: 'long' });
const timeFormat = new Intl.DateTimeFormat('zh-CN', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dateAndTime = new Intl.DateTimeFormat('zh-CN', { timeZone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const link = (url: string, name: string) => sourceLink({ url, name });

function eventRow(event: NewsEvent, index: number) {
  const sources = event.sources.map(source => link(source.url, source.name)).join('');
  const rank = index + 1;
  return `<li class="event" data-hot-item data-search="${escape([event.title, event.name, event.summary, ...event.sources.map(source => source.name)].join(' ').toLowerCase())}">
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
    <div class="source-count" aria-label="${event.sourceCount} 家独立来源"><strong>${event.sourceCount}</strong><span>信源</span></div>
  </li>`;
}

function dailyPanel(edition: Edition | null, editions: string[], now: number) {
  const day = edition?.day ?? latestEdition(now).day;
  const date = new Date(`${day}T00:00:00Z`);
  const row = (event: NewsEvent) => `<li>${link(event.url, event.title)}</li>`;
  const lead = edition?.items.slice(0, 2) ?? [];
  const rest = edition?.items.slice(2) ?? [];
  return `<aside class="daily" id="daily" aria-labelledby="daily-title">
    <div class="daily-head">
      <span class="daily-icon">${icon('newspaper')}</span>
      <div><h2 id="daily-title">AI 日报</h2><time datetime="${day}">${dateFormat.format(date)}</time></div>
    </div>
    ${lead.length ? `<ol class="daily-list">${lead.map(row).join('')}</ol>
      ${rest.length ? `<details class="daily-more"><summary>查看更多（${rest.length} 条）</summary><ol class="daily-list">${rest.map(row).join('')}</ol></details>` : ''}`
      : '<p class="daily-empty">本期暂无报道。采集到刊期内的内容后会自动出刊。</p>'}
    ${editions.length > 1 ? `<form class="archive" action="/#daily" method="get"><label for="edition">往期日报</label>
      <select id="edition" name="edition">${editions.map(d => `<option${d === day ? ' selected' : ''}>${d}</option>`).join('')}</select>
      <button class="studio-button secondary compact" type="submit">查看</button></form>` : ''}
    <p class="daily-footer">${icon('clock')}每日 08:00 出刊 · 北京时间</p>
  </aside>`;
}

function metrics(hotCount: number, sourceCount: number, healthy: number, daily: EditorialDay | null, editorialCounts: EditorialCounts) {
  const reviewCount = daily?.articles.filter(article => article.state === 'review').length ?? 0;
  const cards = [
    { name: '近 48 小时热点', value: hotCount, icon: 'flame', tone: 'mint', href: '/#hot' },
    { name: '采集成功的信源', value: `${healthy}/${sourceCount}`, icon: 'rss', tone: 'blue', href: '/#sources' },
    { name: '今日待审核', value: reviewCount, icon: 'edit', tone: 'amber', href: '/studio?state=review' },
    { name: '已归档定稿', value: editorialCounts.final ?? 0, icon: 'library', tone: 'violet', href: '/library' }
  ] as const;
  return `<div class="metrics" aria-label="工作台统计">${cards.map(card => `<a class="metric metric-${card.tone}" href="${card.href}">
    <span class="metric-icon ${card.tone}">${icon(card.icon)}</span><span><span class="metric-label">${card.name}</span><strong>${card.value}</strong></span>
    <span class="metric-arrow">${icon('chevron')}</span>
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
    <div><h2 id="candidate-heading">今日选题</h2>${candidates.length ? `<p>${candidates.length} 条候选</p>` : ''}</div>
    <a class="text-action" href="/studio">编辑台${icon('chevron')}</a>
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
  return `<section class="panel production-panel" aria-labelledby="production-heading"><div class="panel-header">
    <h2 id="production-heading">制作进度</h2>
  </div><ol class="pipeline">${pipeline.map(([glyph, name, hint, tone, stageState]) => `<li class="pipeline-${stageState}">
    <span class="metric-icon ${tone}">${icon(glyph)}</span><div><strong>${name}</strong><p>${hint}</p></div>
  </li>`).join('')}</ol></section>`;
}

export function renderPage({ hot, edition, editions, status, running, demo, now, revision, todayEdition, daily, editorialCounts, token, quota }: HomePage) {
  const checked = status.map(source => source.checked_at ?? 0);
  const last = Math.max(0, ...checked);
  const healthy = status.filter(source => source.checked_at && !source.error).length;
  const failures = status.filter(source => source.error);
  const collection = running ? '正在采集' : last ? `采集于 ${timeFormat.format(last)}` : '等待采集';
  const healthPct = status.length ? Math.round((healthy / status.length) * 100) : 0;
  const content = `
    <div class="lead-grid">
      <section class="hero" aria-labelledby="hero-title">
        <div class="hero-content">
          <div class="hero-date">${icon('calendar')}<time datetime="${new Date(now).toISOString()}">${dateFormat.format(now)}</time></div>
          <h1 id="hero-title">AI 热点工作台</h1>
          <p>追踪近 48 小时的 AI 动态，挑选值得深挖的新闻。</p>
          <div class="hero-actions">
            <a class="studio-button hero-primary" href="/studio">进入编辑台${icon('arrow')}</a>
            <a class="hero-link" href="#hot">浏览热点${icon('chevron')}</a>
          </div>
        </div>
      </section>
      ${dailyPanel(edition, editions, now)}
    </div>
    ${metrics(hot.length, status.length, healthy, daily, editorialCounts)}
    <div class="layout">
      <section id="hot" class="panel hot" aria-labelledby="hot-title">
        <div class="section-head">
          <div><h2 id="hot-title">实时热点榜</h2><p>按独立信源数排序 · ${collection}</p></div>
          ${hot.length ? `<label class="search-field">${icon('search')}<input type="search" aria-label="筛选热点" placeholder="搜索标题或信源" data-hot-filter></label>` : ''}
        </div>
        ${hot.length ? `<span class="visually-hidden" aria-live="polite" data-hot-count>${hot.length} 条热点</span><ol class="events" data-hot-list>${hot.map(eventRow).join('')}</ol><p class="hot-empty-filter" data-hot-empty hidden>没有匹配的热点，试试其他关键词。</p>` : `<div class="empty"><strong>${running ? '正在读取 RSS' : '最近 48 小时暂无热点'}</strong><p>${running ? '采集结束后页面会自动刷新。' : '可在下方查看各信源的最近采集状态。'}</p></div>`}
      </section>
      <div class="dashboard-stack">${editorialPanel(todayEdition, daily, token)}${productionPanel(collection, running, daily, editorialCounts)}</div>
    </div>
    ${renderQuotaOverview(quota, { demo, now })}
    <section class="panel sources" id="sources" aria-labelledby="sources-title">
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
