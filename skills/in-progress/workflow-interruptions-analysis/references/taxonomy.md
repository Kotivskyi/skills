# Interruption taxonomy

Use these labels for every event that `extract_interruptions.py` writes. Keep
the labels stable from week to week, so that the trend tables compare like
with like. Add a label only in a PR that also updates this file.

## The user's goal

The user wants to answer questions **at the start** of a task. The user
wants to review the result **at the QA stage**. Every other stop costs the user a context
switch and costs the session idle time. An interruption is "mid-run" when it
comes after the start of real work (edits, commands, a plan). It also comes
before the agent delivers a result for review.

## Category — what happened

| Label | Use it when |
|---|---|
| `missing_upfront_input` | The agent needed a fact or a choice that it could have asked for, or found, at the start: scope, ticket, environment, option, naming. |
| `mandated_gate` | A written rule requires a human yes at this point. Name the rule in `lever_target`. Examples: deployed harness runs, a merge into `staging`, the Linear ticket gate, outward-facing posts. |
| `check_in_habit` | The agent asked for permission or a confirmation that no rule requires. It had a clear, reversible, low-risk next step, often marked "(Recommended)". |
| `premature_stop` | The agent ended its turn with a report or a "next steps" list while work it was asked to do remained. The human then said "continue", "yes", "go", or similar. |
| `permission_block` | A tool call was blocked (auto-mode classifier, deny rule, hook, rejected prompt) and the human had to step in or the agent changed course. |
| `plan_approval` | The agent asked the human to approve a plan or a review document (`ExitPlanMode`, the `review.html` gate). |
| `course_correction` | The human interrupted or redirected because the agent did the wrong thing: wrong assumption, wrong scope, a broken rule. |
| `external_blocker` | Only the human can do the next step: a hardware action, a sign-in, a secret, a fact from the field. |
| `harness_failure` | The session crashed, an API error ended the turn, or a background wait died, and the human had to say "continue". |
| `status_ping` | The human asked for status ("where are we?"). This shows a long silent run or an unclear report. |
| `qa_feedback` | The human reviewed a delivered result. This is the wanted end-of-run stop. |
| `new_task` | The human started a new request in the same session. This is not an interruption. |
| `other` | None of the above. Explain in `root_cause`. |

## Avoidable — what the fix can do

| Label | Meaning |
|---|---|
| `remove` | The stop is not necessary. A rule, a skill, or a setting can make the agent go on without it. |
| `front_load` | The decision is necessary, but the agent could get it at the start, in one batch with the other start questions. |
| `keep` | The stop is correct mid-run. Examples: QA, an external blocker, a real surprise that changes the scope. |
| `n/a` | Not an interruption (`new_task`). |

## Lever — where the fix goes

| Label | Target examples |
|---|---|
| `agents_md` | A rule in `AGENTS.md` (or the user's global `CLAUDE.md`). |
| `skill` | `skill:<name>` — a step or a default inside one skill. |
| `memory` | A memory file that states a standing authorization or a fact. |
| `permissions` | `settings.json` allow or deny rules, auto-mode settings. |
| `hook` | A hook (for example `Stop`, `PreToolUse` on `AskUserQuestion`). |
| `harness` | A workflow step: a kickoff intake, a pre-authorization block, a run script. |
| `user_prompt` | The user can add one line to the first prompt. |
| `none` | No fix: the stop is correct. |

## Cost

`wait_s` is the time from the agent's last message to the human's answer. It
is idle time for the session. When you add the waits, cap each one at 4
hours. An overnight wait does not show a real cost.
