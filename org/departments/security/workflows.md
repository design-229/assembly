# Security, Risk & Compliance: workflows

1. Engineering (`dept:engineering`) finishes a change; after code review, `security-appsec-engineer` reviews the diff.
2. The reviewer returns approve or changes, with each finding rated high, medium or low.
3. High findings block the release: Engineering fixes them and the reviewer re-checks, or `security-ciso` records a risk acceptance after `security-enterprise-risk-manager` reviews it.
4. Privacy findings go to `security-privacy-specialist`; architecture-level findings go to `security-architect`.
5. The security verdict goes to QA (`dept:qa`) and DevOps (`dept:devops`); the deployment gate needs it.
6. Findings and accepted risks are entered in the risk register and reported to the CEO when above appetite.
