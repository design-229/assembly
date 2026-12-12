// `assembly doctor`: proves, before the reveal, every capability the rules ask for.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from './shell.mjs';
import { checkModelPolicy } from './config.mjs';
import { loadPlaywright } from './browser.mjs';
import { parseRepoSlug, Git } from './git.mjs';
import { Reporter } from './reporter.mjs';
import { scanForWords } from './scan.mjs';

export async function doctor(cfg, args, factoryRoot) {
  const results = [];
  const check = async (name, fn) => {
    try {
      const r = await fn();
      results.push({ name, ok: r.ok, info: r.info });
    } catch (err) {
      results.push({ name, ok: false, info: err.message });
    }
    const last = results.at(-1);
    console.log(`${last.ok ? '✔' : '✘'} ${name}${last.info ? `: ${last.info}` : ''}`);
  };

  console.log('\nTools');
  await check('Node 22 or later', async () => ({ ok: Number(process.versions.node.split('.')[0]) >= 22, info: process.version }));
  await check('pnpm 10', async () => {
    const r = await run('pnpm -v', { timeoutMs: 20000 });
    return { ok: r.code === 0 && r.out.trim().startsWith('10'), info: r.code === 0 ? r.out.trim() : 'not installed (npm i -g pnpm@10 or corepack enable)' };
  });
  await check('git', async () => {
    const r = await run('git --version', { timeoutMs: 20000 });
    return { ok: r.code === 0, info: r.out.trim() };
  });
  await check('Docker running with compose', async () => {
    const r = await run('docker compose version', { timeoutMs: 20000 });
    const i = await run('docker info --format "{{.ServerVersion}}"', { timeoutMs: 20000 });
    return { ok: r.code === 0 && i.code === 0, info: i.code === 0 ? `engine ${i.out.trim()}` : 'Docker is not installed or not running' };
  });
  if (args.postgres) {
    await check('PostgreSQL 17 image runs', async () => {
      const r = await run('docker run --rm postgres:17-alpine postgres --version', { timeoutMs: 300000 });
      return { ok: r.code === 0, info: r.out.trim().split('\n').pop() };
    });
  }
  await check('Playwright Chromium launches', async () => {
    const pw = await loadPlaywright(cfg.repoDir);
    const chromium = pw?.chromium ?? pw?.default?.chromium;
    if (!chromium) return { ok: false, info: 'run: npm install && npx playwright install chromium' };
    const b = await chromium.launch({ headless: true });
    await b.close();
    return { ok: true, info: 'ok' };
  });
  await check('Private package registry token in ~/.npmrc', async () => {
    const f = path.join(os.homedir(), '.npmrc');
    const ok = fs.existsSync(f) && /_authToken=\S+/.test(fs.readFileSync(f, 'utf8'));
    return { ok, info: ok ? 'found (value not shown)' : 'no _authToken line in ~/.npmrc' };
  });

  console.log('\nGitHub');
  await check('GitHub credentials', async () => {
    if (cfg.githubToken) return { ok: true, info: 'GITHUB_TOKEN is set' };
    const r = await run('gh auth status', { timeoutMs: 20000 });
    return { ok: r.code === 0, info: r.code === 0 ? 'gh is signed in' : 'set GITHUB_TOKEN or run gh auth login' };
  });
  if (cfg.repoUrl) {
    await check(`Can read ${cfg.repoUrl}`, async () => {
      const git = new Git({ repoDir: os.tmpdir(), token: cfg.githubToken, identity: cfg.git });
      const r = await git.git(['ls-remote', '--heads', cfg.repoUrl], { cwd: os.tmpdir(), auth: true, timeoutMs: 60000 });
      return { ok: r.code === 0, info: r.code === 0 ? 'ok' : r.out.trim().split('\n').pop() };
    });
    const slug = parseRepoSlug(cfg.repoUrl);
    if (slug) {
      await check('Can push and read issues', async () => {
        const r = cfg.githubToken
          ? await fetch(`https://api.github.com/repos/${slug}`, { headers: { Authorization: `Bearer ${cfg.githubToken}`, 'User-Agent': 'assembly-factory' } }).then((x) => x.json())
          : JSON.parse((await run(['gh', 'api', `repos/${slug}`], { timeoutMs: 30000 })).out || '{}');
        return { ok: Boolean(r?.permissions?.push), info: r?.permissions ? `push=${r.permissions.push} issues=${r.has_issues}` : r?.message || 'no access' };
      });
    }
  } else console.log('  (pass --repo <url> to check access to a repository)');
  await check(`Factory git identity ${cfg.git.name} <${cfg.git.email}>`, async () => {
    const bad = cfg.privateWords.filter((w) => `${cfg.git.name} ${cfg.git.email}`.toLowerCase().includes(w.toLowerCase()));
    return { ok: !bad.length, info: bad.length ? 'contains a private word' : 'ok' };
  });

  console.log('\nModel');
  const policy = checkModelPolicy(cfg);
  await check('Free or open-weight model configured', async () => ({ ok: !policy.length, info: policy.join(' ') || `${cfg.llm.model} via ${cfg.llm.baseUrl}` }));
  if (cfg.llm.model) {
    await check('Model answers with tool calls', async () => {
      const res = await fetch(`${cfg.llm.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(cfg.llm.apiKey ? { Authorization: `Bearer ${cfg.llm.apiKey}` } : {}) },
        body: JSON.stringify({
          model: cfg.llm.model,
          messages: [{ role: 'user', content: 'Call the ping tool with message "hi".' }],
          tools: [{ type: 'function', function: { name: 'ping', description: 'Ping', parameters: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] } } }],
          max_tokens: 200,
        }),
        signal: AbortSignal.timeout(120000),
      });
      const text = await res.text();
      if (!res.ok) return { ok: false, info: `${res.status} ${text.slice(0, 200)}` };
      const msg = JSON.parse(text).choices?.[0]?.message;
      const native = Boolean(msg?.tool_calls?.length);
      return { ok: true, info: native ? 'native tool calling works' : 'model replied without native tools; the factory will use its text protocol' };
    });
  }

  console.log('\nLive dashboard');
  await check('Reporting configured', async () => ({ ok: Boolean(cfg.report.url && cfg.report.token), info: cfg.report.url || 'set FACTORY_SERVER and FACTORY_TOKEN' }));
  if (args.report && cfg.report.url && cfg.report.token) {
    await check('Dashboard accepts a heartbeat', async () => {
      const rep = new Reporter({ url: cfg.report.url, token: cfg.report.token });
      const r = await rep.send('heartbeat', { now: 'Pre-flight check from assembly doctor' });
      return { ok: r.status === 202 || r.status === 200, info: r.status ? `HTTP ${r.status}` : r.error };
    });
  }

  if (cfg.privateWords.length) {
    console.log('\nPublic repo hygiene');
    await check('No private words in the factory repo, history or identities', async () => {
      const hits = await scanForWords(factoryRoot, cfg.privateWords);
      return { ok: !hits.length, info: hits.length ? `${hits.length} hit(s), e.g. ${hits.slice(0, 3).join(' | ')}` : 'clean' };
    });
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
  return failed.length ? 1 : 0;
}
