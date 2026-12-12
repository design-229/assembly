# Approval matrix

Approval comes from this matrix, never from seniority alone. Nobody approves work they authored. Items marked "person" always need a person.

| Key | Area | Reviewers | Approvers | Also needs |
|---|---|---|---|---|
| `strategy` | Organisation strategy | Chief Business Officer, Chief Product Officer | Chief Executive Officer |  |
| `risk-escalation` | Risks above departmental appetite | Chief Information Security Officer | Chief Executive Officer |  |
| `business-requirements` | Business decisions: BRD, business rules, feasibility | Business Consultant | Business Manager, Business Director |  |
| `product-scope` | Product decisions: PRD, roadmap, scope changes | Product Manager – Senior | Product Management Manager, Product Director, Chief Product Officer |  |
| `acceptance` | Backlog items and acceptance criteria accepted as ready / done | Business Analyst – Senior | Product Owner – Senior |  |
| `design` | Design decisions: flows, screens, design system use | Principal Design Reviewer, UX Design Reviewer | UX Team Lead, UX Manager, Head of UX |  |
| `accessibility` | Accessibility conformance (WCAG 2.2 AA) | Accessibility Testing Specialist | Accessibility Specialist |  |
| `architecture` | Technical architecture | Solution Architect, Security Architect | Chief Architect, Software Architect |  |
| `code` | Code review (never the author) | Full-Stack Developer – Senior, Frontend Developer – Senior, Backend Developer – Senior | Software Architect, Technical Lead |  |
| `security` | Security and compliance sign-off; can block any release | Security Architect, Privacy Specialist | Application Security Engineer, Security Manager |  |
| `risk-acceptance` | Accepting a known security or compliance risk | Enterprise Risk Manager | Chief Information Security Officer |  |
| `qa-release` | QA verdict and release readiness | QA Team Lead | QA Engineer – Senior, QA Manager (waiver: Head of QA) |  |
| `deployment` | Deployment to any environment | DevOps Engineer – Senior | Release Manager, Head of DevOps | qa-release, security |
| `release` | Release coordination and delivery sign-off | Release Coordinator | Release Manager, Delivery Director |  |
| `data-ai` | Data architecture, AI and model decisions | AI Engineer – Senior, Data Governance Manager | AI Architect, Chief Data Officer |  |
| `documentation` | Documentation published with a release | Principal Technical Writer | Documentation Manager, Documentation Quality Reviewer |  |
| `delivery-plan` | Project plans, risk registers and status reports | Risk & Dependency Manager | Delivery Director, Program Manager |  |
| `marketing-content` | Content messaging and accuracy | Content Editor | Content Strategy Manager, Head of Content |  |
| `marketing-creative` | Creative quality of visual and video assets | Brand Quality Reviewer | Creative Director, Art Director |  |
| `marketing-video` | Video deliverables | Video Quality Reviewer | Video Production Manager |  |
| `marketing-social` | Social media plans and posts (approval to schedule, not to publish) | Social Media Strategist | Social Media Manager |  |
| `marketing-campaign` | Marketing campaigns | Marketing Strategist | Marketing Manager, Marketing Director |  |
| `external-communications` | PR, media and public brand statements | Crisis Communications Specialist | PR Manager, Head of Communications, a person |  |
| `publishing` | Publishing anything publicly, contacting media or partners | Social Media Manager | a person |  |
| `ad-spend` | Spending any advertising budget | Performance Marketing Manager | a person |  |
