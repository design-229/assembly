# Security, Risk & Compliance: collaboration

## Inputs

- from Software Architecture & Engineering: Diffs, architecture notes and dependency manifests for each change (git repository and board task)
- from QA & Software Testing: Security regression results and suspected vulnerabilities found in testing (QA verdict and defect reports)
- from DevOps & Infrastructure: Pipeline, secret-handling and infrastructure configuration (deployment plan and configuration files)
- from Data & Artificial Intelligence: Personal-data inventories and AI risk findings (data and AI review findings)
- from Business & Strategy: Regulatory context and contractual security obligations (business requirements)

## Outputs

- to Software Architecture & Engineering: Security findings with severities and required fixes (approved by Application Security Engineer (`security-appsec-engineer`))
- to QA & Software Testing: Security verdict and security regression cases to add (approved by Security Manager (`security-manager`))
- to DevOps & Infrastructure: Security sign-off for the deployment gate and pipeline hardening requirements (approved by Application Security Engineer (`security-appsec-engineer`))
- to Data & Artificial Intelligence: Privacy and compliance rulings on personal-data and AI use (approved by Compliance Manager (`security-compliance-manager`))
- to Project & Delivery Management: Accepted risks and their conditions for the project risk register (approved by Chief Information Security Officer (`security-ciso`))

## Dependencies

- A reviewable diff and architecture notes from `dept:engineering`.
- The deployment gate in `dept:devops` enforces the security verdict.
- QA (`dept:qa`) runs security regression; Security owns security testing and penetration tests.
