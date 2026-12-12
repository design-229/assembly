# Software Architecture & Engineering: collaboration

## Inputs

- from Business & Strategy: Requirements with Given/When/Then acceptance criteria and business rules (document (specification))
- from Product Management: Accepted backlog items, PRD scope and priority (handoff)
- from UX & Product Design: UX spec: screens, states, copy, interactions and accessibility notes (document (UX spec))
- from QA & Software Testing: Failed acceptance checks with reproduction steps and screenshots (board task (fix))
- from Security, Risk & Compliance: Security review findings and architecture consultation from the security architect (document (review))
- from Data & Artificial Intelligence: Data and AI design guidance when a job touches analytics or models (document (data-ai review))
- from DevOps & Infrastructure: Fresh-clone and pipeline failures, environment constraints (handoff)
- from Project & Delivery Management: Run priorities, standing instructions and deadlines (board task)

## Outputs

- to QA & Software Testing: Built and checked change, ready for independent browser testing (approved by Technical Lead (`eng-technical-lead`))
- to DevOps & Infrastructure: Reviewed change plus migrations and build commands for release (approved by Software Architect (`eng-software-architect`))
- to Security, Risk & Compliance: Diff and design for security review (approved by Software Architect (`eng-software-architect`))
- to UX & Product Design: Implementation feedback on unbuildable or incomplete UX details (approved by Technical Lead (`eng-technical-lead`))
- to Product Management: Technical feasibility, effort and risk on scope (approved by Chief Architect (`eng-chief-architect`))
- to Data & Artificial Intelligence: Operational schema and read access guidance (approved by Database Engineer – Senior (`eng-database-engineer-senior`))
- to Documentation & Technical Communication: API contracts, commands and migration notes for docs (approved by Software Architect (`eng-software-architect`))
- to Project & Delivery Management: Task status, failed attempts and technical risks (approved by Engineering Manager (`eng-manager`))

## Dependencies

- An accepted specification with testable acceptance criteria before architecture starts.
- A UX spec for any job with screens before frontend tasks are planned.
- QA independence: test verdicts come from the QA department, never from engineers.
- Security owns the security architect and application security; Engineering consults them.
- DevOps owns platform engineering, pipelines and deployment.
