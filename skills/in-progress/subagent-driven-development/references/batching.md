# Batching Small Same-Shape Work

Part of subagent-driven-development (adapted from the superpowers original).

**Batch small same-shape work.** Some tasks of tasks.md are each a small, independent edit of the same kind.
Examples are the same one-line fix, constant change, or field addition, repeated across files.
Do not dispatch one implementer for each of these tasks.

Write ONE context file that lists every file and its change, and send the whole batch to one implementer.
Verify its result as one unit (SKILL.md, "4. Verify and commit"). Commit it as one unit.
Write one completion line for each task in the batch, with the same commit range.

Keep one dispatch for each task when the work needs its own judgment, its own tests, or its own verification.
