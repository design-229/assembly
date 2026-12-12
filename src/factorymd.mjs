// Writes FACTORY.md into the target repo: how the factory works, how it tested its
// own work, the decisions it made and why, and where it got stuck and what people did.

const STAGE_TEXT = {
  setup: 'clone the repo, set the factory git identity, install, start and reset the database, run the existing checks as a baseline, protect existing test files',
  triage: 'an analyst agent reads the problem and the code and writes a testable spec; unclear points become questions to a person (blocking ones) or recorded decisions',
  plan: 'a software architect designs the data model, API contracts and module boundaries; a UI/UX designer specifies screens, states, copy and accessibility with the design system; a tech lead splits it into ordered backend and frontend tasks with tests on the task board',
  implement: 'engineer agents claim tasks from the board one at a time (never two agents on one task, never a finished task twice) and write code plus new tests, running the narrow checks themselves',
  verify: 'the factory resets the database and runs typecheck, lint, tests and build; an engineer repairs failures (bounded rounds); a verified checkpoint is pushed',
  'browser-qa': 'the factory starts the app; a QA agent signs in and clicks through every acceptance criterion in headless Chromium, with screenshots',
  review: 'the software architect (a separate model when configured) reviews the diff against the spec, the architecture and the UX spec; serious findings go back to an engineer',
  ship: 'README update, FACTORY.md, commit with the factory identity and push to main; at the end a fresh clone is installed, reset, tested and built before `done` is reported',
};

function fmtTests(t) {
  return t ? `${t.passed} passed, ${t.failed} failed` : 'no test summary found';
}

export function renderFactoryMd({ cfg, state, usage, decisions, stages, stuck = [], interventions = 0, chart = '', board = [], operator = [] }) {
  const jobs = Object.entries(state.jobs || {}).filter(([, j]) => j.summary || j.status === 'running');
  const baseline = state.baseline;
  const lines = [];
  lines.push('# FACTORY.md', '');
  lines.push(`_Written by the factory. Run started ${state.startedAt}; updated ${new Date().toISOString()}._`, '');

  lines.push('## How the factory works', '');
  lines.push(`A pipeline of single-purpose agents on open models through an OpenAI-compatible API (builder: \`${cfg.llm.model}\`, reviewer: \`${cfg.llm.reviewModel}\`${cfg.llm.fallbackModel ? `, backup: \`${cfg.llm.fallbackModel}\`, used only while the builder's model kept failing (errors, timeouts or broken replies); paid providers are capped at $${cfg.llm.paidBudgetUsd}` : ''}). No person writes code; the factory commits as \`${cfg.git.name}\`. Stages:`, '');
  for (const s of stages) lines.push(`1. **${s}**: ${STAGE_TEXT[s] || ''}`);
  lines.push('', 'Each new GitHub issue that arrives during the run goes through the same stages as its own job. Status goes to the live dashboard every minute.', '');
  if (chart) {
    lines.push('### The team', '');
    lines.push('Each role has a token budget per run. An agent that reaches it is told to wrap up, gets two more steps, and is then stopped, so no loop can burn the day. Live books: `factory-logs/team.json`.', '');
    lines.push(chart, '');
  }
  if (board.length) {
    const done = board.filter((t) => t.status === 'done').length;
    const failed = board.filter((t) => t.status === 'failed').length;
    lines.push('### Task board', '');
    lines.push(`${board.length} tasks: ${done} done, ${failed} ended early, ${board.length - done - failed} open. Full board: \`factory-logs/board.md\`.`, '');
  }

  lines.push('## How it tested its own work', '');
  if (baseline) {
    lines.push(`- **Baseline before any change** (${String(baseline.sha).slice(0, 7)}): ${baseline.results.map((r) => `${r.name} ${r.skipped ? 'n/a' : r.ok ? 'ok' : 'FAIL'}`).join(', ')}; tests ${fmtTests(baseline.tests)}. Existing test files were locked against edits.`);
  }
  lines.push('- **Push gate:** nothing reaches main unless typecheck, lint, tests and build are no worse than the baseline.');
  lines.push('- **Second check:** the software architect, who did not write the change, reviews every change before the final push; a browser QA agent uses the running app.');
  if (state.freshCheck) lines.push(`- **Fresh clone of main** (install, reset database, test, build): ${state.freshCheck.ok ? 'passed' : 'FAILED'} at ${state.freshCheck.at}.`);
  lines.push('');
  for (const [key, j] of jobs) {
    lines.push(`### ${j.label || key}`, '');
    if (j.summary) lines.push(`${j.summary}`, '');
    if (j.requirements) lines.push(`- Requirements: ${j.requirements}; tasks: ${(j.tasks || []).length}`);
    if (j.finalTests) lines.push(`- Final tests: ${fmtTests(j.finalTests)}`);
    if (j.qa) lines.push(`- Browser QA: ${j.qa.passed} criteria passed, ${j.qa.failed} failed. Screenshots: ${(j.qa.screenshots || []).map((s) => `\`${s}\``).join(', ') || 'none'}`);
    if (j.reviews?.length) lines.push(`- Review: ${j.reviews.map((r) => `round ${r.round} ${r.verdict} (${r.serious} serious / ${r.issues} total)`).join('; ')}`);
    if (j.commits?.length) lines.push(`- Commits: ${j.commits.map((c) => `\`${c.slice(0, 7)}\``).join(', ')}`);
    lines.push(`- Spec, plan, QA and review records: \`factory-logs/specs/${key}-*.json\``, '');
  }

  lines.push('## Decisions it made, and why', '');
  const d = String(decisions || '').trim();
  if (d) {
    const entries = d.split(/\n(?=- \*\*)/);
    lines.push(entries.slice(-40).join('\n'));
    if (entries.length > 40) lines.push('', `_${entries.length - 40} earlier decisions are in \`factory-logs/decisions.md\`._`);
  } else lines.push('_None recorded yet._');
  lines.push('');

  lines.push('## Where it got stuck, and what people did', '');
  lines.push(`- Human interventions (answers, approvals, restarts): **${interventions}**. Restarts: ${state.restarts || 0}. Questions answered by a person: ${state.questions || 0}. Full Q&A: \`factory-logs/questions.md\`.`);
  if (stuck.length) for (const s of stuck.slice(-25)) lines.push(`- **${s.where}**: ${s.what} → ${s.action}`);
  else lines.push('- The factory did not get stuck.');
  if (operator.length) {
    lines.push('', '### Actions people took from the dashboard', '', 'Each one is counted above as a human intervention.', '');
    for (const o of operator.slice(-40)) lines.push(`- ${o.at.slice(11, 16)} UTC: ${o.summary} (${o.result})`);
  } else lines.push('- Nobody steered the factory from the dashboard.');
  lines.push('');

  lines.push('## Cost', '');
  lines.push(`- LLM calls: ${usage.llm_calls}`);
  for (const m of usage.by_model || []) lines.push(`- \`${m.model}\`: ${m.input_tokens} input, ${m.output_tokens} output, ${m.cache_read_tokens} cached tokens`);
  lines.push('');

  lines.push('## Trail', '');
  lines.push('`factory-logs/`: `run.log` (timeline), `events.jsonl` (every tool call, check, decision), `commands.log` (every command with output), `prompts/` (every LLM request and response per agent), `decisions.md`, `questions.md`, `specs/`, `screenshots/`, `app.log`.');
  lines.push('');
  return lines.join('\n');
}
