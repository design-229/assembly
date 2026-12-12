# Quality standards and gates

| Area | Standards | Gate in the factory |
|---|---|---|
| Business | Requirement accuracy, business alignment, documentation quality | Spec has testable acceptance criteria (analyst) |
| Product | Requirement completeness, business alignment, acceptance criteria | Product owner acceptance (`acceptance`, standard+); PRD approval (`product-scope`, enterprise) |
| UX | Usability, journey consistency, accessibility, interaction quality | UX spec before planning; accessibility review (`accessibility`, standard+) |
| UI | Visual consistency, design-system compliance (no restyling), responsive behaviour | Code review checks design-system rules |
| Engineering | Code quality, security, performance, maintainability | All checks pass; architect code review (`code`) |
| QA | Test coverage, defect validation, functional accuracy | Browser QA against every requirement (`qa-release`) |
| Security | Risk identification, security controls, compliance | Security review of the diff (`security`, standard+); high findings block |
| DevOps | Deployment reliability, infrastructure stability, monitoring | Fresh-clone install/test/build before ship; deployment plan (enterprise) |
| Documentation | Accuracy, clarity, completeness | Release notes and README from the real diff |
| Marketing | Brand consistency, content accuracy, creative quality | Creative review and marketing approval of drafts (enterprise); publishing always needs a person |
| Delivery | Plan realism, risks and dependencies visible | Risk register approval (`delivery-plan`, enterprise) |

Rules: reviewers are separate from creators; nobody approves their own work; high (critical) findings are resolved before final approval, or a role with risk-acceptance authority records the acceptance.
