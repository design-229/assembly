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
| plan | A **software architect** designs the data model, API contracts, module boundaries, security and test strategy. A **UI/UX designer** specifies every screen, state, piece of copy and accessibility detail with the design system. A tech lead then writes ordered tasks: schema, then API with API tests, then UI with component tests. |
| implement | Engineers build tasks (two at once by default) against the architecture and UX spec, and run the narrow checks themselves. |
| verify | Reset the database, then run typecheck, lint, tests and build. An engineer repairs failures, for a limited number of rounds. If nothing got worse than the baseline, push a verified checkpoint. |
| browser-qa | Start the app. A QA agent signs in and clicks through every acceptance criterion in headless Chromium, taking screenshots. |
| review | The **software architect**, who did not write the change and can run on a different model, reviews the diff against the spec, the architecture and the UX spec. An engineer handles any serious findings. |
| ship | The release engineer updates the README, write `FACTORY.md`, commit and push. At the end, a fresh clone must install, reset, test and build before `done` is reported. |

## The team

Assembly is organised like a small company. The **factory lead** is deterministic code: it runs the stages, owns the push gate and the commits, reports to the dashboard and asks people. It manages these roles:

```
Factory lead (code)
├─ Business analyst    triage: problem → testable spec
├─ Software architect  design: data model, API contracts, security; reviews every change
│  └─ Tech lead        plan: design → tasks on the board
│     └─ Engineer      builds tasks with tests (two at once); fixes failing checks and findings
├─ UI/UX designer      screens, states, copy and accessibility with the design system
├─ QA tester           real-browser checks
└─ Release engineer    README, fresh-clone install, test and build
```

- **Senior-level roles.** Each role's prompt sets the bar of a senior member of a large product company, with a checklist for that craft. The analyst writes Given/When/Then criteria that cover status codes, permissions and edge cases. The architect covers constraints, indexes, transactions and authorization. The designer covers every UI state and WCAG 2.2 AA. Engineers validate input at the boundary, check ownership and test edge cases. QA tries bad input and refreshes. The architect reviews correctness, security, design, UX and tests. The design and UX spec are saved in `factory-logs/specs/`.
- **Token budgets per role.** An agent that hits its budget is told to wrap up, gets two more steps, and is then stopped. An optional cap for the whole run is available too. Spending per role is in `factory-logs/team.json` and `FACTORY.md`.
- **Every stage is a task on the board.** Each job puts its pipeline stages on the board: analyse the requirements (analyst), design the architecture (architect), design the UX flows (designer), plan the build tasks (tech lead), then the build tasks, then run checks and fix (engineer), browser QA, architect review and release. Each shows its owner, status, tokens and a one-line result. Stages run by themselves, so they cannot be edited or cancelled.
- **Task board with atomic checkout.** Tasks go on a board (`factory-logs/board.md`). An engineer claims one, and no task ever goes to two agents. The board, spec and plan survive a restart, so a resumed run picks up at the next open task instead of starting over.

## The organisation (`org/`)

Assembly ships with a reusable enterprise organisation: 11 departments (Business & Strategy, Product Management, UX & Product Design, Software Architecture & Engineering, QA & Testing, DevOps & Infrastructure, Data & AI, Security, Risk & Compliance, Project & Delivery, Documentation, Marketing, Brand & Social Media), with leadership, managers, leads, senior, mid-level and junior roles. Every role has a profile in the same 17-section template (identity, background, purpose, responsibilities, authority, reporting, skills, tools, methodology, deliverables, quality, review and approval, collaboration, limits, escalation, performance), an experience level that matches its seniority, and a manager.

- The catalogue is data: `org/organisation.json` (levels, approval matrix, staffing profiles, merged duplicate roles) and `org/departments/<id>/department.json`. The charts, directories and one profile per role under `org/` are generated from it.
- `node bin/assembly.mjs org check` validates it: unique roles, reporting lines that reach the CEO without cycles, experience that matches the level, juniors who approve nothing, approvals only from roles the matrix names, no copied profiles, no private words. `org build` regenerates the docs; `org list --org enterprise` shows the departments and which roles run.
- **Staffing profiles** decide which roles run as agents on a job (`--org`, or the Organisation picker when you start a project on the dashboard):
  - `lean` (default): the eight core roles, exactly as before.
  - `standard`: adds independent sign-offs. The product owner accepts the spec, an accessibility specialist reviews the screens against WCAG 2.2 AA, an application security engineer reviews the diff, and a technical writer writes the docs. A high security finding holds the release until it is fixed or a person accepts the risk.
  - `enterprise`: also writes each department's documents into `factory-logs/org/<job>/`: PRD (approved by the product management manager), UX research assumptions (labelled unvalidated), a data & AI review, a delivery plan and risk register, a CI/CD and rollback plan, a launch brief with an announcement draft, and a retrospective. Each one is signed off by a different role than the one that wrote it. Documents only: nothing is deployed, published, emailed or paid for. Those always need a person.
- Every stage is a task on the board with its owner, its independent reviewer and its status (to do, waiting for information, blocked, in progress, under review, changes requested, approved, done). The code refuses to let a task be approved by its author, or by a role the approval matrix does not name. Tasks can carry a priority and dependencies.
- In standard and enterprise, each agent's prompt carries its catalogue profile (its authority, quality bar, limits and escalation rules). The rest of the catalogue describes the wider organisation that a client engagement would staff, and it is ready to be given seats as the factory grows. See `org/shared/catalogue-schema.md` to add a role.

## Live dashboard

`node bin/assembly.mjs dashboard` opens a control room in your browser (http://127.0.0.1:4777). It has three views, **Floor**, **Console** and **Files**, and a **light and dark theme** (the ☀/☾ button; it starts from your system setting and remembers your choice).

The **Floor** view draws the factory: the lead's core in the middle, a pipe to each agent's station, and a conveyor carrying work past them in pipeline order. Busy stations glow and their pipes carry a flow; click a station to instruct that agent. Around it are the work queue, token throughput, an event timeline, fleet status (working, waiting for you, queued, idle) and the model engine (online check, prompt size per call). **Console** has the live activity feed, run log, decisions and stuck points. **Files** browses the factory's workspace read-only (secret files such as `.env` and keys are never shown).

It shows every factory run live:

- each project's pipeline stage, progress, tests, model usage, human interventions and elapsed time;
- the **task board** (to do / in progress / done / failed), with who is working on what;
- the **AI agents** (business analyst, software architect, UI/UX designer, tech lead, engineers, QA, release engineer), which are active and what they are doing right now;
- a **live activity feed** of every tool call, decision and stuck point, plus the jobs table, decisions, run log and browser screenshots.

You can steer from the same page:

- **Give an instruction** to all agents or to one role. Agents follow it from their next step.
- **Assign a task** to an engineer (it goes on the board), or to the designer, architect, QA or release engineer.
- **Edit, cancel or redo** a task, **queue a new job**, **pause or resume**, and **start, stop or restart** a run.
- **Fix the repository and start again** when a run could not clone it, and **delete** a stopped run's local folder (you type its name to confirm; the remote repository is not touched).
- **Answer the factory's questions** with one click.
- **Quick ask**: ask a question about a run in plain words. The factory's own (open) model answers from the run's live status. It changes nothing, so it also works in event mode; each question is kept in the run's `asks.jsonl`.

The factory applies commands at safe points (before each agent and between tasks). Every action is logged, counted as a human intervention, and listed in FACTORY.md.

## Adding a project or an instruction

- **New run** with no repository starts a new local project: a small git repository (README, `package.json`, `.gitignore`) under `projects/.remotes/`, which the factory clones and pushes to. Give a `.git` URL or a local path to work on an existing repository instead. A GitHub Projects board link is refused, because it is not a repository.
- **◈ Full team** and **＋ Task** (engineer) are real work. If that project's factory is stopped, the dashboard starts it again (with `--stay`) so the work gets done.
- **◆ One agent** saves a standing rule that agents follow while they work; it does not start work. If nobody is working, the reply says so and offers **Build it with the full team instead**.
- Standing rules show as chips above the message box. **×** removes one.

## Engineers in parallel, and a team chat

Engineers build at the same time (`--workers N` or `ASSEMBLY_WORKERS`, default 2, at most 4; `1` builds one task after another). Two tasks run side by side only when they are in different areas, one backend and one frontend. A task that touches both runs alone, and tasks keep their order within an area. Each agent counts its own tokens, so parallel agents never use up each other's budget.

Agents talk through a team chat. Each one can send a message to everyone or to one role (`message_team`), and messages for it reach it at its next step. Engineers post when they start and finish a task, and tell each other about shared changes such as API shapes or exported names. The dashboard shows the chat as a full-height panel on the right (you can hide it and bring it back with 💬 Chat), together with the instructions you gave. The command box (Ask, One agent, Task, Full team) sits at the bottom of that panel, like a chat: Enter sends, Shift+Enter starts a new line. The factory floor draws an arc between stations while agents talk.

**Event mode** (`--event-mode` or `ASSEMBLY_EVENT_MODE=1`) locks steering. People can then only watch, restart and answer questions, which is what a hands-off run allows. The dashboard listens on 127.0.0.1 only, and every action needs a key that is created at launch.

## Models: main, review and backup

- **Builder:** the main model (`ASSEMBLY_MODEL`), ideally a free one.
- **Architect review:** can run on a different model (`ASSEMBLY_REVIEW_*`), so the model that wrote the code is not its own only check. If that model fails or runs out of budget, the builder's model reviews instead.
- **Backup:** when the main model keeps failing (network errors, timeouts, or broken replies such as the same few letters repeated), the factory switches to the backup model (`ASSEMBLY_FALLBACK_*`, or OpenRouter when `OPENROUTER_API_KEY` is set) for five minutes, then tries the main model again.
- **Dollar cap:** paid providers stop being used at `ASSEMBLY_PAID_BUDGET_USD` (default $3.50). The spend is saved with the run and shown in the dashboard header.
- **Health check:** the dashboard asks the main model a question with a known answer, so a server that is reachable but sending nonsense shows red.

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

## The dashboard's 3D factory floor

The Floor view is a real-time 3D scene (WebGL) of the whole organisation: one building per department, a desk and
a seated person for every role, lanes between the departments, and a floating UI around it (workflow pill, search,
notifications, a side panel for a department, agent or task, and a command dock). Only agents that run in the
chosen profile (`--org lean|standard|enterprise`) can be active; every other role is shown seated and marked as
not staffed. Motion follows real activity: when a stage passes from one seat to the next, that person walks the
document over; a finished stage shows a tick; blocked work shows red.

The scene is `src/dashboard/floor3d.js`. It uses a small bundle of [three.js](https://threejs.org/) (MIT) kept in
`src/vendor/` so the dashboard works offline and the project keeps no npm dependency for it (see
`src/vendor/README.md`). If the browser has no WebGL, the page says so and the Organisation view still lists
every agent.
