# INSTRUCTION.md: running Assembly

## 1. Install (once)

You need Node 22+, pnpm 10, git, Docker (with compose) and the GitHub CLI or a GitHub token.

```bash
git clone <this repo> assembly && cd assembly
npm install
npx playwright install chromium
cp .env.example .env
```

If the target app installs packages from a private registry, put that registry's token in `~/.npmrc` (never in this repo).

## 2. Configure `.env`

| Setting | What to put |
|---|---|
| `ASSEMBLY_LLM_BASE_URL`, `ASSEMBLY_LLM_API_KEY`, `ASSEMBLY_MODEL` | Any OpenAI-compatible endpoint and model. Example: `http://localhost:11434/v1` and `qwen2.5-coder:32b`. |
| `ASSEMBLY_REVIEW_MODEL` (optional) | A different model for the software architect's independent review. |
| `GITHUB_TOKEN` | Can read and push the private repo and read issues. Leave it empty to use `gh auth` / SSH. |
| `ASSEMBLY_GIT_NAME`, `ASSEMBLY_GIT_EMAIL` | The bot identity the factory commits with. |
| `FACTORY_SERVER`, `FACTORY_TOKEN` | Dashboard address and team token, from the organisers. |
| `ASSEMBLY_WATCH_UNTIL` | Keep picking up new GitHub issues until this time, for example `17:30`. |
| `ASSEMBLY_PRIVATE_WORDS` | Comma-separated words that must never enter this public repo. `assembly scan` and `assembly doctor` check for them. |

If detection fails, `assembly.config.json` can override the app's commands and URLs (see `assembly.config.example.json`).

## 2b. Choose a model you can actually run

The factory makes hundreds of model calls with long prompts, so speed matters more than anything.

- **Local models need a GPU or Apple Silicon.** On an Intel laptop running on the CPU, a 14B model reads about 11 tokens/s. One agent step then takes tens of minutes, which is too slow for a one-day run. Measure your own machine with `ollama run <model> --verbose`.
- **Free hosted tiers are the practical choice.** Any provider with an OpenAI-compatible `/v1` endpoint and a free tier works. Pick a strong open-weight coding model there, such as a Qwen coder model. Set:
  ```
  ASSEMBLY_LLM_BASE_URL=<provider's OpenAI-compatible base URL, ending in /v1>
  ASSEMBLY_LLM_API_KEY=<your key>
  ASSEMBLY_MODEL=<model id exactly as the provider lists it>
  ASSEMBLY_LLM_MIN_INTERVAL_MS=2000   # stay under free-tier rate limits
  ```
- **A shared event model:** if the organisers host one, use their URL and key the same way.
- **Reviewer on a different model:** set `ASSEMBLY_REVIEW_*` to a second provider or model, so the model that writes the code isn't its own only check, and you keep working if one provider rate-limits you.

Then run `node bin/assembly.mjs doctor`. The model line must say that tool calling works.

## 3. Prove the setup before the job

```bash
node bin/assembly.mjs doctor --repo https://github.com/OWNER/REPO --report --postgres
```

This checks:

- Node, pnpm, Docker and Postgres
- that Chromium launches
- the registry token
- read and push access, and issues
- the bot identity
- that the model is allowed and supports tool calls
- that the dashboard accepts a heartbeat
- that this repo is free of private words

Fix anything marked ✘.

Rehearse a full run on any practice repo:

```bash
node bin/assembly.mjs run --repo https://github.com/OWNER/practice --problem "Add a /health page that shows API status" --work-dir .assembly-practice
```

## 4. Start a job

```bash
node bin/assembly.mjs run \
  --repo https://github.com/OWNER/REPO \
  --problem problem.md \
  --watch-until 17:30
```

`--problem` accepts:
- a file path
- `issue:12` (a GitHub issue)
- `repo:docs/PROBLEM.md` (a file inside the target repo)
- a URL
- the statement text itself

The work folder is `.assembly/` (change it with `--work-dir`). The target repo is cloned into `.assembly/repo`.

After this point, people only watch, answer questions and restart. Nobody edits files or commits.

## 5. Follow the job through each stage

- **Dashboard:** your tile shows the stage (for example `implement 4/8`), what the factory is doing now, tests, tokens and human touches.
- **Terminal:** a timestamped timeline of every stage, check result and push.
- **`node bin/assembly.mjs status`:** jobs, test counts, LLM usage and the last log lines.
- **`.assembly/repo/factory-logs/`:**
  - `run.log`: the timeline
  - `commands.log`: every command and its output
  - `prompts/<agent>.jsonl`: what each agent was asked and what it answered
  - `specs/`: spec, plan, QA and review for each job
  - `screenshots/`: browser evidence

| Stage | What you'll see | Where to look |
|---|---|---|
| setup | Clone, install, database reset, and the baseline line `Baseline: typecheck=ok lint=ok test=ok build=ok tests={…}` | `run.log`, `commands.log` |
| triage | Questions appear here if anything is blocking | `specs/main-spec.json`, `decisions.md` |
| plan | The task list | `specs/main-plan.json` |
| implement | `task i/n …`; the dashboard progress bar moves | `prompts/implement-*.jsonl` |
| verify | `Checks round k: …`, and `Pushed abc1234` after a verified checkpoint | `commands.log` |
| browser-qa | One pass or fail result per criterion | `specs/main-qa.json`, `screenshots/` |
| review | `Review round k: approve/changes` | `specs/main-review-*.json` |
| ship | README and FACTORY.md update, push, fresh-clone check, then `DONE` | `FACTORY.md` |

New GitHub issues become jobs named `issue-N`. They go through the same stages and their commits say `Closes #N`.

## 5b. Watch and steer from the dashboard

```bash
node bin/assembly.mjs dashboard --work-dir .assembly
```

Open the link it prints (http://127.0.0.1:4777). Runs started with `--work-dir` show up, and so does every run in the projects folder (`--projects DIR`, default `./projects`). The **+ New run** button starts a run in that folder.

- **Floor** shows the factory and its agents, **Console** the live log, **Files** the workspace (read-only). The ☀/☾ button switches between light and dark mode.
- Two engineers build at once by default (one backend and one frontend task). Use `--workers 1` to build one task at a time. The **Team chat** panel shows what the agents tell each other.
- If a run could not clone its repository, use **Fix repo & start** in the Run panel. **Delete** removes a stopped run's local folder; it is locked in event mode.
- **Quick ask** in the command bar answers questions about the run ("what is left to do?") and changes nothing.
- To keep a factory alive after it finishes, so it takes new jobs and tasks from the dashboard, start it with `--stay`. Runs started from the dashboard do this by default.
- **Restart** re-runs the same command. It reads model and token settings from `.env`, so keep them there and not only in your shell.
- **Before a hands-off run, use event mode:** `node bin/assembly.mjs dashboard --event-mode`, and start the factory with `--event-mode` too. Tasks, instructions, new jobs and pause are then locked, while watching, restarting and answering questions still work. Anything you do from the dashboard is listed in FACTORY.md as a human intervention.

## 6. Answer the factory's questions

When the factory is unsure, it prints a boxed question and the dashboard shows `waiting_on_human`. You can:

- type the answer in the factory's terminal and press Enter, or
- answer from any other shell:

  ```bash
  node bin/assembly.mjs questions
  node bin/assembly.mjs answer q1abc23 "Use soft delete"
  ```

If nobody answers within `ASSEMBLY_ASK_TIMEOUT_MIN`, the factory uses its default on purpose. Either way, the answer goes into `decisions.md` and `questions.md`. Every human answer and every restart counts in `human_interventions`.

## 7. If it stops

The dashboard shows `blocked` and the log says why. Run the **same command again**. The factory resumes from `.assembly/state.json` and keeps the work already done. The restart is counted as a human intervention.

## 8. The finish

The factory reports `done` after the final push and the fresh-clone check. If `--watch-until` is set, it keeps polling for issues. When a new issue arrives, it goes back to `working`, which clears the finish time until it sends `done` again.
