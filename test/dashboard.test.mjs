import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { validateCommand, writeCommand, drainInbox, instructionsBlock } from '../src/control.mjs';
import { serveDashboard, snapshot } from '../src/dashboard.mjs';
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
