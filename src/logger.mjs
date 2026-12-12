// The trail: everything the factory does goes into factory-logs/ inside the target repo.
//   run.log          human-readable timeline
//   events.jsonl     structured events (tool calls, checks, stages)
//   commands.log     every shell command and the tail of its output
//   prompts/*.jsonl  every LLM request (new messages only) and response, per agent
//   decisions.md     every judgement call, who made it and why
//   questions.md     every question asked of a person, and the answer
//   specs/           the spec and plan for each job
//   screenshots/     browser evidence
import fs from 'node:fs';
import path from 'node:path';

const TOKEN_PATTERNS = [
  /\b(?:ghp|gho|ghs|ghu|ghr|github_pat)_[A-Za-z0-9_]{20,}/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\bft_[A-Za-z0-9_-]{8,}/g,
  /\bllm_[A-Za-z0-9]{16,}/g,
  /\bgsk_[A-Za-z0-9]{20,}/g,
  /\bhf_[A-Za-z0-9]{20,}/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g,
];

export class Logger {
  constructor({ echo = true } = {}) {
    this.echo = echo;
    this.dir = null;
    this.buffer = [];
    this.secrets = [];
    this.stuckPoints = [];
  }

  addSecret(value) {
    if (value && String(value).length >= 6 && !this.secrets.includes(String(value))) this.secrets.push(String(value));
  }

  redact(text) {
    let t = String(text ?? '');
    for (const s of this.secrets) t = t.split(s).join('[REDACTED]');
    for (const re of TOKEN_PATTERNS) t = t.replace(re, '[REDACTED]');
    t = t.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[REDACTED]');
    t = t.replace(/(AUTHORIZATION:\s*basic\s+)[A-Za-z0-9+/=]{8,}/gi, '$1[REDACTED]');
    t = t.replace(/(_authToken=)\S+/g, '$1[REDACTED]');
    t = t.replace(/(https?:\/\/)[^\s/:@]+:[^\s/@]+@/g, '$1[REDACTED]@');
    return t;
  }

  attach(dir) {
    this.dir = dir;
    for (const sub of ['', 'prompts', 'screenshots', 'specs']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
    const pending = this.buffer;
    this.buffer = [];
    for (const [file, text] of pending) this.append(file, text);
  }

  append(file, text) {
    if (!this.dir) {
      this.buffer.push([file, text]);
      return;
    }
    const full = path.join(this.dir, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.appendFileSync(full, this.redact(text));
  }

  writeFile(file, text) {
    if (!this.dir) return this.append(file, text);
    const full = path.join(this.dir, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, this.redact(text));
  }

  line(level, msg) {
    const text = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${msg}`;
    if (this.echo) {
      const out = this.redact(text);
      if (level === 'error' || level === 'warn') console.error(out);
      else console.log(out);
    }
    this.append('run.log', `${text}\n`);
  }

  info(msg) { this.line('info', msg); }
  warn(msg) { this.line('warn', msg); }
  error(msg) { this.line('error', msg); }

  event(kind, data = {}) {
    this.append('events.jsonl', `${JSON.stringify({ t: new Date().toISOString(), kind, ...data })}\n`);
  }

  command(label, cmd, code, output, ms) {
    const tail = String(output || '').slice(-4000);
    this.append('commands.log', `\n### ${new Date().toISOString()} [${label}] exit=${code} ${ms}ms\n$ ${cmd}\n${tail}\n`);
  }

  prompt(agent, record) {
    const safe = String(agent).replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 60);
    this.append(`prompts/${safe}.jsonl`, `${JSON.stringify({ t: new Date().toISOString(), ...record })}\n`);
  }

  decision({ topic, decision, reason, by = 'factory' }) {
    this.append('decisions.md', `\n- **${oneLine(topic)}** → ${oneLine(decision)}\n  - Why: ${oneLine(reason)} _(by ${by}, ${new Date().toISOString()})_\n`);
    this.event('decision', { topic, decision, reason, by });
  }

  question({ id, question, options, def, answer, by }) {
    this.append(
      'questions.md',
      `\n### ${id}\n- Question: ${oneLine(question)}\n- Options: ${(options || []).join(' | ') || '(free text)'}\n- Default: ${oneLine(def)}\n- Answer: ${oneLine(answer)} _(by ${by}, ${new Date().toISOString()})_\n`,
    );
  }

  stuck(where, what, action) {
    const entry = { where, what: oneLine(what).slice(0, 400), action: oneLine(action), at: new Date().toISOString() };
    this.stuckPoints.push(entry);
    this.event('stuck', entry);
    this.warn(`STUCK at ${where}: ${entry.what} -> ${entry.action}`);
  }

  read(file) {
    if (!this.dir) return '';
    try { return fs.readFileSync(path.join(this.dir, file), 'utf8'); } catch { return ''; }
  }
}

function oneLine(v) {
  return String(v ?? '').replace(/\s+/g, ' ').trim();
}
