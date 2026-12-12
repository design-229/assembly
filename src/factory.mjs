// The orchestrator. Stages:
//   setup → triage → plan → implement → verify → browser-qa → review → ship
// Every problem and every new GitHub issue is one "job" through triage..ship.
import fs from 'node:fs';
import path from 'node:path';
import { checkModelPolicy, parseUntil } from './config.mjs';
import { Logger } from './logger.mjs';
import { Reporter } from './reporter.mjs';
import { LLM, UsageTracker } from './llm.mjs';
import { runAgent } from './agent.mjs';
import { Git, GitHub, parseRepoSlug } from './git.mjs';
import { Human } from './human.mjs';
import { makeBrowser } from './browser.mjs';
import { startBackground, waitForHttp, run } from './shell.mjs';
import { readTools, writeTools, runTool, browserTool, decisionTool, finishTool } from './tools.mjs';
import { AppRunner, detectCommands, copyEnvExamples, findUiRules, guessWebUrl, trackedTestFiles, gate, failureReport } from './repo.mjs';
import * as P from './prompts.mjs';
import { renderFactoryMd } from './factorymd.mjs';
import { Team, TaskBoard, roleOf } from './team.mjs';

export const STAGES = ['setup', 'triage', 'plan', 'implement', 'verify', 'browser-qa', 'review', 'ship'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const arr = (items, description) => ({ type: 'array', items, description });
const S = { type: 'string' };

export class Factory {
  constructor(cfg) {
    this.cfg = cfg;
    fs.mkdirSync(cfg.home, { recursive: true });
    this.statePath = path.join(cfg.home, 'state.json');
    let saved = null;
    try { saved = JSON.parse(fs.readFileSync(this.statePath, 'utf8')); } catch {}
    this.resumed = Boolean(saved);
    this.state = saved || { startedAt: new Date().toISOString(), restarts: 0, human_interventions: 0, jobs: {}, pushes: [], stuck: [], questions: 0 };
    this.logger = new Logger();
    this.logger.stuckPoints = this.state.stuck;
    for (const s of [cfg.llm.apiKey, cfg.llm.reviewApiKey, cfg.report.token, cfg.githubToken]) this.logger.addSecret(s);
    this.usage = new UsageTracker(this.state.usage);
    this.reporter = new Reporter({ url: cfg.report.url, token: cfg.report.token, intervalMs: cfg.report.intervalMs, log: (lvl, msg) => this.logger[lvl]?.(msg) });
    this.reporter.state.human_interventions = this.state.human_interventions || 0;
    this.reporter.setUsageProvider(() => this.usage.toReport());
    const llmOpts = { temperature: cfg.llm.temperature, maxOutputTokens: cfg.llm.maxOutputTokens, timeoutMs: cfg.llm.timeoutMs, minIntervalMs: cfg.llm.minIntervalMs, usage: this.usage, logger: this.logger };
    this.llm = new LLM({ ...llmOpts, baseUrl: cfg.llm.baseUrl, apiKey: cfg.llm.apiKey, model: cfg.llm.model });
    const sameReviewer = cfg.llm.reviewModel === cfg.llm.model && cfg.llm.reviewBaseUrl === cfg.llm.baseUrl;
    this.reviewLlm = sameReviewer ? this.llm : new LLM({ ...llmOpts, baseUrl: cfg.llm.reviewBaseUrl, apiKey: cfg.llm.reviewApiKey, model: cfg.llm.reviewModel });
    this.slug = parseRepoSlug(cfg.repoUrl);
    this.git = new Git({ repoDir: cfg.repoDir, token: cfg.githubToken, logger: this.logger, identity: cfg.git });
    this.github = new GitHub({ slug: this.slug, token: cfg.githubToken, logger: this.logger });
    this.human = new Human({
      home: cfg.home,
      logger: this.logger,
      reporter: this.reporter,
      timeoutMin: cfg.askTimeoutMin,
      onAnswered: async (msg) => {
        this.state.questions = (this.state.questions || 0) + 1;
        await this.reporter.intervention(msg);
        this.save();
      },
    });
    this.server = null;
    this.state.board ||= [];
    this.state.team ||= {};
    this.team = new Team(this.state.team, { budgets: cfg.budgets, scale: cfg.budgetScale, runBudget: cfg.runTokenBudget, models: { default: cfg.llm.model, reviewer: cfg.llm.reviewModel } });
    this.board = new TaskBoard(this.state.board);
  }

  save() {
    this.state.human_interventions = this.reporter.state.human_interventions;
    this.state.usage = this.usage.toReport();
    try { fs.writeFileSync(this.statePath, JSON.stringify(this.state, null, 2)); } catch {}
  }

  // ---------------------------------------------------------------- run
  async run() {
    const { cfg, logger, reporter } = this;
    const policy = checkModelPolicy(cfg);
    if (policy.length) {
      if (!cfg.allowAnyModel) throw new Error(`${policy.join(' ')} (ASSEMBLY_ALLOW_ANY_MODEL=1 is for testing before the reveal only.)`);
      logger.warn(`Model policy overridden for testing: ${policy.join(' ')}`);
    }
    if (!cfg.repoUrl) throw new Error('No repository. Use --repo <git url> or ASSEMBLY_REPO.');
    reporter.update({ links: { repo: this.slug ? `https://github.com/${this.slug}` : undefined, deploy: cfg.links.deploy } });
    await reporter.pipeline(STAGES, 'setup');
    reporter.start();
    if (this.resumed) {
      this.state.restarts = (this.state.restarts || 0) + 1;
      await reporter.intervention('A person restarted the factory (it resumed from saved state)');
    }
    const saver = setInterval(() => this.save(), 30000);
    try {
      await this.setup();
      if (this.state.jobs.main?.status !== 'done') {
        const problem = await this.loadProblem();
        await this.job({ key: 'main', label: 'Main problem', text: problem });
      }
      await this.processIssues();
      await this.finishRun();
      if (cfg.watchUntil) await this.watch();
      return 0;
    } catch (err) {
      logger.error(err?.stack || String(err));
      logger.stuck(reporter.state.stage || 'run', err?.message || String(err), 'The factory stopped. A person restarts it with the same assembly run command; it resumes.');
      await reporter.status('blocked', `Stopped: ${err?.message || err}`);
      try { this.writeFactoryMd(); } catch {}
      return 1;
    } finally {
      clearInterval(saver);
      this.save();
      this.stopApp();
      reporter.stop();
    }
  }

  // ---------------------------------------------------------------- setup
  async setup() {
    const { cfg, logger, reporter } = this;
    await reporter.stage('setup', 'Cloning the repository');
    await this.git.cloneOrUpdate(cfg.repoUrl, cfg.branch);
    logger.attach(path.join(cfg.repoDir, 'factory-logs'));
    logger.info(`Run ${this.resumed ? 'resumed' : 'started'}. Builder model: ${cfg.llm.model} @ ${cfg.llm.baseUrl}. Reviewer model: ${cfg.llm.reviewModel}.`);
    this.commands = detectCommands(cfg.repoDir, cfg.commands);
    logger.event('commands', this.commands);
    const created = copyEnvExamples(cfg.repoDir, logger) || [];
    this.excludeFromGit(created);
    this.app = new AppRunner({ repoDir: cfg.repoDir, commands: this.commands, logger, reporter });

    reporter.setNow('Installing dependencies');
    const inst = await this.app.install();
    if (inst.code !== 0) throw new Error(`Install failed: ${inst.out.slice(-400)}`);
    reporter.setNow('Starting and resetting the database');
    const db = await this.app.resetDb();
    if (!db.ok) logger.stuck('setup', `Database reset had errors: ${db.out.slice(-300)}`, 'Continuing; tests will show whether the database works.');

    this.uiRules = findUiRules(cfg.repoDir);
    for (const r of this.uiRules) logger.info(`Design-system rules found: ${r.rulesPath}`);
    this.webUrl = cfg.app.webUrl || guessWebUrl(cfg.repoDir);
    this.repoMap = await this.layout();

    if (!this.state.baseline) {
      reporter.setNow('Running the existing checks before any change (baseline)');
      const b = await this.app.checks();
      this.state.baseline = { sha: await this.git.head(), results: b.results.map(({ name, ok, skipped }) => ({ name, ok, skipped })), tests: b.tests };
      this.state.protected = [...(await trackedTestFiles(cfg.repoDir))];
      this.save();
      logger.info(`Baseline: ${b.results.map((r) => `${r.name}=${r.skipped ? 'n/a' : r.ok ? 'ok' : 'FAIL'}`).join(' ')} tests=${JSON.stringify(b.tests)}`);
      logger.info(`${this.state.protected.length} existing test files are protected from edits.`);
    }
    this.protectedFiles = new Set(this.state.protected || []);
    this.browserFn = makeBrowser({ repoDir: cfg.repoDir, baseUrl: this.webUrl, shotsDir: path.join(cfg.repoDir, 'factory-logs', 'screenshots'), logger });
  }

  excludeFromGit(files) {
    if (!files.length) return;
    const ex = path.join(this.cfg.repoDir, '.git', 'info', 'exclude');
    fs.mkdirSync(path.dirname(ex), { recursive: true });
    fs.appendFileSync(ex, `\n${files.join('\n')}\n`);
  }

  async layout() {
    const r = await run(['git', 'ls-files'], { cwd: this.cfg.repoDir, timeoutMs: 30000 });
    const dirs = new Map();
    for (const f of r.out.split('\n').filter(Boolean)) {
      const parts = f.split('/');
      const key = parts.length > 2 ? `${parts[0]}/${parts[1]}/` : parts.length === 2 ? `${parts[0]}/` : f;
      dirs.set(key, (dirs.get(key) || 0) + 1);
    }
    return [...dirs.entries()].slice(0, 80).map(([d, n]) => (d.endsWith('/') ? `${d} (${n} files)` : d)).join('\n');
  }

  async loadProblem() {
    const p = String(this.cfg.problem || '');
    if (!p) throw new Error('No problem statement. Use --problem <file | text | issue:N | repo:path | url>.');
    let text;
    if (/^issue:\d+$/.test(p)) {
      const i = await this.github.issue(Number(p.slice(6)));
      this.state.jobs[`issue-${i.number}`] = { status: 'done', label: `Issue #${i.number} (main problem)` };
      text = `# ${i.title}\n\n${i.body}`;
    } else if (p.startsWith('repo:')) text = fs.readFileSync(path.join(this.cfg.repoDir, p.slice(5)), 'utf8');
    else if (/^https?:\/\//.test(p)) text = await (await fetch(p, { signal: AbortSignal.timeout(20000) })).text();
    else if (fs.existsSync(path.resolve(p))) text = fs.readFileSync(path.resolve(p), 'utf8');
    else if (fs.existsSync(path.join(this.cfg.repoDir, p))) text = fs.readFileSync(path.join(this.cfg.repoDir, p), 'utf8');
    else if (p.length > 40) text = p;
    else throw new Error(`Cannot find the problem statement "${p}".`);
    this.logger.writeFile('specs/problem.md', text);
    return text;
  }

  // ---------------------------------------------------------------- agents
  ctx(name) {
    return { repoDir: this.cfg.repoDir, logger: this.logger, reporter: this.reporter, protectedFiles: this.protectedFiles, allowTestEdits: this.cfg.allowTestEdits, agentName: name, changed: new Set(), browser: this.server ? this.browserFn : null };
  }

  async agent({ name, system, user, tools, llm = this.llm, maxSteps, withUi = false }) {
    const ctxText = P.context({ commands: this.commands, app: { webUrl: this.webUrl }, repoMap: this.repoMap });
    const sys = `${system}\n\n${ctxText}${withUi ? P.uiRulesBlock(this.uiRules) : ''}`;
    const role = roleOf(name);
    const budget = this.team.budgetFor(role, this.usage.totalTokens());
    if (this.cfg.runTokenBudget && budget <= 0) {
      this.logger.stuck(name, 'The run-wide token budget is used up', 'Skipped this agent; checks and the push gate still protect main.');
      return null;
    }
    const before = { tokens: this.usage.totalTokens(), calls: this.usage.calls };
    let res = null;
    let overBudget = false;
    try {
      res = await runAgent({
        name,
        llm,
        system: sys,
        user,
        tools,
        ctx: this.ctx(name),
        maxSteps: maxSteps || this.cfg.agentMaxSteps,
        maxContextChars: this.cfg.llm.contextChars,
        tokenBudget: budget,
        usage: this.usage,
        logger: this.logger,
        reporter: this.reporter,
        onToolCall: (tool, args) => {
          const what = args?.path || args?.command || args?.name || args?.pattern || '';
          this.reporter.setNow(`${name}: ${tool} ${String(what)}`.slice(0, 200));
        },
      });
      return res;
    } catch (err) {
      overBudget = Boolean(err.overBudget);
      this.logger.stuck(name, err.message, 'Agent ended early; the pipeline continues and later checks catch gaps.');
      if (/LLM unavailable|LLM 4\d\d/.test(err.message)) {
        await this.reporter.status('blocked', `Model problem: ${err.message.slice(0, 120)}`);
        await sleep(30000);
        await this.reporter.status('working');
      }
      return null;
    } finally {
      this.team.record(role, { tokens: this.usage.totalTokens() - before.tokens, calls: this.usage.calls - before.calls, ok: res != null, overBudget });
      this.writeTeam();
      this.save();
    }
  }

  writeTeam() {
    this.logger.writeFile('team.json', JSON.stringify(this.team.org(), null, 2));
  }

  writeBoard() {
    this.logger.writeFile('board.md', this.board.render());
  }

  // ---------------------------------------------------------------- job
  async job({ key, label, text, issue }) {
    const { reporter, logger, cfg } = this;
    const js = (this.state.jobs[key] = { ...(this.state.jobs[key] || {}), label, status: 'running', reviews: [], commits: this.state.jobs[key]?.commits || [] });
    js.startSha ||= await this.git.head();
    this.save();
    await reporter.status('working', `${label}: starting`);
    logger.info(`=== ${label} ===`);

    await reporter.stage('triage', `${label}: reading the problem and the code`);
    // On a restart, reuse the spec and plan instead of asking the model again.
    const spec = js.spec || (await this.triage(key, label, text));
    js.spec = spec;
    js.summary = spec.summary;
    js.requirements = (spec.requirements || []).length;

    await reporter.stage('plan', `${label}: planning the work`);
    const tasks = js.plan || (await this.plan(key, spec)).tasks;
    js.plan = tasks;
    js.tasks = tasks.map((t) => t.title);
    this.board.add(key, tasks);
    this.writeBoard();
    reporter.update({ progress: this.board.progress() });
    this.save();

    await reporter.stage('implement', `${label}: building`);
    // Engineers claim tasks from the board one at a time. Finished tasks are never redone.
    const stale = this.board.inProgressIds();
    const all = this.board.forJob(key);
    for (let t; (t = this.board.claim(key, 'engineer', { staleIds: stale })); ) {
      const n = all.indexOf(t) + 1;
      const agentName = `implement-${key}-${t.id.split('/').pop()}`;
      t.assignee = agentName;
      this.writeBoard();
      this.save();
      reporter.setNow(`${label}: task ${n}/${all.length} ${t.title}`);
      const before = this.usage.totalTokens();
      const res = await this.agent({
        name: agentName,
        system: P.IMPLEMENT,
        withUi: t.area !== 'backend',
        user: `Spec:\n${JSON.stringify(spec, null, 1)}\n\nTask board (for context):\n${all.map((x, i) => `${i + 1}. [${x.status}] [${x.area}] ${x.title}`).join('\n')}\n\nYOUR TASK (${n}/${all.length}): ${t.title}\nArea: ${t.area}\nDetails: ${t.details}\nTests to add: ${t.tests || 'as appropriate'}`,
        tools: [...readTools, ...writeTools, runTool, decisionTool, finishTool('Finish the task', { type: 'object', properties: { summary: S, files_changed: arr(S), tests_added: arr(S) }, required: ['summary'] })],
      });
      this.board.complete(t.id, { ok: Boolean(res), summary: res?.summary || 'Agent ended early; verify and review cover the gap.', tokens: this.usage.totalTokens() - before });
      reporter.update({ progress: this.board.progress() });
      this.writeBoard();
      this.save();
    }

    let check = await this.verifyLoop(key, label, spec);
    if (check.gate.ok) await this.push(`feat: ${oneLine(spec.summary).slice(0, 60)} (verified checkpoint)${issue ? `\n\nRefs #${issue.number}` : ''}`, key);

    await reporter.stage('browser-qa', `${label}: testing in a real browser`);
    const qa = await this.qa(key, spec);
    js.qa = qa && { passed: qa.results.filter((r) => r.passed).length, failed: qa.results.filter((r) => !r.passed).length, screenshots: qa.results.map((r) => r.screenshot).filter(Boolean).slice(0, 10) };
    if (qa?.problems?.length) {
      await this.agent({ name: `fix-qa-${key}`, system: P.FIX, withUi: true, user: `Spec:\n${JSON.stringify(spec, null, 1)}\n\nBrowser QA found these problems in the running app:\n- ${qa.problems.join('\n- ')}`, tools: [...readTools, ...writeTools, runTool, decisionTool, finishTool('Finish', { type: 'object', properties: { summary: S }, required: ['summary'] })] });
      check = await this.verifyLoop(key, label, spec);
    }

    await reporter.stage('review', `${label}: independent review`);
    for (let round = 0; round < cfg.maxReviewRounds; round++) {
      const rv = await this.review(key, spec, js.startSha, check, qa, round);
      if (!rv) break;
      const serious = (rv.issues || []).filter((x) => x.severity !== 'low');
      js.reviews.push({ round: round + 1, verdict: rv.verdict, issues: (rv.issues || []).length, serious: serious.length });
      this.save();
      if (rv.verdict === 'approve' || !serious.length) break;
      reporter.setNow(`${label}: fixing ${serious.length} review findings`);
      await this.agent({ name: `fix-review-${key}-${round + 1}`, system: P.FIX, withUi: true, user: `Spec:\n${JSON.stringify(spec, null, 1)}\n\nAn independent reviewer asked for these changes:\n${JSON.stringify(serious, null, 1)}`, tools: [...readTools, ...writeTools, runTool, decisionTool, finishTool('Finish', { type: 'object', properties: { summary: S }, required: ['summary'] })] });
      check = await this.verifyLoop(key, label, spec);
    }

    await reporter.stage('ship', `${label}: docs and push`);
    await this.agent({ name: `docs-${key}`, system: P.DOCS, user: `Feature just built:\n${JSON.stringify({ summary: spec.summary, requirements: spec.requirements }, null, 1)}`, tools: [...readTools, ...writeTools.filter((t) => t.name === 'edit_file' || t.name === 'write_file'), finishTool('Finish', { type: 'object', properties: { summary: S }, required: ['summary'] })], maxSteps: 20 });
    await this.ship(key, label, spec, issue, check);
    js.status = 'done';
    js.finalTests = check.tests;
    this.save();
  }

  async triage(key, label, text) {
    const { cfg, logger, human } = this;
    const schema = {
      type: 'object',
      properties: {
        summary: S,
        requirements: arr({ type: 'object', properties: { id: S, area: { type: 'string', enum: ['backend', 'frontend', 'both'] }, text: S, acceptance: arr(S) }, required: ['id', 'text'] }),
        ambiguities: arr({ type: 'object', properties: { question: S, options: arr(S), default: S, why: S, blocking: { type: 'boolean' } }, required: ['question', 'default'] }),
        notes: S,
      },
      required: ['summary', 'requirements'],
    };
    const res = await this.agent({
      name: `triage-${key}`,
      system: P.TRIAGE,
      user: `Problem statement (${label}):\n\n${text}\n\nInvestigate the repository, then call finish with the spec.`,
      tools: [...readTools, finishTool('Return the spec', schema, (v) => (!Array.isArray(v.requirements) || !v.requirements.length ? 'requirements must be a non-empty array' : null))],
    });
    const spec = res || { summary: oneLine(text).slice(0, 200), requirements: [{ id: 'R1', area: 'both', text, acceptance: [] }], ambiguities: [] };
    if (!res) logger.stuck('triage', 'The analyst did not return a spec', 'Used the raw problem statement as a single requirement.');
    spec.decisions = [];
    let asked = 0;
    for (const a of spec.ambiguities || []) {
      if (a.blocking && asked < cfg.maxQuestionsPerJob) {
        asked += 1;
        const r = await human.ask({ question: a.question, options: a.options || [], def: a.default, why: a.why || '' });
        spec.decisions.push({ question: a.question, answer: r.answer, by: r.by });
      } else {
        logger.decision({ topic: a.question, decision: a.default, reason: a.why || 'The most likely meaning of the statement; not worth stopping the line for.', by: 'factory' });
        spec.decisions.push({ question: a.question, answer: a.default, by: 'factory' });
      }
    }
    logger.writeFile(`specs/${key}-spec.json`, JSON.stringify(spec, null, 2));
    return spec;
  }

  async plan(key, spec) {
    const schema = {
      type: 'object',
      properties: { tasks: arr({ type: 'object', properties: { id: S, title: S, area: { type: 'string', enum: ['backend', 'frontend', 'both'] }, details: S, tests: S }, required: ['title', 'details'] }) },
      required: ['tasks'],
    };
    const res = await this.agent({
      name: `plan-${key}`,
      system: P.PLAN,
      user: `Spec:\n${JSON.stringify(spec, null, 1)}\n\nLook at the code, then call finish with the ordered tasks.`,
      tools: [...readTools, finishTool('Return the plan', schema, (v) => (!Array.isArray(v.tasks) || !v.tasks.length ? 'tasks must be a non-empty array' : null))],
    });
    let tasks = res?.tasks?.slice(0, 12);
    if (!tasks?.length) {
      this.logger.stuck('plan', 'The planner did not return tasks', 'Made one task per requirement.');
      tasks = (spec.requirements || []).map((r) => ({ id: r.id, title: oneLine(r.text).slice(0, 80), area: r.area || 'both', details: `${r.text}\nAcceptance: ${(r.acceptance || []).join('; ')}` }));
    }
    tasks = tasks.map((t, i) => ({ ...t, id: String(t.id || `T${i + 1}`).replace(/[^A-Za-z0-9_-]/g, '') || `T${i + 1}`, area: t.area || 'both' }));
    this.logger.writeFile(`specs/${key}-plan.json`, JSON.stringify(tasks, null, 2));
    return { tasks };
  }

  async verifyLoop(key, label, spec) {
    const { cfg, reporter, logger } = this;
    for (let round = 0; ; round++) {
      await reporter.stage('verify', `${label}: typecheck, lint, tests and build (round ${round + 1})`);
      this.stopApp();
      await this.app.resetDb();
      const check = await this.app.checks();
      check.gate = gate(check, this.state.baseline);
      this.lastCheck = check;
      logger.event('checks', { key, round: round + 1, results: check.results.map((r) => ({ name: r.name, ok: r.ok, skipped: r.skipped })), tests: check.tests, gate: check.gate });
      logger.info(`Checks round ${round + 1}: ${check.results.map((r) => `${r.name}=${r.skipped ? 'n/a' : r.ok ? 'ok' : 'FAIL'}`).join(' ')} tests=${JSON.stringify(check.tests)}`);
      if (check.ok) return check;
      if (round >= cfg.maxFixRounds) {
        logger.stuck('verify', `${check.results.filter((r) => !r.ok).map((r) => r.name).join(', ')} still failing after ${round} fix rounds`, check.gate.ok ? 'Pre-existing checks pass, so moving on.' : 'Moving on; the push gate protects main.');
        return check;
      }
      reporter.setNow(`${label}: fixing ${check.results.filter((r) => !r.ok).map((r) => r.name).join(', ')}`);
      await this.agent({
        name: `fix-${key}-${round + 1}`,
        system: P.FIX,
        withUi: true,
        user: `Spec summary: ${spec.summary}\n\nThese checks fail:\n\n${failureReport(check)}`,
        tools: [...readTools, ...writeTools, runTool, decisionTool, finishTool('Finish', { type: 'object', properties: { summary: S }, required: ['summary'] })],
      });
    }
  }

  async startApp() {
    if (this.server) return true;
    if (!this.commands.dev || !this.webUrl) return false;
    await this.app.resetDb();
    this.server = startBackground(this.commands.dev, { cwd: this.cfg.repoDir, logFile: path.join(this.cfg.repoDir, 'factory-logs', 'app.log') });
    const up = await waitForHttp(this.webUrl, this.cfg.app.startTimeoutSec * 1000);
    if (up && this.cfg.app.apiUrl) await waitForHttp(this.cfg.app.apiUrl, 30000);
    if (!up) {
      this.stopApp();
      return false;
    }
    await sleep(3000);
    return true;
  }

  stopApp() {
    if (this.server) {
      this.server.stop();
      this.server = null;
    }
  }

  async qa(key, spec) {
    const up = await this.startApp();
    if (!up) {
      this.logger.stuck('browser-qa', `The app did not start at ${this.webUrl || '(unknown URL)'} with "${this.commands.dev}"`, 'Skipped browser QA for this job. Set ASSEMBLY_WEB_URL or commands.dev in assembly.config.json.');
      return null;
    }
    const schema = {
      type: 'object',
      properties: {
        results: arr({ type: 'object', properties: { requirement: S, passed: { type: 'boolean' }, evidence: S, screenshot: S }, required: ['requirement', 'passed'] }),
        problems: arr(S, 'Concrete problems a user would hit, if any'),
      },
      required: ['results'],
    };
    const res = await this.agent({
      name: `qa-${key}`,
      system: P.QA,
      user: `The app is running at ${this.webUrl}.\n\nSpec:\n${JSON.stringify(spec, null, 1)}\n\nCheck each acceptance criterion in the browser, then call finish.`,
      tools: [...readTools, browserTool, finishTool('Report QA results', schema, (v) => (!Array.isArray(v.results) ? 'results must be an array' : null))],
      maxSteps: 40,
    });
    if (res) {
      res.problems ||= [];
      this.logger.writeFile(`specs/${key}-qa.json`, JSON.stringify(res, null, 2));
    }
    return res;
  }

  async review(key, spec, startSha, check, qa, round) {
    const { stat, diff } = await this.git.diff(startSha);
    const schema = {
      type: 'object',
      properties: {
        verdict: { type: 'string', enum: ['approve', 'changes'] },
        summary: S,
        issues: arr({ type: 'object', properties: { severity: { type: 'string', enum: ['high', 'medium', 'low'] }, file: S, problem: S, fix: S }, required: ['severity', 'problem'] }),
      },
      required: ['verdict'],
    };
    const res = await this.agent({
      name: `review-${key}-${round + 1}`,
      llm: this.reviewLlm,
      system: P.REVIEW,
      withUi: true,
      user: `Spec:\n${JSON.stringify(spec, null, 1)}\n\nChecks: ${check.results.map((r) => `${r.name}=${r.skipped ? 'n/a' : r.ok ? 'ok' : 'FAIL'}`).join(' ')}, tests ${JSON.stringify(check.tests)}\nBrowser QA: ${qa ? JSON.stringify(qa.results.map((r) => ({ r: r.requirement, ok: r.passed }))) : 'not run'}\n\nChanged files:\n${stat}\n\nDiff:\n${diff}`,
      tools: [...readTools, runTool, ...(this.server ? [browserTool] : []), finishTool('Give your verdict', schema, (v) => (!['approve', 'changes'].includes(v.verdict) ? 'verdict must be approve or changes' : null))],
      maxSteps: 40,
    });
    if (res) {
      this.logger.writeFile(`specs/${key}-review-${round + 1}.json`, JSON.stringify(res, null, 2));
      this.logger.info(`Review round ${round + 1}: ${res.verdict} (${(res.issues || []).length} issues)`);
    }
    return res;
  }

  // ---------------------------------------------------------------- ship
  async ship(key, label, spec, issue, check) {
    const { logger } = this;
    const msg = `feat: ${oneLine(spec.summary).slice(0, 60)}\n\n${(spec.requirements || []).map((r) => `- ${r.id}: ${oneLine(r.text).slice(0, 100)}`).join('\n')}${issue ? `\n\nCloses #${issue.number}` : ''}`;
    if (check.gate.ok) {
      const sha = await this.push(msg, key);
      if (sha && issue) await this.github.comment(issue.number, `Implemented by the factory in ${sha.slice(0, 7)}. Tests: ${JSON.stringify(check.tests)}.`);
      return;
    }
    const ans = await this.human.ask({
      question: `${label}: ${check.gate.failing.join(', ')} still fail. Push this to ${this.cfg.branch} anyway?`,
      options: ['no', 'yes'],
      def: 'no',
      why: 'Pushing could make checks that passed before fail at the freeze (-10 points). With "no", the last good commit stays on main and this work is saved on a side branch.',
    });
    if (String(ans.answer).toLowerCase().startsWith('y')) {
      await this.push(`${msg}\n\n(Pushed with failing checks on a person's instruction.)`, key);
      return;
    }
    await this.parkWork(key);
    logger.stuck('ship', `${label}: checks failing (${check.gate.failing.join(', ')})`, 'Kept the last good commit on main; saved the work on a side branch.');
    await this.push(`chore(factory): logs for ${label} (work parked on assembly/wip-${key})`, key);
  }

  async parkWork(key) {
    const { cfg, git } = this;
    const logs = path.join(cfg.repoDir, 'factory-logs');
    const backup = path.join(cfg.home, 'logs-backup');
    fs.rmSync(backup, { recursive: true, force: true });
    fs.cpSync(logs, backup, { recursive: true });
    const branch = `assembly/wip-${key}`;
    await git.must(['checkout', '-B', branch]);
    await git.must(['add', '-A']);
    await git.git(['commit', '-m', `wip: unfinished work for ${key} (checks failing)`]);
    await git.git(['push', '-f', 'origin', `HEAD:refs/heads/${branch}`], { auth: true });
    await git.must(['checkout', cfg.branch]);
    await git.must(['reset', '--hard', `origin/${cfg.branch}`]);
    fs.rmSync(logs, { recursive: true, force: true });
    fs.cpSync(backup, logs, { recursive: true });
    await this.app.install();
  }

  async push(message, key) {
    try {
      this.writeFactoryMd();
      const sha = await this.git.commitAndPush(message, this.cfg.branch);
      this.state.pushes.push({ sha, message: message.split('\n')[0], at: new Date().toISOString() });
      if (key && this.state.jobs[key]) this.state.jobs[key].commits = [...(this.state.jobs[key].commits || []), sha];
      this.save();
      await this.reporter.artifact(`Pushed ${sha.slice(0, 7)} to ${this.cfg.branch}: ${message.split('\n')[0]}`);
      return sha;
    } catch (err) {
      this.logger.stuck('ship', `Push failed: ${err.message}`, 'Will try again at the next push.');
      return null;
    }
  }

  async processIssues() {
    let issues;
    try {
      issues = await this.github.openIssues();
    } catch (err) {
      this.logger.warn(`Could not list issues: ${err.message}`);
      return 0;
    }
    let n = 0;
    for (const i of issues) {
      const key = `issue-${i.number}`;
      if (this.state.jobs[key]?.status === 'done') continue;
      n += 1;
      await this.job({ key, label: `Issue #${i.number}`, text: `# ${i.title}\n\n${i.body}`, issue: i });
    }
    return n;
  }

  async freshCheck() {
    const { cfg, logger, reporter } = this;
    await reporter.stage('ship', 'Fresh-clone check: install, reset database, test, build');
    this.stopApp();
    if (this.commands.dbDown) await this.app.exec(this.commands.dbDown, 'db-down', 120000);
    const dir = path.join(cfg.home, 'fresh');
    fs.rmSync(dir, { recursive: true, force: true });
    const clone = await this.git.git(['clone', '--branch', cfg.branch, cfg.repoUrl, dir], { cwd: cfg.home, auth: true, timeoutMs: 600000 });
    let ok = clone.code === 0;
    let report = clone.out.slice(-1500);
    if (ok) {
      copyEnvExamples(dir, logger);
      const fresh = new AppRunner({ repoDir: dir, commands: detectCommands(dir, cfg.commands), logger, reporter: null });
      const inst = await fresh.install();
      const db = inst.code === 0 ? await fresh.resetDb() : { ok: false, out: '' };
      const checks = inst.code === 0 ? await fresh.checks() : { ok: false, results: [] };
      const g = gate(checks, this.state.baseline);
      ok = inst.code === 0 && db.ok && g.ok;
      if (checks.tests) this.state.finalTests = checks.tests;
      report = `install exit ${inst.code}\ndb ok=${db.ok}\n${db.out}\n${failureReport(checks)}`;
      if (fresh.commands.dbDown) await fresh.exec(fresh.commands.dbDown, 'fresh-db-down', 120000);
    }
    await this.app.resetDb();
    this.state.freshCheck = { ok, at: new Date().toISOString() };
    logger.info(`Fresh-clone check: ${ok ? 'passed' : 'FAILED'}`);
    this.save();
    return { ok, report };
  }

  async finishRun() {
    const { cfg, reporter } = this;
    if (cfg.freshCheck) {
      let fc = await this.freshCheck();
      if (!fc.ok) {
        this.logger.stuck('ship', 'A fresh clone of main did not install, reset, test or build cleanly', 'Asked the release agent to fix it, then checked again.');
        await this.agent({ name: 'fresh-fix', system: P.FRESH_FIX, user: `Fresh-clone output:\n${fc.report.slice(-12000)}`, tools: [...readTools, ...writeTools, runTool, decisionTool, finishTool('Finish', { type: 'object', properties: { summary: S }, required: ['summary'] })] });
        const check = await this.verifyLoop('fresh', 'Release', { summary: 'Make a fresh clone work' });
        if (check.gate.ok) await this.push('fix: make a fresh clone install, test and build', 'main');
        fc = await this.freshCheck();
      }
    }
    await this.push('docs: update FACTORY.md and factory logs');
    // Prefer the fresh-clone result: it is what the judges will see.
    const t = this.state.finalTests || this.lastCheck?.tests || Object.values(this.state.jobs).at(-1)?.finalTests;
    const jobs = Object.values(this.state.jobs).filter((j) => j.status === 'done' && j.summary);
    const msg = `${jobs.length} job(s) shipped${t ? `, ${t.passed}/${t.passed + t.failed} tests passing` : ''}`;
    await reporter.stage('ship', 'Finished');
    await reporter.done(msg, reporter.state.links);
    this.state.doneAt = new Date().toISOString();
    this.save();
    this.logger.info(`DONE: ${msg}`);
  }

  async watch() {
    const until = parseUntil(this.cfg.watchUntil);
    if (!until || until < Date.now()) return;
    this.logger.info(`Watching for new GitHub issues until ${new Date(until).toLocaleTimeString()}.`);
    while (Date.now() < until) {
      await sleep(this.cfg.issuePollSec * 1000);
      let issues = [];
      try { issues = await this.github.openIssues(); } catch { continue; }
      const fresh = issues.filter((i) => this.state.jobs[`issue-${i.number}`]?.status !== 'done');
      if (!fresh.length) continue;
      this.logger.info(`New issue(s): ${fresh.map((i) => `#${i.number}`).join(', ')}. Reopening the run; the finish time resets until the next done.`);
      await this.reporter.status('working', `New issue #${fresh[0].number}: ${fresh[0].title}`);
      await this.processIssues();
      await this.finishRun();
    }
  }

  writeFactoryMd() {
    if (!this.logger.dir) return;
    const md = renderFactoryMd({ cfg: this.cfg, state: this.state, usage: this.usage.toReport(), decisions: this.logger.read('decisions.md'), stages: STAGES, stuck: this.logger.stuckPoints, interventions: this.reporter.state.human_interventions, chart: this.team.chart(), board: this.board.items });
    fs.writeFileSync(path.join(this.cfg.repoDir, 'FACTORY.md'), this.logger.redact(md));
  }
}

function oneLine(v) {
  return String(v ?? '').replace(/\s+/g, ' ').trim();
}
