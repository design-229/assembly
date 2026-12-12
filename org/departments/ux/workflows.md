# UX & Product Design: workflows

1. Receive the spec and acceptance criteria from `product` (and the business context from `business` via product).
2. Enterprise profile: `ux-researcher-senior` writes research assumptions, segments, risks and a validation plan, all marked unvalidated; `ux-research-manager` reviews and approves or returns it.
3. `ux-designer-senior` reads the existing screens and the design-system docs, then writes the UX specification using only library components.
4. Gaps in the library go to `ux-design-system-lead`, who decides whether to add a component or adapt the design.
5. Independent design review by `ux-principal-design-reviewer` or `ux-design-reviewer` (never the authoring team).
6. `ux-team-lead` approves the design for build (escalations to `ux-manager`, cross-product changes to `ux-head`).
7. Hand the specification to `engineering`; designers answer build questions through the team channel.
8. Standard profile and above: `ux-accessibility-specialist` reviews the built screens in a real browser against WCAG 2.2 AA and returns approve or changes; engineering fixes, then re-review.
