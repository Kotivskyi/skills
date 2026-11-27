# The Pre-flight Scan

Part of subagent-driven-development (adapted from the superpowers original). Run it once, before you dispatch Task 1.

Scan tasks.md once for conflicts. Write down what you checked while you check it:

- tasks that contradict each other or the `## Global Constraints` of the plan;
- anything that the plan mandates and that the final reviewer or the Codex gate treats as a defect.
  Examples are a test that asserts nothing, or a logic block copied word for word.

The output of the scan is a table, not a verdict.

- One row for each pair of tasks that share a file or an interface.
  Give the two tasks, what one makes against what the other uses, and what you found.
- One row for each task: does its own text agree with itself?
  Compare the tests it names with the code it names.
  Compare the files it creates with the files it later changes.

"The scan is clean" without those rows is not a scan that you ran.

Write the table to the ledger. Rule on each finding before execution starts.
The spec is the authority. The plan is its argument.
Write each ruling beside its row: `Ruling: <decided> — <why> — <cost if wrong>`.
Then dispatch Task 1.

There is no per-task review (decision `2026-08-28-05`).
Some conflicts appear only in the code.
The verify step of each task, the final review, and the Codex gate catch them.
