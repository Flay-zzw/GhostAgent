import { latestEdition } from './store.mjs';

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const timeZone = 'Asia/Shanghai';
const dateFormat = new Intl.DateTimeFormat('zh-CN', { timeZone, month: 'long', day: 'numeric', weekday: 'long' });
const timeFormat = new Intl.DateTimeFormat('zh-CN', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dateAndTime = new Intl.DateTimeFormat('zh-CN', { timeZone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const link = (url, label) => `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(label)}</a>`;

function eventRow(event, index) {
  const sources = event.sources.map(source => link(source.url, source.name)).join('<span aria-hidden="true">·</span>');
  return `<li class="event">
    <span class="rank" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span>
    <div class="event-content">
      <div class="event-meta">${escape(event.name)} <span aria-hidden="true">·</span> <time datetime="${new Date(event.latest).toISOString()}">${dateAndTime.format(event.latest)}</time></div>
      <h3>${link(event.url, event.title)}</h3>
      ${event.summary ? `<p>${escape(event.summary)}</p>` : ''}
      <details><summary>报道来源</summary><div class="coverage">${sources}</div></details>
    </div>
    <div class="source-count" aria-label="${event.sourceCount} 家独立来源"><strong>${event.sourceCount}</strong><span>家信源</span></div>
  </li>`;
}

function dailyPanel(edition, editions, now) {
  const day = edition?.day ?? latestEdition(now).day;
  const date = new Date(`${day}T00:00:00Z`);
  return `<aside class="daily" id="daily" aria-labelledby="daily-title">
    <div class="daily-head"><span class="daily-label">每日 08:00 · 北京时间</span><h2 id="daily-title">AI 日报</h2>
      <time datetime="${day}">${dateFormat.format(date)}</time></div>
    ${edition ? `<ol class="daily-list">${edition.items.map(event => `<li><span>${escape(event.name)}</span>${link(event.url, event.title)}</li>`).join('')}</ol>`
      : '<p class="daily-empty">暂无可出刊的报道。采集到上一刊期的内容后，这里会生成首份日报。</p>'}
    ${editions.length > 1 ? `<form class="archive" action="/#daily" method="get"><label for="edition">往期日报</label>
      <select id="edition" name="edition">${editions.map(d => `<option${d === day ? ' selected' : ''}>${d}</option>`).join('')}</select>
      <button type="submit">查看</button></form>` : ''}
  </aside>`;
}

export function renderPage({ hot, edition, editions, status, running, demo, now, revision }) {
  const checked = status.map(source => source.checked_at ?? 0);
  const last = Math.max(0, ...checked);
  const healthy = status.filter(source => source.checked_at && !source.error).length;
  const failures = status.filter(source => source.error);
  const collection = running ? '正在采集' : last ? `采集于 ${timeFormat.format(last)}` : '等待采集';
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>AI 脉冲 · 行业热点</title><link rel="stylesheet" href="/style.css"><script src="/status.js" defer></script>
</head>
<body data-collecting="${running}" data-revision="${revision}">
  <header class="site-header"><div class="shell topbar">
    <a class="logo" href="/">AI<span>脉冲</span></a>
    <nav aria-label="页面导航"><a href="#hot">热点榜</a><a href="#daily">日报</a><a href="#sources">信源</a></nav>
    <span class="header-time">${demo ? '演示数据' : dateFormat.format(now)}</span>
  </div></header>
  <main class="shell">
    <section class="hero" aria-labelledby="hero-title"><div class="hero-content">
      <div class="hero-status"><span></span>${demo ? '演示模式' : 'RSS 自动采集'}</div>
      <h1 id="hero-title">AI 行业热点</h1>
      <p>追踪过去 48 小时的独立报道与行业动态。</p>
    </div><dl class="hero-stats">
      <div><dt>RSS 信源</dt><dd>${status.length}</dd></div>
      <div><dt>本榜热点</dt><dd>${hot.length}</dd></div>
    </dl></section>
    <div class="layout">
      <section id="hot" class="hot" aria-labelledby="hot-title">
        <div class="section-head"><div><h2 id="hot-title">热点榜</h2><p>按独立信源数排序</p></div><span>${collection}</span></div>
        ${hot.length ? `<ol class="events">${hot.map(eventRow).join('')}</ol>` : `<div class="empty"><strong>${running ? '正在读取 RSS' : '最近 48 小时暂无热点'}</strong><p>${running ? '采集结束后页面会自动刷新。' : '可在下方查看各信源的最近采集状态。'}</p></div>`}
      </section>
      ${dailyPanel(edition, editions, now)}
    </div>
    <section class="sources" id="sources" aria-labelledby="sources-title">
      <div class="section-head"><div><h2 id="sources-title">采集信源</h2><p>${healthy} / ${status.length} 个信源最近采集成功${failures.length ? ` · ${failures.length} 个失败，下轮重试` : ''}</p></div></div>
      <ul>${status.map(source => `<li${source.error ? ` title="${escape(source.error)}"` : ''}>${link(source.feed_url, source.name)}<span class="${source.error ? 'failed' : source.checked_at ? 'ok' : ''}">${source.error ? '失败' : source.checked_at ? '正常' : '待采集'}</span></li>`).join('')}</ul>
    </section>
  </main>
  <footer class="shell">AI 脉冲<span>原文与摘要来自各 RSS 信源</span></footer>
</body></html>`;
}
