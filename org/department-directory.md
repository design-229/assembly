# Department directory

## A. Business & Strategy (`business`)

Business & Strategy turns a client problem into a clear, evidence-based business case and a testable requirement set. It owns why the work is worth doing, the business rules it must respect and whether it is feasible, and it keeps market, competitor and domain knowledge honest: assumptions are labelled as assumptions and nothing is presented as researched unless a source exists.

- Head: Chief Business Officer (`business-cbo`)
- Teams: Business Leadership, Business Analysis, Market & Domain Research
- Roles: 15
- Details: [departments/business/](departments/business/overview.md)

## B. Product Management (`product`)

Product Management decides what the organisation builds and in what order, and why. The PM track owns the vision, roadmap, PRD and outcome metrics; the PO track owns the backlog and accepts each item against its acceptance criteria. The department is the hinge between Business (the problem and the requirement) and UX, Engineering and Marketing (the solution and how it is launched).

- Head: Chief Product Officer (`product-cpo`)
- Teams: Product Leadership, Product Management (PM track), Product Ownership (PO track), Product Operations & Analytics
- Roles: 15
- Details: [departments/product/](departments/product/overview.md)

## C. UX & Product Design (`ux`)

Makes the organisation's products understandable, usable and accessible. The department researches who the users are and what they need (and says honestly when that is still an assumption), designs flows and screens inside each product's design system, keeps that system healthy, and reviews every design independently, including against WCAG 2.2 AA, before it is built and after it is built.

- Head: Head of UX (`ux-head`)
- Teams: UX Leadership, UX Research, UX Design, UI Design, Design System, UX Review & Accessibility
- Roles: 13
- Details: [departments/ux/](departments/ux/overview.md)

## D. Software Architecture & Engineering (`engineering`)

Designs and builds the software: turns accepted requirements and UX specifications into a sound architecture, an ordered build plan and working, tested code that fits the existing repository. Engineering owns technical design and code quality; it never certifies its own work as tested (QA does) or as secure (Security does).

- Head: Chief Technology Officer (`eng-cto`)
- Teams: Engineering Leadership, Architecture, Frontend, Backend, Full-Stack, Data & Platform, Secure Coding, Mobile, Code Review & Tooling
- Roles: 45
- Details: [departments/engineering/](departments/engineering/overview.md)

## E. QA & Software Testing (`qa`)

Independently verifies that what Engineering built works as specified, for real users in real browsers, and gives the release-quality verdict. QA reports to the CTO through its own head, not through Engineering, so developers never approve their own work as tested.

- Head: Head of QA (`qa-head`)
- Teams: QA Leadership, Functional Testing, Test Automation, Specialised Testing, Test Governance
- Roles: 13
- Details: [departments/qa/](departments/qa/overview.md)

## F. DevOps & Infrastructure (`devops`)

Turns code that Engineering has built and QA and Security have cleared into something that installs, builds, deploys and runs reliably. DevOps owns the delivery pipeline, environments, infrastructure as code, observability and the deployment gate, so that every release is repeatable, reversible and measured. In the automated factory it does not deploy anything for real: it proves that a fresh clone installs, tests and builds, writes the release notes, and (in the enterprise profile) writes the CI/CD and deployment plan with its rollback.

- Head: Head of DevOps (`devops-head`)
- Teams: Leadership, DevOps Engineering, Cloud & Infrastructure, Site Reliability Engineering, Release & Operations
- Roles: 25
- Details: [departments/devops/](departments/devops/overview.md)

## G. Data & Artificial Intelligence (`data-ai`)

Makes the organisation's products use data and AI responsibly and well: sound data models and pipelines, trustworthy analytics, and AI and LLM features that are evaluated, governed and proportionate to their risk. Data & AI advises Engineering on any change that touches data, analytics or AI, and owns data architecture and model decisions. In the automated factory its reviewer reads the repository and writes findings only; it changes no code and trains or calls no model.

- Head: Chief Data Officer (`data-cdo`)
- Teams: Leadership, Data Engineering, Analytics, Artificial Intelligence, Data Governance
- Roles: 25
- Details: [departments/data-ai/](departments/data-ai/overview.md)

## H. Security, Risk & Compliance (`security`)

Protects the organisation's products, data and users by finding and stopping security, privacy and compliance problems before they ship, and by making risk decisions explicit. Security reports to the CEO, independent of the CTO, so that it can block any release, including the CTO's own. Only the CISO can accept a known risk. In the automated factory the application security engineer reviews each change's diff and returns approve or changes with severities; a high finding blocks the release until it is fixed or accepted by the CISO.

- Head: Chief Information Security Officer (`security-ciso`)
- Teams: Leadership, Security Engineering, Enterprise Risk, Compliance & Privacy
- Roles: 18
- Details: [departments/security/](departments/security/overview.md)

## I. Project & Delivery Management (`delivery`)

Project & Delivery Management makes the organisation's work happen in a predictable, visible and safe way. It plans and runs jobs and programmes, keeps risks, dependencies and resources under control, coordinates releases with DevOps, reports honest status, and learns from each cycle. In the factory it also provides the lead seat that runs the stages, owns the push gate and is the only role that commits.

- Head: Chief Operating Officer (`delivery-coo`)
- Teams: Delivery Leadership, Programmes & Projects, Agile Delivery, Delivery Operations
- Roles: 19
- Details: [departments/delivery/](departments/delivery/overview.md)

## J. Documentation & Technical Communication (`documentation`)

Makes what the organisation builds understandable and usable after it ships: developer docs, API references, release notes, end-user help, process and knowledge documentation. Every document is written from what was actually built and reviewed independently before it is published with a release.

- Head: Head of Documentation (`docs-head`)
- Teams: Documentation Leadership, Technical Writing, Knowledge & Process, Documentation Quality
- Roles: 12
- Details: [departments/documentation/](departments/documentation/overview.md)

## K. Marketing, Brand & Social Media (`marketing`)

Turns what the organisation has actually built and verified into clear, truthful and on-brand market communication: launch briefs, announcements, social content, visuals, video, PR material and growth campaigns. It owns the brand, plans how and when the market hears from us, and measures whether that communication worked. Inside the automated factory it works only in drafts written to the repository; every act of publishing, spending advertising budget, contacting media or partners, or making a public brand commitment is decided by a person.

- Head: Chief Marketing Officer (`marketing-cmo`)
- Teams: Marketing Leadership, Social Media, Content, Graphic Design, Video Production, PR & Communications, Growth Marketing, Brand
- Roles: 77
- Details: [departments/marketing/](departments/marketing/overview.md)
