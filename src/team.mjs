// The team: an org chart of roles with token budgets, and a task board where each
// task is claimed by exactly one agent at a time. Both persist in state.json, so a
// restart keeps the books and never redoes a finished task.

export const ROLES = {
  lead: { title: 'Factory lead', reportsTo: null, kind: 'code', does: 'Runs the stages, owns the push gate, commits, reports to the dashboard, asks people.' },
  analyst: { title: 'Business analyst', reportsTo: 'lead', does: 'Turns the problem into a testable spec; flags unclear points.' },
  architect: { title: 'Software architect', reportsTo: 'lead', does: 'Designs data model, API contracts and module boundaries; reviews every change before it ships (own model when set).' },
  designer: { title: 'UI/UX designer', reportsTo: 'lead', does: 'Designs screens, flows, states and copy with the design system; accessibility.' },
  'tech-lead': { title: 'Tech lead', reportsTo: 'architect', does: 'Splits the design into ordered tasks on the board.' },
  engineer: { title: 'Engineer', reportsTo: 'tech-lead', does: 'Builds tasks with tests, two at a time; repairs failing checks and review findings.' },
  qa: { title: 'QA tester', reportsTo: 'lead', does: 'Clicks through the running app in a real browser.' },
  release: { title: 'Release engineer', reportsTo: 'lead', does: 'Release notes and README; makes a fresh clone install, test and build.' },
};

// Tokens per agent run. Generous: they stop runaway loops, not normal work.
export const DEFAULT_BUDGETS = {
  analyst: 600000,
  architect: 800000,
  designer: 400000,
  'tech-lead': 400000,
  engineer: 1500000,
  qa: 600000,
  release: 600000,
};

const PREFIX = [
  [/^triage-/, 'analyst'],
  [/^architect-/, 'architect'],
  [/^design-/, 'designer'],
  [/^plan-/, 'tech-lead'],
  [/^implement-/, 'engineer'],
  [/^fresh-fix/, 'release'],
  [/^fix-/, 'engineer'],
  [/^qa-/, 'qa'],
  [/^review-/, 'architect'],
  [/^docs-/, 'release'],
];

export function roleOf(agentName) {
  for (const [re, role] of PREFIX) if (re.test(agentName)) return role;
  return 'engineer';
}

export class Team {
  constructor(books = {}, { budgets = {}, scale = 1, runBudget = 0, models = {} } = {}) {
    this.books = books; // persisted object: role -> { runs, tokens, calls, ok, failed, overBudget }
    this.budgets = { ...DEFAULT_BUDGETS, ...budgets };
    this.scale = scale > 0 ? scale : 1;
    this.runBudget = runBudget;
    this.models = models;
  }

  budgetFor(role, runTokensSoFar = 0) {
    const own = Math.round((this.budgets[role] ?? DEFAULT_BUDGETS.engineer) * this.scale);
    if (!this.runBudget) return own;
    return Math.max(0, Math.min(own, this.runBudget - runTokensSoFar));
  }

  record(role, { tokens = 0, calls = 0, ok = true, overBudget = false } = {}) {
    const b = (this.books[role] ||= { runs: 0, tokens: 0, calls: 0, ok: 0, failed: 0, overBudget: 0 });
    b.runs += 1;
    b.tokens += tokens;
    b.calls += calls;
    if (ok) b.ok += 1;
    else b.failed += 1;
    if (overBudget) b.overBudget += 1;
  }

  org() {
    return Object.entries(ROLES).map(([id, r]) => ({
      id,
      title: r.title,
      reportsTo: r.reportsTo,
      model: r.kind === 'code' ? 'deterministic code' : this.models[id] || this.models.default,
      budget: r.kind === 'code' ? null : this.budgetFor(id),
      does: r.does,
      ...(this.books[id] || {}),
    }));
  }

  // Indented tree, lead at the top.
  chart() {
    const lines = [];
    const walk = (id, depth) => {
      const r = ROLES[id];
      const b = this.books[id];
      const stats = r.kind === 'code' ? '' : ` · budget ${fmt(this.budgetFor(id))}/run${b ? ` · ${b.runs} runs, ${fmt(b.tokens)} tokens${b.overBudget ? `, ${b.overBudget} over budget` : ''}` : ''}`;
      lines.push(`${'  '.repeat(depth)}- **${r.title}**${stats}`);
      for (const [child, c] of Object.entries(ROLES)) if (c.reportsTo === id) walk(child, depth + 1);
    };
    walk('lead', 0);
    return lines.join('\n');
  }
}

const lane = (t) => (t.area === 'backend' || t.area === 'frontend' ? t.area : 'both');
const clash = (a, b) => lane(a) === 'both' || lane(b) === 'both' || lane(a) === lane(b);

// Every job's pipeline stages, tracked on the board next to the build tasks. "before" stages
// come ahead of the tech lead's build tasks, "after" stages follow them.
export const STAGES = [
  { key: 'analyse', title: 'Analyse the requirements', role: 'analyst', phase: 'before' },
  { key: 'architecture', title: 'Design the architecture', role: 'architect', phase: 'before' },
  { key: 'ux', title: 'Design the UX flows and screens', role: 'designer', phase: 'before' },
  { key: 'plan', title: 'Plan the build tasks', role: 'tech-lead', phase: 'before' },
  { key: 'verify', title: 'Run all checks and fix failures', role: 'engineer', phase: 'after' },
  { key: 'qa', title: 'Test in a real browser', role: 'qa', phase: 'after' },
  { key: 'review', title: 'Architect review of the change', role: 'architect', phase: 'after' },
  { key: 'release', title: 'Release notes, fresh-clone check and push', role: 'release', phase: 'after' },
];

export class TaskBoard {
  constructor(items = []) {
    this.items = items; // persisted array
  }

  // The job's stage tasks. Idempotent, so a restart keeps their status.
  addStages(job) {
    for (const s of STAGES) {
      const id = `${job}/stage-${s.key}`;
      if (this.items.some((x) => x.id === id)) continue;
      const item = { id, job, title: s.title, stage: s.key, role: s.role, phase: s.phase, status: 'todo', assignee: null, attempts: 0, tokens: 0 };
      if (s.phase === 'before') this.insert(job, item);
      else this.items.push(item);
    }
  }

  // Puts a task of a job before that job's "after" stages, so the board reads in order.
  insert(job, item) {
    const at = this.items.findIndex((x) => x.job === job && x.stage && x.phase === 'after');
    if (at < 0) this.items.push(item);
    else this.items.splice(at, 0, item);
  }

  stageStart(job, key, assignee) {
    const t = this.items.find((x) => x.id === `${job}/stage-${key}`);
    if (!t) return null;
    Object.assign(t, { status: 'in_progress', assignee: assignee || t.assignee, startedAt: new Date().toISOString() });
    t.attempts += 1;
    return t;
  }

  stageDone(job, key, { ok = true, summary = '', tokens = 0, assignee } = {}) {
    const t = this.items.find((x) => x.id === `${job}/stage-${key}`);
    if (!t) return null;
    Object.assign(t, { status: ok ? 'done' : 'failed', summary: String(summary).slice(0, 300), finishedAt: new Date().toISOString() });
    if (assignee) t.assignee = assignee;
    t.tokens += tokens;
    return t;
  }

  // Idempotent: re-adding a job's tasks after a restart keeps their status.
  add(job, tasks) {
    for (const t of tasks) {
      const id = `${job}/${t.id}`;
      if (this.items.some((x) => x.id === id)) continue;
      this.insert(job, { id, job, title: t.title, area: t.area, details: t.details, tests: t.tests, status: 'todo', assignee: null, attempts: 0, tokens: 0 });
    }
  }

  // One task added by a person from the dashboard. Returns the new item.
  addOne(job, { title, details = '', area = 'both', tests = '' }, source = 'operator') {
    const n = this.items.filter((x) => x.job === job && x.source === source).length + 1;
    const item = { id: `${job}/op-${n}`, job, title, area, details, tests, status: 'todo', assignee: null, attempts: 0, tokens: 0, source };
    this.insert(job, item);
    return item;
  }

  // Edit or cancel/retry a task. A task an agent is working on can't be changed.
  update(id, { title, details, action } = {}) {
    const t = this.items.find((x) => x.id === id);
    if (!t) throw new Error(`No task ${id}`);
    if (t.stage) throw new Error('This is a pipeline stage; the factory runs it by itself. Add a task or instruction instead.');
    if (t.status === 'in_progress') throw new Error('An agent is working on that task right now; change it after it finishes.');
    if (title) t.title = title;
    if (details !== undefined && details !== '') t.details = details;
    if (action === 'cancel') t.status = 'cancelled';
    if (action === 'retry') Object.assign(t, { status: 'todo', attempts: 0, summary: undefined, finishedAt: undefined });
    return t;
  }

  // Atomic checkout: one task to one agent. A task left in_progress by a crash
  // is claimable again; a task never goes to two agents at once.
  // parallel: more than one engineer at once. Two tasks can run side by side only when they are in
  // different areas (backend / frontend); a "both" task runs alone. Tasks keep their order within an area.
  claim(job, assignee, { maxAttempts = 2, staleIds = new Set(), parallel = false } = {}) {
    const items = this.buildTasks(job);
    const open = items.filter((x) => x.attempts < maxAttempts && (x.status === 'todo' || (x.status === 'in_progress' && staleIds.has(x.id))));
    let t = open[0];
    if (parallel) {
      const busy = items.filter((x) => x.status === 'in_progress' && !staleIds.has(x.id));
      t = open.find((x, i) => !busy.some((b) => clash(b, x)) && !open.slice(0, i).some((e) => clash(e, x)));
    }
    if (!t) return null;
    staleIds.delete(t.id);
    t.status = 'in_progress';
    t.assignee = assignee;
    t.attempts += 1;
    t.startedAt = new Date().toISOString();
    return t;
  }

  complete(id, { ok, summary = '', tokens = 0 }) {
    const t = this.items.find((x) => x.id === id);
    if (!t) return;
    t.status = ok ? 'done' : 'failed';
    t.summary = String(summary).slice(0, 300);
    t.tokens += tokens;
    t.finishedAt = new Date().toISOString();
  }

  forJob(job) {
    return this.items.filter((x) => x.job === job);
  }

  // The engineers' build tasks of a job (not its pipeline stages).
  buildTasks(job) {
    return this.items.filter((x) => x.job === job && !x.stage);
  }

  inProgressIds() {
    return new Set(this.items.filter((x) => x.status === 'in_progress').map((x) => x.id));
  }

  progress() {
    const live = this.items.filter((x) => x.status !== 'cancelled');
    return { done: live.filter((x) => x.status === 'done' || x.status === 'failed').length, total: live.length };
  }

  render() {
    const icon = { todo: '[ ]', in_progress: '[~]', done: '[x]', failed: '[!]', cancelled: '[-]' };
    const lines = ['# Task board', '', '`[ ]` todo · `[~]` in progress · `[x]` done · `[!]` failed (checks and review catch what is left) · `[-]` cancelled by a person', ''];
    let job = null;
    for (const t of this.items) {
      if (t.job !== job) {
        job = t.job;
        lines.push(`\n## ${job}\n`);
      }
      lines.push(`- ${icon[t.status]} **${t.title}** (${t.stage ? `stage · ${t.role}` : t.area || 'both'})${t.source === 'operator' ? ' · added by a person' : ''}${t.assignee ? ` · ${t.assignee}` : ''}${t.attempts > 1 ? ` · ${t.attempts} attempts` : ''}${t.tokens ? ` · ${fmt(t.tokens)} tokens` : ''}${t.summary ? `\n  - ${t.summary}` : ''}`);
    }
    return `${lines.join('\n')}\n`;
  }
}

export function fmt(n) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(n);
}
