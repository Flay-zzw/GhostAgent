import { runAntigravity, runCodex } from '../src/agents/agents.ts';

const schema = { type: 'object', properties: { status: { type: 'string' } }, required: ['status'], additionalProperties: false };
const prompt = 'Reply with a JSON object whose status is exactly GHOSTAGENT_OK. Do not use tools.';
const chosen = process.argv[2];
const agents = ([['agy', runAntigravity], ['codex', runCodex]] as const).filter(([name]) => !chosen || name === chosen);
if (!agents.length) {
  console.error('用法：npm run check:agents [-- agy|codex]');
  process.exitCode = 1;
}
await Promise.all(agents.map(async ([name, run]) => {
  try {
    const response = await run<{ status: string }>(prompt, schema, { timeout: 60_000 });
    if (response.status !== 'GHOSTAGENT_OK') throw new Error('收到了不同的结果。');
    console.log(`${name}: 实际调用成功`);
  } catch (error) {
    console.error(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}));
