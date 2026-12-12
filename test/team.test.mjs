import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Team, TaskBoard, roleOf, DEFAULT_BUDGETS } from '../src/team.mjs';
import { runAgent } from '../src/agent.mjs';
import { UsageTracker } from '../src/llm.mjs';

test('roles come from agent names', () => {
  assert.equal(roleOf('triage-main'), 'analyst');
  assert.equal(roleOf('plan-issue-4'), 'tech-lead');
  assert.equal(roleOf('implement-main-T2'), 'engineer');
  assert.equal(roleOf('fix-review-main-1'), 'engineer');
  assert.equal(roleOf('fresh-fix'), 'release');
  assert.equal(roleOf('review-main-2'), 'architect');
  assert.equal(roleOf('docs-main'), 'release');
});

test('budgets: per role, scaled, and capped by what is left of the run budget', () => {
  const t = new Team({}, { budgets: { engineer: 1000 }, scale: 2 });
  assert.equal(t.budgetFor('engineer'), 2000);
  assert.equal(t.budgetFor('architect'), DEFAULT_BUDGETS.architect * 2);
  const capped = new Team({}, { runBudget: 5000 });
  assert.equal(capped.budgetFor('engineer', 4000), 1000);
  assert.equal(capped.budgetFor('engineer', 6000), 0);
});

test('team books are running totals kept in the persisted object', () => {
  const books = {};
  const t = new Team(books, { models: { default: 'm' } });
  t.record('engineer', { tokens: 100, calls: 2 });
  t.record('engineer', { tokens: 50, calls: 1, ok: false, overBudget: true });
  assert.deepEqual(books.engineer, { runs: 2, tokens: 150, calls: 3, ok: 1, failed: 1, overBudget: 1 });
  const chart = t.chart();
  assert.match(chart, /^- \*\*Factory lead\*\*/);
  assert.match(chart, /\n {6}- \*\*Engineer\*\*.*2 runs, 150 tokens, 1 over budget/);
  assert.equal(t.org().find((r) => r.id === 'lead').model, 'deterministic code');
});

test('board: atomic claim, no double checkout, idempotent add, restart resumes', () => {
  const items = [];
  const b = new TaskBoard(items);
  const tasks = [{ id: 'T1', title: 'one' }, { id: 'T2', title: 'two' }];
  b.add('main', tasks);
  b.add('main', tasks);
  assert.equal(items.length, 2);
  const a = b.claim('main', 'eng-a');
  const c = b.claim('main', 'eng-b');
  assert.notEqual(a.id, c.id, 'two agents never get the same task');
  assert.equal(b.claim('main', 'eng-c'), null);
  b.complete(a.id, { ok: true, summary: 'did it', tokens: 10 });
  assert.deepEqual(b.progress(), { done: 1, total: 2 });

  // Simulate a crash with T2 in progress, then a restart over the same persisted items.
  const after = new TaskBoard(items);
  after.add('main', tasks);
  const stale = after.inProgressIds();
  const again = after.claim('main', 'eng-d', { staleIds: stale });
  assert.equal(again.id, 'main/T2');
  assert.equal(again.attempts, 2);
  after.complete(again.id, { ok: false });
  assert.equal(after.claim('main', 'eng-e', { staleIds: stale }), null, 'finished and failed tasks are not redone');
  assert.match(after.render(), /\[x\] \*\*one\*\*[\s\S]*\[!\] \*\*two\*\*/);
});

test('agent: stops when its token budget is used up, after a chance to finish', async () => {
  const usage = new UsageTracker();
  let calls = 0;
  const llm = {
    model: 'fake',
    async chat() {
      calls++;
      usage.add('fake', { prompt_tokens: 600, completion_tokens: 0 });
      return { tool_calls: [{ id: `c${calls}`, type: 'function', function: { name: 'noop', arguments: '{}' } }] };
    },
  };
  const noop = { name: 'noop', description: 'n', parameters: { type: 'object' }, run: async () => 'ok' };
  await assert.rejects(runAgent({ name: 'implement-x', llm, system: 's', user: 'u', tools: [noop], tokenBudget: 1000, usage, maxSteps: 50 }), (err) => err.overBudget === true);
  assert.equal(calls, 4, 'hits the budget on call 2, then two grace steps');
});

test('agent: finishing inside the grace steps returns the result', async () => {
  const usage = new UsageTracker();
  const script = ['noop', 'noop', 'finish'];
  const llm = {
    model: 'fake',
    async chat({ messages }) {
      usage.add('fake', { prompt_tokens: 600 });
      const name = script.shift();
      if (name === 'finish') assert.match(messages.at(-1).content, /budget/);
      return { tool_calls: [{ id: String(script.length), type: 'function', function: { name, arguments: '{"summary":"partial"}' } }] };
    },
  };
  const tools = [
    { name: 'noop', description: 'n', parameters: { type: 'object' }, run: async () => 'ok' },
    { name: 'finish', description: 'f', parameters: { type: 'object' }, run: async (a) => ({ __finish: true, value: a }) },
  ];
  const out = await runAgent({ name: 'x', llm, system: 's', user: 'u', tools, tokenBudget: 1000, usage });
  assert.deepEqual(out, { summary: 'partial' });
});

test('board: every job tracks its pipeline stages in order, around the build tasks; engineers never claim a stage', async () => {
  const { TaskBoard, stagesFor } = await import('../src/team.mjs');
  const b = new TaskBoard();
  b.addStages('main');
  b.add('main', [{ id: 'T1', title: 'API', area: 'backend' }, { id: 'T2', title: 'Page', area: 'frontend' }]);
  b.addOne('main', { title: 'Extra' });
  b.addStages('main');
  assert.deepEqual(b.forJob('main').map((x) => x.stage || x.id.split('/')[1]), ['analyse', 'architecture', 'ux', 'plan', 'T1', 'T2', 'op-1', 'verify', 'qa', 'review', 'release']);
  assert.equal(b.items.filter((x) => x.stage).length, stagesFor('lean').length);
  assert.equal(b.claim('main', 'engineer').id, 'main/T1');
  b.stageStart('main', 'analyse', 'triage-main');
  assert.equal(b.items[0].status, 'in_progress');
  b.stageDone('main', 'analyse', { summary: '3 requirements', tokens: 50 });
  assert.equal(b.items[0].status, 'done');
  assert.throws(() => b.update('main/stage-qa', { action: 'cancel' }), /pipeline stage/);
});
