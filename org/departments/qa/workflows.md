# QA & Software Testing: workflows

1. Receive requirements and acceptance criteria from `business`/`product`; `qa-test-analyst` checks testability.
2. When `engineering` hands over a build whose checks pass, the factory starts the app.
3. `qa-engineer-senior` signs in like a user and tests every criterion in a real browser, including edge cases and persistence.
4. Results go back as pass/fail with screenshots; failures become fix tasks for `engineering`.
5. Fixed criteria are retested; regression scope is chosen from the change.
6. `qa-team-lead` reviews the evidence; `qa-manager` approves the department verdict where the profile requires it.
7. The verdict feeds `devops` deployment and release gates; only `qa-head` can waive an open blocker, with a recorded reason.
