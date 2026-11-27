# The Native Seat: a Claude Code or Codex subagent

Part of subagent-driven-development. Read it when the seat is native.
`S` below is `.agents/skills/subagent-driven-development/scripts`.

## Render the prompt to a file

Never hand-type the prompt, and never paste it into the dispatch. Render it to a file in the workspace:

```bash
"$S"/dispatch-prompt --skills "<task skills>" TASKS_FILE N "$CTX" > <workspace>/task-<N>-dispatch.md
```

The fix wave uses `"$S"/dispatch-prompt --skills "<skills of the findings>" TASKS_FILE fix "$FIX_CTX" > <workspace>/fix-dispatch.md`.

## Claude Code controller

### Dispatch

One Agent tool call for each task:

- `subagent_type`: `sdd-implementer`. The file `.claude/agents/sdd-implementer.md` sets `model: sonnet`.
  It also preloads the core skills into the context of the seat (decision 2026-11-17-20).
  An unknown type fails the call. Never fall back to `general-purpose`: that seat has no preloaded skills.
- `model`: `sonnet`. Always give it. An omitted model inherits the controller model (Opus).
- `effort`: `high`. With it, the t1 grade of the Sonnet seat rose from 5 to 7 (exp6, 2026-11-17).
- `run_in_background`: `true`
- `description`: `<change> task <N>`
- `prompt`: `Read <absolute path of task-<N>-dispatch.md> and follow it as your whole task. Your working directory is <worktree>. Reply only with the short status that the file asks for.`

Write the agent id and the transcript path (`output_file`) in the ledger.
The fix wave starts a NEW `sdd-implementer` subagent with `fix-dispatch.md`, also on `sonnet`.

### Re-dispatch

Send the new information to the same agent id with `SendMessage`. Its context is still there.
Sometimes the tool cannot continue it.
Then dispatch a fresh subagent with the dispatch file, the report path, and the new information.
The report file keeps the memory in both cases.

### Boundary and detective control

A new subagent has no transcript yet, so its boundary `SKIP` is 0.
Before a message to a continued subagent, record `SKIP=$(wc -l < "$T")`.

```bash
T=<transcript path of this subagent>
calls="$(tail -n +$(( ${SKIP:-0} + 1 )) "$T" | jq -r 'select(.type=="assistant") | .message.content[]? | select(.type=="tool_use")
  | if .name == "Bash" then .input.command else "TOOLCALL:" + .name end')" \
  || { echo "FAIL: the transcript cannot be read"; exit 1; }
[ -n "$calls" ] || { echo "FAIL: the transcript shows no tool call"; exit 1; }
printf '%s\n' "$calls" \
  | grep -cE '(^|[;&|(]|[[:space:]])(pi|codex)[[:space:]]|^TOOLCALL:(Agent|Task|Workflow)$'   # expect 0
```

Each subagent transcript has a `SubagentHandback` call. It is not a delegation. Name the delegation tools exactly.

The skill check reads the whole transcript, with no boundary. The core skills are preloaded, so it checks the task skills only:

```bash
"$S"/skill-check claude <workspace>/task-<N>-skills < "$T"   # expect exit 0, no MISSING line
```

## Codex controller

### Dispatch and re-dispatch

Give the same one-line prompt to the subagent tool of Codex. Use the `CODING_MODEL` of the repo model config.
A re-dispatch sends the new information to the same subagent, or starts a fresh one with the dispatch file.
If this Codex build has no subagent tool, the native seat is not available. Use the manual seat.

### Find the transcript

A Codex session writes a rollout file under `~/.codex/sessions/<yyyy>/<mm>/<dd>/rollout-*.jsonl`.
The transcript of the subagent is the newest rollout file that has the path of the dispatch file:

```bash
D=<absolute path of task-<N>-dispatch.md>
T=$(grep -l -F "$D" $(ls -t ~/.codex/sessions/*/*/*/rollout-*.jsonl | head -50) 2>/dev/null | head -1)
[ -n "$T" ] || { echo "FAIL: no Codex transcript names $D"; exit 1; }
```

The controller's own rollout also names the dispatch file. Do not read the controller's file as the subagent's.
Exclude the rollout of the controller session before you choose `T`.

### Detective control

Codex keeps tool calls in `response_item` records. The payload has several forms:

- `function_call`, with `name` and `arguments`;
- `custom_tool_call`, with `input`;
- `local_shell_call`, with `action`;
- an older form, with `tool` and `command`.

The check reads all of them. `SKIP` works as for Claude Code.

```bash
calls="$(tail -n +$(( ${SKIP:-0} + 1 )) "$T" | jq -r 'select(.type=="response_item") | .payload
  | select((.type // "" | test("call$")) or .tool != null)
  | "TOOLCALL:" + (.name // .tool // .type) + " " + ((.arguments // .input // .action // .command // "") | tostring)')" \
  || { echo "FAIL: the transcript cannot be read"; exit 1; }
[ -n "$calls" ] || { echo "FAIL: the transcript shows no tool call"; exit 1; }
printf '%s\n' "$calls" \
  | grep -cE '(^|[;&|(:"'"'"'[:space:]]|\\n)(pi|codex)("|[[:space:]])|spawn_agent|[Ss]ubagent|^TOOLCALL:[^ ]*[Aa]gent'   # expect 0
```

The pattern errs wide. A command inside JSON or JavaScript text (`cmd:"pi -p …"`, `["pi","-p"]`) matches.
A false positive costs one look at the transcript. A false negative keeps delegated work.
Tested on 2026-11-16 with five bad record forms (5 hits), a clean session (0 hits), and real rollouts.

The skill check: Codex has no preload, so each core skill and each task skill must show a read of its `SKILL.md`:

```bash
"$S"/skill-check codex <workspace>/task-<N>-skills < "$T"   # expect exit 0, no MISSING line
```

## Both controllers

The native check fails closed. With no transcript, an unreadable one, or no tool call, do not use the result of the seat.
Dispatch the task again in a way that gives a transcript, or use the other seat, or stop and report.

Then check the working tree: `git status --porcelain` must not be empty for DONE.
