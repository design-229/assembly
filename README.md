# Assembly

A hands-off software factory. You give it a private GitHub repository and a problem statement. It plans the feature, writes the backend, frontend and tests, checks them in a real browser, gets a second agent to review the change, and pushes to `main` under its own git name. Every step goes to a live dashboard and leaves a trail in the repo.

It runs on **any OpenAI-compatible model** (local Ollama, vLLM, LM Studio, a free hosted tier, or a shared event server). Switching models means changing one line.

```
setup → triage → plan → implement → verify → browser-qa → review → ship
                   ↑ each new GitHub issue that arrives runs through the same stages ↑
```

| Stage | What happens |
|---|---|
| setup | Clone, set the bot's git identity, install, start and reset the database, and run the existing checks as a **baseline**. Existing test files are locked so the factory can't edit them. |
| triage | An analyst agent turns the problem into requirements with acceptance criteria. If something blocking is unclear, it asks a person. Anything else, it decides itself and writes the decision down. |
| plan | A tech-lead agent writes ordered tasks: schema, then API with API tests, then UI with component tests. |
| implement | An engineer agent does one task at a time and runs the narrow checks itself. |
| verify | Reset the database, then run typecheck, lint, tests and build. A fixer agent repairs failures, for a limited number of rounds. If nothing got worse than the baseline, push a verified checkpoint. |
| browser-qa | Start the app. A QA agent signs in and clicks through every acceptance criterion in headless Chromium, taking screenshots. |
| review | An **independent reviewer**, which can be a different model, reads the diff against the spec. A fixer handles any serious findings. |
| ship | Update the README, write `FACTORY.md`, commit and push. At the end, a fresh clone must install, reset, test and build before `done` is reported. |

## The team

Assembly is organised like a small company. The **factory lead** is deterministic code: it runs the stages, owns the push gate and the commits, reports to the dashboard and asks people. It manages these roles:

```
Factory lead (code)
├─ Analyst          triage: problem → testable spec
├─ Tech lead        plan: spec → tasks on the board
│  ├─ Engineer      claims one task at a time
│  └─ Fixer         repairs failing checks and review findings
├─ QA tester        real-browser checks
├─ Reviewer         independent second check (own model when set)
├─ Technical writer README
└─ Release engineer fresh-clone fixes
```

- **Token budgets per role.** An agent that hits its budget is told to wrap up, gets two more steps, and is then stopped. An optional cap for the whole run is available too. Spending per role is in `factory-logs/team.json` and `FACTORY.md`.
- **Task board with atomic checkout.** Tasks go on a board (`factory-logs/board.md`). An engineer claims one, and no task ever goes to two agents. The board, spec and plan survive a restart, so a resumed run picks up at the next open task instead of starting over.

## Live dashboard

`node bin/assembly.mjs dashboard` opens a control room in your browser (http://127.0.0.1:4777). It has three views, **Floor**, **Console** and **Files**, and a **light and dark theme** (the ☀/☾ button; it starts from your system setting and remembers your choice).

The **Floor** view draws the factory: the lead's core in the middle, a pipe to each agent's station, and a conveyor carrying work past them in pipeline order. Busy stations glow and their pipes carry a flow; click a station to instruct that agent. Around it are the work queue, token throughput, an event timeline, fleet status (working, waiting for you, queued, idle) and the model engine (online check, prompt size per call). **Console** has the live activity feed, run log, decisions and stuck points. **Files** browses the factory's workspace read-only (secret files such as `.env` and keys are never shown).

It shows every factory run live:

- each project's pipeline stage, progress, tests, model usage, human interventions and elapsed time;
- the **task board** (to do / in progress / done / failed), with who is working on what;
- the **AI agents** (analyst, tech lead, engineers, fixer, QA, reviewer, writer, release), which are active and what they are doing right now;
- a **live activity feed** of every tool call, decision and stuck point, plus the jobs table, decisions, run log and browser screenshots.

You can steer from the same page:

- **Give an instruction** to all agents or to one role. Agents follow it from their next step.
- **Assign a task** to an engineer (it goes on the board), or to QA, the reviewer or the writer.
- **Edit, cancel or redo** a task, **queue a new job**, **pause or resume**, and **start, stop or restart** a run.
- **Fix the repository and start again** when a run could not clone it, and **delete** a stopped run's local folder (you type its name to confirm; the remote repository is not touched).
- **Answer the factory's questions** with one click.
- **Quick ask**: ask a question about a run in plain words. The factory's own (open) model answers from the run's live status. It changes nothing, so it also works in event mode; each question is kept in the run's `asks.jsonl`.

The factory applies commands at safe points (before each agent and between tasks). Every action is logged, counted as a human intervention, and listed in FACTORY.md.

## Engineers in parallel, and a team chat

Engineers build at the same time (`--workers N` or `ASSEMBLY_WORKERS`, default 2, at most 4; `1` builds one task after another). Two tasks run side by side only when they are in different areas, one backend and one frontend. A task that touches both runs alone, and tasks keep their order within an area. Each agent counts its own tokens, so parallel agents never use up each other's budget.

Agents talk through a team chat. Each one can send a message to everyone or to one role (`message_team`), and messages for it reach it at its next step. Engineers post when they start and finish a task, and tell each other about shared changes such as API shapes or exported names. The dashboard shows the chat, and the factory floor draws an arc between stations while agents talk.

**Event mode** (`--event-mode` or `ASSEMBLY_EVENT_MODE=1`) locks steering. People can then only watch, restart and answer questions, which is what a hands-off run allows. The dashboard listens on 127.0.0.1 only, and every action needs a key that is created at launch.

## Safety rails

- **Never makes things worse.** A push gate compares every check with the baseline. If a check that passed before now fails, the factory asks a person. The default answer keeps the last good commit on `main` and parks the work on a side branch.
- **Only the factory commits.** Agents can't run `git commit` or `git push`; the orchestrator does that with the bot identity.
- **Tools are limited.** File writes stay inside the repo and stay out of `.git`, `node_modules`, `.env` and existing tests. Shell commands go through an allowlist. `curl` can only reach localhost.
- **Reporting can't crash it.** Each report has a 5-second timeout and a rate limit under 30 per minute. Errors are swallowed. The heartbeat runs on its own timer.
- **Model policy.** At start-up it refuses to run on proprietary frontier models, unless you set `ASSEMBLY_ALLOW_ANY_MODEL=1` to test before the event.
- **Asks on purpose.** Questions appear in the terminal and on the dashboard (`waiting_on_human`). If nobody answers before the timeout, the factory uses its stated default and records why.

## The trail it leaves in the target repo

- `FACTORY.md`: how the factory works, how it tested its own work, the decisions it made and why, and where it got stuck and what people did
- `factory-logs/`
  - `run.log`, `events.jsonl` and `commands.log`
  - `prompts/`: every LLM request and response, per agent
  - `decisions.md` and `questions.md`
  - `specs/`: spec, plan, QA and review for each job
  - `screenshots/` and `app.log`

Secrets are redacted from everything it writes.

## Quick start

```bash
git clone <this repo> && cd assembly
npm install                      # Playwright only; the factory itself has no other dependencies
npx playwright install chromium
cp .env.example .env             # set the model, GitHub token and dashboard token
node bin/assembly.mjs doctor --repo https://github.com/you/practice-repo --report
node bin/assembly.mjs run --repo https://github.com/you/practice-repo --problem problem.md
```

See **[INSTRUCTION.md](INSTRUCTION.md)** for the full guide: starting a job, following it stage by stage, answering questions and resuming.

## Development

```bash
npm test   # unit tests (Node's built-in test runner)
```

## License

MIT
