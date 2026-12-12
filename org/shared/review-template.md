# Review template

Independent review: the reviewer is never the author. The reviewer returns:

- **Verdict:** `approve` or `changes`
- **Summary:** one or two sentences
- **Findings:** each with severity (`high` blocks approval; `medium` should be fixed; `low` is advice), where (file, screen or section), the problem, and the fix
- **Checked against:** the quality standards and acceptance criteria used
- **Not checked:** what was out of scope or impossible to verify

A `changes` verdict sends the work back to the author; the same reviewer checks again. Only the approval matrix's `waivedBy` / risk-acceptance roles may approve with a high finding open, and they must record why.
