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
import { readTools, writeTools, runTool, browserTool, decisionTool, messageTool, finishTool } from './tools.mjs';
import { AppRunner, detectCommands, copyEnvExamples, findUiRules, guessWebUrl, trackedTestFiles, gate, failureReport } from './repo.mjs';
import * as P from './prompts.mjs';
import { renderFactoryMd } from './factorymd.mjs';
import { Team, TaskBoard, roleOf, stagesFor, canApprove } from './team.mjs';
import { loadOrg, seatsFor, seatPrompt } from './org.mjs';
import { drainInbox, instructionsBlock, STEERING, summarize as summarizeCommand } from './control.mjs';

// What each organisation document must contain (standard and enterprise profiles).
const DOC_BRIEFS = {
  prd: 'Write the Product Requirement Document for this job: problem and goal; target users (label them as assumed); scope as numbered requirements with their acceptance criteria; out of scope; success metrics (proposed, labelled as such); risks; open questions.',
  research: 'Write the UX research brief for this job: user segments and their key tasks (as hypotheses), likely pain points, accessibility needs, usability risks in the planned screens, and a validation plan (how a real study would test each hypothesis). No real users were interviewed: label everything as unvalidated and never report results.',
  delivery: 'Write the delivery plan for this job: the build tasks in order with the responsible role, dependencies between them, a risk register (risk, likelihood, impact, mitigation, owner) and the current status. Use only the facts given.',
  'deploy-plan': "Write the CI/CD and deployment plan for this change: pipeline steps using the repository's real commands, environments, configuration and secrets (names only, never values), database migrations if any, smoke checks after deploy, monitoring and alerts, and a rollback plan. State clearly that nothing has been deployed.",
  launch: 'Write the launch brief for what was just shipped: objective, audience, key messages (only what was actually built), proposed channels, a draft announcement of at most 150 words, and a list of what a person must approve before anything is published. Nothing is published or sent.',
  retro: 'Write the retrospective for this job: what was delivered, checks and tests, review, QA and security findings and how they were resolved, what went well, what to improve, and a next-cycle backlog (each item with a suggested owner role).',
};

export const STAGES = ['setup', 'triage', 'plan', 'implement', 'verify', 'browser-qa', 'review', 'ship'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const arr = (items, description) => ({ type: 'array', items, description });
const S = { type: 'string' };

// Optional stages the analyst may skip for a job that does not need them.
const SKIPPABLE = ['prd', 'acceptance', 'research', 'ux', 'data-ai', 'delivery', 'accessibility', 'deploy-plan', 'launch', 'retro'];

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
    for (const s of [cfg.llm.apiKey, cfg.llm.reviewApiKey, cfg.llm.fallbackApiKey, cfg.report.token, cfg.githubToken]) this.logger.addSecret(s);
    this.usage = new UsageTracker(this.state.usage);
    this.usage.paidUsd = this.state.paid_usd || 0;
    this.reporter = new Reporter({ url: cfg.report.url, token: cfg.report.token, intervalMs: cfg.report.intervalMs, log: (lvl, msg) => this.logger[lvl]?.(msg) });
    this.reporter.state.human_interventions = this.state.human_interventions || 0;
    this.reporter.setUsageProvider(() => this.usage.toReport());
    const llmOpts = { temperature: cfg.llm.temperature, maxOutputTokens: cfg.llm.maxOutputTokens, timeoutMs: cfg.llm.timeoutMs, minIntervalMs: cfg.llm.minIntervalMs, usage: this.usage, logger: this.logger, budgetUsd: cfg.llm.paidBudgetUsd };
    // Builder on the main (free) model; when it keeps failing, the backup takes over for a while.
    const backup = cfg.llm.fallbackModel && cfg.llm.fallbackBaseUrl ? new LLM({ ...llmOpts, baseUrl: cfg.llm.fallbackBaseUrl, apiKey: cfg.llm.fallbackApiKey, model: cfg.llm.fallbackModel, timeoutMs: Math.min(cfg.llm.timeoutMs, 180000) }) : null;
    this.llm = new LLM({ ...llmOpts, baseUrl: cfg.llm.baseUrl, apiKey: cfg.llm.apiKey, model: cfg.llm.model, fallback: backup });
    const sameReviewer = cfg.llm.reviewModel === cfg.llm.model && cfg.llm.reviewBaseUrl === cfg.llm.baseUrl;
    // The reviewer is a different model when set; if it fails or its budget runs out, the builder's model reviews.
    this.reviewLlm = sameReviewer ? this.llm : new LLM({ ...llmOpts, baseUrl: cfg.llm.reviewBaseUrl, apiKey: cfg.llm.reviewApiKey, model: cfg.llm.reviewModel, fallback: new LLM({ ...llmOpts, baseUrl: cfg.llm.baseUrl, apiKey: cfg.llm.apiKey, model: cfg.llm.model }) });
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
    // The organisation catalogue (org/) and the staffing profile: which of its roles run as agents.
    this.orgProfile = cfg.org || 'lean';
    try {
      this.org = loadOrg();
    } catch (err) {
      this.org = null;
      this.logger.warn(`Organisation catalogue not loaded: ${err.message}`);
    }
    this.seats = (this.org && seatsFor(this.org, this.orgProfile)) || {};
    this.state.org_profile = this.orgProfile;
    this.team = new Team(this.state.team, { budgets: cfg.budgets, scale: cfg.budgetScale, runBudget: cfg.runTokenBudget, models: { default: cfg.llm.model, architect: cfg.llm.reviewModel }, profile: this.orgProfile, seats: this.seats });
    this.board = new TaskBoard(this.state.board);
    this.state.instructions ||= [];
    this.state.operator ||= [];
    this.state.chat ||= [];
    this.state.queue ||= [];
    this.state.followUps ||= [];
    this.implementing = null; // job key whose engineers are claiming tasks right now
    this.currentJob = null;
  }

  // ---------------------------------------------------------------- operator control
  // Safe point: apply commands from the dashboard, and wait here while paused.
  async checkpoint() {
    for (const cmd of drainInbox(this.cfg.home)) await this.applyCommand(cmd);
    if (!this.state.paused) return;
    const prev = this.reporter.state.now;
    await this.reporter.status('waiting_on_human', 'Paused by a person from the dashboard');
    while (this.state.paused) {
      this.writeLive();
      await sleep(2000);
      for (const cmd of drainInbox(this.cfg.home)) await this.applyCommand(cmd);
    }
    await this.reporter.status('working', prev);
  }

  async applyCommand(cmd) {
    const { logger } = this;
    const what = summarizeCommand(cmd);
    if (this.cfg.eventMode && STEERING.has(cmd.type)) {
      logger.warn(`Refused a dashboard command in event mode: ${what}`);
      this.state.operator.push({ at: new Date().toISOString(), type: cmd.type, summary: what, result: 'refused (event mode)' });
      this.save();
      return;
    }
    let result = 'applied';
    try {
      switch (cmd.type) {
        case 'instruction':
          this.state.instructions.push({ id: cmd.id, at: cmd.at, role: cmd.role, text: cmd.text });
          break;
        case 'remove_instruction': {
          const ins = this.state.instructions.find((i) => i.id === (cmd.target || cmd.id));
          if (ins) ins.revoked = cmd.at; else result = 'not found';
          break;
        }
        case 'add_task': {
          if (cmd.role !== 'engineer') {
            // Tasks for the designer, architect, QA or release engineer become standing instructions for that role.
            this.state.instructions.push({ id: cmd.id, at: cmd.at, role: cmd.role, text: `Task from the team: ${cmd.title}${cmd.details ? `. ${cmd.details}` : ''}` });
            result = `given to the ${cmd.role} as an instruction`;
            break;
          }
          const job = cmd.job && this.state.jobs[cmd.job] ? cmd.job : this.currentJob || Object.keys(this.state.jobs).at(-1) || 'main';
          const t = this.board.addOne(job, { title: cmd.title, details: cmd.details, area: cmd.area, priority: cmd.priority, dependsOn: cmd.dependsOn, due: cmd.due });
          if (this.implementing !== job) this.queueFollowUp(job);
          result = `added as ${t.id}`;
          break;
        }
        case 'update_task': {
          const t = this.board.update(cmd.target || cmd.id, { ...cmd, id: cmd.target || cmd.id });
          if (cmd.action === 'retry' && this.implementing !== t.job) this.queueFollowUp(t.job);
          break;
        }
        case 'new_job': {
          const key = `op-${this.state.queue.length + Object.keys(this.state.jobs).filter((k) => k.startsWith('op-')).length + 1}`;
          this.state.queue.push({ key, label: cmd.title, text: `# ${cmd.title}\n\n${cmd.text}` });
          result = `queued as ${key}`;
          break;
        }
        case 'pause':
          this.state.paused = true;
          break;
        case 'resume':
          this.state.paused = false;
          break;
        default:
          result = 'ignored (unknown)';
      }
    } catch (err) {
      result = `failed: ${err.message}`;
    }
    logger.info(`Dashboard: ${what} -> ${result}`);
    logger.event('operator', { type: cmd.type, summary: what, result });
    this.state.operator.push({ at: new Date().toISOString(), type: cmd.type, summary: what, result });
    if (!result.startsWith('failed') && !result.startsWith('ignored')) await this.reporter.intervention(`Dashboard: ${what}`.slice(0, 200));
    this.writeBoard();
    this.reporter.update({ progress: this.board.progress() });
    this.save();
    this.writeLive();
  }

  queueFollowUp(job) {
    if (!this.state.followUps.includes(job)) this.state.followUps.push(job);
  }

  hasOperatorWork() {
    return this.state.queue.length > 0 || this.state.followUps.length > 0;
  }

  // New jobs and extra tasks a person added from the dashboard.
  async processOperatorWork() {
    let n = 0;
    while (this.hasOperatorWork()) {
      await this.checkpoint();
      if (this.state.queue.length) {
        const j = this.state.queue[0];
        await this.job(j);
        this.state.queue.shift();
      } else {
        const key = this.state.followUps[0];
        await this.followUp(key);
        this.state.followUps.shift();
      }
      n += 1;
      this.save();
    }
    return n;
  }

  // Live status for the dashboard (written every second while running).
  writeLive() {
    const r = this.reporter.state;
    const live = {
      pid: process.pid,
      updatedAt: new Date().toISOString(),
      stages: STAGES,
      stage: r.stage, status: r.status, now: r.now, agents_active: r.agents_active || 0,
      progress: r.progress, tests: r.tests, human_interventions: r.human_interventions || 0,
      paused: Boolean(this.state.paused), eventMode: Boolean(this.cfg.eventMode), stay: Boolean(this.cfg.stay), workers: this.cfg.workers || 1,
      currentJob: this.currentJob, model: this.cfg.llm.model, reviewModel: this.cfg.llm.reviewModel,
      repo: this.slug || this.cfg.repoUrl, dashboardReporting: Boolean(this.reporter.enabled),
      argv: process.argv.slice(2), cwd: process.cwd(),
    };
    try { fs.writeFileSync(path.join(this.cfg.home, 'live.json'), JSON.stringify(live, null, 1)); } catch {}
  }

  save() {
    this.state.human_interventions = this.reporter.state.human_interventions;
    this.state.usage = this.usage.toReport();
    this.state.paid_usd = Math.round(this.usage.paidUsd * 1e5) / 1e5;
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
    { const note = await this.llm.chooseAtStart(); if (note) logger.warn(note); }
    if (this.resumed) {
      this.state.restarts = (this.state.restarts || 0) + 1;
      await reporter.intervention('A person restarted the factory (it resumed from saved state)');
    }
    const saver = setInterval(() => this.save(), 30000);
    const pidFile = path.join(cfg.home, 'factory.pid');
    fs.writeFileSync(pidFile, String(process.pid));
    this.writeLive();
    const liveTimer = setInterval(() => this.writeLive(), 1000);
    try {
      await this.setup();
      if (this.state.jobs.main?.status !== 'done') {
        const problem = await this.loadProblem();
        await this.job({ key: 'main', label: 'Main problem', text: problem });
      }
      await this.processIssues();
      await this.processOperatorWork();
      await this.finishRun();
      if (cfg.watchUntil || cfg.stay) await this.watch();
      return 0;
    } catch (err) {
      logger.error(err?.stack || String(err));
      logger.stuck(reporter.state.stage || 'run', err?.message || String(err), 'The factory stopped. A person restarts it with the same assembly run command; it resumes.');
      await reporter.status('blocked', `Stopped: ${err?.message || err}`);
      try { this.writeFactoryMd(); } catch {}
      return 1;
    } finally {
      clearInterval(saver);
      clearInterval(liveTimer);
      this.save();
      this.writeLive();
      try { fs.rmSync(pidFile, { force: true }); } catch {}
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
    // Anything that does not look like a file path is the problem statement itself, however short.
    else if (/\s/.test(p) || !/[\\/]|\.(md|txt|markdown)$/i.test(p)) text = p;
    else throw new Error(`Cannot find the problem statement file "${p}".`);
    this.logger.writeFile('specs/problem.md', text);
    return text;
  }

  // ---------------------------------------------------------------- agents
  ctx(name) {
    return { repoDir: this.cfg.repoDir, logger: this.logger, reporter: this.reporter, protectedFiles: this.protectedFiles, allowTestEdits: this.cfg.allowTestEdits, agentName: name, changed: new Set(), browser: this.server ? this.browserFn : null, postChat: (to, text) => this.postChat(name, to, text) };
  }

  // Team chat: agents message each other (and hand over work). Kept in state and shown on the dashboard.
  postChat(from, to, text, kind = 'message') {
    const chat = this.state.chat;
    const m = { id: (chat.at(-1)?.id || 0) + 1, at: new Date().toISOString(), from, fromRole: roleOf(from), to: String(to || 'all'), text: oneLine(text).slice(0, 500), kind };
    chat.push(m);
    if (chat.length > 300) chat.splice(0, chat.length - 300);
    this.logger.event('chat', { agent: from, to: m.to, text: m.text, extra: kind });
    this.save();
    return m;
  }

  chatFor(name, after = 0) {
    const role = roleOf(name);
    return this.state.chat.filter((m) => m.id > after && m.from !== name && (m.to === 'all' || m.to === role || m.to === name));
  }

  async agent({ name, system, user, tools, llm = this.llm, maxSteps, withUi = false, meter: meterOut = null }) {
    const ctxText = P.context({ commands: this.commands, app: { webUrl: this.webUrl }, repoMap: this.repoMap });
    await this.checkpoint();
    const role = roleOf(name);
    const history = this.chatFor(name).slice(-8);
    const chatText = history.length ? `\n\nTeam chat (latest messages for you):\n${history.map((m) => `- ${m.from}: ${m.text}`).join('\n')}` : '';
    // Standard and enterprise seats carry their catalogue profile; lean prompts stay as they were.
    const seatText = this.orgProfile !== 'lean' && this.org ? seatPrompt(this.org, this.seats[role]) : '';
    const sys = `${system}${seatText}\n\n${ctxText}${withUi ? P.uiRulesBlock(this.uiRules) : ''}${instructionsBlock(this.state.instructions, role)}${chatText}`;
    let cursor = this.state.chat.at(-1)?.id || 0;
    const inbox = () => {
      const news = this.chatFor(name, cursor);
      cursor = this.state.chat.at(-1)?.id || cursor;
      return news.length ? `Messages from your team:\n${news.map((m) => `- ${m.from}${m.to !== 'all' ? ` (to ${m.to})` : ''}: ${m.text}`).join('\n')}\nReply with message_team if it helps; otherwise carry on.` : null;
    };
    if (!tools.some((t) => t.name === 'message_team')) tools = [...tools, messageTool];
    const meter = {};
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
        meter,
        inbox,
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
      const spent = meter.own ? meter.tokens : this.usage.totalTokens() - before.tokens;
      if (meterOut) Object.assign(meterOut, { tokens: spent });
      this.team.record(role, { tokens: spent, calls: meter.calls ?? this.usage.calls - before.calls, ok: res != null, overBudget });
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
    this.currentJob = key;
    this.save();
    await reporter.status('working', `${label}: starting`);
    logger.info(`=== ${label} ===`);

    this.board.addStages(key, { profile: this.orgProfile, seats: this.org ? this.seats : null });
    this.writeBoard();
    await reporter.stage('triage', `${label}: reading the problem and the code`);
    // On a restart, reuse the spec and plan instead of asking the model again.
    let spec = js.spec || (await this.tracked(key, 'analyse', `triage-${key}`, () => this.triage(key, label, text), (s) => `${(s.requirements || []).length} requirement(s): ${oneLine(s.summary || '')}`));
    js.spec = spec;
    js.summary = spec.summary;
    js.requirements = (spec.requirements || []).length;
    js.docs ||= {};
    if (!js.plan) {
      if (this.wants(key, 'prd')) await this.docStage(key, 'prd', { problem: text, spec });
      if (this.wants(key, 'acceptance')) spec = await this.acceptance(key, label, text, spec);
    }

    await reporter.stage('plan', `${label}: architecture, UX design and planning`);
    // The architect designs first, the UI/UX designer specifies the screens, then the tech lead plans.
    // A job that was already planned (a restart) keeps its plan and does not design again.
    if (!js.plan) {
      js.design ??= await this.tracked(key, 'architecture', `architect-${key}`, () => this.architect(key, spec), (d) => `${oneLine(d.summary || '')}${d.api?.length ? ` · ${d.api.length} API endpoint(s)` : ''}`);
      if (this.wants(key, 'data-ai')) await this.dataAiReview(key, spec, js);
      const needsUi = (spec.requirements || []).some((r) => r.area !== 'backend');
      if (this.wants(key, 'research')) {
        if (needsUi) await this.docStage(key, 'research', { spec });
        else this.board.stageDone(key, 'research', { summary: 'Not needed: this job has no screen work.' });
      }
      if (js.ux === undefined) {
        if (needsUi && this.wants(key, 'ux')) js.ux = await this.tracked(key, 'ux', `design-${key}`, () => this.designUx(key, spec, js.design), (u) => (u ? `${(u.screens || []).length} screen(s): ${oneLine(u.summary || '')}` : 'No UX spec returned; engineers follow the existing screens.'));
        else { js.ux = null; if (this.board.stage(key, 'ux')?.status !== 'done') this.board.stageDone(key, 'ux', { summary: 'Not needed: this job has no screen work.' }); }
      }
      this.save();
    }
    const tasks = js.plan || (await this.tracked(key, 'plan', `plan-${key}`, () => this.plan(key, spec, js.design, js.ux), (r) => `${r.tasks.length} build task(s) on the board`)).tasks;
    for (const s of ['analyse', 'architecture', 'ux', 'plan']) {
      const st = this.board.items.find((x) => x.id === `${key}/stage-${s}`);
      if (st && st.status === 'todo') this.board.stageDone(key, s, { summary: 'Done before a restart.' });
    }
    for (const s of ['prd', 'acceptance', 'research', 'data-ai']) {
      const st = this.board.stage(key, s);
      if (st && st.status === 'todo') this.board.stageDone(key, s, { summary: 'Skipped: the job was planned before this stage ran.' });
    }
    js.plan = tasks;
    js.tasks = tasks.map((t) => t.title);
    this.board.add(key, tasks);
    this.writeBoard();
    reporter.update({ progress: this.board.progress() });
    this.save();
    if (this.wants(key, 'delivery')) await this.docStage(key, 'delivery', { spec, tasks: tasks.map((t) => ({ id: t.id, title: t.title, area: t.area })) });

    await this.implementTasks(key, label, spec);
    await this.finishJob(key, label, spec, issue);
  }

  // Engineers claim tasks from the board one at a time. Finished tasks are never redone.
  // Tasks a person adds from the dashboard while this runs are picked up too.
  async implementTasks(key, label, spec) {
    const { reporter } = this;
    const workers = Math.max(1, this.cfg.workers || 1);
    await reporter.stage('implement', `${label}: building${workers > 1 ? ` (${workers} engineers in parallel)` : ''}`);
    const stale = this.board.inProgressIds();
    this.implementing = key;
    const worker = async () => {
      for (;;) {
        await this.checkpoint();
        const t = this.board.claim(key, 'engineer', { staleIds: stale, parallel: workers > 1 });
        if (!t) {
          // Another engineer holds the only area that is free; wait for them, then look again.
          const tasks = this.board.buildTasks(key);
          if (workers > 1 && tasks.some((x) => x.status === 'in_progress') && tasks.some((x) => x.status === 'todo' && x.attempts < 2)) { await sleep(3000); continue; }
          return;
        }
        await this.buildTask(key, label, spec, t);
      }
    };
    try {
      await Promise.all(Array.from({ length: workers }, () => worker()));
    } finally {
      this.implementing = null;
    }
  }

  async buildTask(key, label, spec, t) {
    const { reporter } = this;
    const all = this.board.buildTasks(key).filter((x) => x.status !== 'cancelled');
    const n = all.indexOf(t) + 1;
    const agentName = `implement-${key}-${t.id.split('/').pop()}`;
    t.assignee = agentName;
    this.writeBoard();
    this.save();
    reporter.setNow(`${label}: task ${n}/${all.length} ${t.title}`);
    const others = all.filter((x) => x !== t && x.status === 'in_progress');
    this.postChat(agentName, 'all', `Starting task ${n}: ${t.title} (${t.area}).`, 'status');
    const meter = {};
    const res = await this.agent({
      name: agentName,
      system: P.IMPLEMENT,
      withUi: t.area !== 'backend',
      meter,
      user: `Spec:\n${JSON.stringify(spec, null, 1)}${this.state.jobs[key]?.design ? `\n\nArchitecture (follow it):\n${JSON.stringify(this.state.jobs[key].design, null, 1)}` : ''}${t.area !== 'backend' && this.state.jobs[key]?.ux ? `\n\nUX spec (build exactly this):\n${JSON.stringify(this.state.jobs[key].ux, null, 1)}` : ''}\n\nTask board (for context):\n${all.map((x, i) => `${i + 1}. [${x.status}] [${x.area}] ${x.title}${x.assignee && x.status === 'in_progress' ? ` (${x.assignee})` : ''}`).join('\n')}\n\n${others.length ? `Working at the same time as you: ${others.map((x) => `${x.assignee} on "${x.title}" (${x.area})`).join('; ')}. Their files are theirs; use message_team to coordinate.\n\n` : ''}YOUR TASK (${n}/${all.length}): ${t.title}${t.source === 'operator' ? ' (added by a person on the team)' : ''}\nArea: ${t.area}\nDetails: ${t.details}\nTests to add: ${t.tests || 'as appropriate'}`,
      tools: [...readTools, ...writeTools, runTool, decisionTool, messageTool, finishTool('Finish the task', { type: 'object', properties: { summary: S, files_changed: arr(S), tests_added: arr(S) }, required: ['summary'] })],
    });
    this.board.complete(t.id, { ok: Boolean(res), summary: res?.summary || 'Agent ended early; verify and review cover the gap.', tokens: meter.tokens || 0 });
    this.postChat(agentName, 'all', res ? `Finished task ${n}: ${t.title}. ${oneLine(res.summary || '')}${res.files_changed?.length ? ` Files: ${res.files_changed.slice(0, 8).join(', ')}.` : ''}` : `Could not finish task ${n}: ${t.title}. Verify and review will cover the gap.`, 'handoff');
    reporter.update({ progress: this.board.progress() });
    this.writeBoard();
    this.save();
  }

  // Extra tasks for a job that already passed implement: build them, then verify, review and ship again.
  async followUp(key) {
    const js = this.state.jobs[key];
    if (!js?.spec) return;
    const label = `${js.label || key} (follow-up)`;
    this.currentJob = key;
    js.status = 'running';
    await this.reporter.status('working', `${label}: tasks added by the team`);
    this.logger.info(`=== ${label} ===`);
    await this.implementTasks(key, label, js.spec);
    await this.finishJob(key, label, js.spec, null, { reviewRounds: 1 });
  }

  async finishJob(key, label, spec, issue, { reviewRounds } = {}) {
    const { reporter, cfg } = this;
    const js = this.state.jobs[key];
    const checkSummary = (c) => `${c.gate.ok ? 'Checks pass' : 'Checks still failing'} · tests ${c.tests ? `${c.tests.passed}/${c.tests.passed + c.tests.failed}` : 'n/a'}`;
    let check = await this.tracked(key, 'verify', `fix-${key}`, () => this.verifyLoop(key, label, spec), checkSummary);
    if (check.gate.ok) await this.push(`feat: ${oneLine(spec.summary).slice(0, 60)} (verified checkpoint)${issue ? `\n\nRefs #${issue.number}` : ''}`, key);

    await reporter.stage('browser-qa', `${label}: testing in a real browser`);
    const qa = await this.tracked(key, 'qa', `qa-${key}`, () => this.qa(key, spec), (q) => (q ? `${q.results.filter((r) => r.passed).length} passed, ${q.results.filter((r) => !r.passed).length} failed${q.problems?.length ? ` · ${q.problems.length} problem(s) sent to an engineer` : ''}` : 'Not run: no web app to open.'));
    js.qa = qa && { passed: qa.results.filter((r) => r.passed).length, failed: qa.results.filter((r) => !r.passed).length, screenshots: qa.results.map((r) => r.screenshot).filter(Boolean).slice(0, 10) };
    if (qa?.problems?.length) {
      await this.agent({ name: `fix-qa-${key}`, system: P.FIX, withUi: true, user: `Spec:\n${JSON.stringify(spec, null, 1)}\n\nBrowser QA found these problems in the running app:\n- ${qa.problems.join('\n- ')}`, tools: [...readTools, ...writeTools, runTool, decisionTool, finishTool('Finish', { type: 'object', properties: { summary: S }, required: ['summary'] })] });
      check = await this.verifyLoop(key, label, spec);
    }

    if (this.wants(key, 'accessibility')) {
      const needsUi = (spec.requirements || []).some((r) => r.area !== 'backend');
      if (needsUi && this.server) {
        await this.gateStage(key, 'accessibility', {
          name: 'a11y', system: P.A11Y, withUi: true, author: 'designer',
          user: () => `Spec:\n${JSON.stringify(spec, null, 1)}${js.ux ? `\n\nUX spec:\n${JSON.stringify(js.ux, null, 1)}` : ''}\n\nOpen the app at ${this.webUrl} and review the screens this job touched.`,
          tools: [...readTools, browserTool],
          fix: async (issues) => {
            await this.agent({ name: `fix-a11y-${key}`, system: P.FIX, withUi: true, user: `Spec:\n${JSON.stringify(spec, null, 1)}\n\nThe accessibility specialist found these WCAG 2.2 AA problems in the running app:\n${JSON.stringify(issues, null, 1)}`, tools: [...readTools, ...writeTools, runTool, decisionTool, finishTool('Finish', { type: 'object', properties: { summary: S }, required: ['summary'] })] });
            check = await this.verifyLoop(key, label, spec);
          },
        });
      } else this.board.stageDone(key, 'accessibility', { summary: needsUi ? 'Not run: no web app to open.' : 'Not needed: this job has no screen work.' });
    }

    await reporter.stage('review', `${label}: independent review`);
    this.board.stageStart(key, 'review', `review-${key}`);
    this.writeBoard();
    const reviewTokens = this.usage.totalTokens();
    for (let round = 0; round < (reviewRounds ?? cfg.maxReviewRounds); round++) {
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
    const lastReview = js.reviews.at(-1);
    this.board.stageDone(key, 'review', { summary: lastReview ? `${lastReview.verdict} after ${js.reviews.length} round(s) · ${lastReview.serious} serious finding(s) left` : 'No review returned.', tokens: this.usage.totalTokens() - reviewTokens });
    this.writeBoard();

    if (this.hasStage('security')) {
      const sec = await this.gateStage(key, 'security', {
        name: 'security', system: P.SECURITY, author: 'engineer',
        user: async () => {
          const { stat, diff } = await this.git.diff(js.startSha);
          return `Spec:\n${JSON.stringify(spec, null, 1)}\n\nChanged files:\n${stat}\n\nDiff:\n${diff}`;
        },
        tools: [...readTools, runTool],
        fix: async (issues) => {
          await this.agent({ name: `fix-security-${key}`, system: P.FIX, user: `Spec:\n${JSON.stringify(spec, null, 1)}\n\nThe security review asked for these fixes:\n${JSON.stringify(issues, null, 1)}`, tools: [...readTools, ...writeTools, runTool, decisionTool, finishTool('Finish', { type: 'object', properties: { summary: S }, required: ['summary'] })] });
          check = await this.verifyLoop(key, label, spec);
        },
      });
      const high = (sec?.issues || []).filter((x) => x.severity === 'high');
      if (high.length) {
        // A high security finding blocks the release. Only the CISO may accept the risk; here that is a person.
        const ans = await this.human.ask({
          question: `${label}: the security review still has ${high.length} high finding(s): ${high.map((x) => oneLine(x.problem)).join(' | ').slice(0, 400)}. Release anyway?`,
          options: ['Hold the release', 'Release and accept the risk'],
          def: 'Hold the release',
          why: 'A high security finding blocks the release unless the CISO (a person here) accepts the risk.',
        });
        if (!/accept/i.test(ans.answer || '')) {
          js.status = 'held';
          js.finalTests = check.tests;
          this.board.stageDone(key, 'release', { status: 'blocked', summary: 'Held: high security finding not fixed or accepted.' });
          this.writeBoard();
          this.logger.stuck(`release-${key}`, 'High security finding open', 'Release held; the verified checkpoint is already pushed. A person can accept the risk and continue.');
          this.currentJob = null;
          this.save();
          return;
        }
        this.logger.decision({ topic: `${label}: open high security findings`, decision: 'Released with the risk accepted', reason: 'A person accepted the risk in place of the CISO.', by: ans.by || 'human' });
      }
    }
    if (this.wants(key, 'deploy-plan')) {
      const { stat } = await this.git.diff(js.startSha);
      await this.docStage(key, 'deploy-plan', { spec, commands: this.commands, changedFiles: stat });
    }

    await reporter.stage('ship', `${label}: docs and push`);
    const docsAgent = this.orgProfile === 'lean' ? `docs-${key}` : `writer-${key}`;
    this.board.stageStart(key, 'release', docsAgent);
    this.writeBoard();
    const releaseTokens = this.usage.totalTokens();
    await this.agent({ name: docsAgent, system: P.DOCS, user: `Feature just built:\n${JSON.stringify({ summary: spec.summary, requirements: spec.requirements }, null, 1)}`, tools: [...readTools, ...writeTools.filter((t) => t.name === 'edit_file' || t.name === 'write_file'), finishTool('Finish', { type: 'object', properties: { summary: S }, required: ['summary'] })], maxSteps: 20 });
    await this.ship(key, label, spec, issue, check);
    js.status = 'done';
    js.finalTests = check.tests;
    this.board.stageDone(key, 'release', { summary: `Shipped${check.tests ? ` · tests ${check.tests.passed}/${check.tests.passed + check.tests.failed}` : ''}`, tokens: this.usage.totalTokens() - releaseTokens });
    this.writeBoard();
    if (this.wants(key, 'launch')) await this.docStage(key, 'launch', { spec: { summary: spec.summary, requirements: spec.requirements }, tests: check.tests });
    if (this.wants(key, 'retro')) {
      const record = { reviews: js.reviews, qa: js.qa, tests: check.tests, board: this.board.forJob(key).map((t) => ({ title: t.title, status: t.status, summary: t.summary, attempts: t.attempts })) };
      await this.docStage(key, 'retro', { spec: { summary: spec.summary }, record });
    }
    this.currentJob = null;
    this.save();
  }

  // ---------------------------------------------------------------- organisation stages
  // The analyst sizes each job and names optional stages it does not need. A stage that is skipped is closed
  // on the board with the reason. The core stages (analyse, architecture, plan, verify, QA, review,
  // security, release) are never skippable, whatever the analyst says.
  wants(key, stageKey) {
    if (!this.hasStage(stageKey)) return false;
    const skip = (this.state.jobs[key]?.spec?.process?.skip || []).find((x) => x.stage === stageKey);
    if (!skip || !SKIPPABLE.includes(stageKey)) return true;
    const st = this.board.stage(key, stageKey);
    if (st && ['todo', 'assigned'].includes(st.status)) {
      this.board.stageDone(key, stageKey, { summary: `Not needed: ${oneLine(skip.why || 'the analyst judged this stage unnecessary for this job.')}`.slice(0, 280) });
      this.logger.decision({ topic: `Skip the ${stageKey} stage`, decision: 'skipped', reason: skip.why || 'Not needed for this job.', by: 'analyst' });
    }
    return false;
  }

  hasStage(stageKey) {
    return stagesFor(this.orgProfile).some((s) => s.key === stageKey);
  }

  stageMeta(stageKey) {
    return stagesFor(this.orgProfile).find((s) => s.key === stageKey);
  }

  // A review gate: the seat gives approve/changes; serious findings get one fix round and a
  // second look. The gate approves only if the approval matrix allows that seat to approve
  // the author's work (never the author itself).
  async gateStage(key, stageKey, { name, system, user, tools, author, fix, withUi = false }) {
    const st = this.board.stage(key, stageKey);
    if (st && ['done', 'approved', 'changes_requested'].includes(st.status)) return this.state.jobs[key]?.gates?.[stageKey] || null;
    const meta = this.stageMeta(stageKey);
    const schema = {
      type: 'object',
      properties: {
        verdict: { type: 'string', enum: ['approve', 'changes'] },
        summary: S,
        issues: arr({ type: 'object', properties: { severity: { type: 'string', enum: ['high', 'medium', 'low'] }, where: S, problem: S, fix: S }, required: ['severity', 'problem'] }),
      },
      required: ['verdict'],
    };
    this.board.stageStart(key, stageKey, `${name}-${key}`);
    this.writeBoard();
    const before = this.usage.totalTokens();
    let v = null;
    let serious = [];
    for (let round = 0; round < 2; round++) {
      v = await this.agent({ name: `${name}-${key}-${round + 1}`, system, withUi, user: await user(), tools: [...tools, finishTool('Give your verdict', schema, (x) => (!['approve', 'changes'].includes(x.verdict) ? 'verdict must be approve or changes' : null))], maxSteps: 30 });
      if (!v) break;
      this.logger.writeFile(`specs/${key}-${stageKey}-${round + 1}.json`, JSON.stringify(v, null, 2));
      serious = (v.issues || []).filter((x) => x.severity !== 'low');
      if (v.verdict === 'approve' || !serious.length || round === 1 || !fix) break;
      this.reporter.setNow(`${stageKey}: fixing ${serious.length} finding(s)`);
      await fix(serious);
    }
    const tokens = this.usage.totalTokens() - before;
    if (!v) {
      this.board.stageDone(key, stageKey, { ok: false, summary: 'No verdict returned; later checks still protect the release.', tokens });
      this.writeBoard();
      return null;
    }
    const approver = this.seats[meta.role];
    const allowed = !this.org || canApprove(this.org.approvalMatrix, meta.approval, approver, this.seats[author]);
    if (!allowed) this.logger.stuck(`${stageKey}-${key}`, `${approver} may not approve ${meta.approval} work`, 'Recorded as changes requested; fix the approval matrix.');
    const passed = (v.verdict === 'approve' || !serious.length) && allowed;
    const out = { verdict: passed ? 'approve' : 'changes', summary: v.summary, issues: serious };
    const js = this.state.jobs[key];
    (js.gates ||= {})[stageKey] = out;
    this.board.stageDone(key, stageKey, { status: passed ? 'approved' : 'changes_requested', summary: `${passed ? 'Approved' : 'Changes requested'} by ${approver || meta.role}${serious.length ? ` · ${serious.length} open finding(s)` : ''}${v.summary ? ` · ${oneLine(v.summary)}` : ''}`, tokens });
    if (this.board.stage(key, stageKey)) this.board.stage(key, stageKey).decidedBy = approver || meta.role;
    this.writeBoard();
    this.save();
    return out;
  }

  // The product owner accepts the analyst's spec, or sends it back once.
  async acceptance(key, label, text, spec) {
    let current = spec;
    const out = await this.gateStage(key, 'acceptance', {
      name: 'accept', system: P.ACCEPT, author: 'analyst',
      user: () => `Problem statement:\n${text}\n\nThe analyst's spec:\n${JSON.stringify(current, null, 1)}`,
      tools: [...readTools],
      fix: async (issues) => {
        this.reporter.setNow(`${label}: the analyst is revising the spec for the product owner`);
        current = await this.triage(key, label, `${text}\n\nThe product owner sent the previous spec back. Fix these points:\n${issues.map((i) => `- ${i.problem}${i.fix ? ` (fix: ${i.fix})` : ''}`).join('\n')}`);
      },
    });
    const js = this.state.jobs[key];
    js.spec = current;
    js.requirements = (current.requirements || []).length;
    if (out && out.verdict !== 'approve') this.logger.decision({ topic: `${label}: product owner acceptance`, decision: 'Build with the open points recorded', reason: `The product owner still had ${out.issues.length} point(s) after one revision; the factory runs hands-off, so they are recorded for review.`, by: 'factory' });
    this.save();
    return current;
  }

  // Data & AI review of the design, only when the job touches data, analytics or AI.
  async dataAiReview(key, spec, js) {
    const st = this.board.stage(key, 'data-ai');
    if (st && st.status !== 'todo' && st.status !== 'in_progress') return;
    const text = JSON.stringify([spec, js.design]);
    if (!/(data|database|analytics?|reports?|dashboard|ai|ml|llm|model|personal|privacy|metrics?|recommend\w*)/i.test(text)) {
      this.board.stageDone(key, 'data-ai', { summary: 'Not needed: no data, analytics or AI work in this job.' });
      return;
    }
    const schema = { type: 'object', properties: { summary: S, notes: arr({ type: 'object', properties: { topic: S, note: S, severity: { type: 'string', enum: ['high', 'medium', 'low'] } }, required: ['note'] }) }, required: ['summary'] };
    const res = await this.tracked(key, 'data-ai', `data-ai-${key}`, () => this.agent({ name: `data-ai-${key}`, system: P.DATA_AI, user: `Spec:\n${JSON.stringify(spec, null, 1)}\n\nArchitecture:\n${JSON.stringify(js.design, null, 1)}`, tools: [...readTools, finishTool('Return your review', schema)], maxSteps: 25 }), (r) => (r ? `${(r.notes || []).length} note(s): ${oneLine(r.summary || '')}` : 'No review returned.'));
    if (res?.notes?.length && js.design) js.design.dataAiNotes = res.notes;
    this.save();
  }

  // A document stage: one seat writes it, the stage's reviewer seats sign it off (one revision round).
  // The document goes to factory-logs/org/<job>/<stage>.md; nothing is published, sent or deployed.
  async docStage(key, stageKey, facts) {
    const st = this.board.stage(key, stageKey);
    const js = this.state.jobs[key];
    if (!st || ['done', 'approved', 'changes_requested'].includes(st.status)) return js.docs?.[stageKey] || null;
    const meta = this.stageMeta(stageKey);
    const brief = DOC_BRIEFS[stageKey];
    const docSchema = { type: 'object', properties: { summary: S, markdown: S }, required: ['summary', 'markdown'] };
    const verdictSchema = { type: 'object', properties: { verdict: { type: 'string', enum: ['approve', 'changes'] }, summary: S, issues: arr({ type: 'object', properties: { problem: S, fix: S }, required: ['problem'] }) }, required: ['verdict'] };
    const author = `${stageKey}-${key}`;
    this.board.stageStart(key, stageKey, author);
    this.writeBoard();
    const before = this.usage.totalTokens();
    const write = (feedback = '') => this.agent({ name: author, system: P.ORG_DOC, user: `${brief}\n\nFacts:\n${JSON.stringify(facts, null, 1)}${feedback ? `\n\nYour reviewer sent the previous version back. Fix these points:\n${feedback}\n\nPrevious version:\n${js.docs?.[stageKey]?.markdown || ''}` : ''}`, tools: [...readTools, decisionTool, finishTool('Return the document', docSchema, (v) => (!v.markdown || v.markdown.length < 200 ? 'markdown must be the full document' : null))], maxSteps: 20 });
    let doc = await write();
    if (!doc) {
      this.board.stageDone(key, stageKey, { ok: false, summary: 'No document returned.', tokens: this.usage.totalTokens() - before });
      this.writeBoard();
      return null;
    }
    const file = `org/${key}/${stageKey}.md`;
    const save = (d) => {
      (js.docs ||= {})[stageKey] = { file: `factory-logs/${file}`, summary: d.summary, markdown: d.markdown };
      this.logger.writeFile(file, d.markdown);
    };
    save(doc);
    const reviewers = [].concat(meta.reviewer || []).map((seat) => ({ seat, id: this.seats[seat] })).filter((r) => r.id);
    let decision = null;
    for (const [i, r] of reviewers.entries()) {
      const last = i === reviewers.length - 1;
      this.board.submitForReview(`${key}/stage-${stageKey}`, r.id);
      this.writeBoard();
      const signer = stageKey === 'launch' && r.seat === 'marketing-approver' ? `signoff-marketing-${key}` : `signoff-${stageKey}-${key}`;
      const ask = () => this.agent({ name: signer, system: P.SIGNOFF, user: `You are signing off this ${meta.title.toLowerCase()} as ${this.org?.roles.get(r.id)?.title || r.seat}.${meta.approval && last ? ` Approval area: ${this.org?.approvalMatrix?.[meta.approval]?.area || meta.approval}.` : ''}\n\nFacts it must match:\n${JSON.stringify(facts, null, 1)}\n\nDocument:\n${doc.markdown}`, tools: [...readTools, finishTool('Give your verdict', verdictSchema)], maxSteps: 15 });
      let v = await ask();
      if (v?.verdict === 'changes' && (v.issues || []).length) {
        const revised = await write(v.issues.map((x) => `- ${x.problem}${x.fix ? ` (fix: ${x.fix})` : ''}`).join('\n'));
        if (revised) {
          doc = revised;
          save(doc);
          v = await ask();
        }
      }
      if (!v) break;
      decision = { by: r.id, verdict: v.verdict, summary: v.summary || '' };
      if (!last && v.verdict !== 'approve') break;
    }
    const tokens = this.usage.totalTokens() - before;
    const id = `${key}/stage-${stageKey}`;
    const t = this.board.stage(key, stageKey);
    t.owner ||= this.seats[meta.role];
    if (decision) {
      try {
        this.board.decide(id, { by: decision.by, verdict: decision.verdict, summary: `${decision.verdict === 'approve' ? 'Approved' : 'Changes requested'} by ${this.org?.roles.get(decision.by)?.title || decision.by} · ${oneLine(doc.summary)}`, matrix: this.org?.approvalMatrix });
      } catch (err) {
        this.logger.stuck(id, err.message, 'Left for a person to approve.');
        this.board.setStatus(id, 'under_review', err.message);
      }
    } else this.board.stageDone(key, stageKey, { summary: oneLine(doc.summary) });
    t.tokens += tokens;
    t.finishedAt = new Date().toISOString();
    js.docs[stageKey].verdict = decision?.verdict || null;
    this.writeBoard();
    this.save();
    return js.docs[stageKey];
  }

  // Runs one pipeline stage as a task on the board: in progress while it runs, then done
  // (with a short summary and its tokens) or failed.
  async tracked(key, stage, agentName, fn, summarize = () => '') {
    this.board.stageStart(key, stage, agentName);
    this.writeBoard();
    this.reporter.update({ progress: this.board.progress() });
    const before = this.usage.totalTokens();
    try {
      const out = await fn();
      let summary = '';
      try { summary = summarize(out) || ''; } catch {}
      this.board.stageDone(key, stage, { ok: true, summary, tokens: this.usage.totalTokens() - before });
      return out;
    } catch (err) {
      this.board.stageDone(key, stage, { ok: false, summary: err.message, tokens: this.usage.totalTokens() - before });
      throw err;
    } finally {
      this.writeBoard();
      this.reporter.update({ progress: this.board.progress() });
      this.save();
    }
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
        process: { type: 'object', properties: { size: { type: 'string', enum: ['tiny', 'small', 'medium', 'large'] }, skip: arr({ type: 'object', properties: { stage: { type: 'string', enum: SKIPPABLE }, why: S }, required: ['stage', 'why'] }) }, required: ['size'] },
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

  async architect(key, spec) {
    const list = (d) => arr(S, d);
    const schema = { type: 'object', properties: { summary: S, data_model: list('Tables, columns, constraints, indexes, migration'), api: list('One line per endpoint: METHOD /path, auth, body, responses and status codes'), modules: list('Which file or module owns what; shared types'), security: list('Authorization and validation rules'), risks: list('Correctness and performance risks and how to avoid them'), tests: list('What to test where') }, required: ['summary'] };
    const res = await this.agent({
      name: `architect-${key}`,
      system: P.ARCHITECT,
      user: `Spec:\n${JSON.stringify(spec, null, 1)}\n\nRead the code, then call finish with the design.`,
      tools: [...readTools, decisionTool, finishTool('Return the design', schema)],
    });
    const design = res || { summary: 'No design returned; follow the existing architecture.' };
    this.logger.writeFile(`specs/${key}-architecture.json`, JSON.stringify(design, null, 2));
    this.postChat(`architect-${key}`, 'all', `Architecture ready: ${oneLine(design.summary || '')}${design.api?.length ? ` API: ${design.api.slice(0, 4).join('; ')}` : ''}`, 'handoff');
    return design;
  }

  async designUx(key, spec, design) {
    const list = (d) => arr(S, d);
    const schema = { type: 'object', properties: { summary: S, screens: list('One entry per screen or change: where, layout with named components, every state, interactions'), copy: list('Exact labels, buttons, messages'), accessibility: list('Labels, focus, keyboard, announcements') }, required: ['summary', 'screens'] };
    const res = await this.agent({
      name: `design-${key}`,
      system: P.DESIGN,
      withUi: true,
      user: `Spec:\n${JSON.stringify(spec, null, 1)}\n\nArchitecture:\n${JSON.stringify(design, null, 1)}\n\nRead the existing pages and the design-system docs, then call finish with the UX spec.`,
      tools: [...readTools, decisionTool, finishTool('Return the UX spec', schema)],
    });
    const ux = res || null;
    if (ux) {
      this.logger.writeFile(`specs/${key}-ux.json`, JSON.stringify(ux, null, 2));
      this.postChat(`design-${key}`, 'engineer', `UX spec ready: ${oneLine(ux.summary || '')} (${(ux.screens || []).length} screen(s)). Frontend tasks follow it.`, 'handoff');
    }
    return ux;
  }

  async plan(key, spec, design = null, ux = null) {
    const schema = {
      type: 'object',
      properties: { tasks: arr({ type: 'object', properties: { id: S, title: S, area: { type: 'string', enum: ['backend', 'frontend', 'both'] }, details: S, tests: S }, required: ['title', 'details'] }) },
      required: ['tasks'],
    };
    const res = await this.agent({
      name: `plan-${key}`,
      system: P.PLAN,
      user: `Spec:\n${JSON.stringify(spec, null, 1)}${design ? `\n\nArchitecture (from the software architect):\n${JSON.stringify(design, null, 1)}` : ''}${ux ? `\n\nUX spec (from the UI/UX designer):\n${JSON.stringify(ux, null, 1)}` : ''}\n\nLook at the code, then call finish with the ordered tasks.`,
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
      user: `Spec:\n${JSON.stringify(spec, null, 1)}${this.state.jobs[key]?.design ? `\n\nArchitecture:\n${JSON.stringify(this.state.jobs[key].design, null, 1)}` : ''}${this.state.jobs[key]?.ux ? `\n\nUX spec:\n${JSON.stringify(this.state.jobs[key].ux, null, 1)}` : ''}\n\nChecks: ${check.results.map((r) => `${r.name}=${r.skipped ? 'n/a' : r.ok ? 'ok' : 'FAIL'}`).join(' ')}, tests ${JSON.stringify(check.tests)}\nBrowser QA: ${qa ? JSON.stringify(qa.results.map((r) => ({ r: r.requirement, ok: r.passed }))) : 'not run'}\n\nChanged files:\n${stat}\n\nDiff:\n${diff}`,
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
    const until = this.cfg.stay ? Infinity : parseUntil(this.cfg.watchUntil);
    if (!until || until < Date.now()) return;
    this.logger.info(this.cfg.stay ? 'Staying on: taking new work from the dashboard and GitHub issues until stopped.' : `Watching for new GitHub issues until ${new Date(until).toLocaleTimeString()}.`);
    await this.reporter.update({ now: 'Idle: waiting for new issues or work from the team' });
    let nextIssuePoll = Date.now() + this.cfg.issuePollSec * 1000;
    while (Date.now() < until) {
      await sleep(3000);
      await this.checkpoint();
      if (this.hasOperatorWork()) {
        this.logger.info('New work from the dashboard. Reopening the run; the finish time resets until the next done.');
        await this.reporter.status('working', 'Starting work added by the team');
        await this.processOperatorWork();
        await this.finishRun();
        continue;
      }
      if (Date.now() < nextIssuePoll) continue;
      nextIssuePoll = Date.now() + this.cfg.issuePollSec * 1000;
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
    const md = renderFactoryMd({ cfg: this.cfg, state: this.state, usage: this.usage.toReport(), decisions: this.logger.read('decisions.md'), stages: STAGES, stuck: this.logger.stuckPoints, operator: this.state.operator, instructions: this.state.instructions, interventions: this.reporter.state.human_interventions, chart: this.team.chart(), board: this.board.items });
    fs.writeFileSync(path.join(this.cfg.repoDir, 'FACTORY.md'), this.logger.redact(md));
  }
}

function oneLine(v) {
  return String(v ?? '').replace(/\s+/g, ' ').trim();
}
