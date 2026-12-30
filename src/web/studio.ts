import { isWorking } from '../editorial/editorial.ts';
import { articleStageNames, renderArticleProgress } from './article-progress.ts';
import { maxSupplementalSources, publicSourceUrl } from '../editorial/article-sources.ts';
import { renderCover, themes } from '../editorial/cover.ts';
import { latestEdition } from '../news/store.ts';
import { action, articlePath, candidateRows, csrf, escape as e, icon, sourceLink, states, workspace } from './ui.ts';
import { draftLimits, requiredText } from '../editorial/workflow.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ArticleAttempt, Candidate, EditorialArticle, EditorialDay, Evidence, LibraryArticle, VerifiedDraft } from '../editorial/editorial.ts';
import type { Edition, NewsEvent, Store } from '../news/store.ts';
import type { WorkspaceBadges } from './ui.ts';
import type { startWorkflow } from '../editorial/workflow.ts';

const dayPath = (day: string) => `/studio?day=${day}`;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const filters = { all: '全部', available: '待制作', working: '制作中', review: '待审核', attention: '需处理', final: '已定稿' };
type StudioFilter = keyof typeof filters;
type StudioPageOptions = { revision: number; badges?: WorkspaceBadges };
type StudioOptions = StudioPageOptions & { token: string };
export type SendResponse = (request: IncomingMessage, response: ServerResponse, status: number, type: string, body: string | Uint8Array) => void;
type StudioContext = StudioOptions & { store: Store; workflow: ReturnType<typeof startWorkflow>; send: SendResponse; onChange: () => void };

function page(title: string, content: string, { revision, pending = false, current = 'studio', badges = {} }: StudioPageOptions & { pending?: boolean; current?: string }) {
  return workspace(title, content, { revision, current, poll: pending, collecting: pending, context: current === 'library' ? '文章库' : '编辑台', badges });
}

function studioHeroSchematic() {
  return `<svg class="hero-schematic" aria-hidden="true" viewBox="0 0 280 150" fill="none">
    <path d="M90 24h164M90 58h164M90 92h164M90 126h164" stroke="currentColor" stroke-width="0.8" opacity="0.3"/>
    <path d="M120 14v122M176 14v122M232 14v122" stroke="currentColor" stroke-width="0.8" opacity="0.3"/>
    <rect x="128" y="30" width="96" height="84" rx="12" stroke="currentColor" stroke-width="1.2" opacity="0.6"/>
    <path d="M144 54h64M144 72h48M144 90h56" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity="0.5"/>
    <circle cx="208" cy="90" r="4" fill="currentColor" opacity="0.85"/>
  </svg>`;
}

function libraryHeroSchematic() {
  return `<svg class="hero-schematic" aria-hidden="true" viewBox="0 0 280 150" fill="none">
    <rect x="116" y="22" width="60" height="84" rx="9" stroke="currentColor" stroke-width="1.15" opacity="0.55"/>
    <rect x="148" y="34" width="60" height="84" rx="9" stroke="currentColor" stroke-width="1.15" opacity="0.45"/>
    <rect x="180" y="46" width="60" height="84" rx="9" stroke="currentColor" stroke-width="1.15" stroke-dasharray="3 3" opacity="0.55"/>
    <circle cx="146" cy="54" r="3.5" fill="currentColor" opacity="0.8"/>
    <path d="M132 74h28M132 86h20" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" opacity="0.55"/>
  </svg>`;
}

function studioHome(day: string, edition: Edition | null, daily: EditorialDay | null, dates: string[], filter: StudioFilter, options: StudioOptions & { today: string }) {
  const choices = [...new Set([day, ...dates])].sort().reverse();
  const articles = new Map(daily?.articles.map(article => [article.event_id, article]));
  const groups: Record<StudioFilter, Candidate[]> = { all: [], available: [], working: [], review: [], attention: [], final: [] };
  if (daily?.state === 'ready' && edition) {
    for (const candidate of daily.candidates ?? []) {
      const article = articles.get(candidate.eventId);
      const group = !article ? 'available' : article.state === 'review' || article.state === 'final' ? article.state
        : isWorking(article) ? 'working' : 'attention';
      groups.all.push(candidate);
      groups[group].push(candidate);
    }
  }
  let content = `<div class="studio-notice empty-area"><span class="metric-icon violet">${icon('radar')}</span>
    <div><strong>本期日报尚无候选</strong><p>采集到刊期内的报道后会自动筛选。</p><a class="text-action" href="/#hot">查看热点榜${icon('chevron')}</a></div></div>`;
  if (daily?.state === 'failed') {
    content = `<div class="studio-notice trouble"><strong>候选筛选失败</strong><p>${e(daily.error)}</p>
      ${action(`/studio/days/${day}/retry`, options.token, `${icon('refresh')}重试筛选`)}</div>`;
  } else if (isWorking(daily)) {
    content = `<div class="studio-notice empty-area is-working" role="status"><span class="metric-icon violet">${icon('spark')}</span>
      <div><strong>Antigravity 正在整理本期候选</strong><p>完成后页面会自动更新，请稍候。</p></div></div>`;
  } else if (daily?.state === 'ready' && edition) {
    const tabs = `<div class="filter-bar"><nav class="filter-tabs" aria-label="选题状态">${Object.entries(filters).map(([key, label]) =>
      `<a href="${dayPath(day)}&amp;state=${key}"${filter === key ? ' aria-current="page"' : ''}>${label}<span>${groups[key as StudioFilter].length}</span></a>`).join('')}</nav></div>`;
    const candidates = groups[filter];
    content = `<section class="panel panel-accent-iris studio-panel" aria-label="本期候选">${tabs}${candidates.length
      ? candidateRows(candidates, edition, daily, options.token)
      : `<div class="dashboard-empty"><span class="metric-icon violet">${icon('radar')}</span><div><strong>${filter === 'all' ? '这期暂无适合制作的候选' : '当前状态下暂无选题'}</strong><p>可以切换上方状态标签或查看其他刊期。</p></div></div>`}</section>`;
  }
  if (edition && daily?.state !== 'ready') {
    content += `<details class="raw-edition"><summary>查看这期原始日报 (${edition.items.length})</summary>
      <ol>${edition.items.map(event => `<li>${sourceLink({ url: event.url, name: event.title })}</li>`).join('')}</ol></details>`;
  }
  const title = `<header class="page-hero studio-hero">
    ${studioHeroSchematic()}
    <div class="page-hero-copy">
      <span class="hero-stage-pill pill-iris">${icon('edit')}选题编排与审校中心</span>
      <h1>编辑台</h1>
      <p>从日报中挑选值得深挖的报道，驱动双引擎查源核实、图文排版并定稿入库。</p>
      <div class="hero-telemetry-pills" aria-label="本期选题概览">
        <span class="telemetry-chip"><b>${groups.all.length}</b><small>本期候选</small></span>
        <span class="telemetry-chip chip-amber"><b>${groups.review.length}</b><small>待审核</small></span>
        <span class="telemetry-chip chip-jade"><b>${groups.final.length}</b><small>已定稿</small></span>
      </div>
    </div>
    <div class="page-hero-actions">
      <form action="/studio" method="get" class="edition-picker"><label for="studio-day">${icon('calendar')}日报刊期</label>
      <select id="studio-day" name="day">${choices.map(date => `<option${date === day ? ' selected' : ''}>${date}</option>`).join('')}</select>
      <button class="studio-button secondary compact" type="submit">切换</button></form>
    </div>
  </header>`;
  const pending = !daily && !edition ? day === options.today : isWorking(daily) || daily?.articles.some(isWorking);
  return page('编辑台', title + content, { ...options, pending });
}

function evidence(sources: Evidence[]) {
  return `<section class="evidence"><h2>报道来源与依据</h2><ol>${sources.map(source => `<li><span class="evidence-link">${sourceLink(source)}</span>
    ${source.evidence ? `<p>${e(source.evidence)}</p>` : ''}</li>`).join('')}</ol></section>`;
}

function preview(article: EditorialArticle, draft: VerifiedDraft) {
  const { layout } = article;
  return `<article class="story-preview">
    ${article.has_cover ? `<div class="story-cover-frame"><img class="story-cover" src="${articlePath(article.id)}/cover.png?v=${article.revision}" alt="${e(draft.title)}的封面" width="1200" height="630"></div>` : ''}
    <div class="story-content">
      ${layout?.category ? `<div class="story-kicker"><span class="tag">${e(layout.category)}</span><time datetime="${article.day}">${article.day}</time></div>` : ''}
      <p class="story-lead" data-preview-field="lead">${e(draft.lead)}</p>
      ${draft.sections.map((section, index) =>
      `<section${layout?.highlightSection === index ? ' class="story-card"' : ''}>
      <h2 data-preview-field="heading-${index}">${e(section.heading)}</h2><div data-preview-field="body-${index}">${section.body.split(/\r?\n\s*\r?\n/).map(p => `<p>${e(p)}</p>`).join('')}</div></section>`).join('')}
    ${evidence(draft.sources)}</div></article>`;
}

function reviewForm(article: EditorialArticle, draft: VerifiedDraft, token: string) {
  const field = (key: string, label: string, value: string, max: number, rows?: number) => `<label class="form-field"><span class="field-head"><span>${label}</span><small class="char-count" data-char-for="${key}">${String(value ?? '').length} / ${max}</small></span>${rows
    ? `<textarea name="${key}" rows="${rows}" maxlength="${max}" data-char-limit="${max}" required>${e(value)}</textarea>`
    : `<input name="${key}" value="${e(value)}" maxlength="${max}" data-char-limit="${max}" required>`}</label>`;
  return `<form class="review-form" action="${articlePath(article.id)}/review" method="post">
    ${csrf(token)}<input type="hidden" name="version" value="${article.revision}">
    <div class="review-form-head">
      <span class="panel-stage-label">交互审校台</span>
      <h2>编辑与审校</h2>
      <p>实时同步至左侧成稿预览，保存后将同步重绘封面标题。</p>
    </div>
    ${field('title', '文章标题', draft.title, draftLimits.title)}
    ${field('lead', '核心导语', draft.lead, draftLimits.lead, 3)}
    ${draft.sections.map((section, i) => `<fieldset><legend>0${i + 1} · 第 ${i + 1} 节${article.layout?.highlightSection === i ? ' · 重点信息卡' : ''}</legend>
      ${field(`heading-${i}`, '小标题', section.heading, draftLimits.heading)}
      ${field(`body-${i}`, '正文段落', section.body, draftLimits.body, 5)}</fieldset>`).join('')}
    <div class="review-actions">
      <button class="studio-button secondary" name="action" value="save">${icon('edit')}保存修改</button>
      <button class="studio-button soft" name="action" value="cover">${icon('wand')}换个封面配色</button>
      <button class="studio-button primary-glow" name="action" value="finalize">${icon('check')}定稿入库</button>
    </div></form>`;
}

function articlePage(article: EditorialArticle, attempts: ArticleAttempt[], event: NewsEvent, urls: string[], options: StudioOptions) {
  const title = article.draft?.title || event.title;
  const archived = article.state === 'final';
  const back = archived ? '/library' : dayPath(article.day);
  const heading = `<header class="page-hero article-hero">
    <div class="page-hero-copy">
      <a class="back-link" href="${back}">${icon('back')}${archived ? '返回文章库' : '返回本期候选'}</a>
      <h1 data-preview-field="title">${e(title)}</h1>
      <div class="article-meta">
        <time class="meta-pill" datetime="${article.day}">${icon('calendar')}${article.day}</time>
        <span class="tag tag-${article.state}" data-article-state>${states[article.state]}</span>
        ${article.layout?.category ? `<span class="tag">${e(article.layout.category)}</span>` : ''}
      </div>
    </div>
  </header>`;
  let content;
  if (article.state === 'review' && article.draft?.verdict === 'verified') {
    content = `<div class="review-grid"><div class="review-preview-col"><h2 class="preview-label">${icon('newspaper')}成稿实时预览</h2>${preview(article, article.draft)}</div><div class="review-editor-col">${reviewForm(article, article.draft, options.token)}</div></div>`;
  } else if (archived && article.draft?.verdict === 'verified') {
    content = `<div class="archived-reading">${preview(article, article.draft)}</div>`;
  } else {
    const description = article.draft?.verdict === 'unverified' && article.state === 'unverified' ? article.draft.reason : article.error;
    const retry = article.stage === 'write' ? `<form class="source-retry" action="${articlePath(article.id)}/retry" method="post">
      ${csrf(options.token)}<label class="form-field"><span>补充公开来源</span>
      <textarea name="sources" rows="2" maxlength="6150" aria-describedby="source-retry-help">${e(urls.join('\n'))}</textarea></label>
      <p id="source-retry-help">可填写官网、技术报告或可直接阅读的报道，每行一条，最多 ${maxSupplementalSources} 条。</p>
      <button class="studio-button primary-glow" type="submit">${icon('refresh')}重试查源写稿</button></form>`
      : action(`${articlePath(article.id)}/retry`, options.token, `${icon('refresh')}重试当前阶段`, { style: 'primary-glow' });
    content = isWorking(article) ? '' : `<div class="studio-notice trouble" role="status"><strong>${articleStageNames[article.stage]} · ${states[article.state]}</strong>
      ${description ? `<p>${e(description)}</p>` : ''}${retry}</div>`;
    if (article.draft?.verdict === 'verified') content += preview(article, article.draft);
    else content += evidence(article.draft?.sources ?? event.sources);
  }
  return page(title, heading + renderArticleProgress(article, attempts) + content,
    { ...options, pending: isWorking(article), current: archived ? 'library' : 'studio' });
}

function libraryPage(articles: LibraryArticle[], options: StudioPageOptions) {
  const heading = `<header class="page-hero library-hero">
    ${libraryHeroSchematic()}
    <div class="page-hero-copy">
      <span class="hero-stage-pill pill-jade">${icon('library')}已定稿图文归档</span>
      <h1>文章库</h1>
      <p>浏览所有已核实定稿的图文作品、定制封面与完整原始信源依据。</p>
    </div>
    <div class="page-hero-actions">
      <span class="date-chip">${icon('library')}共 ${articles.length} 篇定稿</span>
      <a class="studio-button secondary" href="/studio">${icon('edit')}前往编辑台</a>
    </div>
  </header>`;
  const list = articles.length ? `<ul class="library-grid">${articles.map(article => `<li><a class="library-card" href="${articlePath(article.id)}">
    <div class="library-cover"><img src="${articlePath(article.id)}/cover.png" alt="" loading="lazy" width="1200" height="630"></div>
    <div class="library-card-body">
      <p class="candidate-meta"><span class="tag tag-final">${e(article.category || '已定稿')}</span><time datetime="${article.day}">${article.day}</time></p>
      <h2>${e(article.title)}</h2>
    </div>
    <div class="library-card-foot">
      <span class="text-action">阅读全文${icon('arrow')}</span>
      <span class="library-issue-tag">定稿归档</span>
    </div></a></li>`).join('')}</ul>`
    : `<div class="studio-notice empty-area"><span class="metric-icon mint">${icon('library')}</span><div><strong>暂无定稿文章</strong>
      <p>在编辑台完成图文审核并定稿后，作品将自动归档到这里。</p><a class="text-action" href="/studio">前往编辑台${icon('arrow')}</a></div></div>`;
  return page('文章库', heading + list, { ...options, current: 'library' });
}

export async function readForm(request: IncomingMessage) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') return null;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 256 * 1024) return null;
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

export async function handleStudio(request: IncomingMessage, response: ServerResponse, url: URL, { store, workflow, send, onChange, ...options }: StudioContext) {
  const { pathname } = url;
  const editorial = store.editorial;
  const html = (body: string) => send(request, response, 200, 'text/html; charset=utf-8', body);
  const error = (status: number, message: string) => send(request, response, status, 'text/plain; charset=utf-8', message);
  const redirect = (path: string) => {
    response.setHeader('Location', path);
    return send(request, response, 303, 'text/plain; charset=utf-8', '已提交');
  };
  const articleRoute = pathname.match(/^\/studio\/articles\/(\d+)(?:\/(cover\.png|progress\.json|retry|review))?$/);
  const dayAction = pathname.match(/^\/studio\/days\/(\d{4}-\d{2}-\d{2})\/(pick|retry)$/);
  const id = Number(articleRoute?.[1]);
  const article = Number.isSafeInteger(id) ? editorial.article(id) : null;
  const articleAction = articleRoute?.[2];

  if (request.method === 'GET' || request.method === 'HEAD') {
    if (article && articleAction === 'progress.json') {
      return send(request, response, 200, 'application/json; charset=utf-8', JSON.stringify({
        working: isWorking(article), draftReady: article.draft?.verdict === 'verified', state: article.state, label: states[article.state],
        html: renderArticleProgress(article, editorial.attempts(id))
      }));
    }
    const counts = editorial.counts();
    const badges: WorkspaceBadges = { review: counts.review || '', final: counts.final || '' };
    if (pathname === '/studio') {
      const today = latestEdition(Date.now()).day;
      const requested = url.searchParams.get('day');
      const day = requested && dayPattern.test(requested) && store.edition(requested) ? requested : today;
      const requestedFilter = url.searchParams.get('state');
      const filter = requestedFilter && Object.hasOwn(filters, requestedFilter) ? requestedFilter as StudioFilter : 'all';
      return html(studioHome(day, store.edition(day), editorial.day(day), store.editions(), filter, { ...options, today, badges }));
    }
    if (pathname === '/library') return html(libraryPage(editorial.library(), { ...options, badges }));
    if (article && articleAction === 'cover.png' && article.has_cover) {
      const cover = editorial.cover(id);
      if (cover) return send(request, response, 200, 'image/png', cover);
    }
    if (article && !articleAction) {
      const event = store.edition(article.day)?.items.find(item => item.id === article.event_id);
      if (event) return html(articlePage(article, editorial.attempts(id), event, editorial.sourceInputs(id), { ...options, badges }));
    }
    return error(404, '页面不存在');
  }

  if (request.method !== 'POST') return error(405, '此操作仅支持 POST');
  if (!dayAction && !(article && (articleAction === 'retry' || articleAction === 'review'))) return error(404, '操作不存在');
  const form = await readForm(request);
  if (!form) return error(400, '表单格式无效');
  if (form.get('token') !== options.token) return error(403, '表单已失效，请刷新页面。');

  if (dayAction) {
    const [, day, intent] = dayAction;
    if (intent === 'retry') {
      if (!editorial.retryDay(day)) return error(409, '当前刊期无法重试。');
      onChange();
      workflow.wake();
      return redirect(dayPath(day));
    }
    const picked = editorial.pick(day, Number(form.get('event')));
    if (!picked) return error(409, '该选题不在本期候选清单。');
    onChange();
    workflow.wake();
    return redirect(articlePath(picked));
  }

  if (!article) return error(404, '操作不存在');
  if (articleAction === 'retry') {
    let urls: string[] | undefined;
    if (article.stage === 'write' && form.has('sources')) {
      const lines = (form.get('sources') ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      const parsed = lines.map(line => publicSourceUrl(line));
      if (parsed.length > maxSupplementalSources || parsed.some(url => !url)) {
        return error(422, `请填写最多 ${maxSupplementalSources} 条有效的公开网页链接，每行一条。`);
      }
      urls = [...new Set(parsed.map(url => url!.href))];
    }
    if (!editorial.retryArticle(id, urls)) return error(409, '当前阶段无法重试。');
    onChange();
    workflow.wake();
    return redirect(articlePath(id));
  }
  const intent = form.get('action');
  if (!intent || !['save', 'cover', 'finalize'].includes(intent)) return error(400, '操作无效');
  if (article.state !== 'review' || article.draft?.verdict !== 'verified' || !article.layout || form.get('version') !== String(article.revision)) {
    return error(409, '稿件已有更新，请刷新后再提交。');
  }
  const draft = { ...article.draft };
  try {
    draft.title = requiredText(form.get('title'), draftLimits.title, '标题');
    draft.lead = requiredText(form.get('lead'), draftLimits.lead, '导语');
    draft.sections = draft.sections.map((_, i) => ({
      heading: requiredText(form.get(`heading-${i}`), draftLimits.heading, '小标题'),
      body: requiredText(form.get(`body-${i}`), draftLimits.body, '正文')
    }));
  } catch (invalid) {
    return error(422, invalid instanceof Error ? invalid.message : String(invalid));
  }
  const layout = { ...article.layout };
  if (intent === 'cover') layout.theme = themes[(themes.indexOf(layout.theme) + 1) % themes.length];
  const cover = intent === 'cover' || draft.title !== article.draft.title ? renderCover({ title: draft.title, day: article.day, layout }) : null;
  if (!editorial.save(id, article.revision, draft, layout, cover, intent === 'finalize' ? Date.now() : null)) {
    return error(409, '稿件已有更新，请刷新后再提交。');
  }
  onChange();
  return redirect(articlePath(id));
}
