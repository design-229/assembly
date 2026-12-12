// Live status reporting to the event's big screen.
// Contract: POST JSON to /v1/events with a Bearer token, 30 messages a minute,
// heartbeat every 60 s, `done` at the end. A failed report must never crash the factory.

export const STATUSES = new Set(['working', 'blocked', 'waiting_on_human', 'done']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function validateStages(stages) {
  const problems = [];
  if (!Array.isArray(stages) || stages.length < 1 || stages.length > 20) problems.push('stages must have 1 to 20 names');
  const seen = new Set();
  for (const s of stages || []) {
    if (typeof s !== 'string' || !s.trim()) problems.push('stage names must be non-empty strings');
    else if (s.length > 30) problems.push(`stage "${s}" is longer than 30 characters`);
    const k = String(s).toLowerCase();
    if (seen.has(k)) problems.push(`stage "${s}" is repeated`);
    seen.add(k);
  }
  return problems;
}

export class Reporter {
  constructor({
    url = '',
    token = '',
    intervalMs = 60000,
    fetchImpl = globalThis.fetch,
    clock = Date.now,
    log = () => {},
    maxPerMinute = 25, // stay under the 30/min limit
    timeoutMs = 5000,
  } = {}) {
    Object.assign(this, { url, token, intervalMs, fetchImpl, clock, log, maxPerMinute, timeoutMs });
    this.stages = null;
    this.state = { stage: undefined, status: 'working', human_interventions: 0, agents_active: 0 };
    this.sent = [];
    this.usageProvider = null;
    this.timer = null;
    this.lastResult = null;
  }

  get enabled() {
    return Boolean(this.url && this.token);
  }

  update(fields = {}) {
    for (const [k, v] of Object.entries(fields)) if (v !== undefined) this.state[k] = v;
  }

  setUsageProvider(fn) {
    this.usageProvider = fn;
  }

  body(type, extra = {}) {
    const body = { type, ...this.state, ...extra };
    for (const k of Object.keys(body)) if (body[k] === undefined || body[k] === null) delete body[k];
    if (this.usageProvider) {
      try {
        const usage = this.usageProvider();
        if (usage && usage.llm_calls) body.usage = usage;
      } catch {}
    }
    if (body.now) body.now = String(body.now).replace(/\s+/g, ' ').slice(0, 200);
    if (body.message) body.message = String(body.message).replace(/\s+/g, ' ').slice(0, 300);
    if (body.links) {
      const entries = Object.entries(body.links).filter(([, v]) => typeof v === 'string' && /^https?:\/\//.test(v));
      if (entries.length) body.links = Object.fromEntries(entries.slice(0, 5));
      else delete body.links;
    }
    if (type === 'done') body.status = 'done';
    if (body.stage && this.stages && !this.stages.some((s) => s.toLowerCase() === String(body.stage).toLowerCase())) {
      delete body.stage; // never send a stage the server would reject
    }
    let json = JSON.stringify(body);
    if (json.length > 32000 && body.usage) {
      body.usage = { llm_calls: body.usage.llm_calls, by_model: (body.usage.by_model || []).slice(0, 10) };
      json = JSON.stringify(body);
    }
    return body;
  }

  allow(now) {
    this.sent = this.sent.filter((t) => now - t < 60000);
    return this.sent.length < this.maxPerMinute;
  }

  async send(type, extra = {}, { critical = false } = {}) {
    if (!this.enabled) return { skipped: 'not configured' };
    try {
      let now = this.clock();
      if (!this.allow(now)) {
        if (!critical) return { skipped: 'rate limit' };
        await sleep(Math.max(0, 60000 - (now - this.sent[0])) + 100);
        now = this.clock();
      }
      this.sent.push(now);
      const body = this.body(type, extra);
      const res = await this.fetchImpl(this.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      let data = null;
      try { data = await res.json(); } catch {}
      if (res.status >= 400) this.log('warn', `report ${type} got ${res.status}: ${JSON.stringify(data?.problems ?? data ?? '')}`);
      this.lastResult = { status: res.status, data, type };
      return this.lastResult;
    } catch (err) {
      this.log('warn', `report ${type} failed: ${err?.message || err}`);
      return { error: String(err?.message || err) };
    }
  }

  async pipeline(stages, stage) {
    const problems = validateStages(stages);
    if (problems.length) {
      this.log('warn', `pipeline not sent: ${problems.join('; ')}`);
      return { error: problems.join('; ') };
    }
    this.stages = [...stages];
    this.state.stage = stage || stages[0];
    return this.send('pipeline', { stages: this.stages }, { critical: true });
  }

  async stage(stage, now) {
    if (this.stages && !this.stages.some((s) => s.toLowerCase() === String(stage).toLowerCase())) {
      this.log('warn', `unknown stage ${stage}`);
      return null;
    }
    const changed = String(stage).toLowerCase() !== String(this.state.stage || '').toLowerCase();
    this.update({ stage, now });
    return changed ? this.send('stage_change') : null;
  }

  async status(status, now) {
    if (!STATUSES.has(status)) return null;
    const changed = status !== this.state.status;
    this.update({ status, now });
    return changed ? this.send('heartbeat') : null;
  }

  setNow(now) {
    this.update({ now });
  }

  heartbeat() {
    return this.send('heartbeat');
  }

  intervention(message) {
    this.state.human_interventions = (this.state.human_interventions || 0) + 1;
    return this.send('human_intervention', { message });
  }

  artifact(message, links) {
    return this.send('artifact', { message, links });
  }

  // Compulsory. Retry until the server accepts it.
  async done(message, links) {
    this.state.status = 'done';
    let last = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      last = await this.send('done', { message, links: links ? { ...this.state.links, ...links } : undefined }, { critical: true });
      if (last?.status && last.status < 300) return last;
      if (!this.enabled) return last;
      await sleep(Math.min(30000, 2000 * 2 ** attempt));
    }
    return last;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.heartbeat().catch(() => {});
    }, this.intervalMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
