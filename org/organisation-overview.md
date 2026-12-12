# Assembly enterprise organisation

A reusable organisation of 11 departments for researching, planning, designing, building, testing, securing, deploying, documenting and marketing digital products. Every role is described here; only the roles a staffing profile names run as agents on a job.

- Departments: 11
- Roles: 276 (including the CEO)
- Roles that can run as agents: 24

| Dept | Name | Head | Roles |
|---|---|---|---|
| A | Business & Strategy | Chief Business Officer | 15 |
| B | Product Management | Chief Product Officer | 15 |
| C | UX & Product Design | Head of UX | 13 |
| D | Software Architecture & Engineering | Chief Technology Officer | 31 |
| E | QA & Software Testing | Head of QA | 25 |
| F | DevOps & Infrastructure | Head of DevOps | 25 |
| G | Data & Artificial Intelligence | Chief Data Officer | 25 |
| H | Security, Risk & Compliance | Chief Information Security Officer | 18 |
| I | Project & Delivery Management | Chief Operating Officer | 19 |
| J | Documentation & Technical Communication | Head of Documentation | 12 |
| K | Marketing, Brand & Social Media | Chief Marketing Officer | 77 |

## Seniority levels

| Level | Label | Experience | Authority |
|---|---|---|---|
| 1 | Junior / Associate | 0–3 years | Executes assigned work, follows department standards, submits everything for review, approves nothing. |
| 2 | Mid-level | 3–7 years | Owns routine tasks end to end, solves domain problems, peer-reviews and supports juniors; approves nothing alone. |
| 3 | Senior / Specialist | 8–12 years | Handles complex work, reviews junior and mid-level work, identifies risks, recommends; approves only where the approval matrix names the role. |
| 4 | Lead / Principal / Architect | 12–18 years | Sets team standards, distributes and validates work, resolves complex problems, approves team deliverables the matrix assigns. |
| 5 | Manager / Director / Head | 18–25 years | Department direction, priorities, resources and governance; resolves escalations; approves department-level decisions the matrix assigns. |
| 6 | Executive | 20–25+ years | Organisation-wide direction and strategic decisions; resolves major cross-department conflicts. |

## Staffing profiles (which roles run as agents)

### lean

Today's pipeline: the eight roles that have always run. The default.

- lead: Agile Delivery Manager (Factory Lead) (`delivery-agile-delivery-manager`)
- analyst: Business Analyst – Senior (`business-ba-senior`)
- architect: Software Architect (`eng-software-architect`)
- designer: UX Designer – Senior (`ux-designer-senior`)
- tech-lead: Technical Lead (`eng-technical-lead`)
- engineer: Full-Stack Developer – Senior (`eng-fullstack-senior`)
- qa: QA Engineer – Senior (`qa-engineer-senior`)
- release: Release Manager (`devops-release-manager`)

### standard

Lean plus independent sign-offs: the product owner accepts the spec, security and accessibility review the change, a technical writer writes the docs.

- lead: Agile Delivery Manager (Factory Lead) (`delivery-agile-delivery-manager`)
- analyst: Business Analyst – Senior (`business-ba-senior`)
- architect: Software Architect (`eng-software-architect`)
- designer: UX Designer – Senior (`ux-designer-senior`)
- tech-lead: Technical Lead (`eng-technical-lead`)
- engineer: Full-Stack Developer – Senior (`eng-fullstack-senior`)
- qa: QA Engineer – Senior (`qa-engineer-senior`)
- release: Release Manager (`devops-release-manager`)
- product-owner: Product Owner – Senior (`product-po-senior`)
- security: Application Security Engineer (`security-appsec-engineer`)
- accessibility: Accessibility Specialist (`ux-accessibility-specialist`)
- writer: Technical Writer – Senior (`docs-writer-senior`)

Gates: acceptance, security, accessibility

### enterprise

Standard plus every department's documents: PRD, research assumptions, data and AI review, deployment plan, risk register and status, launch brief, retrospective. Documents only: nothing is deployed, published or sent.

- lead: Agile Delivery Manager (Factory Lead) (`delivery-agile-delivery-manager`)
- analyst: Business Analyst – Senior (`business-ba-senior`)
- architect: Software Architect (`eng-software-architect`)
- designer: UX Designer – Senior (`ux-designer-senior`)
- tech-lead: Technical Lead (`eng-technical-lead`)
- engineer: Full-Stack Developer – Senior (`eng-fullstack-senior`)
- qa: QA Engineer – Senior (`qa-engineer-senior`)
- release: Release Manager (`devops-release-manager`)
- product-owner: Product Owner – Senior (`product-po-senior`)
- security: Application Security Engineer (`security-appsec-engineer`)
- accessibility: Accessibility Specialist (`ux-accessibility-specialist`)
- writer: Technical Writer – Senior (`docs-writer-senior`)
- product-manager: Product Manager – Senior (`product-pm-senior`)
- product-manager-approver: Product Management Manager (`product-pm-manager`)
- ux-researcher: UX Researcher – Senior (`ux-researcher-senior`)
- ux-research-approver: UX Research Manager (`ux-research-manager`)
- data-ai: AI Engineer – Senior (`data-ai-engineer-senior`)
- devops: DevOps Engineer – Senior (`devops-engineer-senior`)
- project-manager: Project Manager – Senior (`delivery-pm-senior`)
- delivery-approver: Delivery Director (`delivery-director`)
- content: Content Creator – Senior (`marketing-content-creator-senior`)
- creative-approver: Creative Director (`marketing-creative-director`)
- marketing-approver: Marketing Manager (`marketing-manager`)
- retrospective: Project Reporting Analyst (`delivery-reporting-analyst`)

Gates: product-scope, acceptance, security, accessibility, deployment, marketing-creative, marketing-campaign

## Merged roles

| Kept | Merged in | Why |
|---|---|---|
| Security Architect (`security-architect`) | Security Architect (Engineering) | One security architect, in Security; Engineering consults it. |
| Platform Engineer (`devops-platform-engineer`) | Platform Engineer (Engineering) | Platform engineering is run by DevOps. |
| Application Security Engineer (`security-appsec-engineer`) | Application Security Engineer (Engineering), Application Security Specialist (Security) | Same job; it lives in Security so it can block releases. |
| Database Engineer – Senior (`eng-database-engineer-senior`) | Database Specialist (Data & AI) | Operational databases are owned by Engineering; Data & AI consults. |
| Privacy Specialist (`security-privacy-specialist`) | Data Privacy Specialist (Data & AI) | Privacy is a Security and Compliance responsibility. |
| Regulatory Compliance Analyst (`security-regulatory-compliance-analyst`) | Data Compliance Analyst (Data & AI) | Same job as regulatory compliance. |
| Accessibility Specialist (`ux-accessibility-specialist`) | WCAG Specialist | WCAG is the accessibility specialist's standard. |
| Competitive Intelligence Analyst (`business-competitive-intelligence-analyst`) | Competitive Research Specialist (UX) | One competitive research owner; UX keeps user research. |
| Penetration Testing Specialist (`security-pentest-specialist`) | Security Testing Engineer (QA) | Security testing is owned by Security; QA runs security regression only. |
| Head of UX (`ux-head`) | UX Director | Same role. |
| Head of QA (`qa-head`) | QA Director | Avoids an empty management layer. |
| Head of DevOps (`devops-head`) | DevOps Director | Avoids an empty management layer. |
| Chief Data Officer (`data-cdo`) | Head of Data & AI | Same role. |
| Head of Communications (`marketing-head-of-communications`) | PR Director | Same role. |
| Delivery Director (`delivery-director`) | Program Director | Same role; programs are run by the Program Manager. |
| Engineering Manager (`eng-manager`) | Development Manager, Software Engineering Manager | Three titles for one job. |
| Technical Lead (`eng-technical-lead`) | Engineering Team Lead | Same job. |
| UX Content Designer (`ux-content-designer`) | UX Writer | Same job. |
| Brand Designer (`marketing-brand-designer`) | Brand Identity Designer | Same job. |
| Motion Graphic Designer (`marketing-motion-graphic-designer`) | Motion Graphics Editor | Same job. |
| Content Creator – Mid (`marketing-content-creator-mid`) | Content Writer | Same job at the same level. |
| Influencer Marketing Manager (`marketing-influencer-marketing-manager`) | Influencer Relations Specialist | Same job. |
| Business Analyst – Mid (`business-ba-mid`) | Requirements Analyst | Requirements analysis is the business analyst track. |
| Frontend Developer – Senior (`eng-frontend-senior`) | React Developer, Angular Developer | Frameworks are skills; frontend developers are told the repository's stack. |
| Paid Ads Specialist (`marketing-paid-ads-specialist`) | Google Ads Specialist, Social Media Ads Specialist | Ad channels are skills of one role. |
