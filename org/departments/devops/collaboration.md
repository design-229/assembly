# DevOps & Infrastructure: collaboration

## Inputs

- from Software Architecture & Engineering: Reviewed code, build and test commands, architecture notes and infrastructure needs (git repository and board task)
- from QA & Software Testing: QA release verdict and known-issue list (QA verdict on the board task)
- from Security, Risk & Compliance: Security sign-off, open findings and accepted risks (security review result)
- from Project & Delivery Management: Release calendar, release scope and sign-off requirements (delivery plan and release record)
- from Data & Artificial Intelligence: Data pipeline and model-serving deployment needs (data and AI review findings)
- from Documentation & Technical Communication: Published documentation to ship with the release (documentation handoff)

## Outputs

- to Software Architecture & Engineering: Pipeline failures, fresh-clone failures and environment constraints to fix (approved by DevOps Team Lead (`devops-team-lead`))
- to Security, Risk & Compliance: Pipeline, secret-handling and infrastructure configuration for review (approved by Head of DevOps (`devops-head`))
- to Project & Delivery Management: Release notes, deployment record and rollback plan (approved by Release Manager (`devops-release-manager`))
- to QA & Software Testing: Stable test environments and build artefacts to test against (approved by Environment Manager (`devops-environment-manager`))
- to Documentation & Technical Communication: Operational runbooks and deployment notes for user and operator docs (approved by DevOps Manager (`devops-manager`))

## Dependencies

- A QA release verdict from `dept:qa` and a security sign-off from `dept:security` before any deployment.
- Reproducible build, test and install commands from `dept:engineering`.
- Release scheduling and stakeholder sign-off from `dept:delivery`.
