// OpenAI-compatible chat client. Any provider that speaks /chat/completions works:
// a local Ollama / vLLM / LM Studio server, a free hosted tier, or a shared event model.
// Switching models is one env var.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A reply that is one short piece repeated over and over ("ferferferfer…") is a broken
// model server, not an answer. Seen on shared event GPUs during an outage.
export function isDegenerate(message) {
  if (message?.tool_calls?.length) return false;
  const text = String(message?.content || '').trim();
  if (text.length < 16) return false;
  return /^(.{1,12}?)\1{5,}.{0,12}$/s.test(text);
}

// Providers that charge money (they report usage.cost); the free event GPUs do not count.
export const isPaidUrl = (url) => /openrouter\.ai/i.test(String(url || ''));

export class UsageTracker {
  constructor(saved) {
    this.calls = saved?.llm_calls || 0;
    this.paidUsd = 0; // dollars spent on paid providers; saved apart from the usage report
    this.byModel = new Map((saved?.by_model || []).map((e) => [e.model, { ...e }]));
  }

  add(model, u = {}, { paid = false } = {}) {
    this.calls += 1;
    if (paid) this.paidUsd += Number(u?.cost) || 0;
    const e = this.byModel.get(model) || { model, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0 };
    const cached = u.prompt_tokens_details?.cached_tokens || u.cache_read_input_tokens || 0;
    // prompt_tokens includes cached tokens on OpenAI-style APIs; report them apart.
    e.input_tokens += Math.max(0, (u.prompt_tokens ?? u.input_tokens ?? 0) - cached);
    e.output_tokens += u.completion_tokens ?? u.output_tokens ?? 0;
    e.cache_read_tokens += cached;
    this.byModel.set(model, e);
  }

  toReport() {
    return { llm_calls: this.calls, by_model: [...this.byModel.values()].map((e) => ({ ...e })) };
  }

  totalTokens() {
    let n = 0;
    for (const e of this.byModel.values()) n += e.input_tokens + e.output_tokens + e.cache_read_tokens;
    return n;
  }
}

export class LLM {
  // fallback: another LLM used when this one keeps failing (errors, timeouts, broken replies).
  // budgetUsd: for a paid provider, stop using it once this much has been spent.
  constructor({ baseUrl, apiKey, model, temperature = 0.2, maxOutputTokens = 8192, timeoutMs = 300000, minIntervalMs = 0, usage, logger, fetchImpl = globalThis.fetch, fallback = null, budgetUsd = 0, switchAfter = 2, coolDownMs = 300000, wait = sleep }) {
    Object.assign(this, { baseUrl, apiKey, model, temperature, maxOutputTokens, timeoutMs, minIntervalMs, usage, logger, fetchImpl, fallback, budgetUsd, switchAfter, coolDownMs });
    this.paid = isPaidUrl(baseUrl);
    this.wait = wait;
    this.preferFallbackUntil = 0;
    this.noTools = false;
    this.lastCallAt = 0;
    this.logged = new Map();
  }

  // Is this model answering right now? One tiny request, no retries. Used before a run starts.
  async healthy(timeoutMs = 20000) {
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}) },
        body: JSON.stringify({ model: this.model, messages: [{ role: 'user', content: 'Reply with the word ok.' }], max_tokens: 8 }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { ok: res.ok, status: res.status };
    } catch (err) { return { ok: false, status: 0, error: err.message }; }
  }

  // If this model is down at the start, begin on the backup at once instead of retrying a dead server first.
  async chooseAtStart() {
    const fb = this.fallback && this.fallback !== this && this.fallback.usable() ? this.fallback : null;
    if (!fb) return null;
    const h = await this.healthy();
    if (h.ok) return null;
    this.preferFallbackUntil = Date.now() + this.coolDownMs;
    return `${this.model} is not answering (${h.status || h.error}); starting on the backup ${fb.model}. It will try ${this.model} again in ${Math.round(this.coolDownMs / 60000)} min.`;
  }

  async pace() {
    const wait = this.lastCallAt + this.minIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.lastCallAt = Date.now();
  }

  overBudget() {
    return this.paid && this.budgetUsd > 0 && (this.usage?.paidUsd || 0) >= this.budgetUsd;
  }

  usable() {
    return !this.overBudget();
  }

  // Uses this model; when it keeps failing, or a paid one is out of budget, uses the fallback.
  async chat(opts) {
    const fb = this.fallback && this.fallback !== this && this.fallback.usable() ? this.fallback : null;
    if (this.overBudget()) {
      if (fb) return fb.own(opts, 8);
      throw new Error(`The ${this.model} budget of $${this.budgetUsd} is used up.`);
    }
    if (fb && Date.now() < this.preferFallbackUntil) {
      try { return await fb.own(opts, 2); } catch (err) { this.logger?.warn(`Fallback ${fb.model} failed too (${err.message}); back to ${this.model}.`); }
    }
    if (!fb) return this.own(opts, 8);
    try {
      return await this.own(opts, this.switchAfter);
    } catch (err) {
      if (!err.retryable) throw err;
      this.preferFallbackUntil = Date.now() + this.coolDownMs;
      this.logger?.warn(`${this.model} is failing (${err.message}). Using ${fb.model} for ${Math.round(this.coolDownMs / 60000)} min.`);
      return fb.own(opts, 8);
    }
  }

  async own({ messages, tools, logKey = 'llm' }, attempts = 8) {
    const body = {
      model: this.model,
      messages,
      temperature: this.temperature,
      max_tokens: this.maxOutputTokens,
    };
    if (tools?.length) {
      body.tools = tools;
      body.tool_choice = 'auto';
    }
    let lastErr;
    let broken = null;
    for (let attempt = 0; attempt < attempts; attempt++) {
      await this.pace();
      let res;
      try {
        res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        lastErr = err;
        this.logger?.warn(`LLM network error (attempt ${attempt + 1}): ${err.message}`);
        await this.wait(Math.min(60000, 2000 * 2 ** attempt));
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        const ra = Number(res.headers.get('retry-after'));
        const wait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.min(90000, 3000 * 2 ** attempt);
        lastErr = new Error(`LLM ${res.status}`);
        this.logger?.warn(`LLM ${res.status}, retrying in ${Math.round(wait / 1000)}s`);
        await this.wait(wait);
        continue;
      }
      const text = await res.text();
      if (!res.ok) throw new Error(`LLM ${res.status}: ${text.slice(0, 600)}`);
      let data;
      try { data = JSON.parse(text); } catch { throw new Error(`LLM returned non-JSON: ${text.slice(0, 300)}`); }
      const message = data.choices?.[0]?.message;
      if (!message) throw new Error(`LLM returned no choices: ${text.slice(0, 300)}`);
      this.usage?.add(this.model, data.usage, { paid: this.paid });
      if (isDegenerate(message)) {
        broken = message;
        lastErr = new Error('broken reply (the same few letters repeated)');
        this.logger?.warn(`LLM ${this.model} sent a broken reply (attempt ${attempt + 1}); retrying.`);
        await this.wait(Math.min(30000, 2000 * 2 ** attempt));
        continue;
      }
      const already = this.logged.get(logKey) || 0;
      this.logger?.prompt(logKey, {
        model: this.model,
        request: messages.slice(already),
        response: message,
        usage: data.usage,
      });
      this.logged.set(logKey, messages.length + 1);
      // Usage of this one reply, so each agent can count its own tokens even when agents run in parallel.
      Object.defineProperty(message, '__usage', { value: data.usage || null, enumerable: false });
      return message;
    }
    const err = new Error(`LLM ${this.model} unavailable after retries: ${lastErr?.message || 'unknown'}`);
    err.retryable = true;
    if (broken && attempts >= 8) return broken; // nothing better: let the agent's own loop deal with it
    throw err;
  }
}
