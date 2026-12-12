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
  // One tiny tool-call request. Returns {ok, info}. A 5xx or a timeout is tried once more: shared model servers blip.
  const probe = async (baseUrl, apiKey, model) => {
    let last;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: 'Call the ping tool with message "hi".' }],
            tools: [{ type: 'function', function: { name: 'ping', description: 'Ping', parameters: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] } } }],
            max_tokens: 200,
          }),
          signal: AbortSignal.timeout(120000),
        });
        const text = await res.text();
        if (res.ok) {
          const native = Boolean(JSON.parse(text).choices?.[0]?.message?.tool_calls?.length);
          return { ok: true, info: native ? 'native tool calling works' : 'replied without native tools; the factory will use its text protocol' };
        }
        last = { ok: false, info: `${res.status} ${text.replace(/\s+/g, ' ').slice(0, 160)}`.trim(), retry: res.status >= 500 || res.status === 429 };
      } catch (err) { last = { ok: false, info: err.message, retry: true }; }
      if (!last.retry) break;
      await new Promise((r) => setTimeout(r, 4000));
    }
    return last;
  };
  if (cfg.llm.model) {
    const main = await probe(cfg.llm.baseUrl, cfg.llm.apiKey, cfg.llm.model);
    const hasBackup = Boolean(cfg.llm.fallbackBaseUrl && cfg.llm.fallbackModel && cfg.llm.fallbackApiKey);
    let backup = null;
    if (hasBackup) backup = await probe(cfg.llm.fallbackBaseUrl, cfg.llm.fallbackApiKey, cfg.llm.fallbackModel);
    // A down main model is not a failed run when the backup answers: the factory switches by itself.
    await check('Model answers with tool calls', async () => (main.ok ? main : backup?.ok ? { ok: true, info: `${cfg.llm.model} is not answering (${main.info}); the factory will switch to the backup` } : main));
    if (hasBackup) await check(`Backup model answers (${cfg.llm.fallbackModel})`, async () => backup);
    else console.log('  (no backup model configured: set OPENROUTER_API_KEY or ASSEMBLY_FALLBACK_* so a model outage does not stop the run)');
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
