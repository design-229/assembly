import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadConfig, checkModelPolicy, eventsUrl, parseArgs, parseUntil } from '../src/config.mjs';
import { parseTestCounts, gate, detectCommands, findUiRules } from '../src/repo.mjs';
import { checkCommand, writeBlockReason, readTools, writeTools, TEST_FILE } from '../src/tools.mjs';
import { parseTextToolCall, parseToolArgs, compact, runAgent } from '../src/agent.mjs';
import { Logger } from '../src/logger.mjs';
import { UsageTracker } from '../src/llm.mjs';
import { parseRepoSlug } from '../src/git.mjs';
import { renderFactoryMd } from '../src/factorymd.mjs';

test('config: model policy rejects proprietary frontier models', () => {
  const ok = loadConfig({}, { ASSEMBLY_MODEL: 'qwen2.5-coder:32b' }, os.tmpdir());
  assert.deepEqual(checkModelPolicy(ok), []);
  const bad = loadConfig({}, { ASSEMBLY_MODEL: 'claude-sonnet-5-5' }, os.tmpdir());
  assert.ok(checkModelPolicy(bad).length);
  const badUrl = loadConfig({}, { ASSEMBLY_MODEL: 'x', ASSEMBLY_LLM_BASE_URL: 'https://api.anthropic.com/v1' }, os.tmpdir());
  assert.ok(checkModelPolicy(badUrl).length);
});

test('config: dashboard URL normalisation and args', () => {
  assert.equal(eventsUrl('10.0.0.5'), 'http://10.0.0.5:8787/v1/events');
  assert.equal(eventsUrl('http://h:9000/'), 'http://h:9000/v1/events');
  assert.equal(eventsUrl('http://h:8787/v1/events'), 'http://h:8787/v1/events');
  assert.equal(eventsUrl('https://floor.example.com/v1/events'), 'https://floor.example.com/v1/events');
  assert.equal(eventsUrl('https://floor.example.com'), 'https://floor.example.com/v1/events');
  assert.equal(eventsUrl('10.0.0.5:9000'), 'http://10.0.0.5:9000/v1/events');
  assert.deepEqual(parseArgs(['run', '--repo', 'u', '--resume', '--x=1']), { _: ['run'], repo: 'u', resume: true, x: '1' });
  const t = parseUntil('17:30', new Date('2026-12-12T10:00:00'));
  assert.equal(new Date(t).getHours(), 17);
});

test('repo: parses Vitest and Jest summaries across packages', () => {
  const out = `apps/api test:  Test Files  3 passed (3)\napps/api test:       Tests  41 passed | 3 failed (44)\napps/web test:       Tests  10 passed (10)`;
  assert.deepEqual(parseTestCounts(out), { passed: 51, failed: 3 });
  assert.deepEqual(parseTestCounts('Tests:       2 failed, 8 passed, 10 total'), { passed: 8, failed: 2 });
  assert.deepEqual(parseTestCounts('ℹ tests 3\nℹ pass 2\nℹ fail 1\n'), { passed: 2, failed: 1 });
  assert.equal(parseTestCounts('nothing here'), null);
});

test('repo: push gate never allows things to get worse than baseline', () => {
  const base = { results: [{ name: 'typecheck', ok: true }, { name: 'test', ok: true }, { name: 'build', ok: false }], tests: { passed: 5, failed: 0 } };
  const cur = (t, tc, b, tests) => ({ results: [{ name: 'typecheck', ok: tc }, { name: 'test', ok: t }, { name: 'build', ok: b }], tests });
  assert.equal(gate(cur(true, true, false), base).ok, true, 'build was already broken');
  assert.deepEqual(gate(cur(false, true, true, { passed: 5, failed: 1 }), base).failing, ['test']);
  assert.deepEqual(gate(cur(true, false, true), base).failing, ['typecheck']);
  const baseFailing = { results: [{ name: 'test', ok: false }], tests: { passed: 5, failed: 2 } };
  assert.equal(gate({ results: [{ name: 'test', ok: false }], tests: { passed: 9, failed: 2 } }, baseFailing).ok, true);
  assert.equal(gate({ results: [{ name: 'test', ok: false }], tests: { passed: 9, failed: 3 } }, baseFailing).ok, false);
});

test('tools: command allowlist', () => {
  assert.equal(checkCommand('pnpm --filter api test'), null);
  assert.equal(checkCommand('git diff --stat'), null);
  assert.equal(checkCommand('cat package.json | grep scripts'), null);
  assert.equal(checkCommand('curl http://localhost:3000/health'), null);
  assert.ok(checkCommand('git push origin main'));
  assert.ok(checkCommand('git commit -m x'));
  assert.ok(checkCommand('pnpm test && git push'));
  assert.ok(checkCommand('rm -rf /'));
  assert.ok(checkCommand('curl https://example.com'));
  assert.ok(checkCommand('pnpm dev'));
  assert.ok(checkCommand('pnpm exec vitest --watch'));
  assert.ok(checkCommand('echo hi > file'));
  assert.ok(checkCommand('python3 -c 1'));
});

test('tools: write guard protects existing tests, .git, env and logs', () => {
  const ctx = { protectedFiles: new Set(['apps/api/src/a.test.ts']) };
  assert.ok(writeBlockReason(ctx, 'apps/api/src/a.test.ts'));
  assert.equal(writeBlockReason(ctx, 'apps/api/src/b.test.ts'), null);
  assert.ok(writeBlockReason(ctx, '.git/config'));
  assert.ok(writeBlockReason(ctx, 'apps/web/.env'));
  assert.equal(writeBlockReason(ctx, 'apps/web/.env.example'), null);
  assert.ok(writeBlockReason(ctx, 'factory-logs/run.log'));
  assert.ok(writeBlockReason(ctx, 'node_modules/x/index.js'));
  assert.ok(TEST_FILE.test('apps/web/src/__tests__/x.tsx'));
  assert.ok(TEST_FILE.test('x.spec.mjs'));
  assert.ok(!TEST_FILE.test('src/testing.ts'));
});

function tempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'assembly-test-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'hello\nworld\n');
  fs.writeFileSync(path.join(dir, 'old.test.ts'), 'test');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  return dir;
}

test('tools: file tools stay inside the repo and edit exactly once', async () => {
  const repoDir = tempRepo();
  const ctx = { repoDir, protectedFiles: new Set(['old.test.ts']), changed: new Set() };
  const t = Object.fromEntries([...readTools, ...writeTools].map((x) => [x.name, x]));
  assert.match(await t.read_file.run({ path: 'a.txt' }, ctx), /1\thello/);
  await assert.rejects(t.read_file.run({ path: '../../etc/passwd' }, ctx), /outside/);
  assert.match(await t.edit_file.run({ path: 'a.txt', old_text: 'world', new_text: 'there' }, ctx), /Edited/);
  assert.equal(fs.readFileSync(path.join(repoDir, 'a.txt'), 'utf8'), 'hello\nthere\n');
  assert.match(await t.edit_file.run({ path: 'a.txt', old_text: 'nope', new_text: 'x' }, ctx), /not found/);
  assert.match(await t.write_file.run({ path: 'old.test.ts', content: 'x' }, ctx), /Refused/);
  assert.match(await t.write_file.run({ path: 'src/new.ts', content: 'export const a = 1;\n' }, ctx), /Wrote/);
  assert.match(await t.list_files.run({}, ctx), /src\/new\.ts/);
  assert.match(await t.search.run({ pattern: 'export const' }, ctx), /src\/new\.ts:1/);
});

test('agent: parses text-protocol tool calls and bad args', () => {
  assert.deepEqual(parseTextToolCall('ok\n```json\n{"tool":"read_file","args":{"path":"a"}}\n```'), { tool: 'read_file', args: { path: 'a' } });
  assert.deepEqual(parseTextToolCall('{"tool":"finish","arguments":{"x":1}}'), { tool: 'finish', args: { x: 1 } });
  assert.equal(parseTextToolCall('no tools here'), null);
  assert.deepEqual(parseToolArgs('{"a":1}'), { a: 1 });
  assert.equal(parseToolArgs('{oops'), null);
});

test('agent: compacts old tool output first', () => {
  const msgs = [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }];
  for (let i = 0; i < 10; i++) msgs.push({ role: 'tool', tool_call_id: String(i), content: 'x'.repeat(5000) });
  compact(msgs, 20000);
  assert.ok(msgs[2].compacted);
  assert.ok(!msgs.at(-1).compacted, 'recent messages stay intact');
});

test('agent: runs tools natively, then finishes', async () => {
  const repoDir = tempRepo();
  const script = [
    { tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } }] },
    { content: 'thinking...' },
    { tool_calls: [{ id: 'c2', type: 'function', function: { name: 'finish', arguments: '{"summary":"done"}' } }] },
  ];
  const seen = [];
  const llm = { model: 'fake', async chat({ messages }) { seen.push(messages.length); return script.shift(); } };
  const finish = { name: 'finish', description: 'f', parameters: { type: 'object' }, run: async (a) => ({ __finish: true, value: a }) };
  const reporter = { state: { agents_active: 0 }, update(f) { Object.assign(this.state, f); } };
  const out = await runAgent({ name: 't', llm, system: 's', user: 'u', tools: [...readTools, finish], ctx: { repoDir }, reporter });
  assert.deepEqual(out, { summary: 'done' });
  assert.equal(reporter.state.agents_active, 0);
  assert.deepEqual(seen, [2, 4, 6]);
});

test('agent: falls back to text protocol when tools are rejected', async () => {
  let n = 0;
  const llm = {
    model: 'fake',
    noTools: false,
    async chat({ tools }) {
      n++;
      if (tools) throw new Error('LLM 400: tools are not supported by this model');
      return { content: '{"tool":"finish","args":{"ok":true}}' };
    },
  };
  const finish = { name: 'finish', description: 'f', parameters: { type: 'object' }, run: async (a) => ({ __finish: true, value: a }) };
  const out = await runAgent({ name: 't', llm, system: 's', user: 'u', tools: [finish] });
  assert.deepEqual(out, { ok: true });
  assert.equal(llm.noTools, true);
  assert.equal(n, 2);
});

test('logger: redacts secrets and token-shaped strings', () => {
  const l = new Logger({ echo: false });
  l.addSecret('supersecretvalue');
  const s = l.redact('a supersecretvalue b ghp_abcdefghijklmnopqrstuvwxyz123 Bearer abcdefghijklmnop https://u:pw@github.com/x _authToken=xyz');
  assert.ok(!s.includes('supersecretvalue'));
  assert.ok(!s.includes('ghp_abc'));
  assert.ok(!s.includes('abcdefghijklmnop'));
  assert.ok(!s.includes('u:pw@'));
  assert.ok(!s.includes('xyz'));
});

test('usage: running totals per model, cached tokens split out', () => {
  const u = new UsageTracker();
  u.add('m', { prompt_tokens: 100, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 40 } });
  u.add('m', { prompt_tokens: 50, completion_tokens: 5 });
  assert.deepEqual(u.toReport(), { llm_calls: 2, by_model: [{ model: 'm', input_tokens: 110, output_tokens: 15, cache_read_tokens: 40 }] });
  const again = new UsageTracker(u.toReport());
  again.add('m', { prompt_tokens: 1 });
  assert.equal(again.toReport().llm_calls, 3);
});

test('git: repo slug from https and ssh URLs', () => {
  assert.equal(parseRepoSlug('https://github.com/o/r.git'), 'o/r');
  assert.equal(parseRepoSlug('git@github.com:o/r.git'), 'o/r');
  assert.equal(parseRepoSlug('https://github.com/o/r'), 'o/r');
  assert.equal(parseRepoSlug('https://example.com/x'), null);
});

test('repo: detects pnpm workspace commands and design-system agent rules', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'assembly-detect-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'x', typecheck: 'x', build: 'x', 'db:reset': 'x', dev: 'x' } }));
  fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), '');
  fs.writeFileSync(path.join(dir, 'docker-compose.yml'), '');
  fs.mkdirSync(path.join(dir, 'node_modules', '@acme', 'ui-kit', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', '@acme', 'ui-kit', 'agents', 'llms.txt'), 'Use Button.');
  const c = detectCommands(dir);
  assert.equal(c.test, 'pnpm run test');
  assert.equal(c.dbReset, 'pnpm run db:reset');
  assert.equal(c.dbUp, 'docker compose up -d --wait');
  assert.equal(c.install, 'pnpm install --frozen-lockfile');
  const rules = findUiRules(dir);
  assert.equal(rules.length, 1);
  assert.equal(rules[0].pkg, path.join('@acme', 'ui-kit'));
});

test('FACTORY.md covers the four required sections', () => {
  const cfg = loadConfig({}, { ASSEMBLY_MODEL: 'qwen' }, os.tmpdir());
  const md = renderFactoryMd({
    cfg,
    state: { startedAt: 'now', jobs: { main: { label: 'Main', summary: 'Built it', requirements: 2, tasks: ['a'], reviews: [{ round: 1, verdict: 'approve', serious: 0, issues: 1 }], commits: ['abcdef123'] } }, baseline: { sha: 'abc1234', results: [{ name: 'test', ok: true }], tests: { passed: 1, failed: 0 } } },
    usage: { llm_calls: 1, by_model: [] },
    decisions: '- **Q** → A\n  - Why: because',
    stages: ['setup', 'ship'],
    stuck: [{ where: 'verify', what: 'x', action: 'y' }],
    interventions: 2,
  });
  for (const h of ['## How the factory works', '## How it tested its own work', '## Decisions it made, and why', '## Where it got stuck, and what people did']) assert.ok(md.includes(h), h);
});

test('human: answer from another shell is used, counted and logged; timeout uses the default', async () => {
  const { Human, listPending, writeAnswer } = await import('../src/human.mjs');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'assembly-human-'));
  const statuses = [];
  const reporter = { state: { now: 'x' }, async status(s) { statuses.push(s); } };
  let counted = 0;
  const decisions = [];
  const logger = { question() {}, decision(d) { decisions.push(d); } };
  const h = new Human({ home, reporter, logger, timeoutMin: 0.05, interactive: false, onAnswered: async () => { counted++; } });
  const log = console.log;
  console.log = () => {};
  try {
    const p = h.ask({ question: 'Soft delete?', options: ['yes', 'no'], def: 'no' });
    await new Promise((r) => setTimeout(r, 200));
    const [q] = listPending(home);
    writeAnswer(home, q.id, 'yes');
    assert.deepEqual(await p, { answer: 'yes', by: 'human' });
    assert.equal(counted, 1);
    assert.deepEqual(statuses, ['waiting_on_human', 'working']);
    const r2 = await h.ask({ question: 'Paginate?', def: '20 per page' });
    assert.deepEqual(r2, { answer: '20 per page', by: 'default' });
    assert.equal(counted, 1);
    assert.equal(decisions.at(-1).by, 'factory');
  } finally {
    console.log = log;
  }
});

test('agent: repeat guard stops identical calls from running again', async () => {
  const { runAgent } = await import('../src/agent.mjs');
  let runs = 0;
  const probe = { name: 'probe', description: 'p', parameters: { type: 'object', properties: {} }, async run() { runs += 1; return 'Refused: nope'; } };
  const fin = { name: 'finish', description: 'f', parameters: { type: 'object', properties: {} }, async run(a) { return { __finish: true, value: 'ok' }; } };
  let n = 0;
  const llm = { model: 'm', async chat() { n += 1; return n <= 3 ? { tool_calls: [{ id: `c${n}`, function: { name: 'probe', arguments: '{}' } }] } : { tool_calls: [{ id: 'f', function: { name: 'finish', arguments: '{}' } }] }; } };
  const out = await runAgent({ name: 't', llm, system: 's', user: 'u', tools: [probe, fin] });
  assert.equal(out, 'ok');
  assert.equal(runs, 1);
});

test('agent: endless identical calls end the agent early', async () => {
  const { runAgent } = await import('../src/agent.mjs');
  const probe = { name: 'probe', description: 'p', parameters: { type: 'object', properties: {} }, async run() { return 'same'; } };
  const llm = { model: 'm', async chat() { return { tool_calls: [{ id: 'x', function: { name: 'probe', arguments: '{}' } }] }; } };
  await assert.rejects(runAgent({ name: 't', llm, system: 's', user: 'u', tools: [probe], maxSteps: 60 }), /repeated the same probe call 6 times/);
});

test('tools: forgives cd prefix and 2>&1, still blocks unsafe commands', async () => {
  const { prepareCommand } = await import('../src/tools.mjs');
  const root = process.cwd();
  assert.equal(prepareCommand('cd /testbed && pnpm test -- a.test.ts 2>&1 | head -50', root).cmd, 'pnpm test -- a.test.ts | head -50');
  assert.equal(prepareCommand('cd src && ls', root).cwd, root + '/src');
  assert.equal(prepareCommand("node -e 'let a=1; console.log(a)'", root).error, undefined);
  for (const bad of ['pnpm test && git push', 'echo x > f', 'pnpm test; ls', 'cat $(ls)', 'git commit -m x', 'pnpm --filter web dev', 'curl https://example.com', 'rm -rf /'])
    assert.ok(prepareCommand(bad, root).error, bad);
});

test('repo: finds agent rules in the newer design-system package layout', async () => {
  const { findUiRules } = await import('../src/repo.mjs');
  const { uiRulesBlock } = await import('../src/prompts.mjs');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-'));
  const pkg = path.join(root, 'apps/web/node_modules/@acme/ui');
  fs.mkdirSync(path.join(pkg, 'agents/components'), { recursive: true });
  fs.writeFileSync(path.join(pkg, 'llms.txt'), '# index');
  fs.writeFileSync(path.join(pkg, 'agents/rules.md'), '---\nname: rules.md\n---\n# Rules\n- Never restyle components.');
  fs.writeFileSync(path.join(pkg, 'agents/setup.md'), '# Setup\nImport styles.css.');
  fs.writeFileSync(path.join(pkg, 'agents/ui-full.md'), 'everything');
  for (const c of ['button', 'dialog']) fs.writeFileSync(path.join(pkg, `agents/components/${c}.md`), c);
  fs.mkdirSync(path.join(root, 'apps/web/node_modules/plain'), { recursive: true });
  fs.writeFileSync(path.join(root, 'apps/web/node_modules/plain/llms.txt'), 'not a design system');
  const found = findUiRules(root);
  assert.equal(found.length, 1);
  assert.equal(found[0].rulesPath, 'apps/web/node_modules/@acme/ui/agents/rules.md');
  assert.equal(found[0].fullPath, 'apps/web/node_modules/@acme/ui/agents/ui-full.md');
  assert.deepEqual(found[0].components, ['button', 'dialog']);
  assert.match(found[0].text, /Never restyle/);
  assert.match(found[0].text, /Import styles\.css/);
  assert.doesNotMatch(found[0].text, /^---/);
  const block = uiRulesBlock(found);
  assert.match(block, /agents\/components\/<name>\.md/);
  assert.match(block, /button, dialog/);
});

test('tools: edits survive copied line numbers and shifted indentation', async () => {
  const { applyEdit } = await import('../src/tools.mjs');
  const file = 'function a() {\n  return 1;\n}\n\nexport const X = [\n  1,\n];\n';
  // exact
  assert.equal(applyEdit(file, '  return 1;', '  return 2;').text.includes('return 2;'), true);
  // two extra spaces on every line (copied read_file separator)
  const shifted = applyEdit(file, '  export const X = [\n    1,\n  ];', '  export const X = [\n    1,\n    2,\n  ];');
  assert.equal(shifted.error, undefined);
  assert.match(shifted.text, /\nexport const X = \[\n {2}1,\n {2}2,\n\];/);
  assert.match(shifted.note, /indentation/);
  // copied line numbers
  const nums = applyEdit(file, '     2\t  return 1;', '     2\t  return 3;');
  assert.match(nums.text, /\n {2}return 3;\n/);
  // not found gives a useful hint
  assert.match(applyEdit(file, 'function a() {\n  return 9;', 'x').error, /first line is at line 1/);
  // ambiguous
  assert.match(applyEdit('x\ny\nx\ny\n', 'x\ny', 'z').error, /2 times/);
});

test('agent: counts its own tokens from its replies, so parallel agents do not share a budget', async () => {
  const { runAgent } = await import('../src/agent.mjs');
  const shared = { n: 0, totalTokens() { return this.n; } };
  let calls = 0;
  const llm = { model: 'm', async chat() {
    calls += 1;
    shared.n += 1000000; // another agent spending at the same time
    const msg = calls < 2 ? { tool_calls: [{ id: 'a', function: { name: 'noop', arguments: '{}' } }] } : { tool_calls: [{ id: 'b', function: { name: 'finish', arguments: '{"summary":"ok"}' } }] };
    Object.defineProperty(msg, '__usage', { value: { prompt_tokens: 100, completion_tokens: 10 } });
    return msg;
  } };
  const meter = {};
  const res = await runAgent({ name: 'implement-x', llm, system: 's', user: 'u', usage: shared, tokenBudget: 5000, meter, inbox: () => (calls === 1 ? 'Messages from your team:\n- other: hi' : null),
    tools: [{ name: 'noop', description: '', parameters: {}, run: async () => 'done' }, { name: 'finish', description: '', parameters: {}, run: async (a) => ({ __finish: true, value: a }) }] });
  assert.equal(res.summary, 'ok');
  assert.equal(meter.tokens, 220);
  assert.equal(meter.calls, 2);
});

test('llm: a broken reply switches to the backup model, which is dropped once its dollar budget is used', async () => {
  const { LLM, UsageTracker, isDegenerate } = await import('../src/llm.mjs');
  assert.ok(isDegenerate({ content: 'ferferferferferferferferferfer' }));
  assert.ok(!isDegenerate({ content: 'function add(a, b) { return a + b; }' }));
  assert.ok(!isDegenerate({ content: 'ferferferferferferfer', tool_calls: [{}] }));
  const reply = (content, cost = 0) => ({ ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ choices: [{ message: { role: 'assistant', content } }], usage: { prompt_tokens: 10, completion_tokens: 5, cost } }) });
  const calls = [];
  const fetchImpl = async (url, init) => { const m = JSON.parse(init.body).model; calls.push(m); return m === 'free' ? reply('ferferferferferferferferferfer') : reply('ok from backup', 2); };
  const usage = new UsageTracker();
  const opts = { usage, fetchImpl, budgetUsd: 3, switchAfter: 2, wait: async () => {} };
  const backup = new LLM({ ...opts, baseUrl: 'https://openrouter.ai/api/v1', model: 'paid' });
  const main = new LLM({ ...opts, baseUrl: 'https://gpu.example/v1', model: 'free', fallback: backup });
  const r1 = await main.chat({ messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(r1.content, 'ok from backup');
  assert.deepEqual(calls, ['free', 'free', 'paid']);
  assert.equal(usage.paidUsd, 2);
  calls.length = 0;
  const r2 = await main.chat({ messages: [{ role: 'user', content: 'again' }] }); // still cooling down: backup first
  assert.equal(r2.content, 'ok from backup');
  assert.equal(usage.paidUsd, 4);
  assert.ok(backup.overBudget());
  calls.length = 0;
  main.preferFallbackUntil = 0;
  main.switchAfter = 1;
  const r3 = await main.chat({ messages: [{ role: 'user', content: 'third' }] }); // backup out of budget: main only
  assert.ok(calls.every((m) => m === 'free'));
  assert.match(r3.content, /ferfer/);
});

test('problem statement: a short sentence is the text itself, a missing file path is an error', async () => {
  const { Factory } = await import('../src/factory.mjs');
  const fake = (problem) => ({ cfg: { problem, repoDir: os.tmpdir() }, logger: { writeFile() {} }, state: { jobs: {} } });
  const load = (p) => Factory.prototype.loadProblem.call(fake(p));
  assert.equal(await load('Create landing page for my cake shop.'), 'Create landing page for my cake shop.');
  assert.equal(await load('Cake shop'), 'Cake shop');
  await assert.rejects(load('docs/missing-problem.md'), /Cannot find the problem statement file/);
});

test('llm: a main model that is down at the start hands over to the backup straight away', async () => {
  const { LLM, UsageTracker } = await import('../src/llm.mjs');
  const ok = { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }) };
  const calls = [];
  const fetchImpl = async (url, init) => { const m = JSON.parse(init.body).model; calls.push(m); return m === 'down' ? { ok: false, status: 503, headers: new Map(), text: async () => '' } : ok; };
  const opts = { usage: new UsageTracker(), fetchImpl, switchAfter: 2, wait: async () => {} };
  const backup = new LLM({ ...opts, baseUrl: 'https://backup.example/v1', model: 'up' });
  const main = new LLM({ ...opts, baseUrl: 'https://main.example/v1', model: 'down', fallback: backup });
  const note = await main.chooseAtStart();
  assert.match(note, /down is not answering \(503\); starting on the backup up/);
  calls.length = 0;
  await main.chat({ messages: [{ role: 'user', content: 'hi' }] });
  assert.deepEqual(calls, ['up']); // no retries against the dead server
  const healthy = new LLM({ ...opts, baseUrl: 'https://main.example/v1', model: 'up', fallback: backup });
  assert.equal(await healthy.chooseAtStart(), null);
  const lone = new LLM({ ...opts, baseUrl: 'https://main.example/v1', model: 'down' });
  assert.equal(await lone.chooseAtStart(), null); // no backup: nothing to switch to
});
