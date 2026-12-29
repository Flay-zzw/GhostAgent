import { articleStages, completedArticleSteps, isWorking } from './editorial.ts';
import type { Candidate, EditorialDay } from './editorial.ts';
import type { Edition, SourceLink } from './store.ts';

const htmlEntities: Record<string, string> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
};
export const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => htmlEntities[char]);

const icons = {
  home: '<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/>',
  radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><path d="M12 12l6.5-6.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  edit: '<path d="M12 20H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9m1 3 2 2m-8 6 1-4 7-7a1.4 1.4 0 0 1 2 0l1 1a1.4 1.4 0 0 1 0 2l-7 7-4 1Z"/>',
  library: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H9v16H5.5A1.5 1.5 0 0 1 4 18.5v-13ZM10 4h4v16h-4V4Zm5.2 1.2 3.8-1 2.8 14.3-3.8 1-2.8-14.3Z"/>',
  rss: '<path d="M4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16"/><circle cx="5.5" cy="18.5" r="1.5" fill="currentColor"/>',
  arrow: '<path d="M5 12h14m-5.5-5.5L19 12l-5.5 5.5"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  back: '<path d="M19 12H5m5.5 5.5L5 12l5.5-5.5"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5m10 0a7 7 0 0 0-12-5l-3 3m1 2a7 7 0 0 0 12 5l3-3"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.2"/><path d="M8 3v4m8-4v4M3.5 10.5h17"/>',
  check: '<path d="m5 12.5 4.2 4.2L19 7"/>',
  spark: '<path d="M12 2.5 14.4 9.6 21.5 12l-7.1 2.4L12 21.5l-2.4-7.1L2.5 12l7.1-2.4L12 2.5Z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
  gauge: '<path d="M4.5 19a9 9 0 1 1 15 0H4.5Z"/><path d="m12 15 4-5M6.5 13h1m4-5v1m5 4h1"/><circle cx="12" cy="15" r=".7" fill="currentColor"/>',
  alert: '<path d="M10.3 4.8 3.4 17a1.6 1.6 0 0 0 1.4 2.4h14.4a1.6 1.6 0 0 0 1.4-2.4L13.7 4.8a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4.3m0 2.8v.1"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2m0 15v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2.5 12h2m15 0h2M4.9 19.1l1.4-1.4m11.4-11.4 1.4-1.4"/>',
  moon: '<path d="M20.4 14.6A8.5 8.5 0 0 1 9.4 3.6a8.5 8.5 0 1 0 11 11Z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  external: '<path d="M14 5h5v5m0-5-8.5 8.5M18 14v4a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18V7.5A1.5 1.5 0 0 1 5.5 6H10"/>',
  flame: '<path d="M12.3 2.8c.5 3.2-1.8 4.9-2.8 6.4-1.2 1.8-.9 3.6.2 4.7-.1-1.1.4-2.1 1.4-2.7.2 1.8 1.4 2.8 2.6 2.8 1.5 0 2.5-1.2 2.5-2.8 0-1.9-1.1-3.5-2-4.6 3.1 1.4 5.3 4.6 5.3 8.1a7.5 7.5 0 1 1-15 0c0-4.3 3.1-7.7 7.8-11.9Z"/>',
  newspaper: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H16a1.5 1.5 0 0 1 1.5 1.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5.5Z"/><path d="M17.5 8H19a1.5 1.5 0 0 1 1.5 1.5V18a2 2 0 0 1-2 2h-3M7.5 8h6.5M7.5 12h6.5M7.5 16h4"/>',
  wand: '<path d="m15 4 5 5L8.5 20.5 3.5 15.5 15 4Zm-3 3 5 5M6 3v2m0 4v2M3 6h2m4 0h2"/>'
};

type IconName = keyof typeof icons;

export function icon(name: IconName) {
  return `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
}

export const states = { queued: '排队中', running: '处理中', failed: '处理失败', unverified: '待核实', review: '待审核', final: '已定稿' };
export const articlePath = (id: number) => `/studio/articles/${id}`;

export type WorkspaceBadges = { review?: number | ''; final?: number | '' };
type WorkspaceOptions = {
  revision?: number; demo?: boolean; current: string; poll?: boolean; collecting?: boolean;
  context?: string; headerAction?: string; module?: string; badges?: WorkspaceBadges;
};

export function workspace(title: string, content: string, { revision = 0, demo = false, current, poll = false, collecting = false, context = '', headerAction = '', module = '', badges = {} }: WorkspaceOptions) {
  const nav = (path: string, name: string, glyph: IconName, key?: string, badge?: number | '') => `<a class="rail-link" href="${path}"${current === key && key ? ' aria-current="page"' : ''}>
    <span class="rail-icon">${icon(glyph)}</span><span class="rail-label">${name}</span>${badge ? `<span class="rail-badge">${badge}</span>` : ''}</a>`;
  return `<!doctype html><html lang="zh-CN"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="#f1f5f7"><title>${escape(title)} · GhostAgent</title>
    <script src="/theme.js"></script>
    <link rel="stylesheet" href="/style.css">${poll ? '<script src="/status.js" defer></script>' : ''}
    <script src="/ui.js" defer></script>
    ${module ? `<script type="module" src="${module}"></script>` : ''}</head>
    <body class="workspace" data-page="${escape(current)}" data-collecting="${collecting}" data-workflow="${poll}" data-revision="${revision}">
      <a class="skip-link" href="#main">跳到主要内容</a>
      <div class="rail-backdrop" data-rail-close aria-hidden="true"></div>
      <aside class="rail" id="sidebar" aria-label="主侧边栏">
        <div class="rail-head">
          <a class="brand" href="/" aria-label="GhostAgent 工作台">
            <span class="brand-mark">${icon('radar')}</span>
            <span class="brand-text"><strong>GhostAgent</strong><small>AI 新闻编辑工作区</small></span>
          </a>
          <button class="icon-button rail-close-btn" type="button" data-rail-close aria-label="关闭导航">${icon('close')}</button>
        </div>
        <nav aria-label="页面导航">
          <div class="rail-group">
            <span class="rail-group-label">内容</span>
            ${nav('/', '工作台', 'home', 'home')}
            ${nav('/#hot', '热点与日报', 'flame')}
            ${nav('/studio', '编辑台', 'edit', 'studio', badges.review || '')}
            ${nav('/library', '文章库', 'library', 'library', badges.final || '')}
          </div>
          <div class="rail-group">
            <span class="rail-group-label">系统</span>
            ${nav('/usage', '额度监控', 'gauge', 'usage')}
            ${nav('/#sources', 'RSS 信源', 'rss')}
          </div>
        </nav>
        <div class="rail-bottom">
          <span class="machine-mark">${icon(demo ? 'layers' : 'check')}</span>
          <span class="rail-bottom-copy">
            <strong><i class="live-dot${demo ? ' demo' : ''}" aria-hidden="true"></i>${demo ? '演示工作区' : '本地工作区'}</strong>
            <small>${demo ? '示例数据' : '数据存储在本机'}</small>
          </span>
        </div>
      </aside>
      <div class="workspace-main">
        <header class="workspace-bar"><div class="workspace-bar-inner">
          <div class="bar-left">
            <button class="icon-button rail-toggle-btn" type="button" data-rail-toggle aria-controls="sidebar" aria-expanded="false" aria-label="打开导航">${icon('menu')}</button>
            <span class="breadcrumb"><span>GhostAgent</span>${icon('chevron')}<strong>${escape(context || title)}</strong></span>
            ${demo ? '<span class="mode-pill">演示模式</span>' : ''}
          </div>
          <div class="header-actions">
            <button class="icon-button theme-toggle" type="button" data-theme-toggle aria-label="切换深色主题" title="切换深色主题" aria-pressed="false">
              <span class="theme-icon-sun">${icon('sun')}</span>
              <span class="theme-icon-moon">${icon('moon')}</span>
            </button>
            ${headerAction}
          </div>
        </div></header>
        <main class="workspace-content" id="main">${content}</main>
      </div>
    </body></html>`;
}

export function csrf(token: string) {
  return `<input type="hidden" name="token" value="${escape(token)}">`;
}

export function action(path: string, token: string, label: string, { fields = '', style = '', disabled = false } = {}) {
  return `<form action="${path}" method="post">${csrf(token)}${fields}<button class="studio-button ${style}" type="submit"${disabled ? ' disabled' : ''}>${label}</button></form>`;
}

export function sourceLink({ url, name }: SourceLink) {
  const parsed = URL.parse(url);
  return parsed && ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password
    ? `<a href="${escape(parsed.href)}" target="_blank" rel="noopener noreferrer">${escape(name)}</a>`
    : escape(name);
}

export function candidateRows(candidates: Candidate[], edition: Edition, daily: EditorialDay, token: string, { compact = false } = {}) {
  const articles = new Map(daily.articles.map(article => [article.event_id, article]));
  const events = new Map(edition.items.map(event => [event.id, event]));
  return `<ol class="candidate-list${compact ? ' candidate-compact' : ''}">${candidates.map(candidate => {
    const article = articles.get(candidate.eventId);
    const event = events.get(candidate.eventId);
    if (!event) return '';
    const sources = `${event.sourceCount} 家信源`;
    const button = article
      ? `<a class="studio-button secondary" href="${articlePath(article.id)}">${article.state === 'review' ? '审核稿件' : isWorking(article) ? '查看制作进度' : '查看稿件'}${icon('chevron')}</a>`
      : action(`/studio/days/${edition.day}/pick`, token, `制作图文${icon('arrow')}`, {
        fields: `<input type="hidden" name="event" value="${candidate.eventId}">`, style: 'soft'
      });
    return `<li class="candidate-row">
      <div class="candidate-copy">
        <div class="candidate-meta">
          <span class="publisher-pill">${escape(event.name)}</span>
          <span class="source-pill">${sources}</span>
          ${article ? `<span class="tag tag-${article.state}">${states[article.state]}</span>` : ''}
        </div>
        <h3>${escape(candidate.title)}</h3>
        <p>${escape(candidate.summary)}</p>
        ${compact ? '' : `<p class="selection-reason"><strong>入选理由</strong><span>${escape(candidate.reason)}</span></p>
          <details class="source-details"><summary>原始报道 (${event.sources.length})</summary><div class="coverage">${event.sources.map(sourceLink).join('')}</div></details>`}
      </div>
      <div class="candidate-action">${button}${article && isWorking(article) ? `<div class="candidate-progress">
        <progress value="${completedArticleSteps(article)}" max="${articleStages.length}" aria-label="图文制作进度"></progress>
        <span>${completedArticleSteps(article)}/${articleStages.length} 步</span></div>` : ''}</div>
    </li>`;
  }).join('')}</ol>`;
}
