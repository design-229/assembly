// Scans this repository for words that must never appear in it (ASSEMBLY_PRIVATE_WORDS):
// tracked and new files, file names, commit messages, author and committer names and emails.
import fs from 'node:fs';
import path from 'node:path';
import { run } from './shell.mjs';

export async function scanForWords(root, words) {
  if (!words.length) return [];
  const res = words.map((w) => new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
  const hits = [];
  const test = (text, where) => {
    for (const re of res) if (re.test(text)) hits.push(where);
  };
  test(path.basename(root), 'folder name');
  const files = await run(['git', 'ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, timeoutMs: 30000 });
  for (const f of files.out.split('\n').filter(Boolean)) {
    test(f, `file name ${f}`);
    let text = '';
    try { text = fs.readFileSync(path.join(root, f), 'utf8'); } catch { continue; }
    text.split('\n').forEach((line, i) => test(line, `${f}:${i + 1}`));
  }
  const log = await run(['git', 'log', '--all', '--format=%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B%x01'], { cwd: root, timeoutMs: 30000 });
  if (log.code === 0) {
    for (const entry of log.out.split('\x01').filter((e) => e.trim())) {
      const [sha, ...rest] = entry.trim().split('\x00');
      test(rest.join(' '), `commit ${sha.slice(0, 7)}`);
    }
  }
  const cfg = await run(['git', 'config', '--get-regexp', '^user\\.'], { cwd: root, timeoutMs: 10000 });
  test(cfg.out, 'git config user.name/email for new commits');
  return [...new Set(hits)];
}
