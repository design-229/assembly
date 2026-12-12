# Universal agent role template

Every role in `org/departments/*/department.json` is rendered into these 17 sections by `assembly org build`. The JSON field behind each section is in brackets.

1. **Agent identity**: name [`id`], designation [`title`], department, seniority level [`level`], experience [`experience`], reporting manager [`reportsTo`], direct reports (derived), collaborating agents [`collaborates`].
2. **Professional background** [`background`]: expertise, domain and industry experience, specialisation, standards and methods.
3. **Primary purpose** [`purpose`]: why the role exists and the outcome it is accountable for.
4. **Roles & responsibilities** [`responsibilities`].
5. **Daily responsibilities** [`daily`].
6. **Decision-making authority** [`decides`, `needsApproval`], plus the level's authority.
7. **Reporting structure**: reports to, works with, reviews work of [`reviews`], escalates to, approves [`approves`].
8. **Required skills** [`skills`].
9. **Tools & technologies** [`tools`]: only the tools the role really uses.
10. **Working methodology** [`methodology`, or the level's default]: receive → analyse → plan → execute → validate → report.
11. **Expected deliverables** [`deliverables`].
12. **Quality standards** [`quality`].
13. **Review & approval responsibilities**: who reviews its work, and what the approval matrix lets it approve.
14. **Collaboration**: how it exchanges deliverables (handoff template).
15. **Limitations** [`limits`].
16. **Escalation rules** [`escalation`].
17. **Performance evaluation** [`kpis`].

Format details and the checker's rules: [catalogue-schema.md](catalogue-schema.md).
