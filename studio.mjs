import { isWorking } from './editorial.mjs';
import { renderCover, themes } from './cover.mjs';
import { latestEdition } from './store.mjs';
import { action, articlePath, candidateRows, csrf, escape as e, icon, sourceLink, states, workspace } from './ui.mjs';
import { draftLimits, requiredText } from './workflow.mjs';

const titles = { write: 'Antigravity 查源写稿', layout: 'Codex 制作图文' };
const dayPath = day => `/studio?day=${day}`;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const filters = { all: '全部', available: '待制作', working: '制作中', review: '待审核', attention: '需处理', final: '已定稿' };

function page(title, content, { revision, pending = false, demo, current = 'studio', badges = {} }) {
  return workspace(title, content, { revision, demo, current, poll: pending, collecting: pending, context: current === 'library' ? '文章库' : '编辑台', badges });
}

function studioHome(day, edition, daily, dates, filter, options) {
  const choices = [...new Set([day, ...dates])].sort().reverse();
  const articles = new Map(daily?.articles.map(article => [article.event_id, article]));
  let content = `<div class="studio-notice empty-area"><span class="metric-icon violet">${icon('radar')}</span>
    <div><strong>本期日报尚无候选</strong><p>采集到刊期内的报道后会自动筛选。</p><a class="text-action" href="/#hot">查看热点榜${icon('chevron')}</a></div></div>`;
  if (daily?.state === 'failed') {
    content = `<div class="studio-notice trouble"><strong>候选筛选失败</strong><p>${e(daily.error)}</p>
      ${action(`/studio/days/${day}/retry`, options.token, `${icon('refresh')}重试筛选`)}</div>`;
  } else if (isWorking(daily)) {
    content = `<div class="studio-notice empty-area is-working" role="status"><span class="metric-icon violet">${icon('spark')}</span>
      <div><strong>Antigravity 正在整理本期候选</strong><p>完成后页面会自动更新，请稍候。</p></div></div>`;
  } else if (daily?.state === 'ready') {
    const groups = new Map(Object.keys(filters).map(key => [key, []]));
    for (const candidate of daily.candidates) {
      const article = articles.get(candidate.eventId);
      const group = !article ? 'available' : isWorking(article) ? 'working'
        : ['failed', 'unverified'].includes(article.state) ? 'attention' : article.state;
      groups.get('all').push(candidate);
      groups.get(group).push(candidate);
    }
    const tabs = `<nav class="filter-tabs" aria-label="选题状态">${Object.entries(filters).map(([key, label]) =>
      `<a href="${dayPath(day)}&amp;state=${key}"${filter === key ? ' aria-current="page"' : ''}>${label}<span>${groups.get(key).length}</span></a>`).join('')}</nav>`;
    const candidates = groups.get(filter);
    content = `<section class="panel studio-panel" aria-label="本期候选">${tabs}${candidates.length
      ? candidateRows(candidates, edition, daily, options.token)
      : `<div class="dashboard-empty"><span class="metric-icon violet">${icon('radar')}</span><div><strong>${filter === 'all' ? '这期暂无适合制作的候选' : '当前状态下暂无选题'}</strong><p>可以切换上方状态标签或查看其他刊期。</p></div></div>`}</section>`;
  }
  if (edition && daily?.state !== 'ready') {
    content += `<details class="raw-edition"><summary>查看这期原始日报 (${edition.items.length})</summary>
      <ol>${edition.items.map(event => `<li>${sourceLink({ url: event.url, name: event.title })}</li>`).join('')}</ol></details>`;
  }
  const title = `<section class="workspace-heading"><div><h1>编辑台</h1><p>查看 AI 筛选候选，一键发起查源写稿、视觉排版与人工终审。</p></div>
    <form action="/studio" method="get" class="edition-picker"><label for="studio-day">${icon('calendar')}日报刊期</label>
    <select id="studio-day" name="day">${choices.map(date => `<option${date === day ? ' selected' : ''}>${date}</option>`).join('')}</select>
    <button class="studio-button secondary" type="submit">切换</button></form></section>`;
  const pending = !daily && !edition ? day === options.today : isWorking(daily) || daily?.articles.some(isWorking);
  return page('编辑台', title + content, { ...options, pending });
}

function evidence(sources) {
  return `<section class="evidence"><h2>报道来源与依据</h2><ol>${sources.map(source => `<li><span class="evidence-link">${sourceLink(source)}</span>
    ${source.evidence ? `<p>${e(source.evidence)}</p>` : ''}</li>`).join('')}</ol></section>`;
}

function preview(article) {
  const { draft, layout } = article;
  return `<article class="story-preview">
    ${article.has_cover ? `<div class="story-cover-frame"><img class="story-cover" src="${articlePath(article.id)}/cover.png?v=${article.revision}" alt="${e(draft.title)}的封面" width="1200" height="630"></div>` : ''}
    <div class="story-content">
      ${layout?.category ? `<div class="story-kicker"><span class="tag">${e(layout.category)}</span><time datetime="${article.day}">${article.day}</time></div>` : ''}
      <p class="story-lead">${e(draft.lead)}</p>
      ${draft.sections.map((section, index) =>
      `<section${layout?.highlightSection === index ? ' class="story-card"' : ''}>
      <h2>${e(section.heading)}</h2>${section.body.split(/\r?\n\s*\r?\n/).map(p => `<p>${e(p)}</p>`).join('')}</section>`).join('')}
    ${evidence(draft.sources)}</div></article>`;
}

function reviewForm(article, token) {
  const field = (key, label, value, max, rows) => `<label class="form-field"><span class="field-head"><span>${label}</span><small class="char-count" data-char-for="${key}">${String(value ?? '').length} / ${max}</small></span>${rows
    ? `<textarea name="${key}" rows="${rows}" maxlength="${max}" data-char-limit="${max}" required>${e(value)}</textarea>`
    : `<input name="${key}" value="${e(value)}" maxlength="${max}" data-char-limit="${max}" required>`}</label>`;
  return `<form class="review-form" action="${articlePath(article.id)}/review" method="post">
    ${csrf(token)}<input type="hidden" name="version" value="${article.revision}">
    <div class="review-form-head"><h2>编辑与排版</h2><p>修改后可先保存草稿、切换封面配色，或直接定稿入库。</p></div>
    ${field('title', '文章标题', article.draft.title, draftLimits.title)}
    ${field('lead', '核心导语', article.draft.lead, draftLimits.lead, 3)}
    ${article.draft.sections.map((section, i) => `<fieldset><legend>第 ${i + 1} 节${article.layout?.highlightSection === i ? ' · 重点信息卡' : ''}</legend>
      ${field(`heading-${i}`, '小标题', section.heading, draftLimits.heading)}
      ${field(`body-${i}`, '正文段落', section.body, draftLimits.body, 5)}</fieldset>`).join('')}
    <div class="review-actions">
      <button class="studio-button secondary" name="action" value="save">${icon('edit')}保存修改</button>
      <button class="studio-button soft" name="action" value="cover">${icon('wand')}换个封面配色</button>
      <button class="studio-button primary-glow" name="action" value="finalize">${icon('check')}定稿入库</button>
    </div></form>`;
}

function articlePage(article, event, options) {
  const title = article.draft?.title || event.title;
  const archived = article.state === 'final';
  const back = archived ? '/library' : dayPath(article.day);
  const heading = `<section class="workspace-heading article-heading"><div><a class="back-link" href="${back}">${icon('back')}${archived ? '返回文章库' : '返回本期候选'}</a>
    <h1>${e(title)}</h1><div class="article-meta"><time datetime="${article.day}">${icon('calendar')}${article.day}</time><span class="tag tag-${article.state}">${states[article.state]}</span>${article.layout?.category ? `<span class="tag">${e(article.layout.category)}</span>` : ''}</div></div></section>`;
  let content;
  if (article.state === 'review') {
    content = `<div class="review-grid"><div class="review-preview-col"><h2 class="preview-label">${icon('newspaper')}成稿实时预览</h2>${preview(article)}</div><div class="review-editor-col">${reviewForm(article, options.token)}</div></div>`;
  } else if (archived) {
    content = `<div class="archived-reading">${preview(article)}</div>`;
  } else {
    const description = article.state === 'unverified' ? article.draft.reason : article.error;
    const status = description ? `${titles[article.stage]} · ${states[article.state]}` : titles[article.stage];
    content = `<div class="studio-notice${description ? ' trouble' : ' is-working'}" role="status"><strong>${status}</strong>
      ${description ? `<p>${e(description)}</p>${action(`${articlePath(article.id)}/retry`, options.token, `${icon('refresh')}重试当前阶段`)}` :
        `<p>${article.state === 'queued' ? '已加入制作队列，等待空闲通道开始处理。' : '处理完成后页面会自动刷新，请稍候。'}</p>`}</div>`;
    if (article.draft?.verdict === 'verified') content += preview(article);
    else content += evidence(article.draft?.sources ?? event.sources);
  }
  return page(title, heading + content, { ...options, pending: isWorking(article), current: archived ? 'library' : 'studio' });
}

function libraryPage(articles, options) {
  const heading = `<section class="workspace-heading"><div><h1>文章库</h1><p>回顾与管理所有已通过审核并定稿的图文作品。</p></div>
    <span class="date-chip">${icon('library')}共 ${articles.length} 篇定稿</span></section>`;
  const list = articles.length ? `<ul class="library-grid">${articles.map(article => `<li><a class="library-card" href="${articlePath(article.id)}">
    <div class="library-cover"><img src="${articlePath(article.id)}/cover.png" alt="" loading="lazy" width="1200" height="630"></div>
    <div class="library-card-body">
      <p class="candidate-meta"><span class="tag tag-final">${e(article.category || '已定稿')}</span><time datetime="${article.day}">${article.day}</time></p>
      <h2>${e(article.title)}</h2>
      <span class="text-action">阅读全文${icon('arrow')}</span>
    </div></a></li>`).join('')}</ul>`
    : `<div class="studio-notice empty-area"><span class="metric-icon mint">${icon('library')}</span><div><strong>暂无定稿文章</strong>
      <p>在编辑台完成图文审核并定稿后，作品将自动归档到这里。</p><a class="text-action" href="/studio">前往编辑台${icon('arrow')}</a></div></div>`;
  return page('文章库', heading + list, { ...options, current: 'library' });
}

export async function readForm(request) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 256 * 1024) return null;
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

export async function handleStudio(request, response, url, { store, workflow, send, onChange, ...options }) {
  const { pathname } = url;
  const editorial = store.editorial;
  const html = body => send(request, response, 200, 'text/html; charset=utf-8', body);
  const error = (status, message) => send(request, response, status, 'text/plain; charset=utf-8', message);
  const redirect = path => {
    response.setHeader('Location', path);
    return send(request, response, 303, 'text/plain; charset=utf-8', '已提交');
  };
  const articleRoute = pathname.match(/^\/studio\/articles\/(\d+)(?:\/(cover\.png|retry|review))?$/);
  const dayAction = pathname.match(/^\/studio\/days\/(\d{4}-\d{2}-\d{2})\/(pick|retry)$/);
  const id = Number(articleRoute?.[1]);
  const article = Number.isSafeInteger(id) ? editorial.article(id) : null;

  if (['GET', 'HEAD'].includes(request.method)) {
    const counts = editorial.counts();
    const badges = { review: counts.review || '', final: counts.final || '' };
    if (pathname === '/studio') {
      const today = latestEdition(Date.now()).day;
      const requested = url.searchParams.get('day');
      const day = requested && dayPattern.test(requested) && store.edition(requested) ? requested : today;
      const requestedFilter = url.searchParams.get('state');
      const filter = Object.hasOwn(filters, requestedFilter) ? requestedFilter : 'all';
      return html(studioHome(day, store.edition(day), editorial.day(day), store.editions(), filter, { ...options, today, badges }));
    }
    if (pathname === '/library') return html(libraryPage(editorial.library(), { ...options, badges }));
    if (article && articleRoute[2] === 'cover.png' && article.has_cover) {
      return send(request, response, 200, 'image/png', editorial.cover(id));
    }
    if (article && !articleRoute[2]) {
      const event = store.edition(article.day).items.find(item => item.id === article.event_id);
      return html(articlePage(article, event, { ...options, badges }));
    }
    return error(404, '页面不存在');
  }

  if (request.method !== 'POST') return error(405, '此操作仅支持 POST');
  if (!dayAction && !(article && ['retry', 'review'].includes(articleRoute[2]))) return error(404, '操作不存在');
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

  if (articleRoute[2] === 'retry') {
    if (!editorial.retryArticle(id)) return error(409, '当前阶段无法重试。');
    onChange();
    workflow.wake();
    return redirect(articlePath(id));
  }
  const intent = form.get('action');
  if (!['save', 'cover', 'finalize'].includes(intent)) return error(400, '操作无效');
  if (article.state !== 'review' || form.get('version') !== String(article.revision)) {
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
    return error(422, invalid.message);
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
