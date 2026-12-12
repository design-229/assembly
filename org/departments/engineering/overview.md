# D. Software Architecture & Engineering

Designs and builds the software: turns accepted requirements and UX specifications into a sound architecture, an ordered build plan and working, tested code that fits the existing repository. Engineering owns technical design and code quality; it never certifies its own work as tested (QA does) or as secure (Security does).

- Head: Chief Technology Officer (`eng-cto`)
- Roles: 45

## Teams

- **Engineering Leadership**, led by Chief Technology Officer (`eng-cto`): 4 roles
- **Architecture**, led by Chief Architect (`eng-chief-architect`): 8 roles
- **Frontend**, led by Frontend Developer – Senior (`eng-frontend-senior`): 7 roles
- **Backend**, led by Backend Developer – Senior (`eng-backend-senior`): 12 roles
- **Full-Stack**, led by Full-Stack Developer – Senior (`eng-fullstack-senior`): 3 roles
- **Data & Platform**, led by Database Engineer – Senior (`eng-database-engineer-senior`): 4 roles
- **Secure Coding**, led by Secure Coding Specialist (`eng-secure-coding-specialist`): 2 roles
- **Mobile**, led by iOS Developer (`eng-mobile-ios-developer`): 2 roles
- **Code Review & Tooling**, led by Code Reviewer – Senior (reviews for correctness, security, maintainability; never the author) (`eng-code-reviewer`): 3 roles

## Expected deliverables

- Architecture blueprint and decision records
- Ordered build task list with requirement links and tests
- Source changes with new automated tests
- Code review verdicts with rated issues
- Database migrations and seed data
- Secure coding and engineering standards

## Quality standards

- ISO 25010 quality attributes (functional suitability, reliability, security, maintainability, performance) are the review lens.
- OWASP ASVS level 2 controls in every change: validation at the boundary, ownership checks, parameterised queries, no secrets in code.
- WCAG 2.2 AA in every screen, built only from the repository's design system.
- No pre-existing test is changed, skipped or deleted; every change adds behaviour tests.
- No change ships without an independent approve verdict from an architect or technical lead who did not write it.
- Delivery measured with DORA metrics: lead time, deployment frequency, change failure rate and time to restore.

## Approvals

- Architecture: `eng-software-architect` in lean and standard; `eng-chief-architect` for cross-system designs in enterprise.
- Code: `eng-software-architect` or `eng-technical-lead`, never the author.
- Database migrations are reviewed by `eng-database-engineer-senior` before code approval.
- Engineering cannot approve QA, security, deployment or release decisions.

See also: [responsibilities](responsibilities.md) · [hierarchy](hierarchy.md) · [workflows](workflows.md) · [collaboration](collaboration.md)
