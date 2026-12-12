// Knows how to install, run, test, type-check and build the target app.
import fs from 'node:fs';
import path from 'node:path';
import { run, stripAnsi } from './shell.mjs';
import { TEST_FILE } from './tools.mjs';

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

export function detectCommands(repoDir, overrides = {}) {
  const pkg = readJson(path.join(repoDir, 'package.json')) || {};
  const s = pkg.scripts || {};
  const pick = (...names) => names.find((n) => s[n]);
  const pnpm = fs.existsSync(path.join(repoDir, 'pnpm-lock.yaml')) || String(pkg.packageManager || '').startsWith('pnpm') || fs.existsSync(path.join(repoDir, 'pnpm-workspace.yaml'));
  const pm = pnpm ? 'pnpm' : 'npm';
  const runScript = (n) => (n ? `${pm} run ${n}` : null);
  const compose = ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml'].find((f) => fs.existsSync(path.join(repoDir, f)));
  return {
    packageManager: pm,
    install: pnpm ? 'pnpm install --frozen-lockfile' : 'npm ci',
    installLoose: pnpm ? 'pnpm install --no-frozen-lockfile' : 'npm install',
    dbUp: compose ? 'docker compose up -d --wait' : null,
    dbDown: compose ? 'docker compose down' : null,
    dbReset: runScript(pick('db:reset', 'db:setup', 'db:fresh', 'reset-db', 'reset')),
    dbMigrate: runScript(pick('db:migrate', 'migrate')),
    dbSeed: runScript(pick('db:seed', 'seed')),
    typecheck: runScript(pick('typecheck', 'type-check', 'check-types', 'tsc', 'types')),
    lint: runScript(pick('lint')),
    test: runScript(pick('test', 'test:ci')),
    build: runScript(pick('build')),
    dev: runScript(pick('dev', 'start:dev', 'start')),
    ...overrides,
  };
}

// Sums Vitest / Jest summary lines across workspace packages.
export function parseTestCounts(output) {
  let passed = 0;
  let failed = 0;
  let found = false;
  for (const line of stripAnsi(output).split('\n')) {
    const n = line.match(/(?:^|\s)(?:ℹ|#)\s+(pass|fail)\s+(\d+)\s*$/); // node --test
    if (n) {
      found = true;
      if (n[1] === 'pass') passed += Number(n[2]);
      else failed += Number(n[2]);
      continue;
    }
    const m = line.match(/\bTests:?\s+(\d.*)$/);
    if (!m) continue;
    const p = m[1].match(/(\d+)\s+passed/);
    const f = m[1].match(/(\d+)\s+failed/);
    if (p || f) {
      found = true;
      passed += p ? Number(p[1]) : 0;
      failed += f ? Number(f[1]) : 0;
    }
  }
  return found ? { passed, failed } : null;
}

export function guessWebUrl(repoDir) {
  const candidates = [];
  const walk = (dir, depth) => {
    if (depth > 3) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (/^vite\.config\.[cm]?[jt]s$/.test(e.name)) candidates.push(p);
    }
  };
  walk(repoDir, 0);
  for (const file of candidates) {
    const text = fs.readFileSync(file, 'utf8');
    const m = text.match(/server\s*:\s*{[^}]*?port\s*:\s*(\d+)/s);
    if (m) return `http://localhost:${m[1]}`;
  }
  return candidates.length ? 'http://localhost:5173' : '';
}

export function copyEnvExamples(repoDir, logger) {
  const created = [];
  const walk = (dir, depth) => {
    if (depth > 3) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.name === '.env.example') {
        const target = path.join(dir, '.env');
        if (!fs.existsSync(target)) {
          fs.copyFileSync(p, target);
          created.push(path.relative(repoDir, target));
          logger?.info(`Created ${path.relative(repoDir, target)} from .env.example`);
        }
      }
    }
  };
  walk(repoDir, 0);
  return created;
}

// Finds design-system rules for agents shipped inside packages (agents/llms.txt).
// A design-system package that ships instructions for coding agents. Layouts seen:
// agents/rules.md (+ agents/setup.md, agents/components/<name>.md, agents/*-full.md),
// agents/llms.txt (+ agents/llms-full.txt), or llms.txt at the package root next to an agents/ folder.
export function uiRulesFor(pkgDir) {
  const has = (f) => fs.existsSync(path.join(pkgDir, f));
  const hasAgents = has('agents');
  const main = ['agents/rules.md', 'agents/llms.txt'].find(has) || (hasAgents && has('llms.txt') ? 'llms.txt' : null);
  if (!main) return null;
  const read = (f) => fs.readFileSync(path.join(pkgDir, f), 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '');
  let text = read(main);
  if (has('agents/setup.md')) text += `\n\n${read('agents/setup.md')}`;
  let full = null;
  if (hasAgents) full = fs.readdirSync(path.join(pkgDir, 'agents')).map((f) => `agents/${f}`).find((f) => /-full\.(md|txt)$/.test(f)) || null;
  if (!full) full = ['agents/llms-full.txt', 'llms-full.txt'].find(has) || null;
  const componentsDir = has('agents/components') ? 'agents/components' : null;
  const components = componentsDir
    ? fs.readdirSync(path.join(pkgDir, componentsDir)).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort()
    : [];
  return { main, full, componentsDir, components, text };
}

export function findUiRules(repoDir) {
  const found = [];
  const roots = [path.join(repoDir, 'node_modules')];
  for (const sub of ['apps', 'packages']) {
    const d = path.join(repoDir, sub);
    if (fs.existsSync(d)) for (const e of fs.readdirSync(d)) roots.push(path.join(d, e, 'node_modules'));
  }
  const seen = new Set();
  for (const nm of roots) {
    if (!fs.existsSync(nm)) continue;
    const pkgs = [];
    for (const e of fs.readdirSync(nm)) {
      if (e.startsWith('@')) {
        try { for (const s of fs.readdirSync(path.join(nm, e))) pkgs.push(path.join(nm, e, s)); } catch {}
      } else pkgs.push(path.join(nm, e));
    }
    for (const p of pkgs) {
      const rules = uiRulesFor(p);
      if (!rules) continue;
      const real = fs.realpathSync(p);
      if (seen.has(real)) continue;
      seen.add(real);
      const rel = (f) => (f ? path.relative(repoDir, path.join(p, f)) : null);
      found.push({
        pkg: path.relative(nm, p),
        rulesPath: rel(rules.main),
        fullPath: rel(rules.full),
        componentsDir: rel(rules.componentsDir),
        components: rules.components,
        text: rules.text,
      });
    }
  }
  return found;
}

export async function trackedTestFiles(repoDir) {
  const r = await run(['git', 'ls-files'], { cwd: repoDir, timeoutMs: 30000 });
  return new Set(r.out.split('\n').filter((f) => f && TEST_FILE.test(f)));
}

export class AppRunner {
  constructor({ repoDir, commands, logger, reporter }) {
    Object.assign(this, { repoDir, commands, logger, reporter });
  }

  exec(cmd, label, timeoutMs = 900000) {
    return run(cmd, { cwd: this.repoDir, timeoutMs, logger: this.logger, label });
  }

  async install() {
    let r = await this.exec(this.commands.install, 'install', 1200000);
    if (r.code !== 0 && this.commands.installLoose) {
      this.logger.warn('Frozen install failed; retrying without a frozen lockfile.');
      r = await this.exec(this.commands.installLoose, 'install', 1200000);
    }
    return r;
  }

  async resetDb() {
    const out = [];
    if (this.commands.dbUp) out.push(await this.exec(this.commands.dbUp, 'db-up', 300000));
    if (this.commands.dbReset) out.push(await this.exec(this.commands.dbReset, 'db-reset', 300000));
    else {
      if (this.commands.dbMigrate) out.push(await this.exec(this.commands.dbMigrate, 'db-migrate', 300000));
      if (this.commands.dbSeed) out.push(await this.exec(this.commands.dbSeed, 'db-seed', 300000));
    }
    return { ok: out.every((r) => r.code === 0), out: out.map((r) => r.out.slice(-1500)).join('\n') };
  }

  // Runs typecheck, lint (when the repo has a lint script), tests and build. Each result: { name, ok, skipped, out }.
  async checks(names = ['typecheck', 'lint', 'test', 'build']) {
    const results = [];
    let tests = null;
    for (const name of names) {
      const cmd = this.commands[name];
      if (!cmd) {
        results.push({ name, ok: true, skipped: true, out: '' });
        continue;
      }
      this.reporter?.setNow(`Running ${name}`);
      const r = await this.exec(cmd, name, 1200000);
      if (name === 'test') {
        tests = parseTestCounts(r.out);
        if (tests) this.reporter?.update({ tests });
      }
      results.push({ name, ok: r.code === 0, out: r.out, code: r.code });
    }
    return { ok: results.every((r) => r.ok), results, tests };
  }
}

// The push gate: never make things worse than they were before the run.
export function gate(current, baseline) {
  const reasons = [];
  for (const r of current.results) {
    const before = baseline?.results.find((b) => b.name === r.name);
    if (r.ok) continue;
    if (r.name === 'test' && before && !before.ok) {
      const nowFailed = current.tests?.failed ?? Infinity;
      const thenFailed = baseline.tests?.failed ?? 0;
      if (nowFailed <= thenFailed) continue;
    } else if (before && !before.ok && r.name !== 'test') {
      continue; // already broken before the run
    }
    reasons.push(r.name);
  }
  return { ok: reasons.length === 0, failing: reasons };
}

export function failureReport(check, maxPer = 7000) {
  return check.results
    .filter((r) => !r.ok)
    .map((r) => `### ${r.name} failed (exit ${r.code})\n${r.out.length > maxPer ? `[...]\n${r.out.slice(-maxPer)}` : r.out}`)
    .join('\n\n');
}
