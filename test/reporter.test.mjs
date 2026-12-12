import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Reporter, validateStages } from '../src/reporter.mjs';

function fakeFetch(status = 202) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, opts, body: JSON.parse(opts.body) });
    return { status, json: async () => ({ ok: true }) };
  };
  fn.calls = calls;
  return fn;
}

test('validates stage lists against the contract', () => {
  assert.deepEqual(validateStages(['a', 'b']), []);
  assert.ok(validateStages([]).length);
  assert.ok(validateStages(['x'.repeat(31)]).length);
  assert.ok(validateStages(['a', 'A']).length);
  assert.ok(validateStages(Array.from({ length: 21 }, (_, i) => `s${i}`)).length);
});

test('is a no-op when not configured', async () => {
  const r = new Reporter({});
  assert.deepEqual(await r.heartbeat(), { skipped: 'not configured' });
});

test('sends bearer auth, JSON and a 5s timeout signal', async () => {
  const f = fakeFetch();
  const r = new Reporter({ url: 'http://x:8787/v1/events', token: 'tok123456', fetchImpl: f });
  await r.pipeline(['triage', 'ship'], 'triage');
  const c = f.calls[0];
  assert.equal(c.opts.headers.Authorization, 'Bearer tok123456');
  assert.equal(c.opts.headers['Content-Type'], 'application/json');
  assert.ok(c.opts.signal);
  assert.deepEqual(c.body, { type: 'pipeline', stage: 'triage', status: 'working', human_interventions: 0, agents_active: 0, stages: ['triage', 'ship'] });
});

test('heartbeats carry state, running usage totals and trimmed now', async () => {
  const f = fakeFetch();
  const r = new Reporter({ url: 'http://x/v1/events', token: 't'.repeat(10), fetchImpl: f });
  await r.pipeline(['implement'], 'implement');
  r.setUsageProvider(() => ({ llm_calls: 3, by_model: [{ model: 'm', input_tokens: 10, output_tokens: 2 }] }));
  r.update({ tests: { passed: 4, failed: 1 }, now: 'x'.repeat(500) });
  await r.heartbeat();
  const b = f.calls.at(-1).body;
  assert.equal(b.type, 'heartbeat');
  assert.equal(b.now.length, 200);
  assert.equal(b.usage.llm_calls, 3);
  assert.deepEqual(b.tests, { passed: 4, failed: 1 });
  assert.equal(b.stages, undefined, 'stages are only sent in pipeline events');
});

test('never sends a stage that is not in the pipeline', async () => {
  const f = fakeFetch();
  const r = new Reporter({ url: 'http://x/v1/events', token: 't'.repeat(10), fetchImpl: f });
  await r.pipeline(['a', 'b'], 'a');
  assert.equal(await r.stage('zzz'), null);
  await r.stage('B', 'moving');
  assert.equal(f.calls.at(-1).body.type, 'stage_change');
  assert.equal(f.calls.at(-1).body.stage, 'B');
});

test('swallows network errors', async () => {
  const r = new Reporter({ url: 'http://x/v1/events', token: 't'.repeat(10), fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
  const res = await r.heartbeat();
  assert.match(res.error, /ECONNREFUSED/);
});

test('drops non-critical messages over the per-minute budget', async () => {
  const f = fakeFetch();
  let now = 1_000_000;
  const r = new Reporter({ url: 'http://x/v1/events', token: 't'.repeat(10), fetchImpl: f, clock: () => now, maxPerMinute: 3 });
  for (let i = 0; i < 5; i++) await r.heartbeat();
  assert.equal(f.calls.length, 3);
  now += 61000;
  await r.heartbeat();
  assert.equal(f.calls.length, 4);
});

test('done sets status done, counts interventions, keeps links to 5 URLs', async () => {
  const f = fakeFetch();
  const r = new Reporter({ url: 'http://x/v1/events', token: 't'.repeat(10), fetchImpl: f });
  await r.intervention('answered a question');
  assert.equal(f.calls.at(-1).body.human_interventions, 1);
  assert.equal(f.calls.at(-1).body.type, 'human_intervention');
  await r.done('shipped', { repo: 'https://a', deploy: 'https://b', a: 'https://c', b: 'https://d', c: 'https://e', d: 'https://f', bad: 'nope' });
  const b = f.calls.at(-1).body;
  assert.equal(b.type, 'done');
  assert.equal(b.status, 'done');
  assert.equal(Object.keys(b.links).length, 5);
});

test('status changes are sent at once, repeats are not', async () => {
  const f = fakeFetch();
  const r = new Reporter({ url: 'http://x/v1/events', token: 't'.repeat(10), fetchImpl: f });
  await r.status('waiting_on_human', 'q?');
  await r.status('waiting_on_human', 'q?');
  await r.status('nonsense');
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].body.status, 'waiting_on_human');
});
