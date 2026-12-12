// The operator control channel. The dashboard (or any tool) drops a JSON command into
// <work dir>/inbox/; the factory picks commands up at safe points (before each agent,
// between tasks, while idle) and applies them. Every command is logged and counted as
// a human intervention, so FACTORY.md and the live dashboard stay honest.
import fs from 'node:fs';
import path from 'node:path';

export const ROLES_FOR_OPERATOR = ['all', 'analyst', 'architect', 'designer', 'tech-lead', 'engineer', 'qa', 'release'];
// Commands that steer the work. Event mode refuses them: after the reveal the rules allow
// only watching, restarting and answering the factory's questions.
export const STEERING = new Set(['instruction', 'remove_instruction', 'add_task', 'update_task', 'new_job', 'pause', 'resume']);

export function inboxDir(home) {
  return path.join(home, 'inbox');
}

const clean = (v, max) => String(v ?? '').replace(/\r/g, '').trim().slice(0, max);

// Validates and normalises a command. Returns { cmd } or { error }.
export function validateCommand(input) {
  const type = String(input?.type || '');
  const c = { type };
  switch (type) {
    case 'instruction':
      c.text = clean(input.text, 4000);
      c.role = ROLES_FOR_OPERATOR.includes(input.role) ? input.role : 'all';
      if (!c.text) return { error: 'The instruction is empty.' };
      break;
    case 'remove_instruction':
      c.id = clean(input.id, 120);
      if (!c.id) return { error: 'Which instruction?' };
      break;
    case 'add_task':
      c.title = clean(input.title, 200);
      c.details = clean(input.details, 4000);
      c.area = ['backend', 'frontend', 'both'].includes(input.area) ? input.area : 'both';
      c.role = ['engineer', 'designer', 'architect', 'qa', 'release'].includes(input.role) ? input.role : 'engineer';
      c.job = clean(input.job, 80) || null;
      if (['high', 'normal', 'low'].includes(input.priority)) c.priority = input.priority;
      if (Array.isArray(input.dependsOn)) c.dependsOn = input.dependsOn.map((d) => clean(d, 120)).filter(Boolean).slice(0, 10);
      if (input.due) c.due = clean(input.due, 40);
      if (!c.title) return { error: 'The task needs a title.' };
      break;
    case 'update_task':
      c.id = clean(input.id, 120);
      if (!c.id) return { error: 'Which task?' };
      if (input.title !== undefined) c.title = clean(input.title, 200);
      if (input.details !== undefined) c.details = clean(input.details, 4000);
      if (input.action !== undefined) {
        if (!['cancel', 'retry'].includes(input.action)) return { error: 'action must be cancel or retry' };
        c.action = input.action;
      }
      break;
    case 'new_job':
      c.title = clean(input.title, 200);
      c.text = clean(input.text, 20000);
      if (!c.title || !c.text) return { error: 'A new job needs a title and a description.' };
      break;
    case 'pause':
    case 'resume':
      break;
    default:
      return { error: `Unknown command "${type}".` };
  }
  return { cmd: c };
}

export function writeCommand(home, input, { eventMode = false } = {}) {
  const v = validateCommand(input);
  if (v.error) throw new Error(v.error);
  if (eventMode && STEERING.has(v.cmd.type)) throw new Error('Event mode: after the reveal people may only watch, restart and answer questions.');
  const dir = inboxDir(home);
  fs.mkdirSync(dir, { recursive: true });
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  // The command's own id is `id`; the task or instruction it acts on keeps its id as `target`.
  const cmd = { ...v.cmd, id, at: new Date().toISOString() };
  if (v.cmd.id) cmd.target = v.cmd.id;
  const tmp = path.join(dir, `.${id}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(cmd, null, 2));
  fs.renameSync(tmp, path.join(dir, `${id}.json`)); // atomic: the factory never reads half a file
  return cmd;
}

// Reads and removes waiting commands, oldest first. Processed ones are kept in inbox/done/.
export function drainInbox(home) {
  const dir = inboxDir(home);
  if (!fs.existsSync(dir)) return [];
  const out = [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  fs.mkdirSync(path.join(dir, 'done'), { recursive: true });
  for (const f of files) {
    const file = path.join(dir, f);
    try {
      const cmd = JSON.parse(fs.readFileSync(file, 'utf8'));
      fs.renameSync(file, path.join(dir, 'done', f));
      out.push(cmd);
    } catch {
      try { fs.renameSync(file, path.join(dir, 'done', `${f}.bad`)); } catch {}
    }
  }
  return out;
}

export function pendingCommands(home) {
  const dir = inboxDir(home);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => {
    try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return null; }
  }).filter(Boolean);
}

// The operator instructions that apply to one role, as a prompt block.
export function instructionsBlock(instructions, role) {
  const list = (instructions || []).filter((i) => !i.revoked && (i.role === 'all' || i.role === role));
  if (!list.length) return '';
  return `\n\n## Instructions from the team (a person gave these while you were working; follow them)\n${list.map((i) => `- ${i.text}`).join('\n')}`;
}

export function summarize(cmd) {
  switch (cmd.type) {
    case 'instruction': return `Instruction for ${cmd.role}: ${cmd.text}`;
    case 'remove_instruction': return `Removed instruction ${cmd.target || cmd.id}`;
    case 'add_task': return `New ${cmd.role} task: ${cmd.title}`;
    case 'update_task': return `Task ${cmd.target || cmd.id}: ${cmd.action || 'edited'}${cmd.title ? ` (title: ${cmd.title})` : ''}`;
    case 'new_job': return `New job: ${cmd.title}`;
    case 'pause': return 'Paused the factory';
    case 'resume': return 'Resumed the factory';
    default: return cmd.type;
  }
}
