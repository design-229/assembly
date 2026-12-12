# Software Architecture & Engineering: workflows

1. Receive the accepted specification (from `business`/`product`) and the UX spec (from `ux`).
2. `eng-software-architect` reads the affected code and writes the blueprint: data model, migration, API contracts, module boundaries, risks and test strategy; `eng-chief-architect` approves cross-system designs in the enterprise profile.
3. `eng-technical-lead` splits the blueprint into three to ten ordered tasks on the board, each with area, requirement ids, files and tests.
4. Two `eng-fullstack-senior` engineers claim tasks in parallel (usually backend and frontend), build with tests and coordinate shared changes over message_team.
5. Checks run; failures go back to an engineer for a root-cause fix.
6. `qa` tests the running app independently in a browser; failures come back as fix tasks.
7. `eng-software-architect` reviews the diff (approve or changes, rated high/medium/low) for up to the configured number of rounds; the author never approves.
8. Approved changes go to `security` (standard profile and above) and then to `devops` for release.
