# QA & Software Testing: collaboration

## Inputs

- from Software Architecture & Engineering: A built change whose checks pass, plus the running app (handoff)
- from Business & Strategy: Requirements with Given/When/Then acceptance criteria (document (specification))
- from Product Management: Accepted scope and UAT ownership (handoff)
- from UX & Product Design: UX spec with states and copy, and accessibility notes (document (UX spec))
- from Security, Risk & Compliance: Security regression checks to run (document)
- from Project & Delivery Management: Release schedule and test windows (board task)

## Outputs

- to Software Architecture & Engineering: Failed criteria with steps and screenshots, as fix tasks (approved by QA Engineer – Senior (`qa-engineer-senior`))
- to DevOps & Infrastructure: QA verdict for the deployment and release gates (approved by QA Manager (`qa-manager`))
- to Security, Risk & Compliance: Observed behaviour suggesting data exposure or access-control gaps (approved by QA Team Lead (`qa-team-lead`))
- to Product Management: UAT results and acceptance evidence (approved by UAT Coordinator (`qa-uat-coordinator`))
- to UX & Product Design: Accessibility test findings mapped to WCAG criteria (approved by Accessibility Testing Specialist (`qa-accessibility-testing-specialist`))
- to Project & Delivery Management: Quality status and open blockers for reporting (approved by QA Manager (`qa-manager`))
- to Documentation & Technical Communication: Test summary reports and known issues (approved by Test Strategy Manager (`qa-test-strategy-manager`))

## Dependencies

- A running build from Engineering with passing checks.
- Testable acceptance criteria from Business and Product.
- Seed users and data in the repository to sign in with.
- Security owns security and penetration testing; QA only runs security regression.
