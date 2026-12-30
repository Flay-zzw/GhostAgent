import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';

const agentFiles = ['schema.json', 'settings.json', 'result.json'];
const maximumOutput = 3 * 1024 * 1024;
export const agentTimeout = 4 * 60_000;

type AgentOptions = { signal?: AbortSignal; timeout?: number };
export type AgentUsage = { input?: number; output?: number; cached?: number; cacheWrite?: number; reasoning?: number; total?: number };
export type AgentCall = { model?: string; effort?: string; usage?: AgentUsage; complete?: boolean; skipped?: boolean };
export type SourceOperation = AgentCall & {
  kind: 'read-original' | 'discover' | 'discover-news' | 'read-alternatives' | 'draft' | 'redraft';
  startedAt: number; endedAt?: number; failed?: boolean;
};
export type AgentTelemetry = AgentCall & { operations?: SourceOperation[] };
export type ReportTelemetry = (telemetry: AgentTelemetry) => void;
type CommandOptions = AgentOptions & { cwd?: string; input?: string; env?: NodeJS.ProcessEnv; onLine?: (line: string) => void };
export type ModelSelection = { model?: string; effort?: string };
type EditorOptions = AgentOptions & ModelSelection & { textOnly?: boolean; onTelemetry?: ReportTelemetry };

export function runCommand(command: string, args: string[], { cwd, input = '', signal, timeout = agentTimeout, env = process.env, onLine }: CommandOptions = {}) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, windowsHide: true });
    const stdout: Buffer[] = [];
    let size = 0;
    let stderr = '';
    let failure: Error | undefined;
    const decoder = onLine && new StringDecoder('utf8');
    let pending = '';
    const cancel = (message: string) => {
      failure ??= new Error(message);
      child.kill();
    };
    const abort = () => cancel(signal?.reason?.name === 'TimeoutError' ? '调用超时，请稍后重试。' : '服务已停止，可在重新启动后重试。');
    const timer = setTimeout(() => cancel('调用超时，请稍后重试。'), timeout);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > maximumOutput) return cancel('工具输出超过限制。');
      stdout.push(chunk);
      if (decoder && onLine) {
        const lines = (pending + decoder.write(chunk)).split('\n');
        pending = lines.pop() ?? '';
        for (const line of lines) onLine(line);
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-5000); });
    child.stdin.on('error', () => {}); // A process that exits early closes stdin before reporting its error.
    child.on('error', error => {
      failure ??= (error as NodeJS.ErrnoException).code === 'ENOENT'
        ? new Error(`找不到 ${command}。请检查安装位置和 PATH。`)
        : error;
    });
    child.on('close', code => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (decoder && onLine) {
        pending += decoder.end();
        if (pending) onLine(pending);
      }
      if (failure) return reject(failure);
      if (code !== 0) {
        const details = stderr.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' ').slice(0, 500);
        return reject(new Error(details || `工具退出，错误码 ${code}。`));
      }
      resolve(Buffer.concat(stdout).toString('utf8'));
    });
    child.stdin.end(input, 'utf8');
  });
}

async function inAgentDirectory<T>(schema: object, run: (directory: string, schemaPath: string) => Promise<T>) {
  const directory = await mkdtemp(join(tmpdir(), 'ghostagent-'));
  const schemaPath = join(directory, 'schema.json');
  try {
    await writeFile(schemaPath, JSON.stringify(schema));
    return await run(directory, schemaPath);
  } finally {
    await Promise.all(agentFiles.map(file => unlink(join(directory, file)).catch(() => {})));
    await rmdir(directory).catch(() => {});
  }
}

const defaultAgy = process.platform === 'win32' && process.env.LOCALAPPDATA
  ? join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe') : null;
const projectAgy = process.platform === 'win32' ? fileURLToPath(new URL('../../data/tools/agy.exe', import.meta.url)) : null;
export const agyBinary = process.env.AGY_BIN || [projectAgy, defaultAgy].find(path => path && existsSync(path)) || 'agy';
export const codexBinary = process.env.CODEX_BIN || 'codex';
export const agentEnvironment = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^QQ_/i.test(key)));

export function queryCodex<T>(method: string, params: object | undefined, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const child = spawn(codexBinary, ['app-server', '--listen', 'stdio://'], { windowsHide: true, env: agentEnvironment() });
    const lines = createInterface({ input: child.stdout });
    let settled = false;
    const abort = () => finish(new Error('读取已取消。'));
    const timeout = setTimeout(() => finish(new Error('Codex 查询超时。')), 20_000);

    function finish(...[error, value]: [error: Error] | [error: null, value: T]) {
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
          send({ id: 2, method, params });
        } else if (message.id === 2) {
          if (message.error) return finish(new Error('Codex 查询失败，请检查本机 ChatGPT 登录或网络。'));
          finish(null, message.result as T);
        }
      } catch {
        finish(new Error('Codex 返回了无法读取的数据。'));
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'ghostagent', version: '1.0.0' } } });
  });
}

function parseAgentLine(line: string) {
  try { return JSON.parse(line); } catch { return null; }
}

function modelName(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 160) : undefined;
}

function tokenCount(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function antigravityUsage(usage: Record<string, unknown> | undefined): AgentUsage {
  return { input: tokenCount(usage?.input_tokens), output: tokenCount(usage?.output_tokens),
    reasoning: tokenCount(usage?.thinking_tokens), cached: tokenCount(usage?.cache_read_tokens), total: tokenCount(usage?.total_tokens) };
}

export function antigravityTelemetry(onTelemetry: ReportTelemetry) {
  let model: string | undefined;
  const steps = new Map<number, AgentUsage>();
  return (line: string) => {
    const event = parseAgentLine(line);
    if (event?.event === 'init') {
      model = modelName(event.init?.model);
      onTelemetry({ model });
    } else if (event?.event === 'step_update') {
      const step = event.step_update;
      if (step?.state !== 'DONE' || !step.usage || !Number.isSafeInteger(step.step_index)) return;
      steps.set(step.step_index, antigravityUsage(step.usage));
      const usage: AgentUsage = {};
      for (const entry of steps.values()) {
        for (const key of Object.keys(entry) as (keyof AgentUsage)[]) {
          const count = entry[key];
          if (count !== undefined) usage[key] = (usage[key] ?? 0) + count;
        }
      }
      onTelemetry({ model, usage, complete: false });
    } else if (event?.event === 'result' && event.result?.usage) {
      const usage = antigravityUsage(event.result.usage);
      if (Object.values(usage).some(value => value !== undefined)) {
        onTelemetry({ model: modelName(event.result.model) ?? model, usage, complete: usage.total !== undefined });
      }
    }
  };
}

export function runAntigravity<T = unknown>(prompt: string, schema: object, { signal, timeout, onTelemetry, model, effort, textOnly = false }: EditorOptions = {}): Promise<T> {
  return inAgentDirectory(schema, async (cwd, schemaPath) => {
    const settings = join(cwd, 'settings.json');
    await writeFile(settings, JSON.stringify({
      toolPermission: textOnly ? 'strict' : 'request-review',
      ...(textOnly ? { agentMode: '', allowNonWorkspaceAccess: false, historySize: 0 } : {}),
      permissions: {
        ...(textOnly ? { allow: [], ask: [] } : {}),
        deny: ['read_file(*)', 'write_file(*)', 'command(*)', 'unsandboxed(*)', 'mcp(*)',
          'execute_url(*)', 'download_url(*)', 'read_url(*)']
      }
    }));
    const env = agentEnvironment();
    // The stream includes the selected model only when --model is passed. Resolve the current choice without running a turn.
    const selection = !model && onTelemetry && await runCommand(agyBinary, ['--print', '/model', '--output-format', 'json'], {
      cwd, signal, timeout: 8000, env
    }).then(parseAgentLine).catch(() => null);
    const selected = model || modelName(selection?.command?.data?.id);
    const output = await runCommand(agyBinary, ['--settings', settings, '--disable-slash-commands', ...(selected ? ['--model', selected] : []),
      ...(effort ? ['--effort', effort] : []),
      '--input-format', 'stream-json', '--output-format', 'stream-json', '--json-schema', schemaPath], {
      cwd, signal, timeout, env, onLine: onTelemetry && antigravityTelemetry(onTelemetry),
      input: `${JSON.stringify({ event: 'user', message: { content: prompt } })}\n`
    });
    const result = output.trim().split(/\r?\n/).map(parseAgentLine).findLast(event => event?.event === 'result')?.result;
    if (result?.status !== 'SUCCESS') throw new Error(result?.error || 'Antigravity 未返回成功结果。');
    return result.structured_output ?? JSON.parse(result.response);
  });
}

export function runCodex<T = unknown>(prompt: string, schema: object, { signal, timeout, textOnly = false }: EditorOptions = {}): Promise<T> {
  return inAgentDirectory(schema, async (cwd, schemaPath) => {
    const result = join(cwd, 'result.json');
    const restrictions = textOnly ? ['--disable', 'shell_tool', '--disable', 'unified_exec', '--disable', 'browser_use',
      '--disable', 'in_app_browser', '-c', 'web_search="disabled"'] : [];
    await runCommand(codexBinary, ['-a', 'never', 'exec', '--sandbox', 'read-only', '--skip-git-repo-check',
      '--ignore-user-config', '--ephemeral', '--no-subagents', '--color', 'never',
      ...restrictions, '--output-schema', schemaPath, '--output-last-message', result, '-'], { cwd, signal, timeout, input: prompt, env: agentEnvironment() });
    return JSON.parse(await readFile(result, 'utf8'));
  });
}

function codexUsage(total: Record<string, unknown>): AgentUsage {
  return { input: tokenCount(total.inputTokens), output: tokenCount(total.outputTokens), cached: tokenCount(total.cachedInputTokens),
    cacheWrite: tokenCount(total.cacheWriteInputTokens), reasoning: tokenCount(total.reasoningOutputTokens), total: tokenCount(total.totalTokens) };
}

export function runCodexTask<T>(prompt: string, schema: object, { signal, timeout = agentTimeout, onTelemetry, model: selectedModel, effort }: EditorOptions = {}): Promise<T> {
  return inAgentDirectory(schema, cwd => new Promise<T>((resolve, reject) => {
    const disabled = ['shell_tool', 'unified_exec', 'browser_use', 'in_app_browser', 'apps', 'plugins', 'hooks', 'multi_agent', 'multi_agent_v2'];
    const args = ['app-server', '--listen', 'stdio://', '-c', 'web_search="disabled"', '-c', 'mcp_servers={}',
      ...disabled.flatMap(feature => ['--disable', feature])];
    const child = spawn(codexBinary, args, { cwd, env: agentEnvironment(), windowsHide: true });
    let finished = false;
    let size = 0;
    let threadId: string | undefined;
    let model: string | undefined;
    let usage: AgentUsage | undefined;
    let answer: string | undefined;
    const timer = setTimeout(() => finish(new Error('调用超时，请稍后重试。')), timeout);
    const abort = () => finish(new Error('服务已停止，可在重新启动后重试。'));
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > maximumOutput) finish(new Error('工具输出超过限制。'));
    });
    const lines = createInterface({ input: child.stdout });

    function finish(...[error, result]: [Error] | [null, T]) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      lines.close();
      child.stdin.end();
      child.kill();
      if (error) reject(error);
      else resolve(result);
    }

    const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);
    const report = (complete = false) => onTelemetry?.({ model, effort, usage, complete });
    child.stderr.resume();
    child.stdin.on('error', () => finish(new Error('无法连接 Codex 本机服务。')));
    child.on('error', error => finish(new Error((error as NodeJS.ErrnoException).code === 'ENOENT' ? '找不到本机 Codex 命令。' : '无法启动 Codex 本机服务。')));
    child.on('close', code => finish(new Error(`Codex 本机服务提前退出（${code}）。`)));
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) return abort();

    lines.on('line', line => {
      if (finished) return;
      const message = parseAgentLine(line);
      if (!message) return;
      const { id, result, error, method, params } = message;
      if (error && [1, 2, 3].includes(id)) return finish(new Error(error.message || 'Codex 请求失败。'));
      if (id === 1) {
        send({ method: 'initialized' });
        send({ id: 2, method: 'thread/start', params: { cwd, sandbox: 'read-only', approvalPolicy: 'never', ephemeral: true, model: selectedModel } });
      } else if (id === 2) {
        threadId = result?.thread?.id;
        if (!threadId) return finish(new Error('Codex 未返回编辑会话。'));
        model = modelName(result.model);
        report();
        send({ id: 3, method: 'turn/start', params: { threadId, effort, input: [{ type: 'text', text: prompt }], outputSchema: schema } });
      } else if (id !== undefined && method) {
        send({ id, error: { code: -32601, message: '此任务不接受服务端发起的请求。' } });
      } else if (threadId && params?.threadId === threadId) {
        if (method === 'thread/tokenUsage/updated' && params.tokenUsage?.total) {
          usage = codexUsage(params.tokenUsage.total);
          report();
        } else if (method === 'model/rerouted') {
          const from = modelName(params.fromModel);
          const to = modelName(params.toModel);
          if (to) model = from && to !== from ? `${from} → ${to}` : to;
          report();
        } else if (method === 'item/completed' && params.item?.type === 'agentMessage' && params.item.phase !== 'commentary') {
          answer = params.item.text;
        } else if (method === 'turn/completed') {
          if (params.turn?.status !== 'completed') return finish(new Error(params.turn?.error?.message || 'Codex 未完成任务。'));
          report(usage?.total !== undefined);
          if (!answer) return finish(new Error('Codex 未返回任务结果。'));
          try { finish(null, JSON.parse(answer)); } catch { finish(new Error('Codex 返回的结果格式无效。')); }
        }
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'ghostagent', version: '1.0.0' } } });
  }));
}
