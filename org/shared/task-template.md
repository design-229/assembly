# Task template

Every task on the factory's task board carries these fields. Fields the factory fills itself are marked *auto*.

| Field | Board field | Notes |
|---|---|---|
| Task ID | `id` | *auto*: `<job>/T1`, `<job>/op-1`, `<job>/stage-<key>` |
| Task name | `title` | |
| Objective / description | `details` | what done looks like |
| Department | `department` | department id |
| Assigned agent | `assignee` | *auto* for build tasks (claimed by one engineer); the seat for stages |
| Responsible role | `role` | the catalogue role that owns the task |
| Priority | `priority` | `high`, `normal` (default), `low`; engineers claim high first |
| Required inputs | `inputs` | documents or tasks it needs |
| Expected deliverables | `deliverables` | files or verdicts it produces |
| Dependencies | `dependsOn` | task ids; a task is not claimed until they are done |
| Due date | `due` | optional |
| Review authority | `reviewer` | catalogue role id; never the assignee |
| Approval authority | `approval` | approval-matrix key |
| Status | `status` | see below |
| Risks and blockers | `summary` / `blocker` | |

## Statuses

| Status | Meaning | Board column |
|---|---|---|
| `todo` | Not started | To do |
| `assigned` | Assigned, not yet started | To do |
| `pending_info` | Waiting for information (usually a person's answer) | To do |
| `blocked` | Cannot continue; the blocker is written on the task | To do |
| `in_progress` | In progress | In progress |
| `under_review` | Submitted; the reviewer is checking it | In progress |
| `changes_requested` | Reviewer sent it back with findings | In progress |
| `approved` | Reviewer/approver accepted it | Done |
| `done` | Completed | Done |
| `failed` / `cancelled` | Ended without completion | Failed / cancelled |

Agents never change a task's owner, scope or approval authority themselves. People can, from the dashboard.
