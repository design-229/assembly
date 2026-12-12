# Data & Artificial Intelligence: collaboration

## Inputs

- from Software Architecture & Engineering: Specs, architecture notes and diffs for changes touching data, analytics or AI (git repository and board task)
- from Product Management: Product metrics, analytics needs and AI feature intent (PRD and backlog items)
- from Business & Strategy: Business questions and KPIs that analytics must answer (business requirements)
- from Security, Risk & Compliance: Privacy, data classification and compliance requirements (security policy and review findings)
- from DevOps & Infrastructure: Pipeline and environment capabilities for data and model workloads (platform documentation)

## Outputs

- to Software Architecture & Engineering: Data and AI review findings and approved data models and AI designs (approved by AI Architect (`data-ai-architect`))
- to Security, Risk & Compliance: Personal-data inventory and privacy questions raised in reviews (approved by Data Governance Manager (`data-governance-manager`))
- to Product Management: Analytics, metric definitions and AI evaluation results (approved by Data Science Manager (`data-science-manager`))
- to DevOps & Infrastructure: Deployment and monitoring needs of data pipelines and models (approved by AI Engineering Manager (`data-ai-engineering-manager`))
- to Documentation & Technical Communication: Data dictionaries and AI behaviour notes for documentation (approved by Data Governance Manager (`data-governance-manager`))

## Dependencies

- Engineering owns operational databases (`dept:engineering`); Data & AI consults on their models.
- Security owns privacy and regulatory compliance (`dept:security`).
- DevOps runs the pipelines and environments data and model workloads deploy to (`dept:devops`).
