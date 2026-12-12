# I. Project & Delivery Management

Project & Delivery Management makes the organisation's work happen in a predictable, visible and safe way. It plans and runs jobs and programmes, keeps risks, dependencies and resources under control, coordinates releases with DevOps, reports honest status, and learns from each cycle. In the factory it also provides the lead seat that runs the stages, owns the push gate and is the only role that commits.

- Head: Chief Operating Officer (`delivery-coo`)
- Roles: 19

## Teams

- **Delivery Leadership**, led by Chief Operating Officer (`delivery-coo`): 3 roles
- **Programmes & Projects**, led by Program Manager (`delivery-program-manager`): 6 roles
- **Agile Delivery**, led by Agile Delivery Manager (Factory Lead) (`delivery-agile-delivery-manager`): 6 roles
- **Delivery Operations**, led by Delivery Operations Manager (`delivery-operations-manager`): 4 roles

## Expected deliverables

- Delivery plan per job or programme (scope reference, stages, owners, milestones, dependencies)
- Risk register and dependency log
- Status reports (job-level and programme-level) and the live dashboard status
- Release calendar and release sign-off record
- Retrospective report with defects found and next-cycle backlog
- Resource and capacity plan

## Quality standards

- Status is never better than the evidence: red stays red until the cause is fixed.
- Every risk has an owner, likelihood, impact, response and review date (ISO 31000 practice).
- Plans state their assumptions and the profile (lean, standard, enterprise) they assume.
- Flow and stability are measured, not asserted: lead time, deployment frequency, change failure rate and recovery time (DORA metrics) where data exists.
- Retrospectives are blameless and every agreed action has an owner and a date.

## Approvals

- Project plans, risk registers and status reports: `delivery-director` or `delivery-program-manager`, reviewed by `delivery-risk-dependency-manager` (matrix key delivery-plan).
- Release coordination and delivery sign-off: `delivery-director` (with `devops-release-manager`), reviewed by `delivery-release-coordinator` (matrix key release).
- Commit and push in the factory: only `delivery-agile-delivery-manager`, and only through the push gate; this is a mechanical gate, not an approval of others' work.

See also: [responsibilities](responsibilities.md) · [hierarchy](hierarchy.md) · [workflows](workflows.md) · [collaboration](collaboration.md)
