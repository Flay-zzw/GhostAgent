import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QQBot } from '@tencent-connect/qqbot-nodejs';
import { latestEdition } from '../news/store.ts';
import { createCodingTasks } from './qq-coding.ts';
import { repositoryTasks } from './qq-git.ts';
import { openQQStore } from './qq-store.ts';
import { createQQController } from './qq.ts';
import type { QQTransport } from './qq.ts';
import type { CodingProject } from './qq-coding.ts';
import type { createModelCatalog } from '../agents/model-settings.ts';
import type { RepositoryProject } from './qq-git.ts';
import type { QuotaMonitor } from '../agents/quota.ts';
import type { Store } from '../news/store.ts';
import type { startWorkflow } from '../editorial/workflow.ts';

type QQConfig = {
  appId?: unknown; appSecret?: unknown; pairCode?: unknown; ownerOpenId?: unknown;
  allowProactive?: boolean; projects?: Record<string, RepositoryProject>; codingProjects?: Record<string, CodingProject>;
};
type OfficialQQOptions = {
  store: Store; workflow: ReturnType<typeof startWorkflow>; quota: QuotaMonitor; modelCatalog: ReturnType<typeof createModelCatalog>;
  onChange: () => void; env?: NodeJS.ProcessEnv; now?: () => number;
};

function readConfig(env: NodeJS.ProcessEnv) {
  const defaultFile = fileURLToPath(new URL('../../data/qq-config.json', import.meta.url));
  const file = resolve(env.QQ_CONFIG_FILE || defaultFile);
  const config: QQConfig = env.QQ_CONFIG_FILE || existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const appId = String(env.QQ_APP_ID || config.appId || '');
  const appSecret = env.QQ_APP_SECRET || config.appSecret;
  if (!appId && !appSecret) return null;
  if (!/^\d{5,32}$/.test(appId) || typeof appSecret !== 'string' || appSecret.length < 8) throw new Error('请检查 QQ AppID 与 AppSecret 配置。');
  const pairCode = env.QQ_PAIR_CODE || config.pairCode;
  if (pairCode && (typeof pairCode !== 'string' || !/^[A-Za-z0-9_-]{20,100}$/.test(pairCode))) {
    throw new Error('绑定码须为 20 位以上的随机字母、数字、下划线或连字符。');
  }
  return { ...config, appId, appSecret, pairCode: typeof pairCode === 'string' ? pairCode : undefined };
}

export function startOfficialQQ({ store, workflow, quota, modelCatalog, onChange, env = process.env, now = Date.now }: OfficialQQOptions) {
  let config;
  try { config = readConfig(env); } catch { console.warn('[QQ] 无法读取本机机器人配置。'); return null; }
  if (!config) return null;
  const filename = fileURLToPath(new URL(`../../data/qq-${config.appId}.sqlite`, import.meta.url));
  mkdirSync(dirname(filename), { recursive: true });
  const state = openQQStore(filename);
  if (config.ownerOpenId && state.get('owner') && state.get('owner') !== config.ownerOpenId) {
    state.close();
    console.warn('[QQ] 配置的主人与已绑定的 QQ 用户不一致。');
    return null;
  }
  if (typeof config.ownerOpenId === 'string' && config.ownerOpenId) state.bind(config.ownerOpenId);
  if (!state.get('owner') && !config.pairCode) {
    state.close();
    console.warn('[QQ] 需要配置主人 OpenID 或随机绑定码。');
    return null;
  }

  const bot = new QQBot({ appId: config.appId, appSecret: config.appSecret, intents: 1 << 25 });
  const transport: QQTransport = { async send(target, text) {
    await bot.sendText({ scope: 'c2c', ...target }, text);
    console.log(`[QQ] ${target.msgId ? '私聊回复' : '主动消息'}已送达。`);
  } };
  const controller = createQQController({ state, transport, quota, now, pairCode: config.pairCode,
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
  let connected = false;
  const notify = () => {
    if (connected) void controller.tick()?.catch(() => console.warn('[QQ] 无法更新订阅收件箱。'));
  };
  const ready = () => { connected = true; console.log('[QQ] 私聊网关已连接。'); controller.resume(); notify(); };
  bot.on('ready', ready).on('resumed', ready).on('disconnected', () => { connected = false; console.warn('[QQ] 私聊网关已断开。'); });
  bot.on('message', async (_context, message) => {
    if (message.kind !== 'c2c') return;
    const wasBound = Boolean(state.get('owner'));
    console.log(`[QQ] 已收到私聊事件（${wasBound ? '已有绑定' : '等待绑定'}）。`);
    try {
      await controller.receive(message);
      if (!wasBound && state.get('owner')) console.log('[QQ] 本机绑定已完成。');
    } catch { console.warn('[QQ] 消息处理失败。'); }
  });
  const started = bot.start().catch(error => {
    const status = String(error?.code ?? error?.closeCode ?? error?.status ?? 'UNKNOWN');
    const code = /^[A-Z0-9_-]{1,45}$/.test(status) ? status : 'UNKNOWN';
    console.warn(`[QQ] 连接失败（${code}），请检查开放平台凭证、网络与私聊权限。`);
  });
  const timer = setInterval(notify, 60_000);
  return {
    async close() {
      clearInterval(timer);
      bot.stop();
      await Promise.allSettled([started, controller.close()]);
      state.close();
    }
  };
}
