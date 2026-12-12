# Organisation catalogue: format and how to add a role

The organisation lives in data, not code:

- `org/organisation.json`: the CEO, the 11 departments in order, seniority levels, the approval matrix and the staffing profiles (which roles run as agents).
- `org/departments/<department-id>/department.json`: one department: purpose, teams, workflow, handoffs and every role.
- Everything else under `org/` (the charts, directories and one `agents/<role-id>.md` per role) is **generated** by `node bin/assembly.mjs org build`. Do not edit generated files by hand; edit the JSON and rebuild.
- `node bin/assembly.mjs org check` validates the whole catalogue. The tests run the same check.

## department.json

```jsonc
{
  "id": "business",                    // one of the 11 department ids below
  "name": "Business & Strategy",
  "letter": "A",
  "head": "business-cbo",              // role id of the department head
  "purpose": "one paragraph",
  "responsibilities": ["..."],         // department-level
  "deliverables": ["..."],             // department-level
  "qualityStandards": ["..."],         // how this department's output is judged
  "teams": [ { "id": "leadership", "name": "Leadership", "lead": "business-cbo" } ],
  "workflow": [ "1. step ... (role ids in backticks are fine)" ],
  "inputs":  [ { "from": "product", "what": "...", "via": "handoff / document / board task" } ],
  "outputs": [ { "to": "product", "what": "...", "approvedBy": "<role id>" } ],
  "dependencies": ["..."],
  "approvals": ["what this department signs off, and who"],
  "roles": [ /* role objects, below */ ]
}
```

## Role object

Every field is required unless marked optional. Every string must be **specific to this role and level**; never paste the same sentence into several roles.

```jsonc
{
  "id": "business-ba-senior",          // <department-prefix>-<slug>, lowercase, unique in the whole organisation
  "title": "Business Analyst – Senior",
  "team": "analysis",                  // a team id of this department
  "level": 3,                          // 1 junior/associate · 2 mid · 3 senior/specialist · 4 lead/principal/architect · 5 manager/director/head · 6 executive
  "experience": "8–12 years",          // must match the level: 1 "0–3 years", 2 "3–7 years", 3 "8–12 years", 4 "12–18 years", 5 "18–25 years", 6 "20–25+ years"
  "reportsTo": "business-manager",     // role id; may be in another department only for heads (they report to an executive)
  "collaborates": ["business-process-analyst", "dept:product"],   // role ids in this department, or "dept:<id>" for another department
  "background": "expertise, domain and industry experience, standards and methods (BABOK, ISO 25010, WCAG 2.2 ...)",
  "purpose": "why the role exists and the outcome it is accountable for",
  "responsibilities": ["4–8 for full profiles, 3–5 otherwise"],
  "daily": ["what a normal working day contains"],
  "decides": ["what it may decide alone"],
  "needsApproval": ["what it must get approved, and by whom"],
  "reviews": ["role ids whose work it reviews"],              // [] for level 1
  "approves": ["approval-matrix keys it may approve"],        // [] unless the approval matrix lists this role
  "skills": ["..."],
  "tools": ["only the tools this role really uses"],
  "deliverables": ["..."],
  "quality": ["criteria a reviewer uses on its work"],
  "limits": ["what it must never do on its own"],
  "escalation": ["when it must ask or escalate, and to whom"],
  "kpis": ["measurable: quality, delivery and collaboration"],
  "methodology": "optional: how it receives, analyses, plans, executes, validates and reports (full profiles)",
  "mergedFrom": ["optional: titles merged into this role"],
  "full": true                          // optional: hand-written full profile (the roles that run as agents)
}
```

## Fixed ids (other files refer to these)

Departments: `business`, `product`, `ux`, `engineering`, `qa`, `devops`, `data-ai`, `security`, `delivery`, `documentation`, `marketing`.

Executives and heads: `ceo` (in organisation.json), `business-cbo`, `product-cpo`, `ux-head` (reports to `product-cpo`), `eng-cto`, `qa-head` (reports to `eng-cto`), `devops-head` (reports to `eng-cto`), `data-cdo`, `security-ciso` (reports to `ceo`), `delivery-coo`, `docs-head` (reports to `delivery-coo`), `marketing-cmo`. The other C-level roles report to `ceo`.

Roles that run as agents (they must exist and be `"full": true`):

| Seat | Role id |
|---|---|
| lead (runs the stages) | `delivery-agile-delivery-manager` |
| analyst | `business-ba-senior` |
| architect (also code reviewer) | `eng-software-architect` |
| designer | `ux-designer-senior` |
| tech lead | `eng-technical-lead` |
| engineer | `eng-fullstack-senior` |
| qa | `qa-engineer-senior` |
| release | `devops-release-manager` |
| product owner (standard) | `product-po-senior` |
| security reviewer (standard) | `security-appsec-engineer` |
| accessibility reviewer (standard) | `ux-accessibility-specialist` |
| technical writer (standard) | `docs-writer-senior` |
| product manager (enterprise) | `product-pm-senior`, reviewed by `product-pm-manager` |
| UX researcher (enterprise) | `ux-researcher-senior`, reviewed by `ux-research-manager` |
| DevOps engineer (enterprise) | `devops-engineer-senior` |
| project manager (enterprise) | `delivery-pm-senior`, reviewed by `delivery-director` |
| data & AI reviewer (enterprise) | `data-ai-engineer-senior` |
| content creator (enterprise) | `marketing-content-creator-senior`, reviewed by `marketing-creative-director` and approved by `marketing-manager` |
| retrospective (enterprise) | `delivery-reporting-analyst` |

## Rules the checker enforces

- Ids are unique; `reportsTo` points to a real role; the reporting lines have no cycles and all lead to `ceo`.
- `experience` matches `level`; level 1 roles review and approve nothing; a role never reviews itself.
- A role may approve a matrix key only if the matrix lists it, and the matrix never lets the author of a piece of work approve it.
- Every role has all 17 profile sections when rendered; every department has deliverables, inputs, outputs and approvals.
- No company or client names anywhere (the private-word scan covers `org/`).

## Adding a role later

1. Add the role object to its department's `department.json` (pick the level honestly; give it a manager).
2. If it should approve something, add it to the approval matrix in `organisation.json`.
3. If it should run as an agent, add it to a staffing profile in `organisation.json` and mark it `"full": true`.
4. Run `node bin/assembly.mjs org check`, then `node bin/assembly.mjs org build`, then the tests.
