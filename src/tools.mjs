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
  /^(ls|cat|head|tail|wc|grep|rg|find|pwd|echo|sed\s+-n|jq|od|xxd|hexdump|sort|uniq|cut|tr|diff|file|stat|true)\b/,
  /^curl\s/,
  /^docker\s+compose\s+(ps|logs|exec)\b/,
];

const ALLOWED_HINT = 'Allowed: pnpm, npx, node, read-only git, ls/cat/grep/find/head/tail/sed -n/od, curl to localhost, docker compose ps/logs/exec.';

// Splits a command on unquoted && and | (quote-aware). Rejects ;, ||, &, redirects,
// backticks and $( ) outside single quotes. Returns { segments, ops } or { error }.
export function splitShell(cmd) {
  const c = String(cmd);
  const segments = [];
  const ops = [];
  let cur = '';
  let q = null;
  for (let i = 0; i < c.length; i++) {
    const ch = c[i];
    if (q) {
      if (ch === q) q = null;
      else if (q === '"' && (ch === '`' || (ch === '$' && c[i + 1] === '('))) return { error: 'No command substitution (backticks or $( )).' };
      cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') { q = ch; cur += ch; continue; }
    if (ch === '\\') { cur += ch + (c[i + 1] ?? ''); i++; continue; }
    if (ch === '&' && c[i + 1] === '&') { segments.push(cur.trim()); ops.push('&&'); cur = ''; i++; continue; }
    if (ch === '|' && c[i + 1] === '|') return { error: 'No || chains; run the commands one at a time.' };
    if (ch === '|') { segments.push(cur.trim()); ops.push('|'); cur = ''; continue; }
    if (ch === ';') return { error: 'No ; chains; use && or run the commands one at a time.' };
    if (ch === '&') return { error: 'No background jobs (&).' };
    if (ch === '<' || ch === '>') return { error: 'No redirects; output is captured for you, and files are written with the file tools.' };
    if (ch === '`' || (ch === '$' && c[i + 1] === '(')) return { error: 'No command substitution (backticks or $( )).' };
    cur += ch;
  }
  if (q) return { error: 'Unbalanced quotes.' };
  segments.push(cur.trim());
  if (segments.some((x) => !x)) return { error: 'Empty part in the command.' };
  return { segments, ops };
}

function checkSegment(seg) {
  if (/\b(sudo|rm\s+-rf?|chmod|chown|mkfs|kill)\b|\s-delete\b|\s-exec\b|\bsed\s+-i\b/.test(seg)) return 'That command is not allowed here. Edit files with the file tools.';
  if (/^git\b/.test(seg) && /\b(push|commit|reset|checkout|rebase|merge|stash|clean)\b/.test(seg)) return 'git commit/push and other history changes are done by the factory, not agents.';
  if (!ALLOWED.some((r) => r.test(seg))) return `Not allowed: "${seg.split(/\s+/)[0]}". ${ALLOWED_HINT}`;
  if (/^pnpm\s+(.*\s)?(run\s+)?(dev|start|serve|preview)(\s|$)/.test(seg) && !/\s(test|vitest)\b/.test(seg)) return 'Do not start servers; the factory runs the app for browser checks.';
  if (/\bvite(\s+dev)?\s*$/.test(seg)) return 'Do not start servers; the factory runs the app for browser checks.';
  if (/^pnpm\s+(publish|login|logout|dlx)\b/.test(seg) || /\bnpm\s+publish\b/.test(seg)) return 'That pnpm command is not allowed.';
  if (/--watch\b/.test(seg)) return 'Watch mode would never exit. Run once.';
  if (/^curl\s/.test(seg)) {
    const urls = seg.match(/https?:\/\/[^\s'"]+/g) || [];
    if (!urls.length || urls.some((u) => !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(u))) return 'curl may only call the local app (localhost).';
  }
  return null;
}

/**
 * Turns what a model typed into a safe command. Forgives common habits:
 * a leading "cd <dir> &&" (commands always run in the repo root, or in a folder
 * inside it), and "2>&1" / "2>/dev/null" (output is always captured).
 * Returns { cmd, cwd, notes } or { error }.
 */
export function prepareCommand(command, repoDir) {
  let c = String(command || '').trim();
  const notes = [];
  if (!c) return { error: 'Empty command.' };
  c = c.replace(/\s+2>&1(?=\s|$)/g, '').replace(/\s+(?:2|&)?>\s*\/dev\/null(?=\s|$)/g, '').trim();
  let cwd = repoDir;
  const cdMatch = c.match(/^cd\s+("[^"]*"|'[^']*'|[^\s&|;]+)\s*(?:&&\s*([\s\S]*))?$/);
  if (cdMatch) {
    const target = cdMatch[1].replace(/^["']|["']$/g, '');
    const abs = path.resolve(repoDir, target);
    if ((abs === repoDir || abs.startsWith(repoDir + path.sep)) && fs.existsSync(abs)) cwd = abs;
    else notes.push(`Ignored "cd ${target}": commands always run in the repository root.`);
    if (!cdMatch[2]) return { error: `cd on its own does nothing here. Commands run in the repository root; give paths relative to it.` };
    c = cdMatch[2].trim();
  }
  const split = splitShell(c);
  if (split.error) return { error: split.error };
  for (const seg of split.segments) {
    if (/^cd\b/.test(seg)) return { error: 'Use cd only at the start of a command.' };
    const why = checkSegment(seg);
    if (why) return { error: why };
  }
  c = split.segments
    .map((seg) => seg.replace(/^npx\s+(?!--no\b)/, 'npx --no '))
    .reduce((acc, seg, i) => (i === 0 ? seg : `${acc} ${split.ops[i - 1]} ${seg}`), '');
  return { cmd: c, cwd, notes };
}

// Kept for callers and tests: returns a reason string, or null when allowed.
export function checkCommand(cmd) {
  const r = prepareCommand(cmd, process.cwd());
  return r.error || null;
}

// Line numbers in `cat -n` style (number, then a tab), which models know not to copy into edits.
function numbered(text, start = 1) {
  return text
    .split('\n')
    .map((l, i) => `${String(i + start).padStart(6)}\t${l}`)
    .join('\n');
}

const indentOf = (l) => l.match(/^[ \t]*/)[0];
const LINE_NO = /^\s*\d+(\t|\s{2,}|\s?[|:]\s?)/;

// Models often copy read_file's line numbers or shift the indentation of what they copy.
// Exact match first; then the same lines ignoring indentation, re-indenting new_text to fit.
export function applyEdit(text, oldText, newText) {
  const count = text.split(oldText).length - 1;
  if (count === 1) return { text: text.replace(oldText, () => newText) };
  if (count > 1) return { error: `old_text appears ${count} times. Include one more line around it so it is unique.` };
  let oldLines = oldText.replace(/\r/g, '').split('\n');
  let newLines = newText.replace(/\r/g, '').split('\n');
  const numberedAll = (ls) => ls.filter((l) => l.trim()).length > 0 && ls.filter((l) => l.trim()).every((l) => LINE_NO.test(l));
  let note = '';
  if (numberedAll(oldLines)) {
    oldLines = oldLines.map((l) => l.replace(LINE_NO, ''));
    if (numberedAll(newLines)) newLines = newLines.map((l) => l.replace(LINE_NO, ''));
    note = 'line numbers removed';
  }
  while (oldLines.length && !oldLines[0].trim()) oldLines.shift();
  while (oldLines.length && !oldLines.at(-1).trim()) oldLines.pop();
  if (!oldLines.length) return { error: 'old_text is empty.' };
  const fileLines = text.split('\n');
  const want = oldLines.map((l) => l.trim());
  const hits = [];
  for (let i = 0; i + want.length <= fileLines.length; i++) {
    let ok = true;
    for (let j = 0; j < want.length && ok; j++) ok = fileLines[i + j].trim() === want[j];
    if (ok) hits.push(i);
  }
  if (hits.length > 1) return { error: `old_text matches ${hits.length} places (ignoring indentation). Include one more line around it so it is unique.` };
  if (!hits.length) {
    const first = fileLines.findIndex((l) => l.trim() === want[0]);
    const hint = first >= 0
      ? ` Its first line is at line ${first + 1}, but the lines after it differ: read lines ${first + 1}-${first + want.length + 2} again and copy them exactly.`
      : ' Read the file again; it may have changed.';
    return { error: `old_text was not found.${hint} Keep old_text short: just the lines you change. Do not rewrite the whole file.` };
  }
  const at = hits[0];
  const fileIndent = indentOf(fileLines[at]);
  const oldIndent = indentOf(oldLines[0]);
  const reindent = (l) => {
    if (!l.trim()) return l;
    if (oldIndent.length > fileIndent.length && oldIndent.startsWith(fileIndent)) {
      const extra = oldIndent.slice(fileIndent.length);
      return l.startsWith(extra) ? l.slice(extra.length) : l;
    }
    if (fileIndent.length > oldIndent.length && fileIndent.startsWith(oldIndent)) return fileIndent.slice(oldIndent.length) + l;
    return l;
  };
  const replacement = oldIndent === fileIndent ? newLines : newLines.map(reindent);
  fileLines.splice(at, want.length, ...replacement);
  return { text: fileLines.join('\n'), note: [note, oldIndent === fileIndent ? '' : 'matched ignoring indentation'].filter(Boolean).join(', ') };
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
    description: 'Create a NEW file with the full content given. To change an existing file use edit_file: rewriting a whole file is slow.',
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
    description: 'Change part of a file: replace old_text (existing lines, copied without the line numbers read_file shows) with new_text. Keep old_text SHORT: only the lines you change, plus one line around them if needed to make it unique. Prefer several small edits over one big one; never rewrite a whole existing file.',
    parameters: obj({ path: str('Path relative to the repo root'), old_text: str('The existing lines to replace (no line numbers)'), new_text: str('Replacement text') }, ['path', 'old_text', 'new_text']),
    async run({ path: p, old_text, new_text }, ctx) {
      const abs = resolveInRepo(ctx.repoDir, p);
      const why = writeBlockReason(ctx, path.relative(ctx.repoDir, abs));
      if (why) return `Refused: ${why}`;
      if (!fs.existsSync(abs)) return `No such file: ${p}. Use write_file to create it.`;
      const r = applyEdit(fs.readFileSync(abs, 'utf8'), String(old_text ?? ''), String(new_text ?? ''));
      if (r.error) return r.error;
      fs.writeFileSync(abs, r.text);
      ctx.changed?.add(path.relative(ctx.repoDir, abs));
      return `Edited ${p}${r.note ? ` (${r.note})` : ''}.`;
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
  description: 'Run a shell command in the repository root (you are already there; no cd needed). Examples: "pnpm --filter api test", "pnpm --filter web exec vitest run src/Notes.test.tsx", "pnpm typecheck", "git diff --stat". && and a | pipe are fine. Servers, watch mode, redirects and git commit/push are not allowed.',
  parameters: obj({ command: str('The command'), timeout_sec: { type: 'integer', description: 'Default 300, max 900' } }, ['command']),
  async run({ command, timeout_sec }, ctx) {
    const prepared = prepareCommand(command, ctx.repoDir);
    if (prepared.error) return `Refused: ${prepared.error}`;
    const r = await run(prepared.cmd, { cwd: prepared.cwd, timeoutMs: Math.min(900, timeout_sec || 300) * 1000, logger: ctx.logger, label: `agent:${ctx.agentName || 'agent'}` });
    const out = r.out.length > 12000 ? `[...cut ${r.out.length - 12000} chars...]\n${r.out.slice(-12000)}` : r.out;
    const note = prepared.notes.length ? `(${prepared.notes.join(' ')})\n` : '';
    return `${note}exit code ${r.code}${r.timedOut ? ' (timed out)' : ''}\n${out}`;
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

export const messageTool = {
  name: 'message_team',
  description: 'Send a short message to your teammates (all, or one role). Use it to tell others about a shared change (an API shape, an exported name, a schema), to hand over, or to ask something. Their replies reach you automatically.',
  parameters: obj({ to: { type: 'string', enum: ['all', 'analyst', 'tech-lead', 'engineer', 'fixer', 'qa', 'reviewer', 'writer', 'release'], description: 'Who it is for' }, text: str('The message, one or two sentences') }, ['to', 'text']),
  async run({ to = 'all', text }, ctx) {
    if (!ctx.postChat) return 'Team chat is not available in this step.';
    if (!String(text || '').trim()) return 'Write a message.';
    ctx.postChat(to, text);
    return 'Sent.';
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
