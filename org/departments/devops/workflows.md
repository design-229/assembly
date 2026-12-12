# DevOps & Infrastructure: workflows

1. Engineering hands over a change that has passed checks and code review; `devops-release-manager` opens the release record.
2. In the enterprise profile, `devops-engineer-senior` writes the CI/CD and deployment plan with a rollback plan; no real deployment happens.
3. QA (`dept:qa`) supplies its release verdict and Security (`dept:security`) its sign-off; the deployment gate stays closed until both are present.
4. `devops-release-manager` writes the release notes and runs the fresh-clone install, test and build; a failure goes back to be fixed before ship.
5. `devops-release-manager` (or `devops-head` for exceptions) approves deployment; Delivery (`dept:delivery`) records the release sign-off.
6. SRE watches service health against SLOs after release and opens incidents and post-incident reviews when budgets burn.
