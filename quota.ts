import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { agentEnvironment, agyBinary, codexBinary, runCommand } from './agents.ts';

export const quotaRefreshMs = 60_000;
const requestTimeout = 20_000;
type WindowKey = 'short' | 'week';
export type QuotaWindow = { remaining: number | null; resetAt: number | null };
type QuotaGroup = { name: string; models?: string; windows: Partial<Record<WindowKey, QuotaWindow>> };
type QuotaProvider = { groups: QuotaGroup[]; checkedAt: number | null; error: string | null };
export type QuotaSnapshot = { revision: number; loading: boolean; providers: Record<string, QuotaProvider> };
type QuotaReader = (signal: AbortSignal) => Promise<QuotaGroup[]>;
export type QuotaMonitor = ReturnType<typeof createQuotaMonitor>;

type CodexWindow = { windowDurationMins?: number; usedPercent?: number | null; resetsAt?: number | null };
type CodexLimit = { primary?: CodexWindow | null; secondary?: CodexWindow | null; limitName?: string; normalModelSlug?: string };
type CodexQuotaResult = { rateLimitsByLimitId?: Record<string, CodexLimit | null>; rateLimits?: CodexLimit | null };
type AntigravityGroup = {
  name: string; description?: string;
  buckets?: { window: string; remaining_fraction?: number | null; reset_time?: string }[];
};
type AntigravityQuotaResult = { status?: string; command?: { data?: { groups?: AntigravityGroup[] } } };

const windowKeys = new Map<number, WindowKey>([[300, 'short'], [10_080, 'week']]);
const agyWindows = new Map<string, WindowKey>([['5h', 'short'], ['weekly', 'week']]);
const clamp = (percent: number) => Math.max(0, Math.min(100, percent));

export function codexQuotaGroups(result?: CodexQuotaResult | null): QuotaGroup[] {
  const buckets = Object.values(result?.rateLimitsByLimitId ?? {}).filter((bucket): bucket is CodexLimit => Boolean(bucket));
  if (!buckets.length && result?.rateLimits) buckets.push(result.rateLimits);
  return buckets.map(bucket => {
    const windows: QuotaGroup['windows'] = {};
    for (const window of [bucket.primary, bucket.secondary]) {
      if (!window || window.windowDurationMins === undefined) continue;
      const key = windowKeys.get(window.windowDurationMins);
      if (!key) continue;
      windows[key] = {
        remaining: typeof window.usedPercent === 'number' && Number.isFinite(window.usedPercent) ? clamp(100 - window.usedPercent) : null,
        resetAt: typeof window.resetsAt === 'number' && Number.isFinite(window.resetsAt) && window.resetsAt > 0 ? window.resetsAt * 1000 : null
      };
    }
    return { name: bucket.limitName || bucket.normalModelSlug || 'Codex 共享额度', windows };
  }).filter(group => Object.keys(group.windows).length);
}

export function antigravityQuotaGroups(result?: AntigravityQuotaResult | null): QuotaGroup[] {
  const groups = result?.command?.data?.groups;
  if (result?.status !== 'SUCCESS' || !Array.isArray(groups)) throw new Error('Antigravity 未返回可读的额度数据。');
  return groups.map(group => {
    const windows: QuotaGroup['windows'] = {};
    for (const bucket of group.buckets ?? []) {
      const key = agyWindows.get(bucket.window);
      if (!key) continue;
      const resetAt = typeof bucket.reset_time === 'string' ? Date.parse(bucket.reset_time) : NaN;
      windows[key] = {
        remaining: typeof bucket.remaining_fraction === 'number' && Number.isFinite(bucket.remaining_fraction) ? clamp(bucket.remaining_fraction * 100) : null,
        resetAt: Number.isFinite(resetAt) ? resetAt : null
      };
    }
    return { name: group.name, models: group.description?.replace(/^Models within this group:\s*/i, ''), windows };
  }).filter(group => Object.keys(group.windows).length);
}

function readCodex(signal: AbortSignal) {
  return new Promise<QuotaGroup[]>((resolve, reject) => {
    const child = spawn(codexBinary, ['app-server', '--listen', 'stdio://'], { windowsHide: true, env: agentEnvironment() });
    const lines = createInterface({ input: child.stdout });
    let settled = false;
    const abort = () => finish(new Error('读取已取消。'));
    const timeout = setTimeout(() => finish(new Error('Codex 额度查询超时。')), requestTimeout);

    function finish(...[error, value]: [error: Error] | [error: null, value: QuotaGroup[]]) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      lines.close();
      child.stdin.end();
      child.kill();
      if (error) reject(error);
      else resolve(value);
    }

    const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);
    child.stdin.on('error', () => finish(new Error('无法连接 Codex 本机服务。')));
    child.stderr.resume();
    child.on('error', error => finish(new Error((error as NodeJS.ErrnoException).code === 'ENOENT' ? '找不到本机 Codex 命令。' : '无法启动 Codex 本机服务。')));
    child.on('close', () => finish(new Error('Codex 本机服务提前退出。')));
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) return abort();

    lines.on('line', line => {
      try {
        const message = JSON.parse(line);
        if (message.id === 1) {
          if (message.error) return finish(new Error('Codex 本机服务初始化失败。'));
          send({ method: 'initialized' });
          send({ id: 2, method: 'account/rateLimits/read' });
        } else if (message.id === 2) {
          if (message.error) return finish(new Error('Codex 未返回额度，请检查本机 ChatGPT 登录或网络。'));
          finish(null, codexQuotaGroups(message.result));
        }
      } catch {
        finish(new Error('Codex 返回了无法读取的额度数据。'));
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'ghostagent', version: '1.0.0' } } });
  });
}

async function readAntigravity(signal: AbortSignal) {
  let output;
  try {
    output = await runCommand(agyBinary, ['usage', '--json'], { signal, timeout: requestTimeout, env: agentEnvironment() });
  } catch {
    throw new Error('无法读取 Antigravity 额度，请检查本机 agy 和 Google 登录。');
  }
  return antigravityQuotaGroups(JSON.parse(output));
}

const liveReaders = { codex: readCodex, antigravity: readAntigravity };

function sampleProviders(now: number): QuotaSnapshot['providers'] {
  const window = (remaining: number, hours: number) => ({ remaining, resetAt: now + hours * 3_600_000 });
  return {
    codex: { checkedAt: now, error: null, groups: [
      { name: 'Codex 共享额度', windows: { short: window(72, 2), week: window(46, 55) } }
    ] },
    antigravity: { checkedAt: now, error: null, groups: [
      { name: 'Gemini Models', windows: { short: window(12, 1), week: window(64, 67) } },
      { name: 'Claude and GPT models', windows: { short: window(4, 3), week: window(38, 98) } }
    ] }
  };
}

export function createQuotaMonitor({ demo = false, readers = liveReaders }: { demo?: boolean; readers?: Record<string, QuotaReader> } = {}) {
  const controller = new AbortController();
  let revision = Date.now();
  const providers: QuotaSnapshot['providers'] = demo ? sampleProviders(revision)
    : Object.fromEntries(Object.keys(readers).map(key => [key, { groups: [], checkedAt: null, error: null }]));
  let lastAttempt: number | null = null;
  let active: Promise<void> | undefined;

  return {
    snapshot: (): QuotaSnapshot => ({ revision, loading: Boolean(active), providers }),
    refresh({ force = false } = {}) {
      const now = Date.now();
      if (demo || active || controller.signal.aborted || (!force && lastAttempt !== null && now - lastAttempt < quotaRefreshMs)) return;
      lastAttempt = now;
      const entries = Object.entries(readers);
      active = Promise.allSettled(entries.map(async ([, read]) => read(controller.signal)))
        .then(results => {
          const checkedAt = Date.now();
          results.forEach((result, index) => {
            const [key] = entries[index];
            if (result.status === 'fulfilled') providers[key] = { groups: result.value, checkedAt, error: null };
            else providers[key] = { ...providers[key], error: result.reason instanceof SyntaxError
              ? '工具返回的额度格式无法读取。' : result.reason.message };
          });
          revision++;
        }).finally(() => { active = undefined; });
      return active;
    },
    async close() {
      controller.abort();
      await active;
    }
  };
}
