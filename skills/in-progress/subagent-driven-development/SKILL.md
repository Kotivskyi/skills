---
name: subagent-driven-development
description: Use in this repo when a delegated agent writes code. Examples are each task of an OpenSpec tasks.md in apply, the fix wave, and a re-dispatch. An ad-hoc "have an agent write this" request is one too. The controller dispatches one fresh implementer for each task. It checks the transcript, then verifies and commits the task. After the last task, it runs one final whole-branch review and one fix wave. Carries the seat switch: unharnessed (the default: gpt-6.1-sol in the Unharnessed agent), native (a Claude Code or Codex subagent), or manual (pi). In this repo, use this skill, not superpowers:subagent-driven-development.
---

# Subagent-Driven Development (OpenSpec)

Do a plan with one fresh implementer for each task. The controller verifies and commits each task.
After the last task, one broad whole-branch review checks the branch, and one fix wave fixes its findings.

**Why subagents:** you give each task to an agent with its own clean context.
You write exactly the instructions and the context that it needs, so it stays on its task.
It never gets the context or the history of your session.
This also keeps your own context free for coordination.

**Core principle:** a fresh implementer for each task, verification by the controller, and one broad final review.
Together they give high quality and fast work.

**Narration:** between tool calls, write one short line at most. The ledger and the tool results hold the record.

**Continuous execution:** do not stop between tasks to check in with the user.
Do all tasks of the plan. Stop only for the four reasons below, or when all tasks are complete.
"Should I continue?" questions and progress summaries waste the user's time.

**Rulings, not stalls.** A running plan does not wait for a person.
Decide conflicts, ambiguities, plan defects, and limits that you want to go past.
The spec is the authority. The plan is its argument. Your judgment decides what neither answers.
Write each decision in the ledger: `Ruling: <decided> — <why> — <cost if wrong>`. Then go on.
A wrong ruling costs rework that the user can see and undo. A session that waits on a question costs a day and gives nothing.

Only four things stop you. Stop and ask only for these:

- an irreversible or destructive step;
- a security-sensitive step;
- a side effect outside the worktree that needs a yes: a merge, a push to a shared branch, or a publish;
- a plan so broken that each way forward is a guess.

## Origin and differences

This skill is a modified copy of `skills/subagent-driven-development` in `obra/superpowers`.
The copy is from commit `22f0b463e7a5e579904dd6211a520321035526f7` (2026-11-03). The license is in [LICENSE](LICENSE).
Do not update it with the skills CLI. It is not in `skills-lock.json`. Decision `2026-11-16-01`.

| Upstream file | In this copy |
|---|---|
| `SKILL.md` | This file, adapted |
| `implementer-prompt.md` | [implementer-prompt.md](implementer-prompt.md): the full contract that `dispatch-prompt` renders |
| `references/batching.md`, `handling-reports.md`, `preflight.md`, `resuming.md`, `final-review.md` | Adapted, same names |
| `scripts/sdd-repo`, `sdd-workspace`, `task-brief`, `review-package` | Adapted: workspace `.sdd/`, named after the change folder |
| — | New: `scripts/dispatch-prompt`, `references/seat-unharnessed.md`, `references/seat-native.md`, `references/seat-manual.md` |
| `task-reviewer-prompt.md`, `re-review-prompt.md`, `references/fix-loop.md`, `references/cannot-verify.md` | Left out: there is no per-task review (decision `2026-08-28-05`) |

Other differences:

- The plan is `openspec/changes/<change>/tasks.md`. The spec is the `specs/` folder and `technical-design.md` of the change.
- The implementer never commits. The controller verifies each task and commits it.
- After the final review there is one fix wave and no re-review. The Codex gate of the schema comes next.
- The seat switch chooses the implementer (see "Seat selection").
- Worktrees come from `git-worktrees`. The branch finish comes from `repo-pr`.
- The old paths `openspec/schemas/explore-sdd/bin/{sdd-workspace,task-brief,review-package,dispatch-prompt}` are wrappers of `scripts/`.

## When to Use

```dot
digraph when_to_use {
    "Have tasks.md (or a one-task ad-hoc plan)?" [shape=diamond];
    "Tasks mostly independent?" [shape=diamond];
    "Carve-out of the schema (no behavioral path)?" [shape=diamond];
    "subagent-driven-development" [shape=box];
    "Controller-implemented, ledger kept" [shape=box];
    "Write the plan first" [shape=box];

    "Have tasks.md (or a one-task ad-hoc plan)?" -> "Tasks mostly independent?" [label="yes"];
    "Have tasks.md (or a one-task ad-hoc plan)?" -> "Write the plan first" [label="no"];
    "Tasks mostly independent?" -> "Carve-out of the schema (no behavioral path)?" [label="yes"];
    "Tasks mostly independent?" -> "Write the plan first" [label="no - tightly coupled"];
    "Carve-out of the schema (no behavioral path)?" -> "Controller-implemented, ledger kept" [label="yes"];
    "Carve-out of the schema (no behavioral path)?" -> "subagent-driven-development" [label="no"];
}
```

An ad-hoc request has no change. Write a one-task plan at `.sdd/adhoc-<name>/tasks.md`, with `## Global Constraints` and `## Task 1`.
Then run this loop on it. Use the backend gate, or the mobile gate for `apps/mobile/`.

## The Process

```dot
digraph process {
    rankdir=TB;

    subgraph cluster_per_task {
        label="Per Task";
        "Record BASE and transcript boundary" [shape=box];
        "Dispatch implementer (scripts/dispatch-prompt, seat file)" [shape=box];
        "Detective control on the transcript" [shape=box];
        "Status DONE?" [shape=diamond];
        "references/handling-reports.md" [shape=box];
        "Verify: tests, mutation probe, Files block" [shape=box];
        "Verification matches?" [shape=diamond];
        "Controller commits the task, ledger line" [shape=box];
    }

    "Setup: worktree, seat, ledger, read tasks.md, pre-flight scan" [shape=box];
    "More tasks remain?" [shape=diamond];
    "Final review and one fix wave: references/final-review.md" [shape=box];
    "Schema: adversarial code gate, verify, PR (repo-pr)" [shape=box style=filled fillcolor=lightgreen];

    "Setup: worktree, seat, ledger, read tasks.md, pre-flight scan" -> "Record BASE and transcript boundary";
    "Record BASE and transcript boundary" -> "Dispatch implementer (scripts/dispatch-prompt, seat file)";
    "Dispatch implementer (scripts/dispatch-prompt, seat file)" -> "Detective control on the transcript";
    "Detective control on the transcript" -> "Status DONE?";
    "Status DONE?" -> "Verify: tests, mutation probe, Files block" [label="yes"];
    "Status DONE?" -> "references/handling-reports.md" [label="no"];
    "references/handling-reports.md" -> "Record BASE and transcript boundary" [label="re-dispatch"];
    "Verify: tests, mutation probe, Files block" -> "Verification matches?";
    "Verification matches?" -> "Controller commits the task, ledger line" [label="yes"];
    "Verification matches?" -> "Record BASE and transcript boundary" [label="no - re-dispatch ONCE"];
    "Controller commits the task, ledger line" -> "More tasks remain?";
    "More tasks remain?" -> "Record BASE and transcript boundary" [label="yes"];
    "More tasks remain?" -> "Final review and one fix wave: references/final-review.md" [label="no"];
    "Final review and one fix wave: references/final-review.md" -> "Schema: adversarial code gate, verify, PR (repo-pr)";
}
```

## Loop parameters

The schema of the change gives these values in its apply step, item 3.

| Parameter | What it sets |
|---|---|
| `TASKS_FILE` | `openspec/changes/<change>/tasks.md` |
| Scripts | `.agents/skills/subagent-driven-development/scripts` (`S` below) |
| Project gate | The gate command. It is never waivable |
| Carve-out paths | Behavioral paths. A diff with none of them may be controller-implemented |
| Test rule | The test strategy of the area, for example the executed mutation probe |
| PRs line | What to do when tasks.md has a `**PRs:**` line |
| Final review input | The reviewer prompt and its requirements |

## Seat selection

Choose the seat ONCE for each run, before the first dispatch. Write it as the second line of the ledger.

1. The user's words in this session win: "unharnessed seat", "native seat", "manual seat", "use pi", "no pi".
2. Else the environment variable `SDD_SEAT` (`unharnessed`, `native`, or `manual`).
3. Else the first ready seat of this order, for every controller (decision `2026-11-17-40`):

| Order | Seat | Implementer | Use it when |
|---|---|---|---|
| 1 | unharnessed | `gpt-6.1-sol`, thinking `high`, on the ChatGPT plan | Its readiness check passes |
| 2 | native | Claude Code: `sdd-implementer` on `sonnet`, `effort: "high"`. Codex: a subagent on the `CODING_MODEL` of the repo model config | Unharnessed is not ready |
| 3 | manual | pi, with `.pi/settings.json` (`gpt-6.1-sol`, thinking `high`) | Neither seat above is available, for example a Codex build with no subagent tool |

The final reviewer is a Claude Opus subagent in Claude Code. In Codex, it is a model other than the implementer's.
Unharnessed and pi run the same model. So the final reviewer of their work is never `gpt-6.1-sol`.

Why this order: in exp7 (2026-11-17) the Unharnessed seat cost $3.70 and 16.0 min for each task.
It needed 0 re-dispatches on 4 tasks, and its mean blind grade (7.5) equalled pi.
Native Sonnet cost $4.78 and 17.9 min (exp5). Effort `high` raised its t1 grade to 7 (exp6).

The commands of each seat are in [references/seat-unharnessed.md](references/seat-unharnessed.md),
[references/seat-native.md](references/seat-native.md), and [references/seat-manual.md](references/seat-manual.md).
Each seat file has a readiness check. Run it before you choose the seat.
`scripts/unharnessed/install.sh` installs the Unharnessed seat on a host. Its seat file lists the hosts and their status.

Ledger lines: `Seat: unharnessed (gpt-6.1-sol, high)`, `Seat: native (claude-code, sonnet, high)`,
`Seat: native (codex, <model>)`, or `Seat: manual (pi, gpt-6.1-sol)`. Add `; <seat> not ready on <host>` for a skipped seat.

## Setup

Work in a worktree (`git-worktrees`). Never implement on `main`.

Conversation memory does not survive compaction. Controllers that lost their place dispatched full sequences of done tasks again.
That is the most expensive failure that real sessions showed. Track progress in a ledger file, not only in todos.

- Each plan has a workspace. Run `"$S"/sdd-workspace TASKS_FILE` from the worktree that you execute in.
  It prints the git-ignored folder `.sdd/<change>/` for all files of THIS plan.
  These are the ledger, the briefs, the reports, and the review packages.
  The folder of another plan is not yours.
- Look for `<workspace>/progress.md`. If it exists, read [references/resuming.md](references/resuming.md) before anything else.
- A new ledger starts with `# SDD ledger — plan: <tasks file path>`. The second line is the seat.
- The ledger is your recovery map. The commits that it names are in git, also when your context forgot them.
  After compaction, trust the ledger and `git log`, not your memory.
- `git clean -fdx` deletes the workspace. If that happens, recover from `git log`.

Read tasks.md ONCE. Note the Global Constraints. Make one todo for each task.
Read the `specs/` and `technical-design.md` of the change too: the spec is the authority that the plan argues from.

Before you dispatch Task 1, read [references/preflight.md](references/preflight.md) and run its conflict scan.
Its table and rulings go in the ledger.

## Model Selection

Use the least powerful model that can do each role well. This saves cost and time.

- **Implementer, Unharnessed seat:** `gpt-6.1-sol`, thinking `high`. Pass both on each dispatch: the seat has no settings file.
- **Implementer, native seat:** Sonnet, with effort `high` in Claude Code. Always give the model. An omitted model inherits the controller model, which is Opus.
  An Opus implementer costs about three times a Sonnet one for the same work (experiment 2026-11-15).
- **Implementer, manual seat:** the model of `.pi/settings.json`. Do not pass `--model` in a task dispatch.
- **More reasoning:** after a BLOCKED report that needs more reasoning, you may dispatch again one tier up (Sonnet to Opus).
  Write the ruling first (references/handling-reports.md). Never start a task on Opus without the user's words.
- **Final reviewer:** the most capable model that is not the implementer's model. In Claude Code, that is Opus.
- **Turn count beats token price.** On work with many steps, the cheapest models often take two or three times the turns.
  That costs more in total. Sonnet is the floor for implementers that work from prose.

## The Task Loop

**Small same-shape work:** when the plan lists several small edits of the same kind, read [references/batching.md](references/batching.md) first.

Each text that you paste into a dispatch stays in your context for the rest of the session. So does each reply.
Hand files over by path.

**Waiting on implementers:** never poll with short waits, and never sit in one long silent wait.
While you have local work (the ledger, the next context file, reading a report), do it. Results arrive by themselves.
When you have nothing to do, wait in bounded parts of five to ten minutes.
Between them, write one status line, and check that each dispatched seat still runs.

### 1. Dispatch the implementer

Record `BASE=$(git rev-parse HEAD)` BEFORE the dispatch. Never use `HEAD~1` for a task range.
Take the transcript boundary of the seat in the same step (seat file).

Write the context that the brief cannot know to a file `$CTX`:

- one line on where the task fits;
- the interfaces and the rulings of earlier tasks;
- the file allowlist and the "do not touch" list;
- a pointer to a ledger entry, when an earlier task parked a finding in the area of this task;
- the full command of each acceptance item or protocol that the task names (for example "Run F1").
  The implementer may not read `acceptance.md`. A name without its command makes the seat stop with NEEDS_CONTEXT.

A dispatch describes one task, not the history of the session.
Never paste summaries of earlier tasks ("state after Tasks 1-3"). In a real session, 99% of a 42 k-character dispatch was pasted history.

Choose the task skills: only the domain skills that THIS task needs, often 1 to 3.
Use the `**Skills:**` line of the task block when it has one.
Else apply the domain routing table of `AGENTS.md` to the Files block of the task.
Never pass the plan-wide `**Skills loaded:**` line of `technical-design.md`. It named 11 to 21 skills in the 2026-11-16 experiment.
The Sonnet seat then loaded 0 to 2 of them, and the blind grader flagged the rules of the skipped skills.
The core skills (`tdd-loop`, `writing-unit-test`, `writing-integration-tests`, `observability-instrumentation`) come by themselves.
Their one list is the `skills:` list of `.claude/agents/sdd-implementer.md` (decision 2026-11-17-20).

**Never hand-type a dispatch prompt.** `"$S"/dispatch-prompt --skills "<task skills>" TASKS_FILE N "$CTX"` renders [implementer-prompt.md](implementer-prompt.md).
Omit `--skills` only when the task block has a `**Skills:**` line. Pass `--skills none` for a task with no domain skill.
It fills the brief path (from `task-brief`), the report path, and the working folder.
It also adds the `## Global Constraints` of the plan and a "Skills for this task" section with the core and the task skills.
It writes `<workspace>/task-<N>-skills`, the list that the skill check of step 2 reads.
It also numbers each prose line of the brief (R1, R2, ...) into `<workspace>/task-<N>-checklist`, and adds the list to the prompt.
The report answers each ID. Step 4 checks the answers (decision 2026-11-17-21).
A hand-typed prompt carries only the rules that you remember. An audit on 2026-08-20 found that 0 of 12 carried the no-delegation rule.

The report file is named after the brief: `task-<N>-brief.md` gives `task-<N>-report.md`.
The implementer writes the full report there, and replies with only the short status.

Then dispatch by the seat file. Write the session id or the agent id in the ledger: a re-dispatch continues it.

### 2. Detective control — run it BEFORE you trust the status

A dispatch can fail in a way that its own report cannot show. The seat file has the command for its transcript format.
Each check reads only the tool calls that THIS dispatch added. Each point below was wrong in an earlier draft:

- The raw transcript holds the prompt, and the contract quotes `pi -p` to forbid it. So read tool calls only.
- A re-dispatch adds to the same transcript. Only the line boundary separates the attempts.
- The pattern matches `pi` or `codex` in command position, so `pi --print` and `codex exec` match too.
- Delegation tools that are not shell commands show as `TOOLCALL:<name>` and match too.

Then run the skill check of the seat file: `"$S"/skill-check <seat> <workspace>/task-<N>-skills`, with the transcript on stdin.
It reads the WHOLE transcript of the task, not only this dispatch: a continued seat keeps the skills of an earlier attempt.
Each `MISSING <name>` line is a defect. Dispatch again ONCE: "Load <name> with your skill tool, then check your work against it."
A report does not show a skipped skill. On 2026-11-16 the Sonnet seat skipped most of its skills, and no report said so.

A real hit means that the implementer delegated. Stop what it started, discard the work, and dispatch again ONCE.
Take a new boundary first.

Then confirm that a DONE made code: `git status --porcelain` must not be empty.
Check the working tree, not `<BASE>..HEAD`. The implementer never commits, so that range is empty even for a perfect task.
An empty tree under DONE is a role inversion. An empty tree under BLOCKED is correct.

### 3. Handle the report

DONE: go to step 4.
Any other status (DONE_WITH_CONCERNS, NEEDS_CONTEXT, BLOCKED): read [references/handling-reports.md](references/handling-reports.md) each time, and follow it.

If the implementer asks a question, before the work or during it, answer it fully. Give more context when it needs it.

### 4. Verify and commit

The report is a claim. Verify it yourself:

- Run `"$S"/brief-check <workspace>/task-<N>-report.md <workspace>/task-<N>-checklist`.
  The fix wave uses `fix-report.md` and `fix-checklist`.
  Each `UNANSWERED R<k>` line is a defect: send those IDs back in the re-dispatch.
  Rule on each `NOT_DONE R<k>` line. Accept it only when the reason is a plan defect that you can write as a ruling.
- Read the evidence of each ID that names a test case, a seed, a tripwire, or a mutation. Open the test, and find it.
  In exp5 (2026-11-17, t1) the Sonnet seat did not do 5 such lines. Its report did not say so.
  The controller found 2 of them. The blind grader found the other 3.
- Run the covering tests that the report names. The output must agree with the report.
- Apply the test rule of the schema. For an executed mutation probe, run its command yourself.
  Apply the mutation where the defect would enter, in the form that the brief names.
  For a leak of a private field, put the field into the source data (the row, the fixture, the upstream reply).
  A field that you add to the output proves only the key test. In exp5 t1 the controller added `tagUuid` to the output.
  The test failed, so the probe passed. But the code spread the whole row (`...row`), and no test seeded a private field.
- Reject a report that has no probe record for a mutation that tasks.md names for this task.
  Send the missing mutation back as a re-dispatch (experiment 2026-11-15: a Sonnet seat left out named mutations).
  The brief asks for one probe for each named mutation. On 2026-11-16 it asked for only one probe.
  Then 5 of 6 re-dispatches were for missing probe records, in both seats. 4 of them changed no code.
- Confirm that the diff stays inside the Files block of the task.

A mismatch is a seat defect or a plan defect. Rule on it, write the ruling, and dispatch again ONCE with what failed, word for word.
Take a new boundary first. A second mismatch takes the BLOCKED path.

When the verification agrees, commit ONLY the files of the task. The controller commits, never the implementer.

### 5. Complete the task

Append `Task <N>: complete (commits <base7>..<head7>)` to the ledger, together with your other bookkeeping.
Mark the todo. Update the boxes of tasks.md. Apply the PRs line of the schema.
Write each concern that you did not act on as `Task <N>: concern (deferred): <one line>`. The final review sees it.

Never go to the next task while the verification of this task does not agree with its report.

## Timeouts

An implementer or a reviewer with no report within about 20 minutes is dead.
Stop it, write `<seat> dispatch dead (task <N> | fix wave | final review) — re-dispatched`, and dispatch fresh ONCE.
A second silence goes to your own ruling, not more waiting (decision `2026-08-19-03`).
The first pi dispatch in a new clone installs packages and is slower. Do not count it as dead too early.
An Unharnessed seat that runs a long test command can be silent for 20 to 40 min. Before you call it dead,
check that its process still runs (`pgrep -f "session-dir $SESS"`) and that its transcript still grows.

## Final Review

When every task is complete, read [references/final-review.md](references/final-review.md) and follow it.
It has the whole-branch review, its one fix wave, and the finish.

## Mobile area

For a task under `apps/mobile/`, the context must state these rules:

- Write no unit test or script test for mobile code.
  This rule wins over the test skills that `sdd-implementer` preloads.
- Reproduce a mobile defect with a simulator run or a Maestro flow before the fix.
  Repeat the same check after the fix, and record the output.
- Use Maestro by accessibility id. Follow `maestro-flow-author` and `simulator-acceptance` when the task names them.
- Run mobile tools with `(cd apps/mobile && <command>)`. The mobile gate is `(cd apps/mobile && scripts/local-gate.sh)`.
- Run both area gates for a full-stack diff, as `repo-pr` says.

Dispatch from the worktree root, not from `apps/mobile/`.

## Common Rationalizations

| Excuse | Reality |
|---|---|
| "I will fix it myself, a dispatch costs too much" | A controller fix fills your context. A separate seat never checks it. Dispatch it. |
| "The report says DONE, so it is done" | The report is a claim. Run the detective control and the verification. |
| "The seat model does not matter, leave it out" | An omitted model is Opus. Give `sonnet`. |
| "One more re-dispatch will work" | After the second mismatch, the failure is structural. Take the BLOCKED path. |
| "The implementer started its own reviewer, that is more care" | It is a second review of the same diff. It is a defect. |
| "The ledger is overhead" | Only the ledger survives compaction. Controllers without one dispatched done tasks again. |
| "This finding is clearly wrong, drop it" | Each finding gets a written verdict. No silent drops. |

## Learnings log

Append here in the SAME PR that finds something.

- **2026-11-15 (pi-vs-Sonnet experiment)** — 4 tasks, 8 runs, all PASS.
  Claude spend for each task: pi $2.79, Sonnet subagent $4.25.
  Time from dispatch to commit, without lock waits: pi 25.4 min, Sonnet 16.0 min.
  In 2 of 4 tasks, pi needed a second dispatch. Sonnet needed none.
  Both pi causes were process friction. The seat ran `scripts/agent-session-start.sh`.
  A brief also named "F1" without its command.
  In both open-design tasks the blind grader chose pi's tests, because Sonnet left out named mutations.
  Fix 1: the implementer prompt forbids the session-start script.
  It did not hold for pi: in the 2026-11-16 evaluation, t2 pi ran the script again. pi also reads `AGENTS.md`.
  Now the pi dispatch sets `SDD_IMPLEMENTER=1`, and the script changes nothing in the seat.
  In the rerun of the same day, t2 pi ran the script again. It printed `RESULT=OK`, and the task needed 1 dispatch.
  Fix 2: step 1 puts named commands in the context. Fix 3: step 4 rejects a missing named mutation.
  The Opus controller cost $2.7-2.8 for each task in both seats.
- **2026-11-17** — the preloaded `sdd-implementer` seat against pi, one cloud sandbox for each run.
  Each skill loaded in both arms (`skill-check`: 0 MISSING in 10 dispatches). The blind grades did not move:
  native 5 on t1 and 7 on t2, pi 7 on both. So a skipped skill was not the cause.
  On t1 the Sonnet seat did not do 5 explicit lines of its brief: the rejecting tripwires, a second group mode,
  the mode seeds, the UUID probe, and the field allowlist. It spent 7.2 min on model work, against 13.9 min for pi.
  The controller found 2 of the 5 lines. Its UUID probe changed the output, not the source row, so the probe passed.
  Fix 1: the brief checklist and `brief-check` (step 1, step 4). Fix 2: a leak probe changes the source data.
- **2026-11-17** — the Unharnessed agent as a seat: `gpt-6.1-sol` with one Python REPL tool.
  4 tasks, 1 dispatch each, 0 detective hits, skill check exit 0. $3.70 and 16.0 min for each task, mean grade 7.5.
  Four gaps came out: `bash()` stops a command after 600 s, the reports pasted whole test logs,
  the seat reads the `AGENTS.md` of each parent folder, and it ran `scripts/agent-session-start.sh`.
  Fix: the seat file puts the timeout and the short-report lines in the context, and sets `SDD_IMPLEMENTER=1`.
  Its skill check reads the frontmatter in a tool result: the seat builds SKILL.md paths in a loop.
  It became the default seat (decision 2026-11-17-40). `scripts/unharnessed/install.sh` installs it on a host.
