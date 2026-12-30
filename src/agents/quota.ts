import { agentEnvironment, agyBinary, queryCodex, runCommand } from './agents.ts';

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

async function readCodex(signal: AbortSignal) {
  return codexQuotaGroups(await queryCodex<CodexQuotaResult>('account/rateLimits/read', undefined, signal));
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

export function createQuotaMonitor({ readers = liveReaders }: { readers?: Record<string, QuotaReader> } = {}) {
  const controller = new AbortController();
  let revision = Date.now();
  const providers: QuotaSnapshot['providers'] =
    Object.fromEntries(Object.keys(readers).map(key => [key, { groups: [], checkedAt: null, error: null }]));
  let lastAttempt: number | null = null;
  let active: Promise<void> | undefined;

  return {
    snapshot: (): QuotaSnapshot => ({ revision, loading: Boolean(active), providers }),
    refresh({ force = false } = {}) {
      const now = Date.now();
      if (active || controller.signal.aborted || (!force && lastAttempt !== null && now - lastAttempt < quotaRefreshMs)) return;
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
