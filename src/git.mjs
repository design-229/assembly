// Git and GitHub. The factory commits with its own name; only the orchestrator commits.
import fs from 'node:fs';
import { run } from './shell.mjs';

export function parseRepoSlug(url) {
  const m = String(url || '').match(/github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/);
  return m ? `${m[1]}/${m[2]}` : null;
}

export class Git {
  constructor({ repoDir, token, logger, identity }) {
    Object.assign(this, { repoDir, token, logger, identity });
    this.auth = [];
    if (token) {
      const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
      logger?.addSecret(token);
      logger?.addSecret(basic);
      this.auth = ['-c', `http.https://github.com/.extraheader=AUTHORIZATION: basic ${basic}`];
    }
  }

  git(args, { timeoutMs = 300000, label = 'git', cwd = this.repoDir, auth = false } = {}) {
    const argv = ['git', ...(auth ? this.auth : []), ...args];
    return run(argv, { cwd, timeoutMs, logger: this.logger, label, display: `git ${args.join(' ')}`, env: { GIT_TERMINAL_PROMPT: '0' } });
  }

  async must(args, opts) {
    const r = await this.git(args, opts);
    if (r.code !== 0) throw new Error(`git ${args[0]} failed: ${r.out.slice(-800)}`);
    return r.out.trim();
  }

  async cloneOrUpdate(url, branch) {
    if (fs.existsSync(`${this.repoDir}/.git`)) {
      await this.git(['fetch', 'origin'], { auth: true });
      this.logger?.info('Repository already cloned; keeping local work and fetching origin.');
    } else {
      fs.mkdirSync(this.repoDir, { recursive: true });
      await this.must(['clone', url, this.repoDir], { cwd: undefined, auth: true, timeoutMs: 600000 });
    }
    await this.must(['config', 'user.name', this.identity.name]);
    await this.must(['config', 'user.email', this.identity.email]);
    await this.must(['config', 'commit.gpgsign', 'false']);
    const current = (await this.git(['rev-parse', '--abbrev-ref', 'HEAD'])).out.trim();
    if (current !== branch) {
      const r = await this.git(['checkout', branch]);
      if (r.code !== 0) await this.must(['checkout', '-B', branch, `origin/${branch}`]);
    }
  }

  async head() {
    return (await this.git(['rev-parse', 'HEAD'])).out.trim();
  }

  async diff(fromSha, maxChars = 60000) {
    await this.git(['add', '-A', '--intent-to-add']);
    const stat = (await this.git(['diff', '--stat', fromSha])).out;
    const full = (await this.git(['diff', fromSha, '--', '.', ':(exclude)factory-logs', ':(exclude)pnpm-lock.yaml'])).out;
    return { stat, diff: full.length > maxChars ? `${full.slice(0, maxChars)}\n[diff cut at ${maxChars} chars; read files for the rest]` : full };
  }

  async commitAndPush(message, branch) {
    await this.must(['add', '-A']);
    const staged = await this.git(['diff', '--cached', '--quiet']);
    if (staged.code === 0) {
      this.logger?.info('Nothing new to commit.');
    } else {
      await this.must(['commit', '-m', message]);
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const pull = await this.git(['pull', '--rebase', '--autostash', 'origin', branch], { auth: true });
      if (pull.code !== 0) {
        await this.git(['rebase', '--abort']);
        this.logger?.warn('pull --rebase failed; pushing on top of local history.');
      }
      const push = await this.git(['push', 'origin', `HEAD:${branch}`], { auth: true, timeoutMs: 180000 });
      if (push.code === 0) return this.head();
      this.logger?.warn(`push failed (attempt ${attempt + 1}): ${push.out.slice(-300)}`);
      await new Promise((r) => setTimeout(r, 5000 * (attempt + 1)));
    }
    throw new Error('git push failed three times');
  }
}

export class GitHub {
  constructor({ slug, token, logger }) {
    Object.assign(this, { slug, token, logger });
  }

  async api(pathname, { method = 'GET', body } = {}) {
    if (this.token) {
      const res = await fetch(`https://api.github.com${pathname}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'assembly-factory',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error(`GitHub ${res.status} on ${pathname}`);
      return res.json();
    }
    const args = ['gh', 'api', pathname, '-X', method];
    if (body) for (const [k, v] of Object.entries(body)) args.push('-f', `${k}=${v}`);
    const r = await run(args, { timeoutMs: 30000 });
    if (r.code !== 0) throw new Error(`gh api failed: ${r.out.slice(-300)}`);
    return JSON.parse(r.out);
  }

  async openIssues() {
    if (!this.slug) return [];
    const items = await this.api(`/repos/${this.slug}/issues?state=open&per_page=100&sort=created&direction=asc`);
    return items
      .filter((i) => !i.pull_request)
      .map((i) => ({ number: i.number, title: i.title, body: i.body || '', labels: (i.labels || []).map((l) => l.name), createdAt: i.created_at }));
  }

  async issue(number) {
    const i = await this.api(`/repos/${this.slug}/issues/${number}`);
    return { number: i.number, title: i.title, body: i.body || '', labels: (i.labels || []).map((l) => l.name) };
  }

  async comment(number, body) {
    try {
      await this.api(`/repos/${this.slug}/issues/${number}/comments`, { method: 'POST', body: { body } });
    } catch (err) {
      this.logger?.warn(`Could not comment on issue #${number}: ${err.message}`);
    }
  }
}
