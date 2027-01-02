import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CodingProject } from './qq-coding.ts';
import type { RepositoryProject } from './qq-git.ts';

type StoredConfig = {
  appId?: unknown; appSecret?: unknown; ownerOpenId?: unknown;
  allowProactive?: boolean; projects?: Record<string, RepositoryProject>; codingProjects?: Record<string, CodingProject>;
};

export type QQConfig = Omit<StoredConfig, 'appId' | 'appSecret' | 'ownerOpenId'> & {
  appId: string; appSecret: string; ownerOpenId?: string;
};

export class QQSetupError extends Error {}

const defaultFile = fileURLToPath(new URL('../../data/qq-config.json', import.meta.url));
const validAppId = (value: string) => /^\d{5,32}$/.test(value);
const validSecret = (value: unknown): value is string => typeof value === 'string' && /^\S{8,512}$/.test(value);

export function qqConfig(env: NodeJS.ProcessEnv) {
  const file = resolve(env.QQ_CONFIG_FILE || defaultFile);
  const external = Boolean(env.QQ_CONFIG_FILE || env.QQ_APP_ID || env.QQ_APP_SECRET);

  function readStored(): StoredConfig {
    if (!existsSync(file) && !env.QQ_CONFIG_FILE) return {};
    try {
      const config: unknown = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error();
      return config;
    } catch {
      throw new QQSetupError('无法读取 QQ 配置文件。请检查本机文件路径和 JSON 格式，再重试连接。');
    }
  }

  function read(): QQConfig | null {
    const config = readStored();
    const appId = String(env.QQ_APP_ID || config.appId || '');
    const appSecret = env.QQ_APP_SECRET || config.appSecret;
    if (!appId && !appSecret) return null;
    if (!validAppId(appId) || !validSecret(appSecret)) throw new QQSetupError('请检查 QQ 开放平台的 AppID 和 AppSecret。');
    const ownerOpenId = typeof config.ownerOpenId === 'string' ? config.ownerOpenId.trim() || undefined : undefined;
    return { ...config, appId, appSecret, ownerOpenId };
  }

  function save(appId: string, appSecret: string, boundAppId?: string) {
    if (external) throw new QQSetupError('凭证由本机环境管理。更新配置后，请点击「重试连接」。');
    if (!validAppId(appId) || !validSecret(appSecret)) throw new QQSetupError('请填写有效的 AppID 和 AppSecret。');
    const stored = readStored();
    const existing = String(stored.appId || '');
    const configuredOwner = typeof stored.ownerOpenId === 'string' && stored.ownerOpenId.trim();
    if ((boundAppId && appId !== boundAppId) || (configuredOwner && appId !== existing)) {
      throw new QQSetupError('当前机器人已有主人，请使用原 AppID 更新凭证。');
    }

    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(temporary, JSON.stringify({ ...stored, appId, appSecret }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      renameSync(temporary, file);
    } catch {
      throw new QQSetupError('无法保存 QQ 配置，请检查本机 data 目录的写入权限。');
    } finally {
      if (existsSync(temporary)) rmSync(temporary, { force: true });
    }
  }

  return { external, read, save };
}
