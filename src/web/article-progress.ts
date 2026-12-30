import { articleStages, completedArticleSteps, isWorking } from '../editorial/editorial.ts';
import { effortNames } from '../agents/model-settings.ts';
import { articlePath, escape as e, icon } from './ui.ts';
import type { ArticleAttempt, ArticleStage, EditorialArticle } from '../editorial/editorial.ts';
import type { SourceOperation } from '../agents/agents.ts';

export const articleStageNames = { write: '查源写稿', layout: '图文排版', cover: '生成封面' };
const providers = { write: 'Antigravity', layout: 'Codex', cover: 'Codex' };
const stageStates = {
  pending: '未开始', queued: '排队中', running: '进行中', done: '已完成',
  failed: '失败', unverified: '待核实', interrupted: '已中断'
};
const number = new Intl.NumberFormat('zh-CN');
const operationNames: Record<SourceOperation['kind'], string> = {
  'read-original': '读取已有来源', discover: '搜索公开替代来源', 'discover-news': '查询公开新闻索引', 'read-alternatives': '读取替代来源正文',
  draft: '核实并写稿', redraft: '用补充来源重新核实'
};

function duration(ms: number) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  if (seconds < 1) return `${Math.max(0, ms)} 毫秒`;
  if (seconds < 60) return `${seconds} 秒`;
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}

function sourceOperations(operations: SourceOperation[] | undefined, active: boolean) {
  if (!operations?.length) return '';
  return `<ol class="source-operations">${operations.map(operation => {
    const { kind, startedAt, endedAt, failed, model, usage } = operation;
    const local = kind === 'read-original' || kind === 'read-alternatives' || kind === 'discover-news';
    const running = active && endedAt === undefined;
    return `<li><strong>${operationNames[kind]}</strong><span>${failed ? '失败' : endedAt !== undefined ? '完成' : running ? '进行中' : '已中断'}</span>
      <p>${e(local ? (kind === 'discover-news' ? '新闻索引' : '本地读取') : model ?? '模型未记录')} · ${local ? '0 Token' : usage?.total === undefined ? 'Token 未记录' : `${number.format(usage.total)} Token`}
      · <span${running ? ` data-started-at="${startedAt}"` : ''}>${endedAt !== undefined ? duration(endedAt - startedAt) : running ? '计时中' : '耗时未记录'}</span></p></li>`;
  }).join('')}</ol>`;
}

function metrics(stage: ArticleStage, attempt?: ArticleAttempt, unrecorded = false) {
  const { telemetry, started_at, finished_at, state } = attempt ?? {};
  const active = state === 'running';
  const usage = telemetry?.usage;
  const local = stage === 'cover' && (attempt?.state === 'done' && telemetry === null || !attempt && unrecorded);
  const skipped = telemetry?.skipped;
  const empty = active ? '等待上报' : attempt || unrecorded ? '未记录' : '—';
  const model = local ? '本地渲染' : skipped ? '未调用' : telemetry?.model ?? empty;
  const total = local || skipped ? (attempt || unrecorded ? '0' : '—') : usage?.total === undefined ? empty
    : `${number.format(usage.total)}${telemetry?.complete ? '' : active ? '（累计中）' : '（部分记录）'}`;
  const elapsed = finished_at != null && started_at !== undefined ? duration(finished_at - started_at) : active ? '计时中' : empty;
  const details = [
    ['输入', usage?.input], ['输出', usage?.output], ['缓存读取', usage?.cached],
    ['缓存写入', usage?.cacheWrite], ['推理', usage?.reasoning]
  ] as const;
  return `<dl class="attempt-metrics"><div><dt>模型</dt><dd>${e(model)}</dd></div>
    ${telemetry?.effort ? `<div><dt>推理强度</dt><dd>${e(effortNames[telemetry.effort] ?? telemetry.effort)}</dd></div>` : ''}
    <div><dt>总 Token</dt><dd>${total}</dd></div>
    <div><dt>耗时</dt><dd${active ? ` data-started-at="${started_at}"` : ''}>${elapsed}</dd></div></dl>
    ${usage ? `<dl class="token-breakdown">${details.map(([label, value]) => value === undefined ? ''
      : `<div><dt>${label}</dt><dd>${number.format(value)}</dd></div>`).join('')}</dl>` : ''}
    ${sourceOperations(telemetry?.operations, active)}`;
}

export function renderArticleProgress(article: EditorialArticle, attempts: ArticleAttempt[]) {
  const completed = completedArticleSteps(article);
  const percent = Math.round(100 * completed / articleStages.length);
  const working = isWorking(article);
  const recorded = attempts.filter(attempt => !(attempt.stage === 'cover' && attempt.state === 'done' && !attempt.telemetry) && !attempt.telemetry?.skipped);
  const totals = recorded.flatMap(attempt => attempt.telemetry?.usage?.total ?? []);
  const partial = working || recorded.some(attempt => !attempt.telemetry?.complete) || articleStages.slice(0, Math.min(completed, 2))
    .some(stage => !recorded.some(attempt => attempt.stage === stage));
  const total = totals.length ? `<span class="production-total">${partial ? '已记录 Token' : '总 Token'} <strong>${number.format(totals.reduce((sum, count) => sum + count, 0))}</strong></span>` : '';
  return `<section class="panel panel-accent-cobalt production-progress" aria-labelledby="production-heading"${working ? ` data-progress-url="${articlePath(article.id)}/progress.json" data-draft-ready="${article.draft?.verdict === 'verified'}"` : ''}>
    <header class="production-header"><div><span class="panel-stage-label">流水线执行遥测</span><h2 id="production-heading">${icon('layers')}制作进度</h2></div>${total}</header>
    <div class="production-meter"><progress value="${completed}" max="${articleStages.length}" aria-label="图文制作进度">${percent}%</progress>
    <span aria-live="polite">${percent}%<span class="production-count"> · 已完成 ${completed}/${articleStages.length} 步</span></span></div>
    <ol class="production-steps">${articleStages.map((stage, index) => {
      const runs = attempts.filter(attempt => attempt.stage === stage);
      const latest = runs.at(-1);
      const current = stage === article.stage && completed < articleStages.length;
      const status = index < completed ? 'done' : current && article.state === 'failed' && latest?.state === 'interrupted'
        ? 'interrupted' : current && (article.state === 'queued' || article.state === 'running' || article.state === 'failed' || article.state === 'unverified')
        ? article.state : 'pending';
      const shown = status === 'pending' || status === 'queued' ? undefined : latest;
      const prior = shown ? runs.slice(0, -1) : runs;
      const provider = stage === 'cover' && status === 'done' && !shown?.telemetry ? 'GhostAgent' : providers[stage];
      return `<li class="production-step" data-step-state="${status}"${current ? ' aria-current="step"' : ''}>
        <header class="production-step-head"><div><h3><span class="step-index">0${index + 1}</span>${articleStageNames[stage]}</h3><span class="step-provider-pill">${provider}</span></div><span class="step-state">${stageStates[status]}</span></header>
        ${metrics(stage, shown, status === 'done' || status === 'failed' || status === 'unverified')}
        ${prior.length ? `<details data-attempt-history="${stage}"><summary>${prior.length} 次历史执行</summary><ol class="attempt-history">${prior.map((attempt, attemptIndex) =>
          `<li><p>第 ${attemptIndex + 1} 次 · ${stageStates[attempt.state]}</p>${metrics(stage, attempt)}</li>`).join('')}</ol></details>` : ''}</li>`;
    }).join('')}</ol></section>`;
}
