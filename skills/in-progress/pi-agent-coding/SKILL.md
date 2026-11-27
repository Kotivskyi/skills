---
name: pi-agent-coding
description: The reference for the MANUAL seat (pi) of the project skill subagent-driven-development, which runs each delegated coding task in this repo. Load it with subagent-driven-development when the seat is manual (when the user asks for pi, or when a Codex build has no subagent tool), and before you change the pi setup. Carries the verified `pi` CLI invocation contract (non-interactive flags, the stdin gotcha that silently hangs a dispatch, session resumption for re-dispatches, project-scoped `.pi/settings.json`), the model/thinking policy, the pi detective control, and the accumulated Learnings log.
type: reference
---

# The manual seat: delegating code writing to the pi agent

`pi` is an AI coding assistant CLI with built-in read/bash/edit/write tools. In
this repo it is the **manual implementer seat** of `subagent-driven-development`.
That skill runs the loop and chooses the seat (decision `2026-11-16-01`).
The native seat is a Claude Code or Codex subagent. This file covers only pi.
The controller keeps orchestration — task briefs, the ledger,
review dispatch, gates — and **reviewers stay non-pi**, so the model that wrote
a task's code never reviews it (cross-model review by construction).

Decisions: `decisions/log/2026-08-19-04-pi-agent-writes-the-code.md`, `2026-11-16-01`.

## Project configuration (committed)

`.pi/settings.json` at the repo root is project-scoped config, tracked in git,
so every clone dispatches with the same model policy:

```json
{
  "defaultProvider": "openai-codex",
  "defaultModel": "<CODING_MODEL of the repo model config, gpt-6.1-sol on 2026-11-16>",
  "defaultThinkingLevel": "high",
  "packages": [
    "npm:@dreki-gg/pi-context7",
    "npm:pi-context-view"
  ]
}
```

- Global config (`~/.pi/agent/settings.json`) is the fallback; the project file
  overrides it. `pi config -l` opens the TUI on the project file.
- Because the file is project-local, pi requires trust: pass `--approve` on
  each dispatch (or approve once interactively). Without it the project config
  is ignored and you silently get the *global* model.
- Changing the model/thinking policy = editing this file in a PR, not a flag
  buried in one dispatch.
- `packages` are extension packages every dispatch gets: `pi-context7`
  (Context7 docs lookup — matches this repo's standing rule to fetch current
  library docs rather than answer from memory) and `pi-context-view` (context
  inspection). **`@tintinweb/pi-subagents` was deliberately removed**: the
  implementer seat must never delegate, and no dispatch in the 2026-08 audit
  window used it legitimately.
- **The project removal genuinely takes the package away — but only under
  `--approve`.** pi's `deepMergeObjects` treats arrays as not mergeable
  (`!Array.isArray(value)`), so the project `packages` array REPLACES the global
  one; a user-scope install does not leak back in. That only holds while the
  project file is trusted, though — settings load via
  `tryLoadFromStorage(..., projectTrusted)`, and an untrusted run falls back to
  global settings, extension included. So `--approve` is not just about the model
  policy: it is what makes the package removal effective.
  Do NOT read `pi list` as the runtime set. It prints "User packages" and
  "Project packages" as separate sections — that is a view of both FILES, and
  mistaking it for the effective set once produced a wrong "the removal is
  cosmetic" conclusion here.
  Every dispatch additionally passes
  `--exclude-tools Agent,get_subagent_result,steer_subagent`, which covers the
  untrusted-run case and any future package shipping equivalent tools.
  `pi list` shows them under **Project packages** when the project file is
  trusted; add or remove them with `pi install <source> -l` / `pi remove
  <source> -l` rather than hand-editing, so the settings file stays canonical.

## The invocation contract

```bash
SDD_IMPLEMENTER=1 pi -p --approve --exclude-tools Agent,get_subagent_result,steer_subagent \
  --session-id <change>-task-<N> \
  "$(openspec/schemas/explore-sdd/bin/dispatch-prompt --skills "<task skills>" TASKS_FILE N "$CTX")" \
  </dev/null
```

Every element earns its place:

| Element | Why |
|---|---|
| `-p` | non-interactive: process the prompt and exit |
| `--approve` | trust the project-local `.pi/settings.json` (else the model policy is ignored) |
| `</dev/null` | **MANDATORY.** Without a closed stdin the process hangs indefinitely with no output — a dispatch that looks alive and returns nothing |
| `--exclude-tools Agent,get_subagent_result,steer_subagent` | removes the delegation capability rather than only forbidding it in prose; belt-and-braces behind the package removal, and the only defence if a run is ever untrusted |
| `--session-id <change>-task-<N>` | stable per-task session id for the initial task dispatch; rounds 1–3 reuse it |
| `--no-session` | documented exception for genuinely one-shot, non-task dispatches only |
| `SDD_IMPLEMENTER=1` | makes `scripts/agent-session-start.sh` a no-op inside the seat. pi reads `AGENTS.md` and ran that script although the prompt forbids it |

Useful additions:

- `--model <id>` / `--thinking <off\|minimal\|low\|medium\|high\|xhigh\|max>` —
  per-dispatch override of the project policy. Note pi's ladder goes one tier
  beyond Codex's (`max`).
- **Re-dispatches** (NEEDS_CONTEXT, a BLOCKED ruling, a failed verification)
  reuse the SAME `--session-id <change>-task-<N>` so the implementer keeps its
  context. The fix wave after the final whole-branch review is a FRESH seat,
  `--session-id <change>-fix`, rendered by `dispatch-prompt TASKS_FILE fix`
  (`--continue` / `--fork` also exist).
- `--mode json` — machine-readable output when you need to parse rather than read.
- `--skill <path>` — load a repo skill (e.g. `.agents/skills/tdd-loop`) into the
  dispatch so domain rules travel with the task.
- `--tools` / `--exclude-tools` — restrict the toolset for a narrow task.
- pi auto-discovers `AGENTS.md` and `CLAUDE.md`, so the repo's standing rules
  reach the implementer without being pasted (`--no-context-files` disables).
  Do not re-paste AGENTS.md content into prompts. **This cuts both ways:** the
  auto-discovered `CLAUDE.md` carries the *Domain skill routing* table, which
  addresses the controller seat and sends the implementer off to read
  `openspec-workflow`, `repo-pr`, and `openspec-apply-change`. Half
  of every implementer's pre-write reads were process docs because of it.
  Before reaching for `--no-context-files`, note it also strips the
  "Rules that stay here because violating them fails silently" block — move
  those into the brief in the same change, or you trade one silent failure for
  another.

## Never hand-type a dispatch prompt

Generate it:

```bash
CTX=$(mktemp); cat > "$CTX" <<'EOF'
<one line on where this task fits; interfaces and rulings from earlier tasks;
 the file allowlist and the "do not touch" list>
EOF
SDD_IMPLEMENTER=1 pi -p --approve --exclude-tools Agent,get_subagent_result,steer_subagent \
  --session-id <change>-task-<N> \
  "$(openspec/schemas/explore-sdd/bin/dispatch-prompt --skills "<task skills>" TASKS_FILE N "$CTX")" \
  </dev/null
```

`bin/dispatch-prompt` (a wrapper of the script in `subagent-driven-development`) runs `task-brief`,
fills the slots of the skill's `implementer-prompt.md`
(brief path, report path, working directory), and carries the plan's
`## Global Constraints` verbatim — which `task-brief` alone drops, because it
extracts only the task's own heading.

A hand-typed prompt delivers only the rules you remember. The generated one
delivers the role lock, the TDD discipline, the mutation-probe obligation, the
self-review checklist, and the status enum every time.

Ask for back: status (DONE / DONE_WITH_CONCERNS / BLOCKED / NEEDS_CONTEXT),
files changed, verification output **verbatim**, and concerns — with the detail
written to the report file, not the reply.

## After every dispatch, run the detective control

Take a boundary BEFORE dispatching — record how long each of the task's
transcripts already is:

```bash
STAMP=$(mktemp)
for f in ~/.pi/agent/sessions/*/*<change>-task-<N>*.jsonl; do
  [ -e "$f" ] && printf '%s %s\n' "$(wc -l < "$f")" "$f"
done > "$STAMP"
```

Then after the dispatch:

```bash
# only the turns THIS dispatch appended, and bash calls only
for f in ~/.pi/agent/sessions/*/*<change>-task-<N>*.jsonl; do
  [ -e "$f" ] || continue
  skip=$(awk -v F="$f" '$2 == F { print $1 }' "$STAMP")
  tail -n +$(( ${skip:-0} + 1 )) "$f"
done \
  | jq -r 'select(.type=="message") | .message.content[]?
           | select(.type=="toolCall")
           | if .name == "bash" then .arguments.command
             else "TOOLCALL:" + .name end' \
  | grep -cE '(^|[;&|(]|[[:space:]])(pi|codex)[[:space:]]|^TOOLCALL:.*([Aa]gent|[Ss]ubagent)'  # expect 0

git status --porcelain                                 # non-empty for DONE
```

Every part of that is load-bearing. Grepping the raw transcript matches the
prompt's own quoted `pi -p` and flags every compliant dispatch. Scanning whole
files re-finds an earlier violation forever — and a file-mtime boundary does not
help, because re-dispatches resume the stable session id and append to the same
file; the line offset is what separates the attempts. And matching the literal
`pi -p` would miss `pi --print`, `codex exec`, and `pi<2 spaces>-p`, so the
pattern matches `pi`/`codex` in command position and errs wide on purpose: a
false positive costs one look, a false negative keeps delegated work.

A hit on the first means the implementer became a controller — kill what it
spawned, discard, re-dispatch once.

Check the working tree, **not `<BASE>..HEAD`**: the implementer never commits, so
HEAD still equals BASE and that diff is empty even for a perfect task. An empty
working tree under `DONE` is a role inversion; an empty one under **`BLOCKED` is
correct** and must not be treated as a failure.

## Rules that bind every dispatch

- **Executed mutation probe** — a task that adds or moves test files must
  mutate the covered production code, run the test, observe FAIL, revert, and
  record the command and output. Prose diff-reading is not evidence
  (`decisions/log/2026-08-19-03`).
- **Timeout-and-retry** — no report within ~20 minutes, or a silently dead
  dispatch: kill it, ledger `implementer dispatch dead — re-dispatched`, and
  re-dispatch fresh ONCE; a second silence escalates to controller
  adjudication rather than more wall-clock (`2026-08-19-03`).
- **Verify independently.** Re-run the implementer's verification yourself
  before committing; the report is an unverified claim.
- **The controller commits**, not the implementer — every commit stages only
  that task's files.
- **Reviewers are never pi.** The final whole-branch review and the adversarial
  gates run on other models. There is no per-task review (`2026-08-28-05`).

## When pi is not available on the host

Run the readiness check of `subagent-driven-development`, "Seat selection", once per run.
pi is the third seat of that skill, after Unharnessed and native (decision `2026-11-17-40`).
When pi is not ready, that skill uses another seat, with its own dispatch and detective control
(decision `2026-10-18-03`).

## Mobile area

The mobile brief rules are in `subagent-driven-development`, "Mobile area".
For pi, dispatch from the repo-root worktree, not from `apps/mobile/`.
Reuse the same task session after NEEDS_CONTEXT, a BLOCKED ruling, or a failed check.
The final review fix wave uses a fresh `<change>-fix` session.

## Learnings log

Append here in the SAME PR that discovers something, per repo convention.

- **2026-08-19** — `pi -p` without `</dev/null` HANGS indefinitely: no output,
  no error, process alive. A 5-minute wrapper timeout killed it with an empty
  result; the identical command with stdin closed returned in seconds. Always
  redirect stdin, and treat "no output at all" as this bug before blaming the
  model.
- **2026-08-19** — `--approve` is not cosmetic: project-local `.pi/settings.json`
  is untrusted by default, so omitting it silently falls back to the GLOBAL
  model (`gpt-5.6-sol` here) while appearing to work. If a dispatch's output
  quality looks off, check which model actually ran before re-prompting.
- **2026-08-19** — Model availability is provider-scoped: `pi --list-models
  <pattern>` is the fast check (on 2026-11-16, `gpt-6.1-sol` lives under the
  `openai-codex` provider, the only authenticated one on this machine). Verify a model exists
  before pinning it in `.pi/settings.json` — a bad id fails every dispatch.
- **2026-08-19** — Project `packages` are npm-installed on FIRST use in a given
  clone, so the first dispatch after checkout carries an install step and runs
  noticeably longer than steady state. Do not let the ~20-minute stall ceiling
  fire on a cold clone's first dispatch and mistake it for a dead agent — warm
  it with a trivial `pi -p ... </dev/null` probe, or judge the ceiling from the
  second dispatch onward.
- **2026-08-21** — `prompts/implementer.md` was a template nobody sent. The
  schema said "dispatch with prompts/implementer.md filled", controllers read
  that as a slot list, and every real dispatch was hand-typed prose. Audited
  across 12 dispatches: **0 carried the "never spawn subagents" clause, 0 the
  self-review checklist, 3/11 the status enum, 6/11 the mutation probe** — the
  rules that reached pi were whichever ones the controller happened to retype.
  One seat consequently shelled out to `pi -p` seven times (the first recursive
  into its own session id), wrote nothing in 66 tool calls, and spent 22 minutes
  colliding with the child it spawned in the same worktree — ~$2.04 for zero
  code. Fix: `bin/dispatch-prompt` renders the contract mechanically. Note the
  seat's prompt *already said* "gate-keeping is the controller's job" and it ran
  `openspec instructions apply` anyway, pulling 46 KB of second-person controller
  text into the same context — **prose prohibitions lose to bulk instruction, so
  remove the affordance rather than rewording it.**
- **2026-08-21** — `pi list` is not the runtime package set. It prints "User
  packages" and "Project packages" as separate sections, which reads like both
  are loaded; from that I concluded that dropping `@tintinweb/pi-subagents` from
  `.pi/settings.json` was cosmetic while it stayed installed at user scope. The
  source says otherwise: `deepMergeObjects` excludes arrays from merging
  (`!Array.isArray(value)`), so the project `packages` array REPLACES the global
  one. The removal works. The real condition is `--approve` — project settings
  load through `tryLoadFromStorage(..., projectTrusted)` and an untrusted run
  silently falls back to global settings, package included. Two lessons: read
  the merge code before reasoning about config precedence, and treat a CLI's
  human-facing listing as a view of FILES, not of effective state.

- **2026-09-05** — Invoke targeted Jest checks directly with `pnpm exec jest`.
  Put `--config jest.integration.config.ts` and test options before any standalone `--`.
  `pnpm test:int -- --runTestsByPath ... -t ...` passed options as test path patterns in this workspace.
  It launched unrelated suites and extra workers, then caused container health timeouts.
  Use `--runInBand` for one targeted probe, or `--maxWorkers=2` for several integration files.
- **2026-09-05** — A DONE report can appear before the Pi process finishes its final checks.
  Wait for process exit before controller mutation probes or final source verification. The report file alone is not a completion signal.
  Starting early let a final fixture edit change source during verification. Preserve that incomplete result, then verify after exit.

- **2026-09-11** — A task brief referenced an acceptance protocol without including its steps.
  The implementer role lock prevented reading that change artifact. Copy required protocol steps into the generated task context.
  Keep artifact ownership with the controller; do not require the implementer to infer missing acceptance steps.

- **2026-09-13** — Bounded dispatches of one task share one report file. Each dispatch overwrites it.
  A step D brief said "read the step B and step C reports first". Those reports no longer existed, so the seat returned NEEDS_CONTEXT.
  Put a short summary of every earlier step into the next brief. Also name the functions that the earlier steps added, with line numbers.
  The 2026-09-11 lesson recurred in the same run: a step C brief named a contract file that the seat may not read.
- **2026-09-13** — In zsh, the stamp loop stops a new session's dispatch before pi starts.
  A fresh `--session-id` has no transcript yet, so the glob matches nothing and zsh prints `no matches found`.
  The chained render and `pi -p` never run. Start the command with `setopt null_glob`, so the stamp is an empty boundary.
- **2026-10-14** — Parallel seats of ONE task share one report file, because `dispatch-prompt` derives the path from the task number.
  Three seats of Task 28 ran at the same time, and each one overwrote `task-28-report.md`.
  Give each seat its own report path: rewrite `task-N-report.md` to `task-N<part>-report.md` in the rendered prompt.
  Give each seat disjoint paths, and tell it which checks it may run. The root gate sees the other seats' half-done work.
- **2026-10-14** — A chained background dispatch can survive the end of a session.
  A "wait for X, then dispatch" chain fired after the session ended. The new session dispatched the same seat 2 s later.
  Both seats used one session id in one worktree. Each saw the other's edits and stopped with NEEDS_CONTEXT.
  Before a dispatch in a resumed session, check `ps` for `pi -p` and for waiting chains. Use a fresh session id.

- **2026-10-22** — `npm install -g @mariozechner/pi-coding-agent` gave pi 0.73.1 on the Linux dev box.
  That version refused `--approve` and `--exclude-tools`, and did not list `gpt-6.1-sol`.
  pi moved to `@earendil-works/pi-coding-agent` (1.4.0 on 2026-10-22). Install that package.
  Check `pi --version` before the first dispatch on a new host (decision `2026-10-22-01`).

- **2026-11-04** — Read the exit code of each gate command, not a grep of its summary lines.
  `pnpm test` exited 1 with `Test Suites: 218 passed` and `Tests: 3763 passed`: a fire-and-forget promise at boot
  (`onModuleInit` → `void supersedeOpenBuilds()`) rejected after the e2e specs ended, Jest printed
  "Cannot log after tests are done" nine times, and the run failed. Four controller gates looked green on the
  grep and were red on the exit code. Capture `GATE_EXIT` first; when every test passes and the exit is 1,
  grep the full log for "Cannot log after tests are done" and await the promise in the module hook.
- **2026-11-04** — `dispatch-prompt TASKS_FILE fix` needs the findings in
  `.sdd/<change>/fix-brief.md` before the render; the context file argument is extra text, not the brief.
  The first fix dispatch failed with "fix mode needs the findings at … fix-brief.md — write them first".
