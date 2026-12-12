# Cross-department collaboration

## Business & Strategy

Receives:
- from **Project & Delivery Management**: Problem statement, job brief, deadlines and the person to ask questions to (job intake on the task board)
- from **Product Management**: Product vision, roadmap themes and scope decisions that bound the analysis (PRD and roadmap documents)
- from **Marketing, Brand & Social Media**: Market positioning, audience segments and launch constraints relevant to the business case (positioning brief)
- from **Data & Artificial Intelligence**: Usage and market data extracts, with their quality caveats (data request handoff)
- from **Security, Risk & Compliance**: Regulatory and compliance obligations (GDPR, sector rules) that become business rules (compliance requirements note)
- from **Documentation & Technical Communication**: Glossary and documentation standards so business terms are used consistently (shared glossary)

Delivers:
- to **Product Management**: Testable specification and BRD with acceptance criteria, open questions and defaults (approved by Business Manager (`business-manager`))
- to **Marketing, Brand & Social Media**: Market and competitive briefs, target segments and value proposition inputs (approved by Business Director (`business-director`))
- to **Project & Delivery Management**: Feasibility, business risks and effort drivers for planning and the risk register (approved by Business Manager (`business-manager`))
- to **UX & Product Design**: Actors, business process models and business rules that shape flows (approved by Business Manager (`business-manager`))
- to **QA & Software Testing**: Acceptance criteria traceable to requirements, for test design (approved by Business Manager (`business-manager`))
- to **Documentation & Technical Communication**: Business glossary and rule descriptions for user and admin documentation (approved by Business Consultant (`business-consultant`))

Dependencies:
- A person who can answer business questions (through the dashboard in the factory); unanswered questions fall back to the stated default.
- Product for prioritisation and acceptance of the specification.
- Security and compliance for the legal and regulatory obligations that become business rules.
- Delivery for the job brief, timeline and escalation path.

## Product Management

Receives:
- from **Business & Strategy**: Approved spec / BRD with requirements, acceptance criteria, open questions and defaults; market and competitive briefs (spec handoff)
- from **UX & Product Design**: Research assumptions, flows and design options with their trade-offs (design review)
- from **Software Architecture & Engineering**: Effort estimates, technical constraints and architecture options (planning handoff)
- from **QA & Software Testing**: QA verdicts and defects mapped to acceptance criteria (QA report)
- from **Data & Artificial Intelligence**: Product usage metrics and experiment results (analytics report)
- from **Marketing, Brand & Social Media**: Market feedback, positioning constraints and launch timing (launch planning handoff)
- from **Project & Delivery Management**: Capacity, timeline and delivery risks (delivery plan)

Delivers:
- to **UX & Product Design**: Accepted spec and PRD with priorities and success metrics for design (approved by Product Management Manager (`product-pm-manager`))
- to **Software Architecture & Engineering**: Ordered, accepted backlog items with acceptance criteria (approved by Product Owner – Senior (`product-po-senior`))
- to **QA & Software Testing**: Acceptance criteria as the basis for test design and the definition of done (approved by Product Owner – Senior (`product-po-senior`))
- to **Marketing, Brand & Social Media**: Release value statement, audience and launch-ready feature list (only accepted features) (approved by Product Director (`product-director`))
- to **Business & Strategy**: Spec acceptance decisions, returned items with reasons, and scope-change requests for impact analysis (approved by Product Owner – Senior (`product-po-senior`))
- to **Project & Delivery Management**: Roadmap, scope decisions and priority order for planning (approved by Product Management Manager (`product-pm-manager`))
- to **Documentation & Technical Communication**: Feature descriptions and release scope for user documentation and release notes (approved by Product Owner – Senior (`product-po-senior`))

Dependencies:
- Business for requirements and acceptance criteria worth accepting.
- UX and Engineering for feasibility and effort to make scope trade-offs honestly.
- QA for an independent verdict before the PO accepts an item as done.
- Data & AI for metrics; without data, success metrics are stated as targets with no baseline.

## UX & Product Design

Receives:
- from **Product Management**: Spec, PRD, user stories and acceptance criteria for the screens to design (handoff on the task board)
- from **Business & Strategy**: Business context, domain rules and competitive insight that shape user assumptions (document shared through product)
- from **Software Architecture & Engineering**: Architecture, API contracts and the design-system component code (architecture document and repository)
- from **Marketing, Brand & Social Media**: Brand guidelines and terminology used in public messaging (brand document)
- from **QA & Software Testing**: Accessibility and usability defects found in testing (board task)
- from **Project & Delivery Management**: Delivery plan, priorities and dates for design work (delivery plan)

Delivers:
- to **Software Architecture & Engineering**: Approved UX specification: layout from named components, states, interactions, copy and accessibility notes (approved by UX Team Lead (`ux-team-lead`))
- to **Product Management**: Research assumptions and validation plan; design implications for scope (approved by UX Research Manager (`ux-research-manager`))
- to **QA & Software Testing**: Accessibility verdict and findings for the change; states and copy to test against (approved by Accessibility Specialist (`ux-accessibility-specialist`))
- to **Marketing, Brand & Social Media**: Product screens, terminology and visual assets for launch material (approved by UX Manager (`ux-manager`))
- to **Documentation & Technical Communication**: UI copy, terminology list and screen descriptions for user docs (approved by UX Team Lead (`ux-team-lead`))
- to **Project & Delivery Management**: Design status, design risks and review outcomes (approved by UX Manager (`ux-manager`))

Dependencies:
- A clear spec and acceptance criteria from product before design starts.
- The target repository's design-system components and docs; the factory designer cannot add new ones.
- A running build of the app for accessibility review (standard profile and above).
- Engineering availability to fix accessibility findings before release.

## Software Architecture & Engineering

Receives:
- from **Business & Strategy**: Requirements with Given/When/Then acceptance criteria and business rules (document (specification))
- from **Product Management**: Accepted backlog items, PRD scope and priority (handoff)
- from **UX & Product Design**: UX spec: screens, states, copy, interactions and accessibility notes (document (UX spec))
- from **QA & Software Testing**: Failed acceptance checks with reproduction steps and screenshots (board task (fix))
- from **Security, Risk & Compliance**: Security review findings and architecture consultation from the security architect (document (review))
- from **Data & Artificial Intelligence**: Data and AI design guidance when a job touches analytics or models (document (data-ai review))
- from **DevOps & Infrastructure**: Fresh-clone and pipeline failures, environment constraints (handoff)
- from **Project & Delivery Management**: Run priorities, standing instructions and deadlines (board task)

Delivers:
- to **QA & Software Testing**: Built and checked change, ready for independent browser testing (approved by Technical Lead (`eng-technical-lead`))
- to **DevOps & Infrastructure**: Reviewed change plus migrations and build commands for release (approved by Software Architect (`eng-software-architect`))
- to **Security, Risk & Compliance**: Diff and design for security review (approved by Software Architect (`eng-software-architect`))
- to **UX & Product Design**: Implementation feedback on unbuildable or incomplete UX details (approved by Technical Lead (`eng-technical-lead`))
- to **Product Management**: Technical feasibility, effort and risk on scope (approved by Chief Architect (`eng-chief-architect`))
- to **Data & Artificial Intelligence**: Operational schema and read access guidance (approved by Database Engineer – Senior (`eng-database-engineer-senior`))
- to **Documentation & Technical Communication**: API contracts, commands and migration notes for docs (approved by Software Architect (`eng-software-architect`))
- to **Project & Delivery Management**: Task status, failed attempts and technical risks (approved by Engineering Manager (`eng-manager`))

Dependencies:
- An accepted specification with testable acceptance criteria before architecture starts.
- A UX spec for any job with screens before frontend tasks are planned.
- QA independence: test verdicts come from the QA department, never from engineers.
- Security owns the security architect and application security; Engineering consults them.
- DevOps owns platform engineering, pipelines and deployment.

## QA & Software Testing

Receives:
- from **Software Architecture & Engineering**: A built change whose checks pass, plus the running app (handoff)
- from **Business & Strategy**: Requirements with Given/When/Then acceptance criteria (document (specification))
- from **Product Management**: Accepted scope and UAT ownership (handoff)
- from **UX & Product Design**: UX spec with states and copy, and accessibility notes (document (UX spec))
- from **Security, Risk & Compliance**: Security regression checks to run (document)
- from **Project & Delivery Management**: Release schedule and test windows (board task)

Delivers:
- to **Software Architecture & Engineering**: Failed criteria with steps and screenshots, as fix tasks (approved by QA Engineer – Senior (`qa-engineer-senior`))
- to **DevOps & Infrastructure**: QA verdict for the deployment and release gates (approved by QA Manager (`qa-manager`))
- to **Security, Risk & Compliance**: Observed behaviour suggesting data exposure or access-control gaps (approved by QA Team Lead (`qa-team-lead`))
- to **Product Management**: UAT results and acceptance evidence (approved by UAT Coordinator (`qa-uat-coordinator`))
- to **UX & Product Design**: Accessibility test findings mapped to WCAG criteria (approved by Accessibility Testing Specialist (`qa-accessibility-testing-specialist`))
- to **Project & Delivery Management**: Quality status and open blockers for reporting (approved by QA Manager (`qa-manager`))
- to **Documentation & Technical Communication**: Test summary reports and known issues (approved by Test Strategy Manager (`qa-test-strategy-manager`))

Dependencies:
- A running build from Engineering with passing checks.
- Testable acceptance criteria from Business and Product.
- Seed users and data in the repository to sign in with.
- Security owns security and penetration testing; QA only runs security regression.

## DevOps & Infrastructure

Receives:
- from **Software Architecture & Engineering**: Reviewed code, build and test commands, architecture notes and infrastructure needs (git repository and board task)
- from **QA & Software Testing**: QA release verdict and known-issue list (QA verdict on the board task)
- from **Security, Risk & Compliance**: Security sign-off, open findings and accepted risks (security review result)
- from **Project & Delivery Management**: Release calendar, release scope and sign-off requirements (delivery plan and release record)
- from **Data & Artificial Intelligence**: Data pipeline and model-serving deployment needs (data and AI review findings)
- from **Documentation & Technical Communication**: Published documentation to ship with the release (documentation handoff)

Delivers:
- to **Software Architecture & Engineering**: Pipeline failures, fresh-clone failures and environment constraints to fix (approved by DevOps Team Lead (`devops-team-lead`))
- to **Security, Risk & Compliance**: Pipeline, secret-handling and infrastructure configuration for review (approved by Head of DevOps (`devops-head`))
- to **Project & Delivery Management**: Release notes, deployment record and rollback plan (approved by Release Manager (`devops-release-manager`))
- to **QA & Software Testing**: Stable test environments and build artefacts to test against (approved by Environment Manager (`devops-environment-manager`))
- to **Documentation & Technical Communication**: Operational runbooks and deployment notes for user and operator docs (approved by DevOps Manager (`devops-manager`))

Dependencies:
- A QA release verdict from `dept:qa` and a security sign-off from `dept:security` before any deployment.
- Reproducible build, test and install commands from `dept:engineering`.
- Release scheduling and stakeholder sign-off from `dept:delivery`.

## Data & Artificial Intelligence

Receives:
- from **Software Architecture & Engineering**: Specs, architecture notes and diffs for changes touching data, analytics or AI (git repository and board task)
- from **Product Management**: Product metrics, analytics needs and AI feature intent (PRD and backlog items)
- from **Business & Strategy**: Business questions and KPIs that analytics must answer (business requirements)
- from **Security, Risk & Compliance**: Privacy, data classification and compliance requirements (security policy and review findings)
- from **DevOps & Infrastructure**: Pipeline and environment capabilities for data and model workloads (platform documentation)

Delivers:
- to **Software Architecture & Engineering**: Data and AI review findings and approved data models and AI designs (approved by AI Architect (`data-ai-architect`))
- to **Security, Risk & Compliance**: Personal-data inventory and privacy questions raised in reviews (approved by Data Governance Manager (`data-governance-manager`))
- to **Product Management**: Analytics, metric definitions and AI evaluation results (approved by Data Science Manager (`data-science-manager`))
- to **DevOps & Infrastructure**: Deployment and monitoring needs of data pipelines and models (approved by AI Engineering Manager (`data-ai-engineering-manager`))
- to **Documentation & Technical Communication**: Data dictionaries and AI behaviour notes for documentation (approved by Data Governance Manager (`data-governance-manager`))

Dependencies:
- Engineering owns operational databases (`dept:engineering`); Data & AI consults on their models.
- Security owns privacy and regulatory compliance (`dept:security`).
- DevOps runs the pipelines and environments data and model workloads deploy to (`dept:devops`).

## Security, Risk & Compliance

Receives:
- from **Software Architecture & Engineering**: Diffs, architecture notes and dependency manifests for each change (git repository and board task)
- from **QA & Software Testing**: Security regression results and suspected vulnerabilities found in testing (QA verdict and defect reports)
- from **DevOps & Infrastructure**: Pipeline, secret-handling and infrastructure configuration (deployment plan and configuration files)
- from **Data & Artificial Intelligence**: Personal-data inventories and AI risk findings (data and AI review findings)
- from **Business & Strategy**: Regulatory context and contractual security obligations (business requirements)

Delivers:
- to **Software Architecture & Engineering**: Security findings with severities and required fixes (approved by Application Security Engineer (`security-appsec-engineer`))
- to **QA & Software Testing**: Security verdict and security regression cases to add (approved by Security Manager (`security-manager`))
- to **DevOps & Infrastructure**: Security sign-off for the deployment gate and pipeline hardening requirements (approved by Application Security Engineer (`security-appsec-engineer`))
- to **Data & Artificial Intelligence**: Privacy and compliance rulings on personal-data and AI use (approved by Compliance Manager (`security-compliance-manager`))
- to **Project & Delivery Management**: Accepted risks and their conditions for the project risk register (approved by Chief Information Security Officer (`security-ciso`))

Dependencies:
- A reviewable diff and architecture notes from `dept:engineering`.
- The deployment gate in `dept:devops` enforces the security verdict.
- QA (`dept:qa`) runs security regression; Security owns security testing and penetration tests.

## Project & Delivery Management

Receives:
- from **Business & Strategy**: Problem statements, feasibility notes and business risks (job intake)
- from **Product Management**: Roadmap, accepted scope and priority order (planning handoff)
- from **UX & Product Design**: Design stage outputs, research plans and their timing needs (stage results on the board)
- from **Software Architecture & Engineering**: Architecture, task plan, estimates and build results (stage results and task board)
- from **QA & Software Testing**: QA verdicts, defect counts and release-readiness (QA report)
- from **DevOps & Infrastructure**: Deployment plans, environment status and deployment approvals (release checklist)
- from **Data & Artificial Intelligence**: Data and AI review outcomes and data-dependency risks (review result)
- from **Security, Risk & Compliance**: Security verdicts, blockers and accepted risks (security review result)
- from **Documentation & Technical Communication**: Documentation readiness for the release (docs stage result)
- from **Marketing, Brand & Social Media**: Launch dates and launch dependencies (documents only) (launch brief)

Delivers:
- to **Business & Strategy**: Delivery status and risks affecting business commitments (approved by Delivery Director (`delivery-director`))
- to **Product Management**: Capacity, delivery forecast, scope risks and the retrospective's next-cycle backlog (approved by Delivery Director (`delivery-director`))
- to **UX & Product Design**: Stage schedule and questions answered by people for design (approved by Agile Delivery Manager (Factory Lead) (`delivery-agile-delivery-manager`))
- to **Software Architecture & Engineering**: Stage assignments, push-gate results and people's answers (approved by Agile Delivery Manager (Factory Lead) (`delivery-agile-delivery-manager`))
- to **QA & Software Testing**: Test windows, release candidates and the defect list for the retrospective (approved by Agile Delivery Manager (Factory Lead) (`delivery-agile-delivery-manager`))
- to **DevOps & Infrastructure**: Release calendar and sign-off record required before deployment (approved by Delivery Director (`delivery-director`))
- to **Data & Artificial Intelligence**: Schedule and scope for data and AI reviews (approved by Program Manager (`delivery-program-manager`))
- to **Security, Risk & Compliance**: Release candidates and timelines for security review; escalated risks (approved by Program Manager (`delivery-program-manager`))
- to **Documentation & Technical Communication**: Release scope and deadlines for documentation (approved by Program Manager (`delivery-program-manager`))
- to **Marketing, Brand & Social Media**: Confirmed release status so launch documents match what was actually shipped (approved by Delivery Director (`delivery-director`))

Dependencies:
- Every department's stage results arriving on the board with an honest verdict.
- QA and Security verdicts before release; Delivery never overrides them.
- DevOps for deployment approval and environment status.
- A person reachable through the dashboard for questions; defaults apply when they are not.

## Documentation & Technical Communication

Receives:
- from **Software Architecture & Engineering**: Diff, code, tests and API contracts of the change (repository)
- from **Product Management**: Spec, requirements and release scope (handoff on the task board)
- from **UX & Product Design**: UI copy, terminology list and screen descriptions (UX specification)
- from **DevOps & Infrastructure**: Commands, settings, migrations and deployment notes (deployment plan)
- from **QA & Software Testing**: Known issues and limitations confirmed in testing (QA report)
- from **Project & Delivery Management**: Release plan and documentation deadlines (delivery plan)
- from **Security, Risk & Compliance**: Security notes and configuration guidance that must be documented (security review)
- from **Data & Artificial Intelligence**: Data and model behaviour notes for features that use them (data and AI review)
- from **Business & Strategy**: Business rules and process descriptions for process documentation (business requirements document)

Delivers:
- to **Software Architecture & Engineering**: Updated README and developer docs in the repository (approved by Documentation Quality Reviewer (`docs-quality-reviewer`))
- to **DevOps & Infrastructure**: Release notes shipped with the release (approved by Documentation Manager (`docs-manager`))
- to **Marketing, Brand & Social Media**: Accurate feature facts and release summaries for launch material (approved by Documentation Manager (`docs-manager`))
- to **Product Management**: Feature overviews and documentation gaps found against scope (approved by Documentation Quality Reviewer (`docs-quality-reviewer`))
- to **Project & Delivery Management**: Documentation status per release and process documentation (approved by Documentation Manager (`docs-manager`))
- to **Business & Strategy**: Process documentation and SOPs (approved by Documentation Manager (`docs-manager`))

Dependencies:
- A finished, tested diff from engineering; docs describe what shipped, not what was planned.
- UX terminology so help matches the interface.
- Engineering answers to questions about behaviour before the release date.

## Marketing, Brand & Social Media

Receives:
- from **Product Management**: PRD, release scope, positioning, target users and the accepted feature list for the launch (document in the repository / handoff)
- from **Business & Strategy**: Market positioning, target segments, competitive context and commercial goals for campaigns (document / handoff)
- from **UX & Product Design**: Design system, approved screens and UI screenshots for product visuals, plus UX content guidelines (design files / handoff)
- from **Software Architecture & Engineering**: Summary of what actually shipped in the change, to keep claims within what was built (release notes / message_team)
- from **QA & Software Testing**: QA verdict and the list of verified behaviour, so only tested features are announced (QA report)
- from **Security, Risk & Compliance**: Review of any security, privacy or compliance claim before it appears in content (review request / board task)
- from **Data & Artificial Intelligence**: Analytics definitions and, where a person has provided them, real performance data; review of AI-related claims (report / handoff)
- from **Documentation & Technical Communication**: Release notes, terminology and user documentation that copy must agree with (document in the repository)
- from **Project & Delivery Management**: Release calendar, launch dates, status and risks that constrain the publishing plan (status report / board task)

Delivers:
- to **Product Management**: Launch brief, market feedback and campaign results that inform the roadmap (approved by Marketing Manager (`marketing-manager`))
- to **Business & Strategy**: Campaign performance, market signals and brand health findings (approved by Marketing Director (`marketing-director`))
- to **UX & Product Design**: Brand guidelines and visual identity updates to keep product UI and marketing consistent (approved by Head of Brand (`marketing-head-of-brand`))
- to **Documentation & Technical Communication**: Approved messaging, product naming and terminology for release notes and guides (approved by Head of Content (`marketing-head-of-content`))
- to **Project & Delivery Management**: Marketing launch readiness, asset status and items waiting on a person's publishing decision (approved by Marketing Manager (`marketing-manager`))
- to **Security, Risk & Compliance**: Draft public statements touching security or privacy, sent for review before approval (approved by Head of Communications (`marketing-head-of-communications`))
- to **Data & Artificial Intelligence**: Measurement plans and tracking requirements for campaigns (approved by Marketing Analyst (`marketing-analyst`))

Dependencies:
- A shipped, QA-verified change and its release notes before any launch content is written.
- Product positioning and Business segment definitions before campaign objectives are set.
- UX design system and screens for product visuals.
- Security review for any claim about security, privacy or compliance.
- A person for every publishing, ad-spend, media contact and public brand commitment decision.
