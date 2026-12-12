// Configuration: environment variables, an optional assembly.config.json, and CLI flags.
// Nothing here needs editing during a run: a person only sets env vars before starting.
import fs from 'node:fs';
import path from 'node:path';

// After the reveal the factory must run on free or open-weight models only.
export const BANNED_MODEL = /(claude|opus|sonnet|haiku|anthropic)/i;

export function loadDotEnv(file, env = process.env) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    if (env[m[1]] === undefined) env[m[1]] = v;
  }
}

export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) out[a.slice(2, eq)] = a.slice(eq + 1);
      else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) out[a.slice(2)] = argv[++i];
      else out[a.slice(2)] = true;
    } else out._.push(a);
  }
  return out;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}

function num(v, d) {
  const n = Number(v);
  return Number.isFinite(n) && v !== '' && v !== undefined && v !== null ? n : d;
}

export function eventsUrl(server) {
  if (!server) return '';
  let s = String(server).trim().replace(/\/+$/, '');
  // A full URL (scheme given) is used as is, apart from adding /v1/events when missing.
  if (/^https?:\/\//.test(s)) return s.endsWith('/v1/events') ? s : `${s}/v1/events`;
  // A bare host or host:port gets http:// and the default port 8787.
  if (!/:\d+$/.test(s.split('/')[0])) s = s.replace(/^([^/]+)/, '$1:8787');
  s = `http://${s}`;
  return s.endsWith('/v1/events') ? s : `${s}/v1/events`;
}

export function loadConfig(args = {}, env = process.env, cwd = process.cwd()) {
  const file = readJson(args.config || env.ASSEMBLY_CONFIG || path.join(cwd, 'assembly.config.json'));
  const llm = file.llm || {};
  const home = path.resolve(cwd, args['work-dir'] || env.ASSEMBLY_WORK_DIR || file.workDir || '.assembly');
  const baseUrl = String(env.ASSEMBLY_LLM_BASE_URL || llm.baseUrl || 'http://localhost:11434/v1').replace(/\/+$/, '');
  return {
    home,
    repoDir: path.join(home, 'repo'),
    repoUrl: args.repo || env.ASSEMBLY_REPO || file.repo || '',
    problem: args.problem || env.ASSEMBLY_PROBLEM || file.problem || '',
    branch: args.branch || env.ASSEMBLY_BRANCH || file.branch || 'main',
    llm: {
      baseUrl,
      apiKey: env.ASSEMBLY_LLM_API_KEY || '',
      model: env.ASSEMBLY_MODEL || llm.model || '',
      // The reviewer may use a different model so the writer is not its own only check.
      reviewBaseUrl: String(env.ASSEMBLY_REVIEW_BASE_URL || llm.reviewBaseUrl || baseUrl).replace(/\/+$/, ''),
      reviewApiKey: env.ASSEMBLY_REVIEW_API_KEY || env.ASSEMBLY_LLM_API_KEY || '',
      reviewModel: env.ASSEMBLY_REVIEW_MODEL || llm.reviewModel || env.ASSEMBLY_MODEL || llm.model || '',
      // Backup model when the main one keeps failing. With an OpenRouter key and nothing else
      // set, the backup is deepseek-v4.1-flash there.
      fallbackBaseUrl: String(env.ASSEMBLY_FALLBACK_BASE_URL || llm.fallbackBaseUrl || (env.OPENROUTER_API_KEY ? 'https://openrouter.ai/api/v1' : '')).replace(/\/+$/, ''),
      fallbackApiKey: env.ASSEMBLY_FALLBACK_API_KEY || env.OPENROUTER_API_KEY || '',
      fallbackModel: env.ASSEMBLY_FALLBACK_MODEL || llm.fallbackModel || (env.OPENROUTER_API_KEY ? 'deepseek/deepseek-v4.1-flash' : ''),
      // Dollar cap for paid providers (OpenRouter). After it, only the free models are used.
      paidBudgetUsd: num(env.ASSEMBLY_PAID_BUDGET_USD ?? llm.paidBudgetUsd, 3.5),
      temperature: num(env.ASSEMBLY_TEMPERATURE ?? llm.temperature, 0.2),
      maxOutputTokens: num(env.ASSEMBLY_MAX_OUTPUT_TOKENS ?? llm.maxOutputTokens, 8192),
      timeoutMs: num(env.ASSEMBLY_LLM_TIMEOUT_SEC ?? llm.timeoutSec, 300) * 1000,
      // Space out calls on free tiers (60 teams share one network).
      minIntervalMs: num(env.ASSEMBLY_LLM_MIN_INTERVAL_MS ?? llm.minIntervalMs, 0),
      contextChars: num(env.ASSEMBLY_CONTEXT_CHARS ?? llm.contextChars, 80000),
    },
    report: {
      url: eventsUrl(env.FACTORY_SERVER || env.FACTORY_URL || file.reportServer),
      token: env.FACTORY_TOKEN || '',
      intervalMs: num(env.ASSEMBLY_HEARTBEAT_MS, 60000),
    },
    git: {
      name: env.ASSEMBLY_GIT_NAME || file.gitName || 'assembly-bot',
      email: env.ASSEMBLY_GIT_EMAIL || file.gitEmail || 'assembly-bot@users.noreply.github.com',
    },
    githubToken: env.GITHUB_TOKEN || env.GH_TOKEN || '',
    commands: file.commands || {},
    app: {
      webUrl: env.ASSEMBLY_WEB_URL || file.app?.webUrl || '',
      apiUrl: env.ASSEMBLY_API_URL || file.app?.apiUrl || '',
      startTimeoutSec: num(env.ASSEMBLY_APP_START_TIMEOUT_SEC ?? file.app?.startTimeoutSec, 120),
    },
    links: { deploy: env.ASSEMBLY_DEPLOY_URL || file.deployUrl || undefined },
    askTimeoutMin: num(env.ASSEMBLY_ASK_TIMEOUT_MIN ?? file.askTimeoutMin, 10),
    maxQuestionsPerJob: num(env.ASSEMBLY_MAX_QUESTIONS ?? file.maxQuestionsPerJob, 3),
    maxFixRounds: num(env.ASSEMBLY_MAX_FIX_ROUNDS ?? file.maxFixRounds, 4),
    maxReviewRounds: num(env.ASSEMBLY_MAX_REVIEW_ROUNDS ?? file.maxReviewRounds, 2),
    agentMaxSteps: num(env.ASSEMBLY_AGENT_MAX_STEPS ?? file.agentMaxSteps, 60),
    // Per-role token budgets per agent run (see src/team.mjs), a multiplier, and an optional cap for the whole run.
    budgets: file.budgets || {},
    budgetScale: num(env.ASSEMBLY_BUDGET_SCALE ?? file.budgetScale, 1),
    runTokenBudget: num(env.ASSEMBLY_RUN_TOKEN_BUDGET ?? file.runTokenBudget, 0),
    allowAnyModel: env.ASSEMBLY_ALLOW_ANY_MODEL === '1' || args['allow-any-model'] === true,
    allowTestEdits: env.ASSEMBLY_ALLOW_TEST_EDITS === '1',
    watchUntil: args['watch-until'] || env.ASSEMBLY_WATCH_UNTIL || '',
    // Keep running after done and take new work from the dashboard and GitHub until stopped.
    stay: Boolean(args.stay) || env.ASSEMBLY_STAY === '1',
    // After the reveal: refuse steering commands (tasks, instructions, new jobs, pause).
    eventMode: Boolean(args['event-mode']) || env.ASSEMBLY_EVENT_MODE === '1',
    // Engineers that build at the same time (one backend and one frontend task at once). 1 = one after another.
    // Staffing profile: which organisation roles run as agents (lean = the original eight).
    org: ['lean', 'standard', 'enterprise'].includes(String(args.org ?? env.ASSEMBLY_ORG ?? file.org ?? 'lean')) ? String(args.org ?? env.ASSEMBLY_ORG ?? file.org ?? 'lean') : 'lean',
    workers: Math.max(1, Math.min(4, parseInt(args.workers ?? env.ASSEMBLY_WORKERS ?? '2', 10) || 2)),
    issuePollSec: num(env.ASSEMBLY_ISSUE_POLL_SEC, 90),
    freshCheck: args['no-fresh-check'] !== true && env.ASSEMBLY_FRESH_CHECK !== '0',
    privateWords: String(env.ASSEMBLY_PRIVATE_WORDS || '').split(',').map((w) => w.trim()).filter(Boolean),
  };
}

// Returns a list of problems; empty means the model setup follows the rules.
export function checkModelPolicy(cfg) {
  const problems = [];
  if (!cfg.llm.model) problems.push('ASSEMBLY_MODEL is not set.');
  for (const [label, value] of [
    ['ASSEMBLY_MODEL', cfg.llm.model],
    ['ASSEMBLY_REVIEW_MODEL', cfg.llm.reviewModel],
    ['ASSEMBLY_LLM_BASE_URL', cfg.llm.baseUrl],
    ['ASSEMBLY_REVIEW_BASE_URL', cfg.llm.reviewBaseUrl],
    ['ASSEMBLY_FALLBACK_MODEL', cfg.llm.fallbackModel],
    ['ASSEMBLY_FALLBACK_BASE_URL', cfg.llm.fallbackBaseUrl],
  ]) {
    if (value && BANNED_MODEL.test(value)) problems.push(`${label}=${value} is not a free or open-weight model.`);
  }
  return problems;
}

// "18:30" (today, local time) or an ISO date. Returns ms epoch or 0.
export function parseUntil(value, now = new Date()) {
  if (!value) return 0;
  const hm = String(value).match(/^(\d{1,2}):(\d{2})$/);
  if (hm) {
    const d = new Date(now);
    d.setHours(Number(hm[1]), Number(hm[2]), 0, 0);
    return d.getTime();
  }
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : 0;
}
