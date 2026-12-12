// OpenAI-compatible chat client. Any provider that speaks /chat/completions works:
// a local Ollama / vLLM / LM Studio server, a free hosted tier, or a shared event model.
// Switching models is one env var.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class UsageTracker {
  constructor(saved) {
    this.calls = saved?.llm_calls || 0;
    this.byModel = new Map((saved?.by_model || []).map((e) => [e.model, { ...e }]));
  }

  add(model, u = {}) {
    this.calls += 1;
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
  constructor({ baseUrl, apiKey, model, temperature = 0.2, maxOutputTokens = 8192, timeoutMs = 300000, minIntervalMs = 0, usage, logger, fetchImpl = globalThis.fetch }) {
    Object.assign(this, { baseUrl, apiKey, model, temperature, maxOutputTokens, timeoutMs, minIntervalMs, usage, logger, fetchImpl });
    this.noTools = false;
    this.lastCallAt = 0;
    this.logged = new Map();
  }

  async pace() {
    const wait = this.lastCallAt + this.minIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.lastCallAt = Date.now();
  }

  async chat({ messages, tools, logKey = 'llm' }) {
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
    for (let attempt = 0; attempt < 8; attempt++) {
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
        await sleep(Math.min(60000, 2000 * 2 ** attempt));
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        const ra = Number(res.headers.get('retry-after'));
        const wait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.min(90000, 3000 * 2 ** attempt);
        lastErr = new Error(`LLM ${res.status}`);
        this.logger?.warn(`LLM ${res.status}, retrying in ${Math.round(wait / 1000)}s`);
        await sleep(wait);
        continue;
      }
      const text = await res.text();
      if (!res.ok) throw new Error(`LLM ${res.status}: ${text.slice(0, 600)}`);
      let data;
      try { data = JSON.parse(text); } catch { throw new Error(`LLM returned non-JSON: ${text.slice(0, 300)}`); }
      const message = data.choices?.[0]?.message;
      if (!message) throw new Error(`LLM returned no choices: ${text.slice(0, 300)}`);
      this.usage?.add(this.model, data.usage);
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
    throw new Error(`LLM unavailable after retries: ${lastErr?.message || 'unknown'}`);
  }
}
