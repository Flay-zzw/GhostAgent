import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const agentFiles = ['schema.json', 'settings.json', 'result.json'];
const maximumOutput = 3 * 1024 * 1024;
export const agentTimeout = 4 * 60_000;

type AgentOptions = { signal?: AbortSignal; timeout?: number };
type CommandOptions = AgentOptions & { cwd?: string; input?: string; env?: NodeJS.ProcessEnv };
type EditorOptions = AgentOptions & { domains?: string[]; textOnly?: boolean };

export function runCommand(command: string, args: string[], { cwd, input = '', signal, timeout = agentTimeout, env = process.env }: CommandOptions = {}) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, windowsHide: true });
    const stdout: Buffer[] = [];
    let size = 0;
    let stderr = '';
    let failure: Error | undefined;
    const cancel = (message: string) => {
      failure ??= new Error(message);
      child.kill();
    };
    const abort = () => cancel('服务已停止，可在重新启动后重试。');
    const timer = setTimeout(() => cancel('调用超时，请稍后重试。'), timeout);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size <= maximumOutput) stdout.push(chunk);
      else cancel('工具输出超过限制。');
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
const projectAgy = process.platform === 'win32' ? fileURLToPath(new URL('./data/tools/agy.exe', import.meta.url)) : null;
export const agyBinary = process.env.AGY_BIN || [projectAgy, defaultAgy].find(path => path && existsSync(path)) || 'agy';
export const codexBinary = process.env.CODEX_BIN || 'codex';
export const agentEnvironment = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^QQ_/i.test(key)));

export function runAntigravity<T = unknown>(prompt: string, schema: object, { signal, domains = [], timeout }: EditorOptions = {}): Promise<T> {
  return inAgentDirectory(schema, async (cwd, schemaPath) => {
    const settings = join(cwd, 'settings.json');
    await writeFile(settings, JSON.stringify({
      toolPermission: 'request-review',
      permissions: {
        allow: domains.map(domain => `read_url(${domain})`),
        deny: ['read_file(*)', 'write_file(*)', 'command(*)', 'unsandboxed(*)', 'mcp(*)',
          'execute_url(*)', 'download_url(*)', ...(!domains.length ? ['read_url(*)'] : [])]
      }
    }));
    const output = await runCommand(agyBinary, ['--mode', 'default', '--settings', settings, '--disable-slash-commands',
      '--input-format', 'stream-json', '--output-format', 'stream-json', '--json-schema', schemaPath], {
      cwd, signal, timeout, env: agentEnvironment(),
      input: `${JSON.stringify({ event: 'user', message: { content: prompt } })}\n`
    });
    const result = output.trim().split(/\r?\n/).map(line => JSON.parse(line))
      .findLast(event => event.event === 'result')?.result;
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
