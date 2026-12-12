# Project & Delivery Management: workflows

1. Intake: a job arrives (problem statement, issue or dashboard request); `delivery-agile-delivery-manager` creates it on the board and selects the staffing profile.
2. Planning (enterprise): `delivery-pm-senior` writes the risk register and status report for the job; `delivery-director` reviews and approves them (matrix key delivery-plan, reviewed by `delivery-risk-dependency-manager`).
3. Execution: the agile delivery manager runs the stages in order (analysis, architecture, UX, plan, build tasks, checks and fixes, browser QA, review rounds, docs, ship), assigns seats and relays questions to people.
4. Push gate: checks must pass, a second check runs before every push, and gate verdicts required by the profile (acceptance, security, accessibility, QA) must be in; only then does the lead commit and push.
5. Release: `delivery-release-coordinator` keeps the release calendar and collects sign-offs; deployment itself is approved by DevOps (`devops-release-manager`), release sign-off by `delivery-director` (matrix key release).
6. Reporting: status goes to the dashboard every minute while a job runs; programme status goes to department heads weekly.
7. Close (enterprise): `delivery-reporting-analyst` writes the retrospective (what went well, defects found, next-cycle backlog).
