# F. DevOps & Infrastructure

Turns code that Engineering has built and QA and Security have cleared into something that installs, builds, deploys and runs reliably. DevOps owns the delivery pipeline, environments, infrastructure as code, observability and the deployment gate, so that every release is repeatable, reversible and measured. In the automated factory it does not deploy anything for real: it proves that a fresh clone installs, tests and builds, writes the release notes, and (in the enterprise profile) writes the CI/CD and deployment plan with its rollback.

- Head: Head of DevOps (`devops-head`)
- Roles: 25

## Teams

- **Leadership**, led by Head of DevOps (`devops-head`): 2 roles
- **DevOps Engineering**, led by DevOps Team Lead (`devops-team-lead`): 7 roles
- **Cloud & Infrastructure**, led by Infrastructure Architect (`devops-infrastructure-architect`): 7 roles
- **Site Reliability Engineering**, led by SRE Manager (`devops-sre-manager`): 5 roles
- **Release & Operations**, led by Release Manager (`devops-release-manager`): 4 roles

## Expected deliverables

- Release notes and a fresh-clone install, test and build result for every release
- CI/CD and deployment plans with rollback steps (enterprise profile, documents only)
- Infrastructure-as-code modules, environment inventory and configuration baselines
- SLO definitions, dashboards, alert rules and runbooks
- Incident reports and post-incident reviews with actions

## Quality standards

- A fresh clone of the main branch installs, tests and builds with the documented commands and nothing else.
- No deployment proceeds without a QA release verdict and a security sign-off; the deployment record names both.
- Every deployment plan has a tested or at least step-by-step rollback and a stated blast radius.
- Pipeline and delivery health is tracked with the four DORA metrics; operations follow ITIL 4 change and incident practices.
- Secrets never appear in the repository, logs or pipeline output.

## Approvals

- Deployment to any environment: `devops-release-manager` or `devops-head`, only after the QA verdict and security sign-off exist.
- Release coordination sign-off: `devops-release-manager` (shared with the Delivery Director).
- Exceptions to the deployment gate (for example an emergency fix): `devops-head`, with Security consulted and the risk recorded.

See also: [responsibilities](responsibilities.md) · [hierarchy](hierarchy.md) · [workflows](workflows.md) · [collaboration](collaboration.md)
