import { articleStages, completedArticleSteps, isWorking } from '../editorial/editorial.ts';
import type { Candidate, EditorialDay } from '../editorial/editorial.ts';
import type { Edition, SourceLink } from '../news/store.ts';

const htmlEntities: Record<string, string> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
};
export const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => htmlEntities[char]);

const icons = {
  home: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.8"/>',
  radar: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.2"/><path d="M12 12l5.8-5.8"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>',
  edit: '<path d="M12 20H5.5A2 2 0 0 1 3.5 18V6a2 2 0 0 1 2-2H14m1 3 2 2m-8 6 1-4 7-7a1.4 1.4 0 0 1 2 0l1 1a1.4 1.4 0 0 1 0 2l-7 7-4 1Z"/>',
  library: '<path d="M4.5 5.5A1.5 1.5 0 0 1 6 4h3.5v16H6a1.5 1.5 0 0 1-1.5-1.5v-13ZM9.5 4h4.5v16H9.5V4Zm5.6 1.2 3.7-1 2.7 14.3-3.7 1-2.7-14.3Z"/>',
  rss: '<path d="M4.5 11a8.5 8.5 0 0 1 8.5 8.5M4.5 4.5a15 15 0 0 1 15 15"/><circle cx="5.8" cy="18.2" r="1.4" fill="currentColor"/>',
  chat: '<path d="M20.5 11.5a8 8 0 0 1-8.4 7.5H9l-4.5 2 1.2-4a7.1 7.1 0 0 1-2.2-5.5 8.5 8.5 0 0 1 17 0Z"/><path d="M8.5 11.5h.1m3.4 0h.1m3.4 0h.1" stroke-width="2.1"/>',
  arrow: '<path d="M5 12h14m-5.5-5.5L19 12l-5.5 5.5"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  back: '<path d="M19 12H5m5.5 5.5L5 12l5.5-5.5"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5m10 0a7 7 0 0 0-12-5l-3 3m1 2a7 7 0 0 0 12 5l3-3"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.4"/><path d="M8 3v4m8-4v4M3.5 10.5h17"/>',
  check: '<path d="m5 12.5 4.2 4.2L19 7"/>',
  spark: '<path d="M12 2.5 14.4 9.6 21.5 12l-7.1 2.4L12 21.5l-2.4-7.1L2.5 12l7.1-2.4L12 2.5Z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  gauge: '<path d="M4.5 18.5a8.5 8.5 0 1 1 15 0H4.5Z"/><path d="m12 15 3.8-4.8M6.8 13h1m4.2-4.8v1m4.2 3.8h1"/><circle cx="12" cy="15" r=".8" fill="currentColor"/>',
  alert: '<path d="M10.3 4.8 3.4 17a1.6 1.6 0 0 0 1.4 2.4h14.4a1.6 1.6 0 0 0 1.4-2.4L13.7 4.8a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4.2m0 2.8v.1"/>',
  layers: '<path d="m12 3.5 8.5 4.8-8.5 4.7-8.5-4.7L12 3.5Zm-8.5 8.7L12 17l8.5-4.8m-17 4L12 21l8.5-4.8"/>',
  sun: '<circle cx="12" cy="12" r="3.8"/><path d="M12 2.8v2m0 14.4v2M5.5 5.5l1.4 1.4m10.2 10.2 1.4 1.4M2.8 12h2m14.4 0h2M5.5 18.5l1.4-1.4m10.2-10.2 1.4-1.4"/>',
  moon: '<path d="M20.2 14.4A8.2 8.2 0 0 1 9.6 3.8a8.2 8.2 0 1 0 10.6 10.6Z"/>',
  monitor: '<rect x="3.5" y="4.5" width="17" height="11.5" rx="2"/><path d="M9 19.5h6M12 16v3.5"/>',
  search: '<circle cx="11" cy="11" r="6.8"/><path d="m19.5 19.5-3.6-3.6"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  close: '<path d="M6.5 6.5 17.5 17.5M17.5 6.5l-11 11"/>',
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
  revision?: number; current: string; poll?: boolean; collecting?: boolean;
  context?: string; headerAction?: string; module?: string; badges?: WorkspaceBadges;
};

function themeSwitcher(idPrefix = 'bar') {
  const options = [
    ['light', '浅色', 'sun', '切换至浅色主题'],
    ['system', '自动', 'monitor', '跟随系统明暗主题'],
    ['dark', '深色', 'moon', '切换至深色主题']
  ] as const;
  return `<div class="theme-switcher" role="group" aria-label="界面明暗主题" data-theme-group="${idPrefix}">${options.map(([mode, label, glyph, hint]) =>
    `<button class="theme-option" type="button" data-theme-choice="${mode}" aria-pressed="false" title="${hint}">${icon(glyph)}<span class="theme-option-label">${label}</span></button>`
  ).join('')}</div>`;
}

export function workspace(title: string, content: string, { revision = 0, current, poll = false, collecting = false, context = '', headerAction = '', module = '', badges = {} }: WorkspaceOptions) {
  const sideLink = (path: string, name: string, glyph: IconName, key?: string, badge?: number | '') =>
    `<a class="sidebar-link" href="${path}"${key && current === key ? ' aria-current="page"' : ''}>
      <span class="sidebar-icon">${icon(glyph)}</span>
      <span class="sidebar-label">${name}</span>
      ${badge ? `<span class="nav-badge">${badge}</span>` : ''}
    </a>`;

  return `<!doctype html><html lang="zh-CN"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="#f5f6fa"><title>${escape(title)} · GhostAgent</title>
    <script src="/theme.js"></script>
    <link rel="stylesheet" href="/style.css">${poll ? '<script src="/status.js" defer></script>' : ''}
    <script src="/ui.js" defer></script>
    ${module ? `<script type="module" src="${module}"></script>` : ''}</head>
    <body class="workspace" data-page="${escape(current)}" data-collecting="${collecting}" data-workflow="${poll}" data-revision="${revision}">
      <a class="skip-link" href="#main">跳到主要内容</a>
      <div class="drawer-backdrop" data-nav-close aria-hidden="true"></div>

      <aside class="sidebar" id="sidebar" aria-label="主导航侧边栏">
        <div class="sidebar-head">
          <a class="brand" href="/" aria-label="GhostAgent 工作台">
            <span class="brand-mark" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="8.2" stroke="currentColor" stroke-width="1.6" opacity="0.38"/>
                <circle cx="12" cy="12" r="4.6" stroke="currentColor" stroke-width="1.8"/>
                <circle cx="12" cy="12" r="1.6" fill="currentColor"/>
                <path d="M12 12L17.8 6.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
              </svg>
            </span>
            <span class="brand-wordmark">
              <strong>GhostAgent</strong>
              <small>AI 编辑工作台</small>
            </span>
          </a>
          <button class="icon-button sidebar-close-btn" type="button" data-nav-close aria-label="关闭导航栏">${icon('close')}</button>
        </div>

        <nav class="sidebar-nav" aria-label="页面导航">
          <div class="sidebar-group">
            <span class="sidebar-group-label">内容工作区</span>
            ${sideLink('/', '工作台', 'home', 'home')}
            ${sideLink('/#hot', '热点与日报', 'flame')}
            ${sideLink('/studio', '编辑台', 'edit', 'studio', badges.review || '')}
            ${sideLink('/library', '文章库', 'library', 'library', badges.final || '')}
          </div>
          <div class="sidebar-group">
            <span class="sidebar-group-label">系统与额度</span>
            ${sideLink('/usage', '额度监控', 'gauge', 'usage')}
            ${sideLink('/usage/models', '模型设置', 'spark', 'models')}
            ${sideLink('/qq', 'QQ 机器人', 'chat', 'qq')}
            ${sideLink('/#sources', 'RSS 信源', 'rss')}
          </div>
        </nav>

        <div class="sidebar-foot">
          <div class="sidebar-theme-mobile">
            <span class="sidebar-theme-label">主题外观</span>
            ${themeSwitcher('sidebar')}
          </div>
          <div class="sidebar-status">
            <span class="sidebar-status-mark">${icon('check')}</span>
            <span class="sidebar-status-copy">
              <strong><i class="live-dot" aria-hidden="true"></i>本地工作区</strong>
              <small>数据保存在本机 SQLite</small>
            </span>
          </div>
        </div>
      </aside>

      <div class="workspace-main">
        <header class="topbar">
          <div class="topbar-inner">
            <div class="topbar-left">
              <button class="icon-button nav-toggle-btn" type="button" data-nav-toggle aria-controls="sidebar" aria-expanded="false" aria-label="打开导航菜单">${icon('menu')}</button>
              <span class="breadcrumb">
                <a class="breadcrumb-root" href="/">GhostAgent</a>
                ${icon('chevron')}
                <strong>${escape(context || title)}</strong>
              </span>
            </div>
            <div class="topbar-actions">
              ${themeSwitcher('bar')}
              ${headerAction}
            </div>
          </div>
        </header>

        <main class="workspace-content" id="main">${content}</main>

        <footer class="workspace-footer">
          <div class="workspace-footer-inner">
            <div class="footer-status">
              <i class="live-dot" aria-hidden="true"></i>
              <span>GhostAgent 本地工作区</span>
              <span class="footer-sep" aria-hidden="true">/</span>
              <span class="footer-note">数据保存在本机 SQLite</span>
            </div>
            <nav class="footer-links" aria-label="页脚快捷链接">
              <a href="/#hot">实时热点</a>
              <a href="/#sources">信源状态</a>
              <a href="/usage/models">模型设置</a>
            </nav>
          </div>
        </footer>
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
    return `<li class="candidate-row"${article ? ` data-candidate-state="${article.state}"` : ''}>
      <div class="candidate-copy">
        <div class="candidate-meta">
          <span class="publisher-pill">${escape(event.name)}</span>
          <span class="source-pill">${sources}</span>
          ${article ? `<span class="tag tag-${article.state}">${states[article.state]}</span>` : ''}
        </div>
        <h3>${escape(candidate.title)}</h3>
        <p>${escape(candidate.summary)}</p>
        ${compact ? '' : `<p class="selection-reason"><strong>${icon('spark')}入选理由</strong><span>${escape(candidate.reason)}</span></p>
          <details class="source-details"><summary>原始报道 (${event.sources.length})</summary><div class="coverage">${event.sources.map(sourceLink).join('')}</div></details>`}
      </div>
      <div class="candidate-action">${button}${article && isWorking(article) ? `<div class="candidate-progress">
        <progress value="${completedArticleSteps(article)}" max="${articleStages.length}" aria-label="图文制作进度"></progress>
        <span>${completedArticleSteps(article)}/${articleStages.length} 步</span></div>` : ''}</div>
    </li>`;
  }).join('')}</ol>`;
}
