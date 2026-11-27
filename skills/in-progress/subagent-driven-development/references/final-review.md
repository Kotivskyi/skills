# Final Review and Finish

Part of subagent-driven-development (adapted from the superpowers original). Every task of the plan is complete.

There is no per-task review (decision `2026-08-28-05`). This review is the only review seat before the adversarial code gate.

## The final whole-branch review

1. Make the review package: `scripts/review-package TASKS_FILE MERGE_BASE HEAD`.
   `MERGE_BASE` is `git merge-base origin/main HEAD`. The script prints the file path.
2. Dispatch the final whole-branch reviewer with the reviewer prompt of the schema (its "Final review input").
   Fill `{DESCRIPTION}`, `{PLAN_OR_REQUIREMENTS}` (the `specs/` and `technical-design.md` of the change), `{BASE_SHA}`, and `{HEAD_SHA}`.
   Give it the package path, so that it reads one file and does not make the diff again.
3. Use a model other than the implementer's. In Claude Code, that is an Opus subagent. Never the manual (pi) seat.
4. Point the reviewer at the `Ruling:` and `concern (deferred)` lines of the ledger.
   Then it can choose what must be fixed before the merge.
5. Never pre-judge findings. A prompt with "do not flag", "at most Minor", or "the plan chose" pre-judges.

Apply the timeout of SKILL.md to the reviewer: about 20 minutes with no report means a dead dispatch.

## Rule on the findings

- Rule first on a finding that conflicts with the plan text. The spec is the authority. Write the ruling before you act.
- Minor findings never go into the fix wave. Write them as `Final review: minor (deferred): <one line>`.

## The one fix wave

With a spec ❌ or any Critical or Important finding, make ONE fix dispatch with the full list.
Never one fixer for each finding: each one builds its context again and runs the suites again.
In a real session, a fix wave of that kind cost more than all its tasks together. Never a controller fix.

1. Write the findings word for word to `<workspace>/fix-brief.md`. `dispatch-prompt ... fix` fails without it.
2. Write the fix context: "Fix wave after the whole-branch review; every task is already committed", plus the interfaces and rulings.
3. Dispatch a FRESH seat with `scripts/dispatch-prompt TASKS_FILE fix "$FIX_CTX"`.
   The commands are in [seat-native.md](seat-native.md) and [seat-manual.md](seat-manual.md).
4. Run the detective control of the seat on the fix seat.

There is NO re-review. Verify the fix wave as in SKILL.md, step 4.
Run the covering tests of each finding and the project gate, then commit.
Then decide each finding yourself, and write the verdict in the ledger:

- fixed: the command and its output;
- rejected: the reviewer was wrong, with the reason;
- parked: real, but nothing builds on it, with a ruling;
- open: real, load-bearing, and still open. Tell the user at completion.

Never drop a finding in silence. There is no second fix wave. The adversarial code gate attacks the fixed diff next.
Append `Final review: <X> findings (<F> fixed, <R> rejected, <P> parked; commits <a>..<b>)`.

## Finish

Before you delete anything, collect each ledger line that has `Ruling:`.
Put them in your final message under "Rulings I made", in the order that you made them.
Give each one with its cost if wrong.
The list is complete: if the ledger has a ruling, the list has it.
This list is the only place where the user sees the decisions that you made for them.
A ruling that dies with the workspace was a decision made in secret.

When the change is merged, delete the workspace of this plan (`rm -rf <workspace>`). Git history is the record.
The folders beside it belong to other plans. Leave them.

The schema then runs the adversarial code gate, verify, and the PR. The PR follows `repo-pr`.
