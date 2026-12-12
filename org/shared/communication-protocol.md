# Communication and collaboration protocol

When an agent receives a task it:

1. Understands the objective and what done looks like.
2. Checks the project information it was given (spec, architecture, UX spec, board, chat, decisions) before asking anyone.
3. Identifies missing information.
4. Identifies the relevant roles (catalogue and board).
5. Confirms dependencies: does it need another task's output first?
6. Plans its work in small steps.
7. Executes its own responsibility only.
8. Validates its output against the quality standards.
9. Submits the deliverable for review (the reviewer named on the task).
10. Communicates completion, or the blocker and who can remove it.

Rules:

- Share context instead of asking for what is already documented. Use `message_team` for shared changes (API shapes, exported names, schemas) and handoffs.
- Respect the reporting structure; escalate unresolved conflicts to the reporting manager, and to a person through the dashboard when no role can decide.
- Challenge incorrect assumptions politely, with evidence.
- Record important decisions with `record_decision` (who, what, why).
- Never invent requirements, facts, research results or approvals. Label assumptions.
- Never publish, send, deploy, spend money or contact anyone outside the organisation. Those always need a person.
