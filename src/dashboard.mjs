// The operator dashboard: one local web page that shows every factory run live and lets a
// person steer it. Zero dependencies. Listens on 127.0.0.1 only; every action needs the
// per-launch key that is embedded in the page, and the Host header must be local.
//
//   assembly dashboard [--port 4777] [--projects DIR] [--work-dir DIR ...] [--event-mode]
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { listPending, writeAnswer } from './human.mjs';
import { writeCommand, pendingCommands, STEERING, ROLES_FOR_OPERATOR } from './control.mjs';
import { DEFAULT_BUDGETS, roleOf, rolesFor } from './team.mjs';
import { loadOrg, orgSummary, rolePrompt } from './org.mjs';
import { LLM, isDegenerate } from './llm.mjs';
import { detectCommands, guessWebUrl } from './repo.mjs';
import { startBackground } from './shell.mjs';

// Demos: the finished app, started on this machine from a project's repository when a person asks.
const demos = new Map(); // project home -> { url, stop }
async function firstUp(urls, timeoutMs) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    for (const u of urls) {
      try { const r = await fetch(u, { signal: AbortSignal.timeout(2500) }); if (r.status < 500) return u; } catch {}
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return null;
}
async function startDemo(home) {
  const repoDir = path.join(home, 'repo');
  if (!fs.existsSync(path.join(repoDir, 'package.json'))) throw new Error('There is no app to run yet: the repository has no package.json.');
  const cmds = detectCommands(repoDir);
  if (!cmds.dev) throw new Error('This project has no dev command to start. Open the repository instead.');
  const guess = guessWebUrl(repoDir);
  const urls = [...new Set([guess, 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:3000'].filter(Boolean))];
  const live = await firstUp(urls, 1500);
  if (live) return { url: live, already: true };
  const have = demos.get(home);
  if (have) return { url: have.url, already: true };
  const needInstall = !fs.existsSync(path.join(repoDir, 'node_modules')) && cmds.install;
  const logFile = path.join(home, 'demo.log');
  try { fs.writeFileSync(logFile, ''); } catch {}
  const proc = startBackground(needInstall ? `${cmds.install} && ${cmds.dev}` : cmds.dev, { cwd: repoDir, logFile });
  const url = await firstUp(urls, 180000);
  if (!url) {
    proc.stop();
    let tail = '';
    try { tail = fs.readFileSync(logFile, 'utf8').slice(-600); } catch {}
    throw new Error(`The app did not come up within 3 minutes.${tail ? ' Last output: ' + tail.replace(/\s+/g, ' ').trim() : ''}`);
  }
  demos.set(home, { url, stop: () => proc.stop() });
  return { url };
}
process.on('exit', () => { for (const d of demos.values()) try { d.stop(); } catch {} });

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

// Tokens per model call (newest last), from the per-agent prompt logs. Cached by file times.
const seriesCache = new Map();
export function tokenSeries(home, max = 40) {
  const dir = path.join(home, 'repo', 'factory-logs', 'prompts');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(dir, f)); } catch { return []; }
  const key = files.map((f) => { try { return `${f}:${fs.statSync(f).mtimeMs}`; } catch { return f; } }).join('|');
  const hit = seriesCache.get(home);
  if (hit?.key === key) return hit.value;
  const rows = [];
  for (const f of files) {
    for (const line of tailText(f, 150000).split('\n')) {
      if (!line.includes('"usage"')) continue;
      try {
        const x = JSON.parse(line);
        if (x.usage) rows.push({ t: x.t, agent: path.basename(f, '.jsonl'), in: x.usage.prompt_tokens || 0, out: x.usage.completion_tokens || 0 });
      } catch {}
    }
  }
  rows.sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  const value = rows.slice(-max);
  seriesCache.set(home, { key, value });
  return value;
}

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.data', '.next', 'coverage', '.turbo', 'prompts']);
const SECRET = /(^|\/)(\.env(\..*)?|\.npmrc|.*\.(pem|key|p12)|id_rsa.*)$/i;
export function listFiles(root, limit = 4000) {
  const out = [];
  const walk = (dir, rel) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
    for (const e of entries) {
      if (out.length >= limit) return;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), r); }
      else if (!SECRET.test(r)) out.push(r);
    }
  };
  walk(root, '');
  return out;
}

export function readRepoFile(root, rel) {
  const abs = path.resolve(root, String(rel || ''));
  if (abs !== root && !abs.startsWith(root + path.sep)) throw Object.assign(new Error('Outside the repository'), { status: 403 });
  const r = path.relative(root, abs).split(path.sep).join('/');
  if (SECRET.test(r) || r.split('/').some((p) => p === '.git')) throw Object.assign(new Error('That file may hold secrets, so the dashboard does not show it.'), { status: 403 });
  const st = fs.statSync(abs);
  if (!st.isFile()) throw Object.assign(new Error('Not a file'), { status: 404 });
  const buf = fs.readFileSync(abs).subarray(0, 300000);
  if (buf.includes(0)) return { path: r, binary: true, size: st.size };
  return { path: r, size: st.size, truncated: st.size > buf.length, text: buf.toString('utf8') };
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
    if (!['tool', 'agent_start', 'agent_finish', 'operator', 'stuck', 'decision', 'question', 'push', 'checks', 'chat'].includes(e.kind)) continue;
    events.push({ t: e.t, kind: e.kind, agent: e.agent || e.where || '', tool: e.tool, args: e.args ? short(e.args, 160) : undefined, result: e.result ? short(e.result, 220) : undefined, to: e.to, text: e.summary || e.what || e.topic || e.question || e.message || e.text || '', extra: e.decision || e.action || e.result_text || '' });
  }
  const lastByAgent = new Map();
  for (const e of events) if (e.agent && !['operator', 'decision', 'chat'].includes(e.kind)) lastByAgent.set(e.agent, e);
  const now = Date.now();
  const activeAgents = running
    ? [...lastByAgent.values()].filter((e) => e.kind !== 'agent_finish' && e.kind !== 'stuck' && now - Date.parse(e.t) < 180000).map((e) => ({ name: e.agent, role: roleOf(e.agent), since: e.t, doing: e.tool ? `${e.tool} ${e.args || ''}` : 'thinking' }))
    : [];

  const team = Object.entries(rolesFor(state.org_profile || 'lean')).map(([key, r]) => {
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
    board: (state.board || []).map((t) => ({ id: t.id, job: t.job, title: t.title, details: t.details, area: t.area, status: t.status, assignee: t.assignee, attempts: t.attempts, tokens: t.tokens, summary: t.summary, source: t.source, stage: t.stage, role: t.role, phase: t.phase, owner: t.owner, reviewer: t.reviewer, decidedBy: t.decidedBy, priority: t.priority, dependsOn: t.dependsOn, blocker: t.blocker, department: t.department })),
    orgProfile: state.org_profile || 'lean',
    team,
    activeAgents,
    usage: state.usage || null,
    baseline: state.baseline || null,
    freshCheck: state.freshCheck || null,
    pushes: (state.pushes || []).slice(-10),
    stuck: (state.stuck || []).slice(-15),
    instructions: state.instructions || [],
    operator: (state.operator || []).slice(-30),
    chat: (state.chat || []).slice(-80),
    paidUsd: state.paid_usd || 0,
    demo: demos.has(home) ? { url: demos.get(home).url } : null,
    canDemo: fs.existsSync(path.join(home, 'repo', 'package.json')) && Object.values(state.jobs || {}).some((j) => j.status === 'done'),
    queue: state.queue || [], followUps: state.followUps || [],
    questions: listPending(home),
    inbox: pendingCommands(home),
    events: events.slice(-160),
    log: tailText(path.join(logs, 'run.log'), 20000).split('\n').slice(-80).join('\n'),
    console: running ? '' : tailText(path.join(home, 'console.log'), 4000),
    stopCause: running ? null : stopCause(tailText(path.join(home, 'console.log'), 4000)),
    decisions: tailText(path.join(logs, 'decisions.md'), 8000),
    screenshots,
    tokens: tokenSeries(home),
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

// Why a run that is not running stopped, from the last start in its console log.
export function stopCause(consoleTail) {
  const last = String(consoleTail || '').split(/\n--- started /).pop();
  if (!last.trim()) return null;
  if (/DONE: /.test(last.split('\n').filter(Boolean).slice(-3).join('\n'))) return null;
  if (/terminal it ran in was closed/.test(last)) return { kind: 'terminal', text: 'Its terminal was closed.' };
  if (/Interrupted by a person/.test(last)) return { kind: 'person', text: 'Stopped by a person (Stop button or Ctrl+C).' };
  const err = last.split('\n').reverse().find((l) => /ERROR|Error:|FATAL/.test(l));
  if (err) return { kind: 'error', text: err.replace(/^\S+Z\s+/, '').slice(0, 300) };
  return { kind: 'killed', text: 'The process ended without a word (it was killed from outside, for example when the terminal that started it was closed).' };
}

function savedRun(home) {
  return readJson(path.join(home, 'run.json')) || (() => { const l = readJson(path.join(home, 'live.json')); return l?.argv ? { argv: [...l.argv], cwd: l.cwd } : null; })();
}

// A new project with no repository yet: a small local git repository (a starter README,
// package.json and .gitignore) that the factory clones and pushes to, like a real remote.
export function createStarterRepo(projectsDir, name, problem) {
  const remote = path.join(projectsDir, '.remotes', `${name}.git`);
  if (fs.existsSync(remote)) return remote;
  const seed = fs.mkdtempSync(path.join(projectsDir, '.seed-'));
  try {
    const title = String(problem).split('\n').find((l) => l.trim())?.replace(/^#+\s*/, '').slice(0, 120) || name;
    fs.writeFileSync(path.join(seed, 'README.md'), `# ${name}\n\n${title}\n`);
    fs.writeFileSync(path.join(seed, 'package.json'), `${JSON.stringify({ name, version: '0.1.0', private: true, type: 'module', scripts: { test: 'node --test' } }, null, 2)}\n`);
    fs.writeFileSync(path.join(seed, '.gitignore'), 'node_modules/\n.env\n');
    const git = (...a) => execFileSync('git', a, { cwd: seed, stdio: 'pipe' });
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('-c', 'user.name=assembly-bot', '-c', 'user.email=assembly-bot@users.noreply.github.com', 'commit', '-q', '-m', 'Starter');
    fs.mkdirSync(path.dirname(remote), { recursive: true });
    execFileSync('git', ['clone', '-q', '--bare', seed, remote], { stdio: 'pipe' });
  } finally {
    fs.rmSync(seed, { recursive: true, force: true });
  }
  return remote;
}

async function startRun(home, argv, cwd) {
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'run.json'), JSON.stringify({ argv, cwd }, null, 2));
  const logFile = path.join(home, 'console.log');
  fs.appendFileSync(logFile, `\n--- started from the dashboard ${new Date().toISOString()} ---\n`);
  const cmd = [process.execPath, path.join(ROOT, 'bin', 'assembly.mjs'), ...argv];
  if (process.platform !== 'win32') {
    // Start it through a shell that exits at once, so the run is not a child of the dashboard.
    // Closing the dashboard's terminal (or stopping the dashboard) must never take a run with it.
    // The shell runs in a new session (detached), so terminal signals and closing a tab do not
    // reach the run either; it prints the run's pid and exits.
    return new Promise((resolve, reject) => {
      const sh = spawn('/bin/sh', ['-c', '"$@" >>"$ASSEMBLY_CONSOLE_LOG" 2>&1 </dev/null & echo $!', 'sh', ...cmd], { cwd, detached: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, ASSEMBLY_CONSOLE_LOG: logFile } });
      let out = '';
      sh.stdout.on('data', (d) => { out += d; });
      sh.on('error', reject);
      sh.on('close', () => { const pid = parseInt(out, 10); if (pid > 0) resolve(pid); else reject(new Error('Could not start the run.')); });
    });
  }
  const out = fs.openSync(logFile, 'a');
  const child = spawn(cmd[0], cmd.slice(1), { cwd, detached: true, stdio: ['ignore', out, out], env: process.env });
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

export async function serveDashboard({ port = 4777, projectsDir, extraHomes = [], eventMode = false, llm: llmCfg = null, log = console.log } = {}) {
  let modelStatus = { checkedAt: 0 };
  const checkModel = async () => {
    if (!llmCfg?.baseUrl) return { configured: false };
    if (Date.now() - modelStatus.checkedAt < 30000) return modelStatus;
    const started = Date.now();
    let online = false;
    let broken = false;
    let detail = '';
    try {
      // Ask a question with a known answer: a server can be reachable and still send nonsense.
      const r = await fetch(`${llmCfg.baseUrl}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', ...(llmCfg.apiKey ? { authorization: `Bearer ${llmCfg.apiKey}` } : {}) }, body: JSON.stringify({ model: llmCfg.model, messages: [{ role: 'user', content: 'What is 7*6? Reply with just the number.' }], max_tokens: 200, temperature: 0 }), signal: AbortSignal.timeout(20000) });
      if (!r.ok) { detail = `HTTP ${r.status}`; }
      else {
        const msg = (await r.json())?.choices?.[0]?.message;
        if (isDegenerate(msg) || !/42/.test(String(msg?.content || ''))) { detail = 'reachable, but its replies are broken'; broken = true; }
        else { online = true; detail = 'answering correctly'; }
      }
    } catch (err) { detail = err.name === 'TimeoutError' ? 'no answer in 20 s' : 'unreachable'; }
    let host = '';
    try { host = new URL(llmCfg.baseUrl).host; } catch {}
    modelStatus = { configured: true, online, broken, detail, fallbackModel: llmCfg.fallbackModel || '', paidBudgetUsd: llmCfg.paidBudgetUsd || 0, latencyMs: Date.now() - started, model: llmCfg.model, reviewModel: llmCfg.reviewModel, host, local: /localhost|127\.0\.0\.1/.test(host), checkedAt: Date.now() };
    return modelStatus;
  };
  const key = crypto.randomBytes(18).toString('base64url');
  const html = () => fs.readFileSync(path.join(ROOT, 'src', 'dashboard.html'), 'utf8');
  const projects = () => discoverProjects(projectsDir, extraHomes);
  const findHome = (id) => {
    const h = projects().find((p) => p === id);
    if (!h) throw Object.assign(new Error('Unknown project'), { status: 404 });
    return h;
  };
  const config = () => ({ eventMode, projectsDir, roles: ROLES_FOR_OPERATOR, steering: [...STEERING], model: llmCfg?.model || '', reviewModel: llmCfg?.reviewModel || '' });
  const full = () => ({ at: new Date().toISOString(), config: config(), projects: projects().map((h) => ({ ...snapshot(h), deletable: Boolean(projectsDir) && path.dirname(h) === path.resolve(projectsDir) })) });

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
        return send(200, html().replace('__ASSEMBLY_KEY__', key), 'text/html; charset=utf-8');
      }
      // Static scripts for the page: the 3D floor module and the vendored three.js build. Plain names only, no paths.
      const asset = req.method === 'GET' && /^\/(vendor|assets)\/([\w.-]+\.js)$/.exec(url.pathname);
      if (asset) {
        const file = path.join(ROOT, 'src', asset[1] === 'vendor' ? 'vendor' : 'dashboard', asset[2]);
        if (!fs.existsSync(file)) return send(404, { error: 'Not found' });
        return send(200, fs.readFileSync(file, 'utf8'), 'text/javascript; charset=utf-8');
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
      if (req.method === 'GET' && url.pathname === '/api/model') return send(200, await checkModel());
      if (req.method === 'GET' && url.pathname === '/api/org-role') {
        const org = loadOrg();
        const r = org?.roles.get(String(url.searchParams.get('id') || ''));
        return r ? send(200, { id: r.id, title: r.title, markdown: rolePrompt(org, r) }) : send(404, { error: 'No such role.' });
      }
      if (req.method === 'GET' && url.pathname === '/api/org') {
        try {
          const org = loadOrg();
          return org ? send(200, orgSummary(org, ['lean', 'standard', 'enterprise'].includes(url.searchParams.get('profile')) ? url.searchParams.get('profile') : 'lean')) : send(404, { error: 'No organisation catalogue (org/organisation.json).' });
        } catch (err) {
          return send(500, { error: err.message });
        }
      }
      if (req.method === 'GET' && url.pathname === '/api/files') {
        const home = findHome(url.searchParams.get('project'));
        return send(200, { files: listFiles(path.join(home, 'repo')) });
      }
      if (req.method === 'GET' && url.pathname === '/api/file') {
        const home = findHome(url.searchParams.get('project'));
        return send(200, readRepoFile(path.join(home, 'repo'), url.searchParams.get('path')));
      }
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
        const before = snapshot(home);
        if (body.type === 'remove_instruction' && !before.running) {
          // Nothing is running, so edit the saved state directly; the rule disappears at once.
          if (projEvent) return send(400, { error: 'Event mode: steering is locked.' });
          const file = path.join(home, 'state.json');
          const st = readJson(file);
          const ins = st?.instructions?.find((i) => i.id === String(body.id || ''));
          if (!ins) return send(404, { error: 'That instruction was not found.' });
          ins.revoked = new Date().toISOString();
          (st.operator ||= []).push({ at: ins.revoked, type: 'remove_instruction', summary: `Removed instruction: ${ins.text.slice(0, 80)}`, result: 'applied' });
          fs.writeFileSync(file, JSON.stringify(st, null, 2));
          log(`dashboard: removed an instruction for ${before.name}`);
          return send(200, { ok: true, note: 'Removed.' });
        }
        const cmd = writeCommand(home, body, { eventMode: projEvent });
        const snap = snapshot(home);
        log(`dashboard: ${cmd.type} for ${snap.name}`);
        // Real work (a new job or an engineer task) starts a stopped factory, so it gets done.
        const work = cmd.type === 'new_job' || (cmd.type === 'add_task' && cmd.role === 'engineer');
        if (!snap.running && work && body.autostart !== false) {
          const saved = savedRun(home);
          if (saved?.argv) {
            if (!saved.argv.includes('--stay')) saved.argv.push('--stay');
            const pid = await startRun(home, saved.argv, saved.cwd || ROOT);
            log(`dashboard: started ${snap.name} for new work (pid ${pid})`);
            return send(200, { ok: true, cmd, started: pid, note: `The factory was stopped, so I started it (process ${pid}). It picks this up in a few seconds; watch the team chat.` });
          }
        }
        const idle = snap.running && !snap.activeAgents.length && !snap.board.some((t) => ['todo', 'in_progress'].includes(t.status)) && !snap.queue.length;
        const note = !snap.running
          ? (cmd.type === 'instruction' ? 'Saved as a standing rule. Nothing is running, so no work starts. To get something built, send it with Full team.' : 'The factory is not running: this is applied when it starts.')
          : cmd.type === 'instruction' && idle ? 'Saved as a standing rule. The team is idle, so no work starts. To get something built, send it with Full team.'
          : 'The factory applies it at its next safe point (within seconds, or after the current agent step).';
        return send(200, { ok: true, cmd, note, idle: cmd.type === 'instruction' && (!snap.running || idle) });
      }
      if (url.pathname === '/api/ask') {
        // Quick ask: a read-only question about a run, answered from its live status. Changes nothing.
        const home = findHome(body.project);
        const question = String(body.question || '').trim().slice(0, 1000);
        if (!question) return send(400, { error: 'Ask a question.' });
        if (!llmCfg?.baseUrl || !llmCfg.model) return send(400, { error: 'No model configured for the dashboard (.env).' });
        const snap = snapshot(home);
        const brief = {
          live: snap.live, jobs: snap.jobs, board: snap.board.map(({ id, title, status, assignee, summary }) => ({ id, title, status, assignee, summary })),
          activeAgents: snap.activeAgents, stuck: snap.stuck, questions: snap.questions, instructions: snap.instructions,
          usage: snap.usage, baseline: snap.baseline, freshCheck: snap.freshCheck,
          recent: snap.events.slice(-40).map((e) => `${e.t.slice(11, 19)} ${e.agent} ${e.kind} ${e.tool || ''} ${e.args || e.text || ''}`.slice(0, 200)),
          logTail: snap.log.split('\n').slice(-25).join('\n'), decisions: snap.decisions.slice(-3000),
        };
        const client = new LLM({ baseUrl: llmCfg.baseUrl, apiKey: llmCfg.apiKey, model: llmCfg.model, maxOutputTokens: 700, timeoutMs: 120000 });
        const started = Date.now();
        const msg = await client.chat({ messages: [
          { role: 'system', content: 'You answer a person\'s questions about a running software factory, using only the status snapshot given. Be brief and concrete (a few sentences or bullets). Say when the snapshot does not show something. You cannot change anything.' },
          { role: 'user', content: `Status snapshot:\n${JSON.stringify(brief).slice(0, 60000)}\n\nQuestion: ${question}` },
        ] });
        const answer = String(msg?.content || '').trim() || '(no answer)';
        fs.appendFileSync(path.join(home, 'asks.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), question, answer })}\n`);
        log(`dashboard: quick ask for ${snap.name}`);
        return send(200, { answer, ms: Date.now() - started });
      }
      if (url.pathname === '/api/answer') {
        const home = findHome(body.project);
        const text = String(body.text || '').trim().slice(0, 2000);
        if (!text) return send(400, { error: 'Empty answer' });
        writeAnswer(home, String(body.id || ''), text);
        log(`dashboard: answered ${body.id}`);
        return send(200, { ok: true });
      }
      if (url.pathname === '/api/demo') {
        const home = findHome(body.project);
        if (!home) return send(400, { error: 'Unknown project.' });
        try {
          if (body.action === 'stop') { demos.get(home)?.stop(); demos.delete(home); return send(200, { ok: true }); }
          return send(200, { ok: true, ...(await startDemo(home)) });
        } catch (err) {
          return send(500, { error: err.message });
        }
      }
      if (url.pathname === '/api/start') {
        const name = String(body.name || '').trim().toLowerCase();
        if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(name)) return send(400, { error: 'Project name: lowercase letters, digits and dashes.' });
        if (!projectsDir) return send(400, { error: 'Start the dashboard with --projects DIR to create runs from it.' });
        const home = path.join(projectsDir, name);
        if (snapshot(home).running) return send(409, { error: 'That project is already running.' });
        let problem = String(body.problem || '').trim();
        if (!problem) return send(400, { error: 'Describe what to build.' });
        let repo = String(body.repo || '').trim();
        if (/github\.com\/(users|orgs)\/[^/]+\/projects\//i.test(repo)) return send(400, { error: 'That is a GitHub Projects board, not a repository. Use the clone URL (…/owner/repo.git), or leave it empty to start a new local project.' });
        if (!repo) repo = createStarterRepo(projectsDir, name, problem);
        {
          // Always pass the text as a file, so a short sentence is never mistaken for a file name.
          fs.mkdirSync(home, { recursive: true });
          fs.writeFileSync(path.join(home, 'problem.md'), problem);
          problem = path.join(home, 'problem.md');
        }
        const argv = ['run', '--repo', repo, '--problem', problem, '--work-dir', home];
        if (body.stay !== false) argv.push('--stay');
        if (eventMode || body.eventMode) argv.push('--event-mode');
        if (['standard', 'enterprise'].includes(body.org)) argv.push('--org', body.org);
        const pid = await startRun(home, argv, ROOT);
        log(`dashboard: started ${name} (pid ${pid})`);
        return send(200, { ok: true, project: home, pid });
      }
      if (url.pathname === '/api/delete') {
        // Removes a run's local folder (clone, logs, state). The remote repository is not touched.
        const home = findHome(body.project);
        if (eventMode) return send(400, { error: 'Event mode: runs cannot be deleted during the event, so no logs are lost.' });
        if (!projectsDir || path.dirname(home) !== path.resolve(projectsDir)) return send(400, { error: 'Only runs in the projects folder can be deleted here. This one was added with --work-dir; remove that folder yourself if you want it gone.' });
        if (snapshot(home).running) return send(409, { error: 'Stop this run first, then delete it.' });
        if (body.confirm !== path.basename(home)) return send(400, { error: 'Type the project name to confirm.' });
        fs.rmSync(home, { recursive: true, force: true });
        log(`dashboard: deleted ${path.basename(home)}`);
        return send(200, { ok: true });
      }
      if (url.pathname === '/api/stop' || url.pathname === '/api/restart') {
        const home = findHome(body.project);
        const saved = savedRun(home);
        const stopped = await stopRun(home);
        if (url.pathname === '/api/stop') { if (stopped) log(`dashboard: stopped ${path.basename(home)}`); return send(200, { ok: true, stopped }); }
        if (!saved?.argv) return send(400, { error: 'No saved command for this project, so it cannot be restarted from here.' });
        if (body.repo !== undefined) {
          // "Fix and start again": the same run with a corrected repository.
          const repo = String(body.repo).trim();
          if (!repo) return send(400, { error: 'Repository URL or path is required.' });
          if (/github\.com\/(users|orgs)\/[^/]+\/projects\//i.test(repo)) return send(400, { error: 'That is a GitHub Projects board, not a repository. Use the clone URL (…/owner/repo.git).' });
          const i = saved.argv.indexOf('--repo');
          if (i >= 0) saved.argv[i + 1] = repo; else saved.argv.push('--repo', repo);
        }
        const pid = await startRun(home, saved.argv, saved.cwd || ROOT);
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
