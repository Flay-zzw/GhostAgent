import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { createQQController } from '../qq.ts';
import { repositoryTasks } from '../qq-git.ts';
import { openQQStore } from '../qq-store.ts';
import type { QQAnchor, QQStore } from '../qq-store.ts';

const current = 1_800_000_000_000;
const pairCode = 'ExampleBindingCode_345678';
type SentMessage = { target: QQAnchor; text: string };
const sender = (messageId: string, content: string, senderId = 'owner', kind = 'c2c') => ({ kind, senderId, content, messageId, replyTarget: { targetId: senderId } });

async function afterTask(state: QQStore, id: number) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const task = state.task(id);
    if (task?.result) return task.result;
    await delay(10);
  }
  assert.fail('任务未得到结果');
}

test('QQ 私聊绑定、查询、代理派发、任务回传与主动推送失败收件箱', async () => {
  const state = openQQStore(':memory:');
  const messages: SentMessage[] = [];
  const proactiveAttempts: string[] = [];
  const source = { id: 11, title: '公开的示例热点', summary: '测试摘要', name: '公开来源', sourceCount: 2 };
  const controller = createQQController({ state, pairCode, now: () => current, allowProactive: true,
    transport: { async send(target, text) {
      if (!target.msgId) { proactiveAttempts.push(text); throw new Error('平台暂不开放主动推送'); }
      messages.push({ target, text });
    } },
    content: { edition: () => ({ day: '2027-01-15', items: [source] }), pick: () => 21,
      article: id => ({ id, stage: 'layout', state: 'review', draft: { verdict: 'verified', title: '测试成稿', lead: '测试导语', sections: [], sources: [] } }) },
    quota: { refresh: async () => {}, snapshot: () => ({ revision: 1, loading: false, providers: { codex: { checkedAt: current, error: null, groups: [
      { name: '共享额度', windows: { short: { remaining: 80, resetAt: null }, week: { remaining: 4, resetAt: current + 60_000 } } }
    ] } } }) },
    git: repositoryTasks({}), summarize: async (kind, input) => `${kind} 已整理：${input.title}`
  });
  try {
    await controller.receive(sender('group', `绑定 ${pairCode}`, 'stranger', 'group'));
    await controller.receive(sender('bad', '绑定 wrong', 'stranger'));
    assert.equal(messages.length, 0);
    await controller.receive(sender('bind', `绑定：${pairCode}`));
    await controller.receive(sender('unknown', '额度', 'stranger'));
    assert.equal(messages.length, 1);
    await controller.receive(sender('rss', '今天的热点'));
    assert.match(messages.at(-1)?.text ?? '', /公开的示例热点/);
    await controller.receive(sender('quota', '额度'));
    assert.match(messages.at(-1)?.text ?? '', /5 小时剩余 80%[\s\S]+一周剩余 4%/);
    await controller.receive(sender('dispatch', 'Codex 1'));
    await controller.receive(sender('dispatch', 'Codex 1'));
    assert.match(await afterTask(state, 1), /codex 已整理/);
    assert.ok(messages.some(message => message.target.msgId === 'dispatch' && /完成/.test(message.text)));
    assert.equal(state.task(2), undefined);
    await controller.receive(sender('agy', 'Antigravity 1'));
    assert.match(await afterTask(state, 2), /antigravity 已整理/);
    await controller.receive(sender('make', '制作 1'));
    assert.match(await afterTask(state, 3), /图文已进入审核/);
    await controller.receive(sender('sub', '订阅'));
    await controller.tick();
    await controller.tick();
    assert.equal(proactiveAttempts.length, 2);
    assert.ok(proactiveAttempts.some(message => /即将用尽/.test(message)));
    await controller.receive(sender('inbox-one', '收件箱'));
    await controller.receive(sender('inbox-two', '收件箱'));
    assert.equal(state.unread(), undefined);
    assert.ok(messages.some(message => message.target.msgId === 'inbox-one' && /热点|即将用尽/.test(message.text)));
  } finally { await controller.close(); state.close(); }
});

test('GitHub 任务须由主人确认，提交内容变化后停止', async () => {
  const state = openQQStore(':memory:');
  state.bind('owner');
  const messages: SentMessage[] = [];
  const calls: string[] = [];
  let tree = 'tree-a';
  let head = 'head-a';
  const remote = 'https://github.com/example/project.git';
  const git = repositoryTasks({ project: { path: process.cwd(), remote, branch: 'main', files: ['README.md'] } }, {
    async run(_command, args) {
      const command = args.slice(2).join(' ');
      calls.push(command);
      if (command.startsWith('commit -m ')) head = 'head-b';
      const outputs: Record<string, string> = {
        'rev-parse --show-toplevel': process.cwd(), 'branch --show-current': 'main',
        'remote get-url --push --all origin': remote, 'rev-parse HEAD': head,
        [`ls-remote --refs ${remote} refs/heads/main`]: 'head-a\trefs/heads/main',
        'show -s --format=%P head-b': 'head-a', 'show -s --format=%T head-b': 'tree-b',
        'diff --cached --name-only -z --no-renames': 'README.md\0', 'write-tree': tree
      };
      return outputs[command] ?? '';
    }
  });
  const controller = createQQController({ state, git, now: () => current,
    transport: { async send(target, text) { messages.push({ target, text }); } },
    content: { edition: () => null, article: () => null, pick: () => null },
    quota: { refresh: () => undefined, snapshot: () => ({ revision: 0, loading: false, providers: {} }) } });
  try {
    await controller.receive(sender('plan', '提交 project 更新说明'));
    assert.match(messages.at(-1)?.text ?? '', /README\.md/);
    assert.equal(state.task(1)?.state, 'awaiting');
    await controller.receive(sender('other-confirm', '确认 1', 'stranger'));
    assert.equal(state.task(1)?.state, 'awaiting');
    tree = 'tree-b';
    await controller.receive(sender('confirm', '确认 1'));
    assert.match(await afterTask(state, 1), /发生了变化/);
    assert.ok(!calls.some(command => /^(commit|push)\b/.test(command)));
    await controller.receive(sender('plan-again', '提交 project 更新说明'));
    await controller.receive(sender('confirm-again', '确认 2'));
    assert.match(await afterTask(state, 2), /已将 project 的提交 head-b 推送/);
    assert.ok(calls.includes(`push ${remote} head-b:refs/heads/main`));
  } finally { await controller.close(); state.close(); }
});
