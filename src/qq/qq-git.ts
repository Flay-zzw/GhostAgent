import { realpath } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { agentEnvironment, runCommand } from '../agents/agents.ts';

export class CommandError extends Error {}

export type RepositoryProject = { path: string; remote: string; branch: string; files: string[] };
export type PublishPlan = { alias: string; message: string; head: string; tree: string; files: string[]; branch: string; remote: string };
export type RepositoryTasks = ReturnType<typeof repositoryTasks>;

const github = /^(?:https:\/\/github\.com\/|git@github\.com:)[\w.-]+\/[\w.-]+$/i;
const branchName = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,100}$/;
const allowedFile = (path: unknown) => typeof path === 'string' && path.length <= 200 && !isAbsolute(path) &&
  !/[\\:\x00-\x1f]/.test(path) && path.split('/').every(part => part && part !== '.' && part !== '..');
const normalize = (path: string) => process.platform === 'win32' ? path.replaceAll('\\', '/').toLowerCase() : path;

export function repositoryTasks(projects: Record<string, RepositoryProject>, { run = runCommand } = {}) {
  async function inspect(alias: string, signal: AbortSignal) {
    const project = Object.hasOwn(projects, alias) ? projects[alias] : null;
    if (!project || !isAbsolute(project.path ?? '') || !github.test(project.remote ?? '') ||
        !branchName.test(project.branch ?? '') || !Array.isArray(project.files) || !project.files.length ||
        !project.files.every(allowedFile)) throw new CommandError('这个仓库尚未配置可提交的分支和文件。');
    const cwd = await realpath(project.path);
    const execute = (...args: string[]) => run('git', ['-C', cwd, ...args], { signal, timeout: 30_000, env: agentEnvironment() });
    const git = async (...args: string[]) => (await execute(...args)).trim();
    const root = await realpath(await git('rev-parse', '--show-toplevel'));
    if (normalize(root) !== normalize(cwd)) throw new CommandError('项目路径须指向 Git 仓库根目录。');
    await git('check-ref-format', '--branch', project.branch);
    const branch = await git('branch', '--show-current');
    const remote = await git('remote', 'get-url', '--push', '--all', 'origin');
    if (branch !== project.branch || remote !== project.remote) throw new CommandError('当前分支或 origin 推送地址与授权配置不符。');
    if (await git('ls-files', '--unmerged')) throw new CommandError('仓库存在未解决的合并冲突。');
    const files = (await execute('diff', '--cached', '--name-only', '-z', '--no-renames')).split('\0').filter(Boolean);
    if (!files.length) throw new CommandError('当前没有已暂存的文件。');
    if (files.some(file => !project.files.includes(file))) throw new CommandError('暂存区含有授权清单之外的文件。');
    const head = await git('rev-parse', 'HEAD');
    const tree = await git('write-tree');
    return { git, head, tree, files, branch, remote };
  }

  return {
    async preview(alias: string, message: string, signal: AbortSignal): Promise<PublishPlan> {
      const { head, tree, files, branch, remote } = await inspect(alias, signal);
      return { alias, message, head, tree, files, branch, remote };
    },
    async publish(plan: PublishPlan, signal: AbortSignal) {
      const { git, ...current } = await inspect(plan.alias, signal);
      if ((['head', 'tree', 'branch', 'remote'] as const).some(key => current[key] !== plan[key])) {
        throw new CommandError('仓库在确认前发生了变化，请重新创建提交预览。');
      }
      const ref = `refs/heads/${current.branch}`;
      const remoteHead = (await git('ls-remote', '--refs', current.remote, ref)).split(/\s+/)[0];
      if (remoteHead !== current.head) throw new CommandError('本地 HEAD 与 GitHub 分支不同步，请先在本机处理。');
      await git('commit', '-m', plan.message);
      const commit = await git('rev-parse', 'HEAD');
      try {
        const parents = await git('show', '-s', '--format=%P', commit);
        const tree = await git('show', '-s', '--format=%T', commit);
        if (parents !== current.head || tree !== current.tree || await git('remote', 'get-url', '--push', '--all', 'origin') !== current.remote) {
          throw new CommandError(`已生成本地提交 ${commit.slice(0, 10)}，提交内容或远端与确认记录不一致。请在本机检查。`);
        }
        await git('push', current.remote, `${commit}:${ref}`);
      } catch (error) {
        if (error instanceof CommandError) throw error;
        throw new CommandError(`本地提交 ${commit.slice(0, 10)} 已生成。GitHub 推送未确认成功，请在本机检查远端。`);
      }
      return `已将 ${plan.alias} 的提交 ${commit.slice(0, 10)} 推送到 ${current.branch}。`;
    }
  };
}
