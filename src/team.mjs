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
  // Seats that run only in the standard and enterprise staffing profiles (see org/organisation.json).
  'product-owner': { title: 'Product owner', reportsTo: 'lead', profile: 'standard', does: 'Accepts the spec and its acceptance criteria before design starts, or sends it back.' },
  security: { title: 'Application security engineer', reportsTo: 'lead', profile: 'standard', does: 'Reviews every change for security issues; a high finding blocks the release.' },
  accessibility: { title: 'Accessibility specialist', reportsTo: 'designer', profile: 'standard', does: 'Reviews the built screens against WCAG 2.2 AA in a real browser.' },
  writer: { title: 'Technical writer', reportsTo: 'release', profile: 'standard', does: 'Writes release notes and README changes from the real diff.' },
  'product-manager': { title: 'Product manager', reportsTo: 'product-owner', profile: 'enterprise', does: 'Writes the PRD: vision, scope, out of scope, success metrics.' },
  'product-manager-approver': { title: 'Product management manager', reportsTo: 'lead', profile: 'enterprise', does: 'Approves the PRD.' },
  'ux-researcher': { title: 'UX researcher', reportsTo: 'ux-research-approver', profile: 'enterprise', does: 'Writes research assumptions and a validation plan, labelled unvalidated.' },
  'ux-research-approver': { title: 'UX research manager', reportsTo: 'lead', profile: 'enterprise', does: 'Approves the research document.' },
  'data-ai': { title: 'Data & AI engineer', reportsTo: 'architect', profile: 'enterprise', does: 'Reviews designs that touch data, analytics or AI.' },
  devops: { title: 'DevOps engineer', reportsTo: 'release', profile: 'enterprise', does: 'Writes the CI/CD, deployment and rollback plan (no real deployment).' },
  'project-manager': { title: 'Project manager', reportsTo: 'delivery-approver', profile: 'enterprise', does: 'Writes the delivery plan, risk register and dependencies.' },
  'delivery-approver': { title: 'Delivery director', reportsTo: 'lead', profile: 'enterprise', does: 'Approves delivery plans and the retrospective.' },
  content: { title: 'Content creator', reportsTo: 'marketing-approver', profile: 'enterprise', does: 'Writes the launch brief and an announcement draft; never publishes.' },
  'creative-approver': { title: 'Creative director', reportsTo: 'marketing-approver', profile: 'enterprise', does: 'Reviews the creative quality of marketing drafts.' },
  'marketing-approver': { title: 'Marketing manager', reportsTo: 'lead', profile: 'enterprise', does: 'Gives marketing approval to the launch brief (publishing still needs a person).' },
  retrospective: { title: 'Project reporting analyst', reportsTo: 'delivery-approver', profile: 'enterprise', does: 'Writes the retrospective and next-cycle backlog.' },
};

const PROFILE_RANK = { lean: 0, standard: 1, enterprise: 2 };
// The roles that run in a staffing profile.
export function rolesFor(profile = 'lean') {
  const r = PROFILE_RANK[profile] ?? 0;
  return Object.fromEntries(Object.entries(ROLES).filter(([, x]) => (PROFILE_RANK[x.profile || 'lean'] ?? 0) <= r));
}

// Tokens per agent run. Generous: they stop runaway loops, not normal work.
export const DEFAULT_BUDGETS = {
  analyst: 600000,
  architect: 800000,
  designer: 400000,
  'tech-lead': 400000,
  engineer: 1500000,
  qa: 600000,
  release: 600000,
  'product-owner': 200000,
  security: 400000,
  accessibility: 400000,
  writer: 300000,
  'product-manager': 200000,
  'product-manager-approver': 150000,
  'ux-researcher': 200000,
  'ux-research-approver': 150000,
  'data-ai': 200000,
  devops: 200000,
  'project-manager': 200000,
  'delivery-approver': 150000,
  content: 200000,
  'creative-approver': 150000,
  'marketing-approver': 150000,
  retrospective: 200000,
};

const PREFIX = [
  [/^signoff-prd-/, 'product-manager-approver'],
  [/^signoff-research-/, 'ux-research-approver'],
  [/^signoff-(delivery|retro)-/, 'delivery-approver'],
  [/^signoff-launch-/, 'creative-approver'],
  [/^signoff-marketing-/, 'marketing-approver'],
  [/^signoff-deploy-plan-/, 'release'],
  [/^prd-/, 'product-manager'],
  [/^accept-/, 'product-owner'],
  [/^research-/, 'ux-researcher'],
  [/^data-ai-/, 'data-ai'],
  [/^delivery-/, 'project-manager'],
  [/^a11y-/, 'accessibility'],
  [/^security-/, 'security'],
  [/^deploy-plan-/, 'devops'],
  [/^launch-/, 'content'],
  [/^retro-/, 'retrospective'],
  [/^writer-/, 'writer'],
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
  constructor(books = {}, { budgets = {}, scale = 1, runBudget = 0, models = {}, profile = 'lean', seats = {} } = {}) {
    this.roles = rolesFor(profile);
    this.seats = seats; // runtime role -> catalogue role id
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
    return Object.entries(this.roles).map(([id, r]) => ({
      id,
      title: r.title,
      catalogue: this.seats[id] || null,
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
      const r = this.roles[id];
      const b = this.books[id];
      const stats = r.kind === 'code' ? '' : ` · budget ${fmt(this.budgetFor(id))}/run${b ? ` · ${b.runs} runs, ${fmt(b.tokens)} tokens${b.overBudget ? `, ${b.overBudget} over budget` : ''}` : ''}`;
      lines.push(`${'  '.repeat(depth)}- **${r.title}**${stats}`);
      for (const [child, c] of Object.entries(this.roles)) if (c.reportsTo === id) walk(child, depth + 1);
    };
    walk('lead', 0);
    return lines.join('\n');
  }
}

const lane = (t) => (t.area === 'backend' || t.area === 'frontend' ? t.area : 'both');
const clash = (a, b) => lane(a) === 'both' || lane(b) === 'both' || lane(a) === lane(b);

// Every job's pipeline stages, tracked on the board next to the build tasks. "before" stages
// come ahead of the tech lead's build tasks, "after" stages follow them.
// role = the seat that does it; reviewer = the seat that reviews it (never the same);
// approval = the approval-matrix key; profile = the smallest staffing profile that runs it.
export const STAGES = [
  { key: 'analyse', title: 'Analyse the requirements', role: 'analyst', phase: 'before', dept: 'business', profile: 'lean' },
  { key: 'prd', title: 'Write the product requirements (PRD)', role: 'product-manager', reviewer: 'product-manager-approver', approval: 'product-scope', phase: 'before', dept: 'product', profile: 'enterprise' },
  { key: 'acceptance', title: 'Product owner accepts the spec', role: 'product-owner', approval: 'acceptance', phase: 'before', dept: 'product', profile: 'standard' },
  { key: 'research', title: 'UX research assumptions and validation plan', role: 'ux-researcher', reviewer: 'ux-research-approver', phase: 'before', dept: 'ux', profile: 'enterprise' },
  { key: 'architecture', title: 'Design the architecture', role: 'architect', approval: 'architecture', phase: 'before', dept: 'engineering', profile: 'lean' },
  { key: 'data-ai', title: 'Data & AI review of the design', role: 'data-ai', phase: 'before', dept: 'data-ai', profile: 'enterprise' },
  { key: 'ux', title: 'Design the UX flows and screens', role: 'designer', phase: 'before', dept: 'ux', profile: 'lean' },
  { key: 'plan', title: 'Plan the build tasks', role: 'tech-lead', phase: 'before', dept: 'engineering', profile: 'lean' },
  { key: 'delivery', title: 'Delivery plan, risks and dependencies', role: 'project-manager', reviewer: 'delivery-approver', approval: 'delivery-plan', phase: 'before', dept: 'delivery', profile: 'enterprise' },
  { key: 'verify', title: 'Run all checks and fix failures', role: 'engineer', phase: 'after', dept: 'engineering', profile: 'lean' },
  { key: 'qa', title: 'Test in a real browser', role: 'qa', approval: 'qa-release', phase: 'after', dept: 'qa', profile: 'lean' },
  { key: 'accessibility', title: 'Accessibility review (WCAG 2.2 AA)', role: 'accessibility', approval: 'accessibility', phase: 'after', dept: 'ux', profile: 'standard' },
  { key: 'review', title: 'Architect review of the change', role: 'architect', approval: 'code', phase: 'after', dept: 'engineering', profile: 'lean' },
  { key: 'security', title: 'Security review of the change', role: 'security', approval: 'security', phase: 'after', dept: 'security', profile: 'standard' },
  { key: 'deploy-plan', title: 'CI/CD, deployment and rollback plan', role: 'devops', reviewer: 'release', approval: 'deployment', phase: 'after', dept: 'devops', profile: 'enterprise' },
  { key: 'release', title: 'Release notes, fresh-clone check and push', role: 'release', approval: 'release', phase: 'after', dept: 'devops', profile: 'lean' },
  { key: 'launch', title: 'Launch brief and announcement draft (not published)', role: 'content', reviewer: ['creative-approver', 'marketing-approver'], approval: 'marketing-campaign', phase: 'after', dept: 'marketing', profile: 'enterprise' },
  { key: 'retro', title: 'Retrospective and next-cycle backlog', role: 'retrospective', reviewer: 'delivery-approver', phase: 'after', dept: 'delivery', profile: 'enterprise' },
];

const RANK = { lean: 0, standard: 1, enterprise: 2 };
export function stagesFor(profile = 'lean') {
  const r = RANK[profile] ?? 0;
  return STAGES.filter((s) => RANK[s.profile] <= r);
}

// Statuses beyond the basic ones, for review and approval.
export const STATUSES = ['todo', 'assigned', 'pending_info', 'blocked', 'in_progress', 'under_review', 'changes_requested', 'approved', 'done', 'failed', 'cancelled'];
const FINISHED = new Set(['done', 'approved', 'failed']);
const PRIORITY = { high: 0, normal: 1, low: 2 };

// The approval rule: only a role the approval matrix names may approve, and never the author.
export function canApprove(matrix, key, approverRole, authorRole) {
  if (!approverRole || approverRole === authorRole) return false;
  const m = matrix?.[key];
  if (!m) return false;
  return (m.approvers || []).includes(approverRole) || (m.waivedBy || []).includes(approverRole);
}

export class TaskBoard {
  constructor(items = []) {
    this.items = items; // persisted array
  }

  // The job's stage tasks. Idempotent, so a restart keeps their status.
  // profile picks the stages; seats (seat -> catalogue role id) fills the responsible and reviewing roles.
  addStages(job, { profile = 'lean', seats = null } = {}) {
    for (const s of stagesFor(profile)) {
      const id = `${job}/stage-${s.key}`;
      if (this.items.some((x) => x.id === id)) continue;
      const item = { id, job, title: s.title, stage: s.key, role: s.role, phase: s.phase, status: 'todo', assignee: null, attempts: 0, tokens: 0 };
      if (seats) {
        item.department = s.dept;
        if (seats[s.role]) item.owner = seats[s.role];
        const rv = [].concat(s.reviewer || []).map((x) => seats[x]).filter(Boolean);
        if (rv.length) item.reviewer = rv[0];
        if (s.approval) item.approval = s.approval;
      }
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

  stageDone(job, key, { ok = true, summary = '', tokens = 0, assignee, status } = {}) {
    const t = this.items.find((x) => x.id === `${job}/stage-${key}`);
    if (!t) return null;
    Object.assign(t, { status: status || (ok ? 'done' : 'failed'), summary: String(summary).slice(0, 300), finishedAt: new Date().toISOString() });
    if (assignee) t.assignee = assignee;
    t.tokens += tokens;
    return t;
  }

  stage(job, key) {
    return this.items.find((x) => x.id === `${job}/stage-${key}`) || null;
  }

  // Review flow: the author submits, an independent reviewer decides. Throws when the
  // reviewer is the author or (with a matrix) is not allowed to approve this kind of work.
  submitForReview(id, reviewer) {
    const t = this.items.find((x) => x.id === id);
    if (!t) throw new Error(`No task ${id}`);
    if (reviewer && reviewer === (t.owner || t.assignee)) throw new Error('A task cannot be reviewed by its own author.');
    Object.assign(t, { status: 'under_review', reviewer: reviewer || t.reviewer });
    return t;
  }

  decide(id, { by, verdict, summary = '', matrix = null }) {
    const t = this.items.find((x) => x.id === id);
    if (!t) throw new Error(`No task ${id}`);
    if (!by || by === (t.owner || t.assignee)) throw new Error('A task cannot be approved by its own author.');
    if (verdict === 'approve' && matrix && t.approval && !canApprove(matrix, t.approval, by, t.owner)) throw new Error(`${by} may not approve ${t.approval} work.`);
    Object.assign(t, { status: verdict === 'approve' ? 'approved' : 'changes_requested', decidedBy: by });
    if (summary) t.summary = String(summary).slice(0, 300);
    return t;
  }

  setStatus(id, status, note = '') {
    if (!STATUSES.includes(status)) throw new Error(`Unknown status ${status}`);
    const t = this.items.find((x) => x.id === id);
    if (!t) throw new Error(`No task ${id}`);
    t.status = status;
    if (note) t.blocker = String(note).slice(0, 300);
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
  addOne(job, { title, details = '', area = 'both', tests = '', priority, dependsOn, due } = {}, source = 'operator') {
    const n = this.items.filter((x) => x.job === job && x.source === source).length + 1;
    const item = { id: `${job}/op-${n}`, job, title, area, details, tests, status: 'todo', assignee: null, attempts: 0, tokens: 0, source };
    if (priority && PRIORITY[priority] !== undefined) item.priority = priority;
    if (dependsOn?.length) item.dependsOn = [].concat(dependsOn).map((d) => (String(d).includes('/') ? String(d) : `${job}/${d}`));
    if (due) item.due = String(due).slice(0, 40);
    this.insert(job, item);
    return item;
  }

  // Edit or cancel/retry a task. A task an agent is working on can't be changed.
  update(id, { title, details, action, priority } = {}) {
    const t = this.items.find((x) => x.id === id);
    if (!t) throw new Error(`No task ${id}`);
    if (t.stage) throw new Error('This is a pipeline stage; the factory runs it by itself. Add a task or instruction instead.');
    if (t.status === 'in_progress') throw new Error('An agent is working on that task right now; change it after it finishes.');
    if (title) t.title = title;
    if (priority && PRIORITY[priority] !== undefined) t.priority = priority;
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
    const ready = (x) => !(x.dependsOn || []).some((d) => { const dep = this.items.find((y) => y.id === d); return dep && !FINISHED.has(dep.status) && dep.status !== 'cancelled'; });
    const open = items
      .filter((x) => x.attempts < maxAttempts && (x.status === 'todo' || x.status === 'assigned' || (x.status === 'in_progress' && staleIds.has(x.id))) && ready(x))
      .map((x, i) => [x, i])
      .sort((a, b) => (PRIORITY[a[0].priority] ?? 1) - (PRIORITY[b[0].priority] ?? 1) || a[1] - b[1])
      .map(([x]) => x);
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
    return { done: live.filter((x) => FINISHED.has(x.status)).length, total: live.length };
  }

  render() {
    const icon = { todo: '[ ]', assigned: '[ ]', pending_info: '[?]', blocked: '[#]', in_progress: '[~]', under_review: '[r]', changes_requested: '[c]', approved: '[a]', done: '[x]', failed: '[!]', cancelled: '[-]' };
    const lines = ['# Task board', '', '`[ ]` todo · `[?]` waiting for information · `[#]` blocked · `[~]` in progress · `[r]` under review · `[c]` changes requested · `[a]` approved · `[x]` done · `[!]` failed (checks and review catch what is left) · `[-]` cancelled by a person', ''];
    let job = null;
    for (const t of this.items) {
      if (t.job !== job) {
        job = t.job;
        lines.push(`\n## ${job}\n`);
      }
      lines.push(`- ${icon[t.status]} **${t.title}** (${t.stage ? `stage · ${t.owner || t.role}` : t.area || 'both'})${t.priority && t.priority !== 'normal' ? ` · ${t.priority} priority` : ''}${t.reviewer ? ` · reviewer ${t.reviewer}` : ''}${t.decidedBy ? ` · decided by ${t.decidedBy}` : ''}${t.dependsOn?.length ? ` · after ${t.dependsOn.map((d) => d.split('/').pop()).join(', ')}` : ''}${t.source === 'operator' ? ' · added by a person' : ''}${t.assignee ? ` · ${t.assignee}` : ''}${t.attempts > 1 ? ` · ${t.attempts} attempts` : ''}${t.tokens ? ` · ${fmt(t.tokens)} tokens` : ''}${t.summary ? `\n  - ${t.summary}` : ''}${t.blocker ? `\n  - Blocker: ${t.blocker}` : ''}`);
    }
    return `${lines.join('\n')}\n`;
  }
}

export function fmt(n) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(n);
}
