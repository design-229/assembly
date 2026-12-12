// A small tool-using agent loop. Works with native tool calling, and falls back to a
// plain-text JSON protocol for open models served without tool support.

export function parseToolArgs(raw) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try { return JSON.parse(raw); } catch {}
  const trimmed = raw.trim().replace(/^```(?:json)?/, '').replace(/```$/, '');
  try { return JSON.parse(trimmed); } catch { return null; }
}

// Finds {"tool": "...", "args": {...}} in a text reply.
export function parseTextToolCall(content) {
  if (!content || typeof content !== 'string') return null;
  const candidates = [];
  for (const m of content.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)) candidates.push(m[1]);
  const first = content.indexOf('{');
  const last = content.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push(content.slice(first, last + 1));
  for (const c of candidates) {
    try {
      const obj = JSON.parse(c);
      if (obj && typeof obj.tool === 'string') return { tool: obj.tool, args: obj.args ?? obj.arguments ?? {} };
    } catch {}
  }
  return null;
}

function textProtocol(tools) {
  const list = tools
    .map((t) => `- ${t.name}: ${t.description}\n  args schema: ${JSON.stringify(t.parameters)}`)
    .join('\n');
  return `\n\n## How to use tools\nReply with exactly one JSON object and nothing else:\n{"tool": "<name>", "args": { ... }}\nAvailable tools:\n${list}`;
}

function contentLength(m) {
  return (typeof m.content === 'string' ? m.content.length : 0) + JSON.stringify(m.tool_calls || '').length;
}

// Keep the conversation under budget by shortening old tool outputs first.
export function compact(messages, maxChars) {
  let total = messages.reduce((n, m) => n + contentLength(m), 0);
  for (let i = 2; i < messages.length - 6 && total > maxChars; i++) {
    const m = messages[i];
    const isResult = m.role === 'tool' || (m.role === 'user' && /^Result of /.test(m.content || ''));
    if (isResult && typeof m.content === 'string' && m.content.length > 600 && !m.compacted) {
      const before = m.content.length;
      m.content = `${m.content.slice(0, 400)}\n[older output trimmed to save context; read again if needed]`;
      m.compacted = true;
      total -= before - m.content.length;
    }
  }
  return messages;
}

function cap(text, n) {
  const s = String(text ?? '');
  return s.length > n ? `${s.slice(0, n / 2)}\n[...${s.length - n} chars cut...]\n${s.slice(-n / 2)}` : s;
}

function summarize(args) {
  const s = JSON.stringify(args ?? {});
  return s.length > 300 ? `${s.slice(0, 300)}…` : s;
}

/**
 * tools: [{ name, description, parameters, run(args, ctx) }]. The tool named "finish"
 * ends the loop; its run() may return a string to reject the result and keep going.
 */
export class BudgetError extends Error {
  constructor(name, spent, budget) {
    super(`${name} used its token budget (${spent} of ${budget})`);
    this.overBudget = true;
  }
}

export async function runAgent({ name, llm, system, user, tools, ctx = {}, maxSteps = 60, maxContextChars = 120000, logger, reporter, onToolCall, tokenBudget = 0, usage, meter = {}, inbox }) {
  // Tokens this agent spent: counted from its own replies when the model reports usage
  // (correct when several agents run at once), else from the shared counter.
  Object.assign(meter, { tokens: 0, calls: 0, own: false });
  const spentSoFar = () => (meter.own ? meter.tokens : usage?.totalTokens ? usage.totalTokens() - startTokens : 0);
  const startTokens = usage?.totalTokens ? usage.totalTokens() : 0;
  let graceSteps = null;
  const toolMap = new Map(tools.map((t) => [t.name, t]));
  const specs = tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
  let native = !llm.noTools;
  const messages = [
    { role: 'system', content: native ? system : system + textProtocol(tools) },
    { role: 'user', content: user },
  ];
  let idle = 0;
  // Repeat guard: the same call with the same arguments and no file change in between
  // gets its earlier result back with a warning instead of running again.
  const seen = new Map();
  const WRITE_TOOLS = new Set(['write_file', 'edit_file', 'delete_file']);
  reporter?.update({ agents_active: (reporter.state.agents_active || 0) + 1 });
  logger?.event('agent_start', { agent: name, model: llm.model });
  try {
    for (let step = 0; step < maxSteps; step++) {
      const news = inbox?.();
      if (news) messages.push({ role: 'user', content: news });
      compact(messages, maxContextChars);
      let msg;
      try {
        msg = await llm.chat({ messages: messages.map(({ compacted, ...m }) => m), tools: native ? specs : undefined, logKey: name });
      } catch (err) {
        if (native && /\b400\b/.test(err.message) && /tool|function/i.test(err.message)) {
          logger?.warn(`${name}: model rejected native tools; switching to text protocol`);
          native = false;
          llm.noTools = true;
          messages[0].content = system + textProtocol(tools);
          continue;
        }
        throw err;
      }
      meter.calls += 1;
      if (msg.__usage) {
        const u = msg.__usage;
        meter.own = true;
        meter.tokens += (u.prompt_tokens ?? u.input_tokens ?? 0) + (u.completion_tokens ?? u.output_tokens ?? 0);
      }
      if (tokenBudget && graceSteps === null && spentSoFar() >= tokenBudget) {
        graceSteps = 2; // replies it may still send after being told to finish
        logger?.warn(`${name}: token budget reached (${spentSoFar()} of ${tokenBudget}); asking it to finish`);
      }
      let calls = (msg.tool_calls || []).map((tc) => ({ id: tc.id, name: tc.function?.name, raw: tc.function?.arguments }));
      if (native && calls.length) {
        messages.push({ role: 'assistant', content: msg.content ?? null, tool_calls: msg.tool_calls });
      } else {
        messages.push({ role: 'assistant', content: msg.content ?? '' });
        const parsed = parseTextToolCall(msg.content);
        calls = parsed ? [{ id: null, name: parsed.tool, raw: parsed.args }] : [];
      }
      if (!calls.length) {
        if (++idle > 4) throw new Error(`${name} stopped without calling finish`);
        messages.push({ role: 'user', content: 'Continue with a tool call. When the task is complete, call finish.' });
        continue;
      }
      idle = 0;
      for (const call of calls) {
        const tool = toolMap.get(call.name);
        const args = parseToolArgs(call.raw);
        let result;
        if (!tool) result = `Unknown tool "${call.name}". Available: ${[...toolMap.keys()].join(', ')}`;
        else if (args === null) result = 'Your arguments were not valid JSON. Send them again as a JSON object.';
        else {
          const key = `${call.name} ${JSON.stringify(args)}`;
          const prev = seen.get(key);
          if (prev && call.name !== 'finish') {
            prev.count += 1;
            if (prev.count >= 6) throw new Error(`${name} repeated the same ${call.name} call ${prev.count} times without progress`);
            result = `You already made this exact call ${prev.count - 1} time(s) and nothing has changed since, so it was not run again. ` +
              `Its result was:\n${String(prev.text).slice(0, 2000)}\n\nDo something different: change the command or arguments, edit a file, or call finish.`;
          } else {
            onToolCall?.(call.name, args);
            try {
              result = await tool.run(args, ctx);
            } catch (err) {
              result = `Error: ${err?.message || err}`;
            }
            if (WRITE_TOOLS.has(call.name) && typeof result === 'string' && !/^(Refused|Error)/.test(result)) seen.clear();
            else if (!(result && typeof result === 'object' && result.__finish)) seen.set(key, { count: 1, text: typeof result === 'string' ? result : JSON.stringify(result) });
          }
        }
        if (result && typeof result === 'object' && result.__finish) {
          logger?.event('agent_finish', { agent: name, steps: step + 1 });
          return result.value;
        }
        const text = typeof result === 'string' ? result : JSON.stringify(result, null, 1);
        logger?.event('tool', { agent: name, tool: call.name, args: summarize(args), result: String(text).slice(0, 300) });
        const content = cap(text, 14000);
        if (call.id) messages.push({ role: 'tool', tool_call_id: call.id, content });
        else messages.push({ role: 'user', content: `Result of ${call.name}:\n${content}` });
      }
      if (graceSteps !== null) {
        if (graceSteps === 0) throw new BudgetError(name, spentSoFar(), tokenBudget);
        graceSteps -= 1;
        messages.push({ role: 'user', content: 'Your token budget for this task is used up. Call finish now with what you have done so far.' });
      }
    }
    throw new Error(`${name} hit the step limit (${maxSteps})`);
  } finally {
    reporter?.update({ agents_active: Math.max(0, (reporter.state.agents_active || 1) - 1) });
  }
}
