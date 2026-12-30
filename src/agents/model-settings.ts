import { agentEnvironment, agyBinary, queryCodex, runCommand } from './agents.ts';
import type { ModelSelection } from './agents.ts';

export const modelProviders = ['antigravity', 'codex'] as const;
export type ModelProvider = typeof modelProviders[number];
export type ModelSettings = Record<ModelProvider, ModelSelection>;
type ModelOption = { id: string; name: string; efforts: string[] };
type ProviderCatalog = { options: ModelOption[]; unavailable?: boolean };
export type ModelCatalog = Record<ModelProvider, ProviderCatalog>;

export const effortNames: Record<string, string> = {
  none: '无', minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高'
};
const supportedEfforts = Object.keys(effortNames);
const catalogMaxAge = 5 * 60_000;
const validModel = (id: string) => /^[a-z\d][a-z\d._:/-]{0,159}$/i.test(id);

type CodexModel = {
  model: string; displayName?: string; hidden?: boolean; supportedReasoningEfforts?: { reasoningEffort: string }[];
};

export function parseAntigravityModels(output: string) {
  const models = new Map<string, ModelOption>();
  for (const line of output.split(/\r?\n/)) {
    const [slug, label] = line.trim().split('\t', 2);
    if (!validModel(slug) || !label) continue;
    const effort = slug.match(/-(low|medium|high|xhigh|max)$/)?.[1];
    const id = effort ? slug.slice(0, -effort.length - 1) : slug;
    const name = effort ? label.replace(/\s*\((low|medium|high|xhigh|max)\)$/i, '') : label;
    const option = models.get(id) ?? { id, name, efforts: [] };
    if (effort && !option.efforts.includes(effort)) option.efforts.push(effort);
    models.set(id, option);
  }
  return [...models.values()].map(model => ({ ...model, efforts: supportedEfforts.filter(effort => model.efforts.includes(effort)) }));
}

async function readAntigravityModels(signal: AbortSignal) {
  const output = await runCommand(agyBinary, ['models'], { signal, timeout: 12_000, env: agentEnvironment() });
  const options = parseAntigravityModels(output);
  if (!options.length) throw new Error('Antigravity 未返回模型列表。');
  return options;
}

async function readCodexModels(signal: AbortSignal) {
  const options: ModelOption[] = [];
  let cursor: string | null | undefined;
  do {
    const page = await queryCodex<{ data?: CodexModel[]; nextCursor?: string | null }>(
      'model/list', { limit: 100, cursor, includeHidden: false }, signal);
    for (const model of page?.data ?? []) {
      if (model.hidden || typeof model.model !== 'string' || !validModel(model.model)) continue;
      if (options.some(option => option.id === model.model)) continue;
      options.push({ id: model.model, name: model.displayName || model.model,
        efforts: supportedEfforts.filter(effort => model.supportedReasoningEfforts?.some(item => item.reasoningEffort === effort)) });
    }
    cursor = page?.nextCursor;
  } while (cursor && !signal.aborted);
  if (!options.length) throw new Error('Codex 未返回模型列表。');
  return options;
}

export function createModelCatalog() {
  const readers = { antigravity: readAntigravityModels, codex: readCodexModels };
  const catalog: ModelCatalog = { antigravity: { options: [] }, codex: { options: [] } };
  const controller = new AbortController();
  let lastAttempt = 0;
  let pending: Promise<ModelCatalog> | undefined;
  return {
    async load(force = false) {
      if (pending) return pending;
      const now = Date.now();
      if ((!force && now - lastAttempt < catalogMaxAge) || controller.signal.aborted) return catalog;
      lastAttempt = now;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
      pending = Promise.all(modelProviders.map(async provider => {
        try { catalog[provider] = { options: await readers[provider](signal) }; }
        catch { catalog[provider] = { ...catalog[provider], unavailable: true }; }
      })).then(() => catalog).finally(() => { pending = undefined; });
      return pending;
    },
    async close() {
      controller.abort();
      await pending;
    }
  };
}

export function validateModelSettings(form: URLSearchParams, catalog: ModelCatalog, current: ModelSettings): ModelSettings | null {
  const settings: ModelSettings = { antigravity: {}, codex: {} };
  for (const provider of modelProviders) {
    const model = form.get(`${provider}-model`) || undefined;
    const effort = form.get(`${provider}-effort`) || undefined;
    if (model === current[provider].model && effort === current[provider].effort) {
      settings[provider] = current[provider];
      continue;
    }
    if (!model && !effort) continue;
    const option = catalog[provider].options.find(entry => entry.id === model);
    if (!option || (effort && !option.efforts.includes(effort))) return null;
    settings[provider] = { model, effort };
  }
  return settings;
}
