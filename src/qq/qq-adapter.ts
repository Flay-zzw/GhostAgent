import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QQBot } from '@tencent-connect/qqbot-nodejs';
import { latestEdition } from '../news/store.ts';
import { createCodingTasks } from './qq-coding.ts';
import { qqConfig, QQSetupError } from './qq-config.ts';
import { repositoryTasks } from './qq-git.ts';
import { openQQStore } from './qq-store.ts';
import { createQQController } from './qq.ts';
import type { QQBinding, QQTransport } from './qq.ts';
import type { QQConfig } from './qq-config.ts';
import type { createModelCatalog } from '../agents/model-settings.ts';
import type { QuotaMonitor } from '../agents/quota.ts';
import type { Store } from '../news/store.ts';
import type { startWorkflow } from '../editorial/workflow.ts';

type OfficialQQOptions = {
  store: Store; workflow: ReturnType<typeof startWorkflow>; quota: QuotaMonitor; modelCatalog: ReturnType<typeof createModelCatalog>;
  onChange: () => void; env?: NodeJS.ProcessEnv; now?: () => number;
};

type Connection = 'unconfigured' | 'connecting' | 'connected' | 'disconnected' | 'failed';
export type QQSnapshot = {
  revision: string; appId: string | null; connection: Connection; error: string | null; externalConfig: boolean;
  allowProactive: boolean; binding: QQBinding;
};

function startGateway(config: QQConfig, { store, workflow, quota, modelCatalog, onChange, now = Date.now }: OfficialQQOptions, changed: () => void) {
  const bot = new QQBot({ appId: config.appId, appSecret: config.appSecret, intents: 1 << 25 });
  const filename = fileURLToPath(new URL(`../../data/qq-${config.appId}.sqlite`, import.meta.url));
  mkdirSync(dirname(filename), { recursive: true });
  const state = openQQStore(filename);
  if (config.ownerOpenId && state.get('owner') && state.get('owner') !== config.ownerOpenId) {
    state.close();
    throw new QQSetupError('配置中的主人 OpenID 与本机绑定记录不一致。请检查原有配置。');
  }
  if (config.ownerOpenId) state.bind(config.ownerOpenId);

  const transport: QQTransport = { async send(target, text) {
    await bot.sendText({ scope: 'c2c', ...target }, text);
    console.log(`[QQ] ${target.msgId ? '私聊回复' : '主动消息'}已送达。`);
  } };
  const controller = createQQController({ state, transport, quota, now, onBindingChange: changed,
    allowProactive: config.allowProactive === true, git: repositoryTasks(config.projects ?? {}),
    coding: createCodingTasks(config.codingProjects ?? {}, modelCatalog),
    content: {
      edition() {
        const day = latestEdition(now()).day;
        const edition = store.edition(day) ?? store.edition(store.editions()[0]);
        if (!edition) return null;
        const daily = store.editorial.day(edition.day);
        if (daily?.state !== 'ready') return edition;
        const items = new Map(edition.items.map(item => [item.id, item]));
        return { day: edition.day, items: (daily.candidates ?? []).flatMap(({ eventId, title, summary }) => {
          const item = items.get(eventId);
          return item ? [{ ...item, title, summary }] : [];
        }) };
      },
      article: id => store.editorial.article(id),
      pick(day, eventId) {
        const id = store.editorial.pick(day, eventId);
        if (id) { onChange(); workflow.wake(); }
        return id;
      }
    }
  });
  let connection: Connection = 'connecting';
  let error: string | null = null;
  const notify = () => {
    if (connection === 'connected') void controller.tick()?.catch(() => console.warn('[QQ] 无法更新订阅收件箱。'));
  };
  const ready = () => {
    connection = 'connected';
    error = null;
    changed();
    console.log('[QQ] 私聊网关已连接。');
    controller.resume();
    notify();
  };
  bot.on('ready', ready).on('resumed', ready).on('disconnected', () => {
    connection = 'disconnected';
    changed();
    console.warn('[QQ] 私聊网关已断开。');
  });
  bot.on('message', async (_context, message) => {
    if (message.kind !== 'c2c') return;
    try { await controller.receive(message); }
    catch { console.warn('[QQ] 消息处理失败。'); }
  });
  const started = bot.start().catch(cause => {
    const status = String(cause?.code ?? cause?.closeCode ?? cause?.status ?? 'UNKNOWN');
    const code = /^[A-Z0-9_-]{1,45}$/.test(status) ? status : 'UNKNOWN';
    connection = 'failed';
    error = `连接失败（${code}）。请检查开放平台凭证、网络和私聊权限。`;
    changed();
    console.warn(`[QQ] ${error}`);
  });
  const timer = setInterval(notify, 60_000);
  return {
    status() { return { connection, error, binding: controller.binding() }; },
    startPairing: () => connection === 'connected' && controller.startPairing(),
    cancelPairing: controller.cancelPairing,
    async approveBinding(id: string) {
      const approved = await controller.approveBinding(id);
      if (approved) { console.log('[QQ] 本机绑定已确认。'); notify(); }
      return approved;
    },
    async close() {
      clearInterval(timer);
      bot.stop();
      await Promise.allSettled([started, controller.close()]);
      state.close();
    }
  };
}

export function createOfficialQQ(options: OfficialQQOptions) {
  const configSource = qqConfig(options.env ?? process.env);
  let config: QQConfig | null = null;
  let gateway: ReturnType<typeof startGateway> | undefined;
  let error: string | null = null;
  const startup = Date.now();
  let revision = 0;
  let changing: Promise<void> | undefined;
  let closed = false;
  const changed = () => { revision++; };

  function connect(next: QQConfig | null) {
    config = next;
    error = null;
    if (config) gateway = startGateway(config, options, changed);
  }

  function report(cause: unknown) {
    error = cause instanceof QQSetupError ? cause.message : '无法打开本机 QQ 机器人，请检查 data 目录和配置。';
    changed();
    console.warn(`[QQ] ${error}`);
  }

  try { connect(configSource.read()); }
  catch (cause) { report(cause); }

  function reconnect(credentials?: { appId: string; appSecret: string }) {
    if (closed || changing) throw new QQSetupError('QQ 机器人正在更新，请稍后重试。');
    if (credentials) {
      const boundAppId = gateway?.status().binding.status === 'bound' ? config?.appId : undefined;
      configSource.save(credentials.appId, credentials.appSecret, boundAppId);
    }
    const next = configSource.read();
    if (!next) throw new QQSetupError('当前工作区没有机器人凭证，请先填写 AppID 和 AppSecret。');
    const previous = gateway;
    gateway = undefined;
    changed();
    changing = (async () => {
      await previous?.close();
      if (!closed) connect(next);
    })().catch(report).finally(() => { changing = undefined; changed(); });
    return changing;
  }

  return {
    snapshot(): QQSnapshot {
      const status = gateway?.status();
      return {
        revision: `${startup}-${revision}`, appId: config?.appId ?? null, externalConfig: configSource.external, allowProactive: config?.allowProactive === true,
        connection: status?.connection ?? (changing ? 'connecting' : error ? 'failed' : 'unconfigured'),
        error: status?.error ?? error, binding: status?.binding ?? { status: 'unbound' }
      };
    },
    reconnect,
    startPairing: () => gateway?.startPairing() ?? false,
    cancelPairing: (id: string) => gateway?.cancelPairing(id) ?? false,
    approveBinding: (id: string) => gateway?.approveBinding(id) ?? false,
    async close() {
      closed = true;
      await changing;
      await gateway?.close();
    }
  };
}
