// Async process helpers. Everything is async so the heartbeat timer keeps firing.
import { spawn } from 'node:child_process';
import fs from 'node:fs';

export function stripAnsi(s) {
  // eslint-disable-next-line no-control-regex
  return String(s ?? '').replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');
}

function killTree(child, signal = 'SIGTERM') {
  if (!child?.pid) return;
  try { process.kill(-child.pid, signal); } catch {
    try { child.kill(signal); } catch {}
  }
}

/**
 * Run a command. `cmd` is a string (run with /bin/sh -c) or an argv array (no shell).
 * Resolves { code, out, timedOut, ms }; never rejects.
 */
export function run(cmd, { cwd, env, timeoutMs = 600000, logger, label = 'cmd', display } = {}) {
  const started = Date.now();
  return new Promise((resolve) => {
    let out = '';
    let done = false;
    let timedOut = false;
    const finish = (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const ms = Date.now() - started;
      const result = { code: timedOut ? 124 : code ?? 1, out: stripAnsi(out), timedOut, ms };
      logger?.command(label, display || (Array.isArray(cmd) ? cmd.join(' ') : cmd), result.code, result.out, ms);
      resolve(result);
    };
    let child;
    try {
      const opts = { cwd, env: { ...process.env, CI: '1', FORCE_COLOR: '0', ...env }, detached: true };
      child = Array.isArray(cmd) ? spawn(cmd[0], cmd.slice(1), opts) : spawn('/bin/sh', ['-c', cmd], opts);
    } catch (err) {
      out = String(err?.message || err);
      return finish(127);
    }
    const onData = (d) => {
      out += d;
      if (out.length > 4_000_000) out = out.slice(-2_000_000);
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.stdin?.end();
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      setTimeout(() => killTree(child, 'SIGKILL'), 5000).unref();
    }, timeoutMs);
    child.on('error', (err) => {
      out += `\n${err.message}`;
      finish(127);
    });
    child.on('close', (code) => finish(code));
  });
}

export function startBackground(cmd, { cwd, env, logFile }) {
  const fd = fs.openSync(logFile, 'a');
  const child = spawn('/bin/sh', ['-c', cmd], {
    cwd,
    env: { ...process.env, FORCE_COLOR: '0', BROWSER: 'none', ...env },
    detached: true,
    stdio: ['ignore', fd, fd],
  });
  child.unref();
  return {
    child,
    stop() {
      killTree(child);
      setTimeout(() => killTree(child, 'SIGKILL'), 5000).unref();
      try { fs.closeSync(fd); } catch {}
    },
  };
}

export async function waitForHttp(url, timeoutMs = 120000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (res.status < 500) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

export function tail(text, n = 6000) {
  const s = String(text ?? '');
  return s.length > n ? `[...${s.length - n} chars cut...]\n${s.slice(-n)}` : s;
}
