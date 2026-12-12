# INSTRUCTION.md: running kiln

## 1. Install (once)

You need Node 22+, pnpm 10, git, Docker (with compose) and the GitHub CLI or a GitHub token.

```bash
git clone <this repo> kiln && cd kiln
npm install
npx playwright install chromium
cp .env.example .env
```

If the target app installs packages from a private registry, put that registry's token in `~/.npmrc` (never in this repo).

## 2. Configure `.env`

| Setting | What to put |
|---|---|
| `KILN_LLM_BASE_URL`, `KILN_LLM_API_KEY`, `KILN_MODEL` | Any OpenAI-compatible endpoint and model. Example: `http://localhost:11434/v1` and `qwen2.5-coder:32b`. |
| `KILN_REVIEW_MODEL` (optional) | A different model for the independent reviewer. |
| `GITHUB_TOKEN` | Can read and push the private repo and read issues. Leave it empty to use `gh auth` / SSH. |
| `KILN_GIT_NAME`, `KILN_GIT_EMAIL` | The bot identity the factory commits with. |
| `FACTORY_SERVER`, `FACTORY_TOKEN` | Dashboard address and team token, from the organisers. |
| `KILN_WATCH_UNTIL` | Keep picking up new GitHub issues until this time, for example `17:30`. |
| `KILN_PRIVATE_WORDS` | Comma-separated words that must never enter this public repo. `kiln scan` and `kiln doctor` check for them. |

If detection fails, `kiln.config.json` can override the app's commands and URLs (see `kiln.config.example.json`).

## 2b. Choose a model you can actually run

The factory makes hundreds of model calls with long prompts, so speed matters more than anything.

- **Local models need a GPU or Apple Silicon.** On an Intel laptop running on the CPU, a 14B model reads about 11 tokens/s. One agent step then takes tens of minutes, which is too slow for a one-day run. Measure your own machine with `ollama run <model> --verbose`.
- **Free hosted tiers are the practical choice.** Any provider with an OpenAI-compatible `/v1` endpoint and a free tier works. Pick a strong open-weight coding model there, such as a Qwen coder model. Set:
  ```
  KILN_LLM_BASE_URL=<provider's OpenAI-compatible base URL, ending in /v1>
  KILN_LLM_API_KEY=<your key>
  KILN_MODEL=<model id exactly as the provider lists it>
  KILN_LLM_MIN_INTERVAL_MS=2000   # stay under free-tier rate limits
  ```
- **A shared event model:** if the organisers host one, use their URL and key the same way.
- **Reviewer on a different model:** set `KILN_REVIEW_*` to a second provider or model, so the writer isn't its own only check, and you keep working if one provider rate-limits you.

Then run `node bin/kiln.mjs doctor`. The model line must say that tool calling works.

## 3. Prove the setup before the job

```bash
node bin/kiln.mjs doctor --repo https://github.com/OWNER/REPO --report --postgres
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
node bin/kiln.mjs run --repo https://github.com/OWNER/practice --problem "Add a /health page that shows API status" --work-dir .kiln-practice
```

## 4. Start a job

```bash
node bin/kiln.mjs run \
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

The work folder is `.kiln/` (change it with `--work-dir`). The target repo is cloned into `.kiln/repo`.

After this point, people only watch, answer questions and restart. Nobody edits files or commits.

## 5. Follow the job through each stage

- **Dashboard:** your tile shows the stage (for example `implement 4/8`), what the factory is doing now, tests, tokens and human touches.
- **Terminal:** a timestamped timeline of every stage, check result and push.
- **`node bin/kiln.mjs status`:** jobs, test counts, LLM usage and the last log lines.
- **`.kiln/repo/factory-logs/`:**
  - `run.log`: the timeline
  - `commands.log`: every command and its output
  - `prompts/<agent>.jsonl`: what each agent was asked and what it answered
  - `specs/`: spec, plan, QA and review for each job
  - `screenshots/`: browser evidence

| Stage | What you'll see | Where to look |
|---|---|---|
| setup | Clone, install, database reset, and the baseline line `Baseline: typecheck=ok test=ok build=ok tests={…}` | `run.log`, `commands.log` |
| triage | Questions appear here if anything is blocking | `specs/main-spec.json`, `decisions.md` |
| plan | The task list | `specs/main-plan.json` |
| implement | `task i/n …`; the dashboard progress bar moves | `prompts/implement-*.jsonl` |
| verify | `Checks round k: …`, and `Pushed abc1234` after a verified checkpoint | `commands.log` |
| browser-qa | One pass or fail result per criterion | `specs/main-qa.json`, `screenshots/` |
| review | `Review round k: approve/changes` | `specs/main-review-*.json` |
| ship | README and FACTORY.md update, push, fresh-clone check, then `DONE` | `FACTORY.md` |

New GitHub issues become jobs named `issue-N`. They go through the same stages and their commits say `Closes #N`.

## 6. Answer the factory's questions

When the factory is unsure, it prints a boxed question and the dashboard shows `waiting_on_human`. You can:

- type the answer in the factory's terminal and press Enter, or
- answer from any other shell:

  ```bash
  node bin/kiln.mjs questions
  node bin/kiln.mjs answer q1abc23 "Use soft delete"
  ```

If nobody answers within `KILN_ASK_TIMEOUT_MIN`, the factory uses its default on purpose. Either way, the answer goes into `decisions.md` and `questions.md`. Every human answer and every restart counts in `human_interventions`.

## 7. If it stops

The dashboard shows `blocked` and the log says why. Run the **same command again**. The factory resumes from `.kiln/state.json` and keeps the work already done. The restart is counted as a human intervention.

## 8. The finish

The factory reports `done` after the final push and the fresh-clone check. If `--watch-until` is set, it keeps polling for issues. When a new issue arrives, it goes back to `working`, which clears the finish time until it sends `done` again.
