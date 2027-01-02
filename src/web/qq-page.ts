import { QQSetupError } from '../qq/qq-config.ts';
import { readForm } from './studio.ts';
import { action, csrf, escape, icon, workspace } from './ui.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { createOfficialQQ, QQSnapshot } from '../qq/qq-adapter.ts';
import type { SendResponse } from './studio.ts';
import type { WorkspaceBadges } from './ui.ts';

const connections = {
  unconfigured: ['未配置', ''], connecting: ['连接中', 'tag-running'], connected: ['已连接', 'tag-final'],
  disconnected: ['已断开', 'tag-review'], failed: ['连接异常', 'tag-failed']
} as const;
const bindings = {
  unbound: ['未绑定', ''], waiting: ['等待 QQ 私聊', 'tag-running'],
  pending: ['待网页确认', 'tag-review'], bound: ['已绑定', 'tag-final']
} as const;
const dateFormat = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short' });
const mask = (openId: string) => openId.length > 6 ? `•••• ${escape(openId.slice(-6))}` : '••••';
const field = (name: string, value: string) => `<input type="hidden" name="${name}" value="${escape(value)}">`;

function qqAction(token: string, intent: string, label: string, style: string, id?: string) {
  return action('/qq', token, label, { style, fields: field('intent', intent) + (id ? field('id', id) : '') });
}

function credentialsForm(appId: string | null, token: string, fixedAppId = false) {
  return `<form method="post" action="/qq" class="qq-credentials" data-qq-credentials>
    ${csrf(token)}${field('intent', 'configure')}
    <div class="qq-inputs">
      <label class="form-field"><span class="field-head">AppID</span>
        <input name="appId" value="${escape(appId ?? '')}" inputmode="numeric" pattern="[0-9]{5,32}" minlength="5" maxlength="32"
          autocomplete="off" required${fixedAppId ? ' readonly' : ''}>
      </label>
      <label class="form-field"><span class="field-head">AppSecret</span>
        <input name="appSecret" type="password" minlength="8" maxlength="512" autocomplete="new-password" required>
      </label>
    </div>
    <button type="submit" class="studio-button primary-glow">${icon('check')}保存并连接</button>
  </form>`;
}

function renderBinding(snapshot: QQSnapshot, token: string) {
  const { appId, binding, connection, externalConfig } = snapshot;
  if (binding.status === 'bound') return `<div class="qq-task">
    <div class="qq-task-heading"><span class="metric-icon mint">${icon('check')}</span><div>
      <h3>已绑定本机主人</h3>
      <p>${connection === 'connected' ? '在 QQ 私聊发送「热点」或「额度」，即可验证机器人回传。' : '绑定记录已保存。QQ 网关连通后即可收发私聊。'}</p>
    </div></div>
  </div>`;

  if (binding.status === 'waiting' || binding.status === 'pending') {
    const expires = `<p class="qq-expiry">${icon('clock')}有效至
      <time datetime="${new Date(binding.expiresAt).toISOString()}">${dateFormat.format(binding.expiresAt)}</time>（北京时间）</p>`;
    const cancel = qqAction(token, 'cancel', binding.status === 'pending' ? '拒绝请求' : '取消绑定', 'secondary', binding.id);
    if (binding.status === 'waiting') return `<div class="qq-task">
      <h3>把绑定命令发给机器人</h3>
      <p>打开手机 QQ，私聊你在开放平台配置的机器人。发送后回到这里确认。</p>
      <div class="qq-command"><code id="qq-binding-command">绑定 ${escape(binding.code)}</code>
        <button type="button" class="studio-button secondary" data-qq-copy>复制命令</button></div>
      <p class="qq-copy-status" role="status" hidden></p>
      ${expires}<div class="qq-actions">${cancel}</div>
    </div>`;
    return `<div class="qq-task">
      <h3>确认这次绑定</h3>
      <p>请核对 QQ 私聊收到的 6 位核对码。确认后，此账号即可向当前 GhostAgent 派发指令。</p>
      <dl class="qq-request"><div><dt>核对码</dt><dd class="qq-verification">${escape(binding.verification)}</dd></div>
        <div><dt>请求者 OpenID</dt><dd>${mask(binding.openId)}</dd></div></dl>
      ${expires}<div class="qq-actions">${qqAction(token, 'approve', `${icon('check')}同意绑定`, 'primary-glow', binding.id)}${cancel}</div>
    </div>`;
  }

  if (connection === 'connected') return `<div class="qq-task">
    <h3>开始绑定 QQ</h3>
    <p>生成一条有效期为 10 分钟的私聊命令。收到请求后，需要在这个页面确认。</p>
    <div class="qq-actions">${qqAction(token, 'start', `${icon('chat')}生成绑定命令`, 'primary-glow')}</div>
  </div>`;

  if (connection === 'connecting') return `<div class="qq-task">
    <h3>正在连接 QQ 网关</h3><p>连接成功后即可生成绑定命令。</p>
  </div>`;

  return `<div class="qq-task">
    <h3>连接你的 QQ 机器人</h3>
    <p>在 QQ 开放平台启用单聊，使用已有机器人的 AppID 和 AppSecret。同一 AppID 会读取当前工作区里的原有绑定记录。</p>
    ${externalConfig ? '<p>凭证由本机配置文件或环境变量管理。更新后可重试连接。</p>' : credentialsForm(appId, token)}
    <div class="qq-actions">${qqAction(token, 'reconnect', `${icon('refresh')}重新读取本机配置`, 'secondary')}</div>
  </div>`;
}

function renderStatus(snapshot: QQSnapshot, token: string) {
  const { appId, binding, connection, error, externalConfig, allowProactive } = snapshot;
  const [gatewayLabel, gatewayTone] = connections[connection];
  const [bindingLabel, bindingTone] = bindings[binding.status];
  const bound = binding.status === 'bound' ? binding : null;
  const boundTime = bound?.boundAt ? `<time datetime="${new Date(bound.boundAt).toISOString()}">${dateFormat.format(bound.boundAt)}</time>` : '未记录';
  return `<section class="panel panel-accent-iris qq-panel" aria-labelledby="qq-status-heading">
    <header class="panel-header"><div class="section-title-row">
      <span class="metric-icon violet">${icon('chat')}</span><h2 id="qq-status-heading">机器人状态</h2>
    </div></header>
    <dl class="qq-status">
      <div><dt>QQ 网关</dt><dd><span class="tag ${gatewayTone}">${gatewayLabel}</span></dd></div>
      <div><dt>本机绑定</dt><dd><span class="tag ${bindingTone}">${bindingLabel}</span></dd></div>
      <div><dt>AppID</dt><dd>${appId ? `<code>${escape(appId)}</code>` : '未配置'}</dd></div>
      ${bound ? `<div><dt>主人 OpenID</dt><dd><code>${mask(bound.openId)}</code></dd></div>
      <div><dt>绑定时间（北京时间）</dt><dd>${boundTime}</dd></div>
      <div><dt>日报与低额订阅</dt><dd>${bound.subscribed ? '已订阅' : '未订阅'}</dd></div>` : ''}
      ${appId ? `<div><dt>主动消息</dt><dd>${allowProactive ? '已启用 · 受 QQ 平台权限限制' : '关闭 · 通知进入收件箱'}</dd></div>` : ''}
    </dl>
    ${error ? `<p class="qq-error" role="status">${icon('alert')}<span>${escape(error)}</span></p>` : ''}
    ${bound && (connection === 'failed' || connection === 'disconnected') ? `<div class="qq-status-actions">
      ${qqAction(token, 'reconnect', `${icon('refresh')}重试连接`, 'secondary')}
      ${externalConfig ? '' : `<details><summary>更新 AppSecret</summary>${credentialsForm(appId, token, true)}</details>`}
    </div>` : ''}
  </section>`;
}

export function renderQQPage(snapshot: QQSnapshot, { token, badges, error }: { token: string; badges: WorkspaceBadges; error?: string }) {
  const { binding, connection, appId } = snapshot;
  const step = binding.status === 'bound' ? 4 : binding.status === 'pending' ? 3 : connection === 'connected' || binding.status === 'waiting' ? 2 : 1;
  const steps = ['连接机器人', '发送绑定命令', '在网页确认'];
  const content = `<div data-qq-revision="${escape(snapshot.revision)}">
    <header class="page-hero">
      <div class="page-hero-copy"><h1>QQ 机器人</h1>
        <p>查看当前工作区的 QQ 连接和绑定状态，在本机确认私聊账号的操作权限。</p>
      </div>
      <div class="page-hero-actions"><a class="studio-button secondary" href="https://q.qq.com/" target="_blank" rel="noopener noreferrer">QQ 开放平台${icon('external')}</a></div>
    </header>
    ${error ? `<p class="qq-error qq-action-error" role="alert">${icon('alert')}<span>${escape(error)}</span></p>` : ''}
    <div class="qq-grid">
      <section class="panel panel-accent-cobalt qq-panel" aria-labelledby="qq-binding-heading">
        <header class="panel-header"><h2 id="qq-binding-heading">绑定流程</h2></header>
        <ol class="qq-steps">${steps.map((name, index) => {
          const position = index + 1;
          const done = position < step;
          return `<li class="${done ? 'is-done' : position === step ? 'is-current' : ''}"${position === step ? ' aria-current="step"' : ''}>
            <span aria-hidden="true">${done ? icon('check') : position}</span>${name}${done ? '<span class="visually-hidden">，已完成</span>' : ''}
          </li>`;
        }).join('')}</ol>
        ${renderBinding(snapshot, token)}
        ${binding.status === 'unbound' && !appId && connection === 'unconfigured' ? '<p class="qq-footnote">凭证保存到本机 data/qq-config.json。可在此页面完成连接，无需重启服务。</p>' : ''}
      </section>
      ${renderStatus(snapshot, token)}
    </div>
  </div>`;
  return workspace('QQ 机器人', content, { current: 'qq', module: '/qq.js', badges });
}

export async function handleQQ(request: IncomingMessage, response: ServerResponse, pathname: string,
  { qq, send, token, badges }: { qq: ReturnType<typeof createOfficialQQ>; send: SendResponse; token: string; badges: WorkspaceBadges }) {
  const html = (status: number, error?: string) => send(request, response, status, 'text/html; charset=utf-8', renderQQPage(qq.snapshot(), { token, badges, error }));
  if (request.method === 'GET' || request.method === 'HEAD') {
    if (pathname === '/qq/status.json') {
      const { revision, connection, binding } = qq.snapshot();
      return send(request, response, 200, 'application/json', JSON.stringify({ revision, connection, binding: binding.status }));
    }
    return html(200);
  }
  if (request.method !== 'POST' || pathname !== '/qq') {
    return send(request, response, 405, 'text/plain; charset=utf-8', '操作方式无效。');
  }
  const form = await readForm(request);
  if (!form || form.get('token') !== token) return send(request, response, 403, 'text/plain; charset=utf-8', '表单已失效，请刷新页面。');
  const id = form.get('id') ?? '';
  try {
    switch (form.get('intent')) {
      case 'configure':
        await qq.reconnect({ appId: (form.get('appId') ?? '').trim(), appSecret: (form.get('appSecret') ?? '').trim() });
        break;
      case 'reconnect': await qq.reconnect(); break;
      case 'start':
        if (!qq.startPairing()) return html(409, '当前无法生成命令，请确认 QQ 网关已连接，并查看现有绑定状态。');
        break;
      case 'approve':
        if (!await qq.approveBinding(id)) return html(409, '绑定请求已改变或过期，请重新核对当前状态。');
        break;
      case 'cancel':
        if (!qq.cancelPairing(id)) return html(409, '绑定请求已改变或过期，请查看当前状态。');
        break;
      default: return html(400, '操作无效。');
    }
  } catch (cause) {
    if (cause instanceof QQSetupError) return html(422, cause.message);
    throw cause;
  }
  response.setHeader('Location', '/qq');
  return send(request, response, 303, 'text/plain; charset=utf-8', '已提交');
}
