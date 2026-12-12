# A. Business & Strategy

Business & Strategy turns a client problem into a clear, evidence-based business case and a testable requirement set. It owns why the work is worth doing, the business rules it must respect and whether it is feasible, and it keeps market, competitor and domain knowledge honest: assumptions are labelled as assumptions and nothing is presented as researched unless a source exists.

- Head: Chief Business Officer (`business-cbo`)
- Roles: 15

## Teams

- **Business Leadership**, led by Chief Business Officer (`business-cbo`): 3 roles
- **Business Analysis**, led by Business Consultant (`business-consultant`): 6 roles
- **Market & Domain Research**, led by Domain Expert (`business-domain-expert`): 6 roles

## Expected deliverables

- Business requirements document (BRD) with numbered requirements and acceptance criteria
- Testable specification handed to Product (the factory analyst spec)
- Business rules catalogue and glossary of domain terms
- Feasibility and business-case note with options, costs, risks and a recommendation
- Current-state and target-state process models (BPMN 2.0)
- Market and competitive landscape briefs with sources and confidence levels

## Quality standards

- Requirements follow BABOK v3 practice: each is necessary, unambiguous, atomic, testable and traceable to a business goal.
- Every acceptance criterion can be verified by a test or an observable result (Given/When/Then where it helps).
- Assumptions, open questions and defaults are listed separately from confirmed facts.
- No invented data: market figures, competitor features and user claims carry a source or an explicit "assumption" label.
- The scope stated in the spec matches the problem statement: nothing silently added, nothing silently dropped.

## Approvals

- BRD, business rules and feasibility: approved by `business-manager` or `business-director`, reviewed by `business-consultant` (matrix key business-requirements).
- Strategic fit of an initiative: `business-director`, with the CBO consulted; organisation strategy itself is the CEO's (matrix key strategy, reviewed by `business-cbo`).
- Acceptance criteria are written here but accepted by `product-po-senior` (matrix key acceptance, reviewed by `business-ba-senior`).

See also: [responsibilities](responsibilities.md) · [hierarchy](hierarchy.md) · [workflows](workflows.md) · [collaboration](collaboration.md)
