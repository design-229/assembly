import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { validateCommand, writeCommand, drainInbox, instructionsBlock } from '../src/control.mjs';
import { serveDashboard, snapshot, createStarterRepo } from '../src/dashboard.mjs';
import { execFileSync } from 'node:child_process';
import { TaskBoard } from '../src/team.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dash-'));

test('control: validates commands', () => {
  assert.ok(validateCommand({ type: 'instruction', text: '' }).error);
  assert.equal(validateCommand({ type: 'instruction', text: 'x', role: 'nope' }).cmd.role, 'all');
  assert.ok(validateCommand({ type: 'add_task' }).error);
  assert.equal(validateCommand({ type: 'add_task', title: 'T', role: 'qa' }).cmd.role, 'qa');
  assert.ok(validateCommand({ type: 'update_task', id: 'a/1', action: 'delete' }).error);
  assert.ok(validateCommand({ type: 'rm -rf' }).error);
});

test('control: inbox is written atomically and drained in order', () => {
  const home = tmp();
  writeCommand(home, { type: 'instruction', text: 'first' });
  writeCommand(home, { type: 'pause' });
  const got = drainInbox(home);
  assert.deepEqual(got.map((c) => c.type), ['instruction', 'pause']);
  assert.equal(drainInbox(home).length, 0);
});

test('control: event mode refuses steering but the factory can still be answered', () => {
  const home = tmp();
  assert.throws(() => writeCommand(home, { type: 'add_task', title: 'x' }, { eventMode: true }), /Event mode/);
  assert.throws(() => writeCommand(home, { type: 'pause' }, { eventMode: true }), /Event mode/);
});

test('control: instructions reach only the roles they are for', () => {
  const list = [{ role: 'all', text: 'A' }, { role: 'qa', text: 'B' }];
  assert.match(instructionsBlock(list, 'engineer'), /- A/);
  assert.doesNotMatch(instructionsBlock(list, 'engineer'), /- B/);
  assert.match(instructionsBlock(list, 'qa'), /- B/);
  assert.equal(instructionsBlock([], 'qa'), '');
});

test('board: add, edit, cancel and retry tasks', () => {
  const b = new TaskBoard([]);
  const t = b.addOne('main', { title: 'X' });
  assert.equal(t.id, 'main/op-1');
  b.update(t.id, { title: 'Y' });
  assert.equal(t.title, 'Y');
  b.update(t.id, { action: 'cancel' });
  assert.equal(b.claim('main', 'e'), null);
  assert.deepEqual(b.progress(), { done: 0, total: 0 });
  b.update(t.id, { action: 'retry' });
  assert.equal(b.claim('main', 'e').id, t.id);
  assert.throws(() => b.update(t.id, { title: 'Z' }), /working on that task/);
});

function req(port, p, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { 'content-type': 'application/json', ...headers } }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    r.on('error', reject);
    if (body) r.write(JSON.stringify(body));
    r.end();
  });
}

test('dashboard: local only, needs its key, and writes commands to the inbox', async () => {
  const projects = tmp();
  const home = path.join(projects, 'p1');
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, 'state.json'), JSON.stringify({ startedAt: new Date().toISOString(), jobs: { main: { label: 'Main', status: 'running' } }, board: [] }));
  const dash = await serveDashboard({ port: 0, projectsDir: projects, log: () => {} });
  const port = dash.server.address().port;
  try {
    const page = await req(port, '/');
    assert.equal(page.status, 200);
    assert.ok(page.body.includes(dash.key));
    assert.equal((await req(port, '/', { headers: { host: 'evil.example:80' } })).status, 403);
    assert.equal((await req(port, '/api/snapshot')).status, 401);
    const snap = JSON.parse((await req(port, '/api/snapshot', { headers: { 'x-assembly-key': dash.key } })).body);
    assert.equal(snap.projects[0].name, 'p1');
    const ok = await req(port, '/api/command', { method: 'POST', headers: { 'x-assembly-key': dash.key }, body: { project: home, type: 'instruction', text: 'Use Zod' } });
    assert.equal(ok.status, 200);
    assert.equal(snapshot(home).inbox[0].text, 'Use Zod');
    const nokey = await req(port, '/api/command', { method: 'POST', body: { project: home, type: 'pause' } });
    assert.equal(nokey.status, 401);
    const bad = await req(port, '/api/command', { method: 'POST', headers: { 'x-assembly-key': dash.key }, body: { project: '/etc', type: 'pause' } });
    assert.equal(bad.status, 404);
  } finally {
    await dash.close();
  }
});

test('dashboard: event mode locks steering', async () => {
  const projects = tmp();
  const home = path.join(projects, 'p2');
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, 'state.json'), '{}');
  const dash = await serveDashboard({ port: 0, projectsDir: projects, eventMode: true, log: () => {} });
  const port = dash.server.address().port;
  try {
    const r = await req(port, '/api/command', { method: 'POST', headers: { 'x-assembly-key': dash.key }, body: { project: home, type: 'add_task', title: 'x' } });
    assert.equal(r.status, 400);
    assert.match(r.body, /Event mode/);
  } finally {
    await dash.close();
  }
});

test('dashboard: files are read-only, stay inside the repo and hide secrets; quick ask answers from the snapshot', async () => {
  const projects = tmp();
  const home = path.join(projects, 'p3');
  const repo = path.join(home, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'node_modules', 'x'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'factory-logs', 'prompts'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(repo, '.env'), 'SECRET=1\n');
  fs.writeFileSync(path.join(repo, 'node_modules', 'x', 'i.js'), '');
  fs.writeFileSync(path.join(repo, 'factory-logs', 'prompts', 'plan.jsonl'), `${JSON.stringify({ t: '2026-01-01T00:00:00Z', usage: { prompt_tokens: 900, completion_tokens: 120 } })}\n`);
  fs.writeFileSync(path.join(home, 'state.json'), JSON.stringify({ startedAt: new Date().toISOString(), board: [{ id: 'main/1', title: 'Tags table', status: 'done' }] }));
  let seen = '';
  let brokenModel = false;
  const model = http.createServer((rq, rs) => {
    let d = '';
    rq.on('data', (c) => (d += c));
    rq.on('end', () => {
      if (rq.url.endsWith('/models')) { rs.end('{"data":[]}'); return; }
      rs.setHeader('content-type', 'application/json');
      if (d.includes('7*6')) { rs.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: brokenModel ? 'ferferferferferferferferfer' : '42' } }] })); return; }
      seen = d;
      rs.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'One task is done.' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
    });
  });
  await new Promise((r) => model.listen(0, '127.0.0.1', r));
  const llm = { baseUrl: `http://127.0.0.1:${model.address().port}/v1`, apiKey: 'k', model: 'open-model' };
  const dash = await serveDashboard({ port: 0, projectsDir: projects, llm, log: () => {} });
  const port = dash.server.address().port;
  const H = { 'x-assembly-key': dash.key };
  const q = encodeURIComponent(home);
  try {
    const files = JSON.parse((await req(port, `/api/files?project=${q}`, { headers: H })).body).files;
    assert.ok(files.includes('src/a.ts'));
    assert.ok(!files.some((f) => f.includes('.env') || f.includes('node_modules')));
    assert.equal(JSON.parse((await req(port, `/api/file?project=${q}&path=src/a.ts`, { headers: H })).body).text, 'export const a = 1;\n');
    assert.equal((await req(port, `/api/file?project=${q}&path=.env`, { headers: H })).status, 403);
    assert.equal((await req(port, `/api/file?project=${q}&path=../state.json`, { headers: H })).status, 403);
    assert.equal((await req(port, `/api/files?project=${q}`)).status, 401);
    const snap = JSON.parse((await req(port, '/api/snapshot', { headers: H })).body);
    assert.deepEqual(snap.projects[0].tokens.map((x) => [x.in, x.out]), [[900, 120]]);
    const m = JSON.parse((await req(port, '/api/model', { headers: H })).body);
    assert.equal(m.online, true);
    assert.equal(m.model, 'open-model');
    const ask = await req(port, '/api/ask', { method: 'POST', headers: H, body: { project: home, question: 'How many tasks are done?' } });
    assert.equal(ask.status, 200);
    assert.equal(JSON.parse(ask.body).answer, 'One task is done.');
    assert.match(seen, /Tags table/);
    assert.ok(!seen.includes('SECRET'));
  } finally {
    await dash.close();
    model.close();
  }
});

test('board: parallel engineers take one backend and one frontend task at a time, in order', () => {
  const b = new TaskBoard([]);
  b.add('j', [
    { id: 'T1', title: 'api 1', area: 'backend' }, { id: 'T2', title: 'ui 1', area: 'frontend' }, { id: 'T3', title: 'api 2', area: 'backend' },
    { id: 'T4', title: 'wire up', area: 'both' }, { id: 'T5', title: 'ui 2', area: 'frontend' },
  ]);
  const a = b.claim('j', 'e1', { parallel: true });
  const c = b.claim('j', 'e2', { parallel: true });
  assert.deepEqual([a.title, c.title], ['api 1', 'ui 1']);
  assert.equal(b.claim('j', 'e3', { parallel: true }), null); // both areas busy
  b.complete(a.id, { ok: true });
  assert.equal(b.claim('j', 'e1', { parallel: true }).title, 'api 2');
  b.complete(c.id, { ok: true });
  assert.equal(b.claim('j', 'e2', { parallel: true }), null); // "both" waits for the backend task; ui 2 stays behind it
  b.complete(b.items.find((x) => x.title === 'api 2').id, { ok: true });
  assert.equal(b.claim('j', 'e1', { parallel: true }).title, 'wire up');
  assert.equal(b.claim('j', 'e2', { parallel: true }), null); // a "both" task runs alone
  // without parallel, strictly one after another
  const s = new TaskBoard([]);
  s.add('k', [{ id: 'T1', title: 'x', area: 'backend' }, { id: 'T2', title: 'y', area: 'frontend' }]);
  assert.equal(s.claim('k', 'e').title, 'x');
  assert.equal(s.claim('k', 'e').title, 'y');
});

test('dashboard: delete needs a stopped run in the projects folder and its name; restart can fix the repository', async () => {
  const projects = tmp();
  const home = path.join(projects, 'old-run');
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, 'state.json'), '{}');
  fs.writeFileSync(path.join(home, 'run.json'), JSON.stringify({ argv: ['run', '--repo', 'https://github.com/users/x/projects/2', '--work-dir', home], cwd: home }));
  const outside = tmp();
  fs.writeFileSync(path.join(outside, 'state.json'), '{}');
  const dash = await serveDashboard({ port: 0, projectsDir: projects, extraHomes: [outside], log: () => {} });
  const port = dash.server.address().port;
  const H = { 'x-assembly-key': dash.key };
  try {
    const snap = JSON.parse((await req(port, '/api/snapshot', { headers: H })).body);
    assert.deepEqual(snap.projects.map((p) => p.deletable).sort(), [false, true]);
    assert.equal((await req(port, '/api/delete', { method: 'POST', headers: H, body: { project: outside, confirm: path.basename(outside) } })).status, 400);
    assert.ok(fs.existsSync(outside));
    const badRepo = await req(port, '/api/restart', { method: 'POST', headers: H, body: { project: home, repo: 'https://github.com/users/x/projects/2' } });
    assert.equal(badRepo.status, 400);
    assert.equal((await req(port, '/api/delete', { method: 'POST', headers: H, body: { project: home, confirm: 'wrong' } })).status, 400);
    assert.equal((await req(port, '/api/delete', { method: 'POST', headers: H, body: { project: home, confirm: 'old-run' } })).status, 200);
    assert.ok(!fs.existsSync(home));
  } finally {
    await dash.close();
  }
});

test('dashboard page: its script parses', () => {
  const html = fs.readFileSync(new URL('../src/dashboard.html', import.meta.url), 'utf8');
  const scripts = html.split('<script>').slice(1).map((x) => x.split('</script>')[0]);
  assert.ok(scripts.length >= 2);
  for (const js of scripts) assert.doesNotThrow(() => new Function(js));
});

test('new project with no repository gets a local starter repo the factory can clone', () => {
  const projects = tmp();
  const remote = createStarterRepo(projects, 'cake-shop', '# Landing page for a cake shop\n\nDetails…');
  assert.ok(remote.endsWith(path.join('.remotes', 'cake-shop.git')));
  const work = path.join(tmp(), 'clone');
  execFileSync('git', ['clone', '-q', remote, work]);
  assert.match(fs.readFileSync(path.join(work, 'README.md'), 'utf8'), /Landing page for a cake shop/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(work, 'package.json'), 'utf8')).scripts.test, 'node --test');
  assert.equal(createStarterRepo(projects, 'cake-shop', 'again'), remote);
});

test('dashboard: new work starts a stopped factory; an instruction to an idle one says nothing runs; rules can be removed', async () => {
  const projects = tmp();
  const home = path.join(projects, 'shop');
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, 'state.json'), JSON.stringify({ instructions: [{ id: 'i1', role: 'all', text: 'old rule', at: '2026-01-01T00:00:00Z' }] }));
  fs.writeFileSync(path.join(home, 'run.json'), JSON.stringify({ argv: ['help'], cwd: home }));
  const dash = await serveDashboard({ port: 0, projectsDir: projects, log: () => {} });
  const port = dash.server.address().port;
  const H = { 'x-assembly-key': dash.key };
  try {
    const ins = JSON.parse((await req(port, '/api/command', { method: 'POST', headers: H, body: { project: home, type: 'instruction', role: 'all', text: 'make a page' } })).body);
    assert.equal(ins.idle, true);
    assert.match(ins.note, /Full team/);
    assert.equal(ins.started, undefined);
    const rm = await req(port, '/api/command', { method: 'POST', headers: H, body: { project: home, type: 'remove_instruction', id: 'i1' } });
    assert.equal(rm.status, 200);
    const st = JSON.parse(fs.readFileSync(path.join(home, 'state.json'), 'utf8'));
    assert.ok(st.instructions.find((i) => i.id === 'i1').revoked);
    const job = JSON.parse((await req(port, '/api/command', { method: 'POST', headers: H, body: { project: home, type: 'new_job', title: 'Cake shop page', text: 'A landing page' } })).body);
    assert.ok(job.started > 0);
    assert.match(job.note, /started it/);
    assert.ok(JSON.parse(fs.readFileSync(path.join(home, 'run.json'), 'utf8')).argv.includes('--stay'));
  } finally {
    await dash.close();
  }
});

test('control: a command that acts on a task or instruction keeps that id as its target', () => {
  const home = tmp();
  const c = writeCommand(home, { type: 'remove_instruction', id: 'rule-7' });
  assert.equal(c.target, 'rule-7');
  assert.notEqual(c.id, 'rule-7');
  assert.equal(writeCommand(home, { type: 'update_task', id: 'main/T2', action: 'retry' }).target, 'main/T2');
});

test('dashboard: says why a run stopped', async () => {
  const { stopCause } = await import('../src/dashboard.mjs');
  assert.equal(stopCause('--- started a ---\nINFO Run resumed\nWARN Interrupted by a person.').kind, 'person');
  assert.equal(stopCause('--- started a ---\nWARN Interrupted by a person.\n--- started b ---\nINFO Run resumed\nWARN LLM network error').kind, 'killed');
  assert.equal(stopCause('--- started a ---\nWARN Stopped: the terminal it ran in was closed.').kind, 'terminal');
  assert.equal(stopCause('--- started a ---\nINFO DONE: 2 job(s) shipped'), null);
});

test('dashboard: serves the 3D floor scripts by plain name only, and the page references real files', async () => {
  const projects = tmp();
  const dash = await serveDashboard({ port: 0, projectsDir: projects, log: () => {} });
  const port = dash.server.address().port;
  try {
    const three = await req(port, '/vendor/three.min.js');
    assert.equal(three.status, 200);
    assert.match(three.body, /WebGLRenderer/);
    const floor = await req(port, '/assets/floor3d.js');
    assert.equal(floor.status, 200);
    assert.match(floor.body, /export class Floor/);
    assert.match(floor.body, /from '\/vendor\/three\.min\.js'/);
    for (const bad of ['/assets/../dashboard.mjs', '/assets/%2e%2e/dashboard.mjs', '/vendor/nothing.js', '/assets/floor3d.mjs', '/assets/sub/floor3d.js']) {
      const r = await req(port, bad);
      assert.notEqual(r.status, 200, bad);
      assert.doesNotMatch(r.body, /export class Floor|serveDashboard/, bad);
    }
    const page = await req(port, '/');
    assert.match(page.body, /import\('\/assets\/floor3d\.js'\)/);
  } finally { dash.server.close(); }
});
