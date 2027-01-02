import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { runCommand } from '../src/agents/agents.ts';
import { createQQController } from '../src/qq/qq.ts';
import { createCodingTasks } from '../src/qq/qq-coding.ts';
import { repositoryTasks } from '../src/qq/qq-git.ts';
import { openQQStore } from '../src/qq/qq-store.ts';
import type { QQAnchor, QQStore } from '../src/qq/qq-store.ts';

const current = 1_800_000_000_000;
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
  let now = current;
  const messages: SentMessage[] = [];
  const proactiveAttempts: string[] = [];
  const source = { id: 11, title: '公开的示例热点', summary: '测试摘要', name: '公开来源', sourceCount: 2 };
  const controller = createQQController({ state, now: () => now, allowProactive: true,
    transport: { async send(target, text) {
      if (!target.msgId) { proactiveAttempts.push(text); throw new Error('平台暂不开放主动推送'); }
      messages.push({ target, text });
    } },
    content: { edition: () => ({ day: '2027-01-15', items: [source] }), pick: () => 21,
      article: id => ({ id, stage: 'layout', state: 'review', draft: { verdict: 'verified', title: '测试成稿', lead: '测试导语', sections: [], sources: [] } }) },
    quota: { refresh: async () => {}, snapshot: () => ({ revision: 1, loading: false, providers: { codex: { checkedAt: now, error: null, groups: [
      { name: '共享额度', windows: { short: { remaining: 80, resetAt: null }, week: { remaining: 4, resetAt: now + 60_000 } } }
    ] } } }) },
    git: repositoryTasks({}), summarize: async (kind, input) => `${kind} 已整理：${input.title}`
  });
  try {
    assert.ok(controller.startPairing());
    const invitation = controller.binding();
    assert.equal(invitation.status, 'waiting');
    const pairCode = invitation.code;
    await controller.receive(sender('group', `绑定 ${pairCode}`, 'stranger', 'group'));
    await controller.receive(sender('bad', '绑定 wrong', 'stranger'));
    assert.equal(messages.length, 0);
    await controller.receive(sender('bind', `绑定：${pairCode}`));
    await controller.receive(sender('unknown', '额度', 'stranger'));
    await controller.receive(sender('early', '额度'));
    assert.equal(messages.length, 1);
    assert.equal(state.get('owner'), undefined);
    const pending = controller.binding();
    assert.equal(pending.status, 'pending');
    assert.ok(messages[0].text.includes(pending.verification));
    assert.equal(await controller.approveBinding('wrong-request'), false);
    await controller.receive(sender('replay', `绑定 ${pairCode}`, 'stranger'));
    assert.equal(controller.binding().status, 'pending');
    assert.equal(messages.length, 1);
    now = invitation.expiresAt;
    assert.equal(await controller.approveBinding(pending.id), false);
    assert.equal(state.get('owner'), undefined);

    assert.ok(controller.startPairing());
    const cancelled = controller.binding();
    assert.equal(cancelled.status, 'waiting');
    assert.ok(controller.cancelPairing(cancelled.id));
    await controller.receive(sender('cancelled', `绑定 ${cancelled.code}`));
    assert.equal(controller.binding().status, 'unbound');
    assert.ok(controller.startPairing());
    const next = controller.binding();
    assert.equal(next.status, 'waiting');
    await controller.receive(sender('new-bind', `绑定 ${next.code}`));
    const approval = controller.binding();
    assert.equal(approval.status, 'pending');
    assert.equal(await controller.approveBinding(pending.id), false);
    assert.ok(await controller.approveBinding(approval.id));
    assert.equal(await controller.approveBinding(approval.id), false);
    assert.deepEqual(controller.binding(), { status: 'bound', openId: 'owner', boundAt: now, subscribed: false });
    assert.equal(controller.startPairing(), false);
    assert.match(messages.at(-1)?.text ?? '', /已绑定/);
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

test('QQ 编程任务按模型和强度编辑授权文件，并在私聊回复失效时回传或入箱', async () => {
  const root = await mkdtemp(join(process.cwd(), '.qq-coding-'));
  const state = openQQStore(':memory:');
  state.bind('owner');
  const messages: SentMessage[] = [];
  let calls = 0;
  let activeDelivery = true;
  const coding = createCodingTasks({ shop: { path: root, files: ['src/cart.ts', 'src/说明 file.ts'] } }, {
    async load() {
      return { codex: { options: [{ id: 'test-codex', name: 'Test Codex', efforts: ['medium'] }] },
        antigravity: { options: [{ id: 'test-agy', name: 'Test Antigravity', efforts: ['low'] }] } };
    }
  }, {
    async codex(prompt, _schema, selection = {}) {
      calls++;
      assert.match(prompt, /修复数量/);
      assert.deepEqual([selection.model, selection.effort, selection.textOnly], ['test-codex', 'medium', true]);
      return { summary: '已修复数量。', edits: [
        { path: 'src/cart.ts', find: 'export const count = 1;\n', replace: 'export const count = 2;\n' },
        { path: 'src/说明 file.ts', find: '', replace: 'export const note = "购物车";\n' }
      ] };
    },
    async antigravity(_prompt, _schema, selection = {}) {
      calls++;
      assert.deepEqual([selection.model, selection.effort], ['test-agy', 'low']);
      return { summary: '越权修改应被拒绝。', edits: [
        { path: 'src/cart.ts', find: '= 2', replace: '= 3' },
        { path: 'src/private.ts', find: '', replace: 'changed' }
      ] };
    }
  });
  const controller = createQQController({ state, coding, allowProactive: true, git: repositoryTasks({}),
    transport: { async send(target, text) {
      if (/^任务 \d+ · 编程任务/.test(text) && (target.msgId || !activeDelivery)) throw new Error('无法送达');
      messages.push({ target, text });
    } },
    content: { edition: () => null, article: () => null, pick: () => null },
    quota: { refresh: () => undefined, snapshot: () => ({ revision: 0, loading: false, providers: {} }) }
  });
  try {
    await runCommand('git', ['init', '-q', root]);
    await mkdir(join(root, 'src'));
    await writeFile(join(root, 'src/cart.ts'), 'export const count = 1;\r\nexport const unit = "件";');
    await writeFile(join(root, 'src/private.ts'), 'original');
    await controller.receive(sender('projects', '项目'));
    assert.match(messages.at(-1)?.text ?? '', /shop/);
    await controller.receive(sender('models', '模型 Codex'));
    assert.match(messages.at(-1)?.text ?? '', /test-codex \[medium\]/);
    await controller.receive(sender('stranger', '编程 Codex test-codex shop 修复数量', 'stranger'));
    await controller.receive(sender('denied', '编程 Codex test-codex@high shop 修复数量'));
    assert.match(messages.at(-1)?.text ?? '', /模型或强度不可用/);
    assert.equal(state.task(1), undefined);
    await controller.receive(sender('edit', '编程 Codex test-codex@medium shop 修复数量'));
    await controller.receive(sender('edit', '编程 Codex test-codex@medium shop 修复数量'));
    const first = await afterTask(state, 1);
    assert.match(first, /Codex · test-codex \/ medium/);
    assert.match(first, /已修改 2 个文件/);
    assert.equal(await readFile(join(root, 'src/cart.ts'), 'utf8'), 'export const count = 2;\r\nexport const unit = "件";');
    assert.equal(await readFile(join(root, 'src/说明 file.ts'), 'utf8'), 'export const note = "购物车";\n');
    assert.ok(messages.some(message => !message.target.msgId && message.target.targetId === 'owner' && /已修复数量/.test(message.text)));
    assert.equal(state.task(2), undefined);

    activeDelivery = false;
    await controller.receive(sender('invalid-edit', '编程 agy test-agy-low shop 检查其他文件'));
    assert.match(await afterTask(state, 2), /未经授权/);
    assert.equal(state.task(2)?.state, 'failed');
    assert.match(state.unread()?.content ?? '', /任务 2/);
    assert.equal(await readFile(join(root, 'src/cart.ts'), 'utf8'), 'export const count = 2;\r\nexport const unit = "件";');
    assert.equal(await readFile(join(root, 'src/private.ts'), 'utf8'), 'original');
    assert.equal(calls, 2);
  } finally {
    await controller.close();
    state.close();
    await rm(root, { recursive: true, force: true });
  }
});
