// The operator dashboard: one local web page that shows every factory run live and lets a
// person steer it. Zero dependencies. Listens on 127.0.0.1 only; every action needs the
// per-launch key that is embedded in the page, and the Host header must be local.
//
//   assembly dashboard [--port 4777] [--projects DIR] [--work-dir DIR ...] [--event-mode]
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { listPending, writeAnswer } from './human.mjs';
import { writeCommand, pendingCommands, STEERING, ROLES_FOR_OPERATOR } from './control.mjs';
import { ROLES, DEFAULT_BUDGETS, roleOf } from './team.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function tailText(file, bytes) {
  try {
    const st = fs.statSync(file);
    const fd = fs.openSync(file, 'r');
    const len = Math.min(bytes, st.size);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    fs.closeSync(fd);
    let t = buf.toString('utf8');
    if (len < st.size) t = t.slice(t.indexOf('\n') + 1);
    return t;
  } catch {
    return '';
  }
}

export function pidAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

const short = (v, n) => { const s = typeof v === 'string' ? v : JSON.stringify(v ?? ''); return s.length > n ? `${s.slice(0, n)}…` : s; };

// Everything the page shows for one project, built from the files the factory writes.
export function snapshot(home) {
  const state = readJson(path.join(home, 'state.json')) || {};
  const live = readJson(path.join(home, 'live.json')) || {};
  const pidFile = Number(fs.existsSync(path.join(home, 'factory.pid')) ? fs.readFileSync(path.join(home, 'factory.pid'), 'utf8') : 0);
  const pid = pidFile || live.pid;
  const logs = path.join(home, 'repo', 'factory-logs');
  let recent = false;
  try { recent = Date.now() - fs.statSync(path.join(logs, 'events.jsonl')).mtimeMs < 120000; } catch {}
  // A run from an older build writes no pid file: fresh log activity means it is running.
  const running = pidFile ? pidAlive(pidFile) : recent && !state.doneAt;

  const events = [];
  for (const line of tailText(path.join(logs, 'events.jsonl'), 400000).split('\n')) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (!['tool', 'agent_start', 'agent_finish', 'operator', 'stuck', 'decision', 'question', 'push', 'checks'].includes(e.kind)) continue;
    events.push({ t: e.t, kind: e.kind, agent: e.agent || e.where || '', tool: e.tool, args: e.args ? short(e.args, 160) : undefined, result: e.result ? short(e.result, 220) : undefined, text: e.summary || e.what || e.topic || e.question || e.message || '', extra: e.decision || e.action || e.result_text || '' });
  }
  const lastByAgent = new Map();
  for (const e of events) if (e.agent && e.kind !== 'operator' && e.kind !== 'decision') lastByAgent.set(e.agent, e);
  const now = Date.now();
  const activeAgents = running
    ? [...lastByAgent.values()].filter((e) => e.kind !== 'agent_finish' && e.kind !== 'stuck' && now - Date.parse(e.t) < 180000).map((e) => ({ name: e.agent, role: roleOf(e.agent), since: e.t, doing: e.tool ? `${e.tool} ${e.args || ''}` : 'thinking' }))
    : [];

  const team = Object.entries(ROLES).map(([key, r]) => {
    const book = state.team?.[key] || {};
    return { key, title: r.title, reportsTo: r.reportsTo, does: r.does, runs: book.runs || 0, tokens: book.tokens || 0, calls: book.calls || 0, failed: book.failed || 0, overBudget: book.overBudget || 0, budget: DEFAULT_BUDGETS[key] || 0, active: activeAgents.filter((a) => a.role === key).map((a) => a.name) };
  });

  const shotsDir = path.join(logs, 'screenshots');
  let screenshots = [];
  try { screenshots = fs.readdirSync(shotsDir).filter((f) => /\.(png|jpe?g)$/i.test(f)).map((f) => ({ f, t: fs.statSync(path.join(shotsDir, f)).mtimeMs })).sort((a, b) => b.t - a.t).slice(0, 12).map((x) => x.f); } catch {}

  return {
    id: home,
    name: path.basename(home).replace(/^\./, ''),
    running,
    pid: running ? pid : null,
    live,
    startedAt: state.startedAt, doneAt: state.doneAt,
    restarts: state.restarts || 0, interventions: live.human_interventions ?? state.human_interventions ?? 0,
    jobs: Object.entries(state.jobs || {}).map(([key, j]) => ({ key, label: j.label, status: j.status, summary: j.summary, requirements: j.requirements, reviews: j.reviews, qa: j.qa, finalTests: j.finalTests, commits: (j.commits || []).length })),
    board: (state.board || []).map((t) => ({ id: t.id, job: t.job, title: t.title, details: t.details, area: t.area, status: t.status, assignee: t.assignee, attempts: t.attempts, tokens: t.tokens, summary: t.summary, source: t.source })),
    team,
    activeAgents,
    usage: state.usage || null,
    baseline: state.baseline || null,
    freshCheck: state.freshCheck || null,
    pushes: (state.pushes || []).slice(-10),
    stuck: (state.stuck || []).slice(-15),
    instructions: state.instructions || [],
    operator: (state.operator || []).slice(-30),
    queue: state.queue || [], followUps: state.followUps || [],
    questions: listPending(home),
    inbox: pendingCommands(home),
    events: events.slice(-160),
    log: tailText(path.join(logs, 'run.log'), 20000).split('\n').slice(-80).join('\n'),
    console: running ? '' : tailText(path.join(home, 'console.log'), 4000),
    decisions: tailText(path.join(logs, 'decisions.md'), 8000),
    screenshots,
  };
}

export function discoverProjects(projectsDir, extra = []) {
  const homes = new Set(extra.map((d) => path.resolve(d)).filter((d) => fs.existsSync(d)));
  if (projectsDir && fs.existsSync(projectsDir)) {
    for (const e of fs.readdirSync(projectsDir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const d = path.join(projectsDir, e.name);
      if (['state.json', 'live.json', 'run.json'].some((f) => fs.existsSync(path.join(d, f)))) homes.add(d);
    }
  }
  return [...homes];
}

function startRun(home, argv, cwd) {
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'run.json'), JSON.stringify({ argv, cwd }, null, 2));
  const out = fs.openSync(path.join(home, 'console.log'), 'a');
  fs.writeSync(out, `\n--- started from the dashboard ${new Date().toISOString()} ---\n`);
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'assembly.mjs'), ...argv], { cwd, detached: true, stdio: ['ignore', out, out], env: process.env });
  child.unref();
  fs.closeSync(out);
  return child.pid;
}

async function stopRun(home) {
  const snap = snapshot(home);
  if (!snap.running) return false;
  try { process.kill(snap.pid, 'SIGINT'); } catch {}
  for (let i = 0; i < 40 && pidAlive(snap.pid); i++) await sleep(250);
  if (pidAlive(snap.pid)) try { process.kill(snap.pid, 'SIGTERM'); } catch {}
  return true;
}

export async function serveDashboard({ port = 4777, projectsDir, extraHomes = [], eventMode = false, log = console.log } = {}) {
  const key = crypto.randomBytes(18).toString('base64url');
  const html = fs.readFileSync(path.join(ROOT, 'src', 'dashboard.html'), 'utf8');
  const projects = () => discoverProjects(projectsDir, extraHomes);
  const findHome = (id) => {
    const h = projects().find((p) => p === id);
    if (!h) throw Object.assign(new Error('Unknown project'), { status: 404 });
    return h;
  };
  const config = () => ({ eventMode, projectsDir, roles: ROLES_FOR_OPERATOR, steering: [...STEERING] });
  const full = () => ({ at: new Date().toISOString(), config: config(), projects: projects().map(snapshot) });

  const server = http.createServer(async (req, res) => {
    const send = (code, body, type = 'application/json') => {
      res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    try {
      const host = String(req.headers.host || '').replace(/:\d+$/, '');
      if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) return send(403, { error: 'Local access only' });
      const url = new URL(req.url, 'http://localhost');
      const authed = req.headers['x-assembly-key'] === key || url.searchParams.get('k') === key;

      if (req.method === 'GET' && url.pathname === '/') {
        return send(200, html.replace('__ASSEMBLY_KEY__', key), 'text/html; charset=utf-8');
      }
      if (!authed) return send(401, { error: 'Missing dashboard key. Open the dashboard from the link the command printed.' });

      if (req.method === 'GET' && url.pathname === '/api/stream') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        let last = '';
        const tick = () => {
          const body = JSON.stringify(full());
          if (body !== last) { res.write(`data: ${body}\n\n`); last = body; } else res.write(': ping\n\n');
        };
        tick();
        const timer = setInterval(tick, 1000);
        req.on('close', () => clearInterval(timer));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/snapshot') return send(200, full());
      if (req.method === 'GET' && url.pathname === '/api/screenshot') {
        const home = findHome(url.searchParams.get('project'));
        const name = path.basename(String(url.searchParams.get('file') || ''));
        const file = path.join(home, 'repo', 'factory-logs', 'screenshots', name);
        if (!/\.(png|jpe?g)$/i.test(name) || !fs.existsSync(file)) return send(404, { error: 'No such screenshot' });
        res.writeHead(200, { 'content-type': name.endsWith('.png') ? 'image/png' : 'image/jpeg', 'cache-control': 'no-store' });
        return fs.createReadStream(file).pipe(res);
      }
      if (req.method !== 'POST') return send(404, { error: 'Not found' });

      let raw = '';
      for await (const chunk of req) { raw += chunk; if (raw.length > 64000) return send(413, { error: 'Too large' }); }
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { return send(400, { error: 'Bad JSON' }); }

      if (url.pathname === '/api/command') {
        const home = findHome(body.project);
        const projEvent = eventMode || Boolean(snapshot(home).live.eventMode);
        const cmd = writeCommand(home, body, { eventMode: projEvent });
        const snap = snapshot(home);
        log(`dashboard: ${cmd.type} for ${snap.name}`);
        return send(200, { ok: true, cmd, note: snap.running ? 'The factory applies it at its next safe point (within seconds, or after the current agent step).' : 'The factory is not running: this is applied when it starts.' });
      }
      if (url.pathname === '/api/answer') {
        const home = findHome(body.project);
        const text = String(body.text || '').trim().slice(0, 2000);
        if (!text) return send(400, { error: 'Empty answer' });
        writeAnswer(home, String(body.id || ''), text);
        log(`dashboard: answered ${body.id}`);
        return send(200, { ok: true });
      }
      if (url.pathname === '/api/start') {
        const name = String(body.name || '').trim().toLowerCase();
        if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(name)) return send(400, { error: 'Project name: lowercase letters, digits and dashes.' });
        if (!projectsDir) return send(400, { error: 'Start the dashboard with --projects DIR to create runs from it.' });
        const home = path.join(projectsDir, name);
        if (snapshot(home).running) return send(409, { error: 'That project is already running.' });
        const repo = String(body.repo || '').trim();
        if (!repo) return send(400, { error: 'Repository URL or path is required.' });
        let problem = String(body.problem || '').trim();
        if (!problem) return send(400, { error: 'Problem statement is required.' });
        if (problem.includes('\n') || problem.length > 200) {
          fs.mkdirSync(home, { recursive: true });
          fs.writeFileSync(path.join(home, 'problem.md'), problem);
          problem = path.join(home, 'problem.md');
        }
        const argv = ['run', '--repo', repo, '--problem', problem, '--work-dir', home];
        if (body.stay !== false) argv.push('--stay');
        if (eventMode || body.eventMode) argv.push('--event-mode');
        const pid = startRun(home, argv, ROOT);
        log(`dashboard: started ${name} (pid ${pid})`);
        return send(200, { ok: true, project: home, pid });
      }
      if (url.pathname === '/api/stop' || url.pathname === '/api/restart') {
        const home = findHome(body.project);
        const saved = readJson(path.join(home, 'run.json')) || (() => { const l = readJson(path.join(home, 'live.json')); return l?.argv ? { argv: l.argv, cwd: l.cwd } : null; })();
        await stopRun(home);
        if (url.pathname === '/api/stop') return send(200, { ok: true });
        if (!saved?.argv) return send(400, { error: 'No saved command for this project, so it cannot be restarted from here.' });
        const pid = startRun(home, saved.argv, saved.cwd || ROOT);
        log(`dashboard: restarted ${path.basename(home)} (pid ${pid})`);
        return send(200, { ok: true, pid });
      }
      return send(404, { error: 'Not found' });
    } catch (err) {
      return send(err.status || 400, { error: err.message });
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const link = `http://127.0.0.1:${server.address().port}/`;
  return { server, key, link, close: () => new Promise((r) => server.close(r)) };
}
