# Software Architecture & Engineering: responsibilities

- Designs the data model, API contracts and module boundaries before any build work is planned.
- Plans build work as small, ordered, testable tasks that engineers can deliver in parallel.
- Builds backend, frontend and data changes with automated tests, following the repository's patterns and the design system.
- Reviews every change independently before it ships; the author never approves.
- Owns operational databases, application performance and secure coding practice.
- Fixes failing checks, review findings and QA defects at the root cause.

## By role

### Chief Technology Officer

Sets the technology direction and engineering standards of the organisation and is accountable for software that is correct, secure, maintainable and delivered at a sustainable pace.

### Engineering Director

Turns the CTO's technology strategy into a staffed, funded and measurable engineering plan, and makes sure the teams can deliver it without burning out or cutting quality.

### Engineering Manager

Makes sure the build teams have clear work, the right people and a healthy way of working, so that what the technical lead plans is delivered predictably and to standard.

### Chief Architect

Owns architectural coherence across products: decisions are consistent, reversible where possible, documented, and fit the organisation's stack and risk appetite.

### Enterprise Architect

Keeps the application portfolio aligned with business capabilities so that new systems fill real gaps instead of duplicating existing ones.

### Solution Architect

Shapes a whole solution across systems so that scope, cost and non-functional requirements are understood before teams commit.

### Software Architect

Is the factory's architect seat: designs how a specification will be built in this repository before anyone plans or codes, and then independently reviews every change before it ships, so what reaches users is complete, correct, secure and consistent with the design. It writes no production code, which is what lets it review without bias.

### Application Architect

Keeps each application's internal structure clean, so features land in the right layer and the codebase stays cheap to change.

### Technical Architect

Makes sure designs will actually run reliably at the expected load, with the observability needed to operate them.

### Database Architect

Owns the soundness of operational data design so that data stays consistent, recoverable and fast as systems grow.

### Integration Architect

Ensures that integrations between systems are explicit, versioned and resilient to partner failure.

### Technical Lead

Is the factory's tech-lead seat: turns the specification, the architect's blueprint and the UX spec into a small, ordered set of build tasks on the task board, each with its area and its tests, so the engineers can work in parallel and every requirement is covered.

### Frontend Developer – Senior

Delivers complex frontend work and keeps the frontend team's code accessible, consistent with the design system and well tested.

### Frontend Developer – Mid

Owns routine frontend features end to end so senior developers can focus on complex work.

### Frontend Developer – Junior

Delivers small, well-scoped frontend changes under guidance while building core skills.

### Web Application Developer

Builds the glue of web applications (routing, navigation, session handling and data wiring) so features are reachable and behave consistently.

### Mobile Application Developer

Delivers mobile clients that share APIs with the web product and meet platform quality and accessibility expectations.

### Backend Developer – Senior

Delivers complex backend work and keeps the backend team's code secure, transactional and well tested.

### Backend Developer – Mid

Owns routine backend features end to end, freeing seniors for complex domain work.

### Backend Developer – Junior

Delivers small backend changes and fixes under supervision while learning the team's standards.

### API Developer

Keeps API surfaces consistent, documented and predictable for every client that consumes them.

### Microservices Engineer

Delivers service-based components that fail independently and can be deployed and scaled on their own.

### Integration Developer

Delivers reliable connections to external systems so partner failures do not become our outages.

### Full-Stack Developer – Senior

Is the factory's engineer seat: claims one task from the board at a time and delivers it completely, with tests, to the architecture and UX spec, so that the architect's review and the QA browser check find nothing to send back. Two instances run in parallel, usually one on backend and one on frontend tasks.

### Full-Stack Developer – Mid

Owns small end-to-end features so they reach users without a backend-frontend handoff.

### Full-Stack Developer – Junior

Contributes small changes across the stack under close review while learning to deliver complete features.

### Database Engineer – Senior

Owns the health of operational databases and the safety of every schema change; Data & AI consults it rather than running its own operational databases.

### Database Developer

Delivers routine database work (migrations, seed data, queries) so backend developers build on a correct schema.

### Data Modelling Specialist

Makes sure data models reflect the business rules precisely, so constraints, not code alone, protect data integrity.

### Performance Engineer

Finds and fixes performance bottlenecks in code, so the application meets its latency and resource targets.

### Secure Coding Specialist

Raises the security quality of code at the point it is written, so Security's review finds fewer issues and engineers fix the ones it does find quickly.
