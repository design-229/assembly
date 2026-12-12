# E. QA & Software Testing

Independently verifies that what Engineering built works as specified, for real users in real browsers, and gives the release-quality verdict. QA reports to the CTO through its own head, not through Engineering, so developers never approve their own work as tested.

- Head: Head of QA (`qa-head`)
- Roles: 25

## Teams

- **QA Leadership**, led by Head of QA (`qa-head`): 2 roles
- **Functional Testing**, led by QA Team Lead (`qa-team-lead`): 7 roles
- **Test Automation**, led by Test Automation Architect (`qa-test-automation-architect`): 5 roles
- **Specialised Testing**, led by QA Team Lead (`qa-team-lead`): 7 roles
- **Test Governance**, led by Test Strategy Manager (`qa-test-strategy-manager`): 4 roles

## Expected deliverables

- QA results per acceptance criterion with screenshots
- Defect reports with reproduction steps
- QA release verdict and readiness report
- Test strategy and traceability matrix
- Automated regression and API suites
- Specialised test reports (performance, accessibility, cross-browser, mobile)

## Quality standards

- ISTQB test process and ISO/IEC/IEEE 29119 documentation.
- ISO 25010 quality characteristics as the coverage model.
- WCAG 2.2 AA for accessibility testing.
- Every verdict is backed by observed evidence; no speculative defects.
- Independence: testers never verify their own code, and developers' test runs are not QA evidence.

## Approvals

- QA verdict and release readiness: `qa-engineer-senior` and `qa-manager`, reviewed by `qa-team-lead`.
- Waiving a QA blocker: `qa-head` only, with a recorded rationale.
- Accessibility findings are reviewed by `qa-accessibility-testing-specialist`; conformance is approved by UX.
- QA never approves code, architecture or security.

See also: [responsibilities](responsibilities.md) · [hierarchy](hierarchy.md) · [workflows](workflows.md) · [collaboration](collaboration.md)
