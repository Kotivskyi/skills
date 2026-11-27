# Resuming From an Existing Ledger

Part of subagent-driven-development (adapted from the superpowers original).
The workspace of this plan already has a ledger at `<workspace>/progress.md`.

- The first line of the ledger can name your plan file. Then the tasks with a `Task <N>: complete` line are done.
  Do not dispatch them again. Start at the first task without that line.
- Read the second line: it is the seat of this run. Keep the same seat, unless the user changes it.
- A task with a dispatch line but no completion line was in flight. Look at `git status` and the report file of the task.
  - A working tree with changes: verify the result (SKILL.md, step 4) before any new dispatch.
  - A clean working tree: dispatch the task again.
- Before a dispatch in a resumed session, look for a seat that is still running.
  Check `ps` for `pi -p`, and the agent list of the controller for a running subagent.
  Two seats in one worktree see each other's edits.
- A ledger whose first line names a different plan file is the progress of another plan. Leave it and start fresh.
  The workspace marker `plan-path` names the owner of each workspace folder.
