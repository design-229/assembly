// Tools the agents may call. Writes are confined to the repo; existing tests are protected;
// shell commands go through an allowlist; git commit/push stays with the orchestrator.
import fs from 'node:fs';
import path from 'node:path';
import { run } from './shell.mjs';

export const TEST_FILE = /(^|\/)(__tests__\/.*|[^/]*\.(test|spec)\.[cm]?[jt]sx?)$/;

export function resolveInRepo(repoDir, p) {
  const abs = path.resolve(repoDir, String(p || '.'));
  if (abs !== repoDir && !abs.startsWith(repoDir + path.sep)) throw new Error('That path is outside the repository.');
  return abs;
}

export function writeBlockReason(ctx, rel) {
  const norm = rel.split(path.sep).join('/');
  if (/^(\.git|factory-logs)(\/|$)/.test(norm) || /(^|\/)node_modules\//.test(norm)) return 'This path is managed by the factory or by the package manager.';
  if (/(^|\/)\.env(\.[^/]*)?$/.test(norm) && !/\.example$/.test(norm)) return 'Do not write .env files; use .env.example for new settings.';
  if (!ctx.allowTestEdits && ctx.protectedFiles?.has(norm)) {
    return 'This test file existed before the run. Existing tests must keep passing unchanged: fix the code, or add a new test file.';
  }
  return null;
}

const ALLOWED = [
  /^pnpm(\s|$)/,
  /^npm\s+(run|test|ls|view)\b/,
  /^npx\s/,
  /^node\s/,
  /^git\s+(status|diff|log|show|ls-files|grep|blame)\b/,
  /^(ls|cat|head|tail|wc|grep|rg|find|pwd|echo|sed\s+-n|jq)\b/,
  /^curl\s/,
  /^docker\s+compose\s+(ps|logs|exec)\b/,
];

export function checkCommand(cmd) {
  const c = String(cmd || '').trim();
  if (!c) return 'Empty command.';
  if (/[;&`<>]|\$\(|\|\|/.test(c)) return 'Use one simple command: no ;, &&, ||, redirects, backticks or $( ). A single | pipe is fine.';
  if (/\b(sudo|rm\s+-rf?|chmod|chown|mkfs|kill)\b|\s-delete\b|\s-exec\b|\bsed\s+-i\b/.test(c)) return 'That command is not allowed here. Edit files with the file tools.';
  const segments = c.split('|').map((s) => s.trim());
  for (const seg of segments) {
    if (!ALLOWED.some((r) => r.test(seg))) return `Not allowed: "${seg.split(/\s+/)[0]}". Allowed: pnpm, npx, node, read-only git, ls/cat/grep/find, curl to localhost, docker compose ps/logs/exec.`;
  }
  if (/^pnpm\s+(run\s+)?(dev|start|serve|preview)\b/.test(c) || /\bvite(\s+dev)?\s*$/.test(c)) return 'Do not start servers; the factory runs the app for browser checks.';
  if (/^pnpm\s+(publish|login|logout|dlx)\b/.test(c) || /\bnpm\s+publish\b/.test(c)) return 'That pnpm command is not allowed.';
  if (/--watch\b/.test(c)) return 'Watch mode would never exit. Run once.';
  if (/^curl\s/.test(c)) {
    const urls = c.match(/https?:\/\/[^\s'"]+/g) || [];
    if (!urls.length || urls.some((u) => !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(u))) return 'curl may only call the local app (localhost).';
  }
  return null;
}

function numbered(text, start = 1) {
  return text
    .split('\n')
    .map((l, i) => `${String(i + start).padStart(5)}  ${l}`)
    .join('\n');
}

const obj = (properties, required = []) => ({ type: 'object', properties, required });
const str = (description) => ({ type: 'string', description });

export const readTools = [
  {
    name: 'list_files',
    description: 'List files in the repository (git-tracked and new files, not ignored ones). Optionally under a folder.',
    parameters: obj({ dir: str('Folder relative to the repo root, e.g. "apps/api/src". Optional.') }),
    async run({ dir = '' }, ctx) {
      const r = await run(['git', 'ls-files', '--cached', '--others', '--exclude-standard', '--', dir || '.'], { cwd: ctx.repoDir, timeoutMs: 30000 });
      const files = r.out.split('\n').filter(Boolean);
      return files.length > 500 ? `${files.slice(0, 500).join('\n')}\n[${files.length - 500} more; narrow the folder]` : files.join('\n') || '(no files)';
    },
  },
  {
    name: 'read_file',
    description: 'Read a text file with line numbers. Use start_line/end_line for big files. Files in node_modules can be read too.',
    parameters: obj({ path: str('Path relative to the repo root'), start_line: { type: 'integer' }, end_line: { type: 'integer' } }, ['path']),
    async run({ path: p, start_line, end_line }, ctx) {
      const abs = resolveInRepo(ctx.repoDir, p);
      if (!fs.existsSync(abs)) return `No such file: ${p}`;
      if (fs.statSync(abs).isDirectory()) return `${p} is a folder; use list_files.`;
      const lines = fs.readFileSync(abs, 'utf8').split('\n');
      const s = Math.max(1, start_line || 1);
      const e = Math.min(lines.length, end_line || s + 399);
      const more = e < lines.length ? `\n[file has ${lines.length} lines; showing ${s}-${e}]` : '';
      return numbered(lines.slice(s - 1, e).join('\n'), s) + more;
    },
  },
  {
    name: 'search',
    description: 'Search file contents with a regular expression (git grep). Returns file:line:text.',
    parameters: obj({ pattern: str('Extended regular expression'), path: str('Optional folder or file to limit the search') }, ['pattern']),
    async run({ pattern, path: p = '.' }, ctx) {
      const r = await run(['git', 'grep', '-n', '-I', '-E', '--untracked', '-e', String(pattern), '--', p || '.'], { cwd: ctx.repoDir, timeoutMs: 30000 });
      if (r.code === 1) return 'No matches.';
      const lines = r.out.split('\n').filter(Boolean);
      return lines.length > 200 ? `${lines.slice(0, 200).join('\n')}\n[${lines.length - 200} more matches]` : lines.join('\n');
    },
  },
];

export const writeTools = [
  {
    name: 'write_file',
    description: 'Create or overwrite a file with the full content given.',
    parameters: obj({ path: str('Path relative to the repo root'), content: str('The complete file content') }, ['path', 'content']),
    async run({ path: p, content }, ctx) {
      const abs = resolveInRepo(ctx.repoDir, p);
      const why = writeBlockReason(ctx, path.relative(ctx.repoDir, abs));
      if (why) return `Refused: ${why}`;
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, String(content ?? ''));
      ctx.changed?.add(path.relative(ctx.repoDir, abs));
      return `Wrote ${p} (${String(content ?? '').split('\n').length} lines).`;
    },
  },
  {
    name: 'edit_file',
    description: 'Replace one exact piece of text in a file. old_text must appear exactly once; include enough surrounding lines to make it unique.',
    parameters: obj({ path: str('Path relative to the repo root'), old_text: str('Exact existing text'), new_text: str('Replacement text') }, ['path', 'old_text', 'new_text']),
    async run({ path: p, old_text, new_text }, ctx) {
      const abs = resolveInRepo(ctx.repoDir, p);
      const why = writeBlockReason(ctx, path.relative(ctx.repoDir, abs));
      if (why) return `Refused: ${why}`;
      if (!fs.existsSync(abs)) return `No such file: ${p}. Use write_file to create it.`;
      const text = fs.readFileSync(abs, 'utf8');
      const count = text.split(old_text).length - 1;
      if (count === 0) return 'old_text was not found. Read the file again and copy the text exactly (including spaces).';
      if (count > 1) return `old_text appears ${count} times. Include more surrounding lines so it is unique.`;
      fs.writeFileSync(abs, text.replace(old_text, () => new_text));
      ctx.changed?.add(path.relative(ctx.repoDir, abs));
      return `Edited ${p}.`;
    },
  },
  {
    name: 'delete_file',
    description: 'Delete a file you created or that must go.',
    parameters: obj({ path: str('Path relative to the repo root') }, ['path']),
    async run({ path: p }, ctx) {
      const abs = resolveInRepo(ctx.repoDir, p);
      const why = writeBlockReason(ctx, path.relative(ctx.repoDir, abs));
      if (why) return `Refused: ${why}`;
      if (!fs.existsSync(abs)) return `No such file: ${p}`;
      fs.rmSync(abs);
      return `Deleted ${p}.`;
    },
  },
];

export const runTool = {
  name: 'run',
  description: 'Run one shell command in the repo root, e.g. "pnpm --filter api test", "pnpm typecheck", "pnpm exec vitest run path/to/file.test.ts". Servers and watch mode are not allowed.',
  parameters: obj({ command: str('The command'), timeout_sec: { type: 'integer', description: 'Default 300, max 900' } }, ['command']),
  async run({ command, timeout_sec }, ctx) {
    let cmd = String(command || '').trim();
    const why = checkCommand(cmd);
    if (why) return `Refused: ${why}`;
    cmd = cmd.replace(/^npx\s+(?!--no\b)/, 'npx --no ');
    const r = await run(cmd, { cwd: ctx.repoDir, timeoutMs: Math.min(900, timeout_sec || 300) * 1000, logger: ctx.logger, label: `agent:${ctx.agentName || 'agent'}` });
    const out = r.out.length > 12000 ? `[...cut ${r.out.length - 12000} chars...]\n${r.out.slice(-12000)}` : r.out;
    return `exit code ${r.code}${r.timedOut ? ' (timed out)' : ''}\n${out}`;
  },
};

export const browserTool = {
  name: 'browser',
  description:
    'Drive a real Chromium browser against the running app and take a screenshot. Steps run in order in one page. ' +
    'Actions: goto{url}, click{text|label|role+name|selector|placeholder}, fill{label|placeholder|selector|role+name, value}, ' +
    'select{label|selector, value}, press{key}, expect_text{text}, expect_no_text{text}, wait{ms}. URLs may be relative to the web app.',
  parameters: obj(
    {
      name: str('Short name for this check, used for the screenshot file'),
      steps: { type: 'array', items: { type: 'object' }, description: 'e.g. [{"action":"goto","url":"/login"},{"action":"fill","label":"Email","value":"a@b.c"},{"action":"click","role":"button","name":"Sign in"},{"action":"expect_text","text":"Dashboard"}]' },
    },
    ['steps'],
  ),
  async run({ name = 'check', steps }, ctx) {
    if (!ctx.browser) return 'The browser is not available in this step.';
    return ctx.browser({ name, steps: Array.isArray(steps) ? steps : [] });
  },
};

export const decisionTool = {
  name: 'record_decision',
  description: 'Write down a judgement call you made on purpose (an unclear spec, a trade-off). These go into the decisions log the judges read.',
  parameters: obj({ topic: str('What was unclear'), decision: str('What you chose'), reason: str('Why') }, ['topic', 'decision', 'reason']),
  async run({ topic, decision, reason }, ctx) {
    ctx.logger?.decision({ topic, decision, reason, by: ctx.agentName || 'agent' });
    return 'Recorded.';
  },
};

export function finishTool(description, parameters, validate) {
  return {
    name: 'finish',
    description,
    parameters,
    async run(args) {
      const problem = validate ? validate(args) : null;
      if (problem) return `Not finished: ${problem}`;
      return { __finish: true, value: args };
    },
  };
}
