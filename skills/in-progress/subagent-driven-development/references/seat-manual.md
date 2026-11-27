# The Manual Seat: pi

Part of subagent-driven-development. Read it when the seat is manual.
`pi-agent-coding` holds the reasons for each flag, the project configuration, and the pi Learnings log.

The model is in `.pi/settings.json`: `gpt-6.1-sol`, thinking `high`. Do not pass `--model` in a task dispatch.
`S` below is `.agents/skills/subagent-driven-development/scripts`.

## Readiness

```bash
command -v pi >/dev/null && pi auth check --provider "$(jq -r .defaultProvider .pi/settings.json)" >/dev/null 2>&1
echo "pi-ready=$?"
```

Exit 0 means that the seat is ready. With any other exit, use the native seat, and write `Seat: native; pi not ready on <host>`.
Check `pi --version` on a new host. Version 1.4.0 or later of `@earendil-works/pi-coding-agent` is necessary.

## Boundary — before each dispatch

Record the line count of each pi transcript of the task. In zsh, run `setopt null_glob` first.
Without it, a new session id has no transcript, the glob fails, and the dispatch never starts.

```bash
STAMP=$(mktemp)
for f in ~/.pi/agent/sessions/*/*<change>-task-<N>*.jsonl; do
  [ -e "$f" ] && printf '%s %s\n' "$(wc -l < "$f")" "$f"
done > "$STAMP"
```

## Dispatch

Every flag is necessary. Without `</dev/null`, pi hangs with no output.
`SDD_IMPLEMENTER=1` makes `scripts/agent-session-start.sh` change nothing inside the seat.
pi reads `AGENTS.md`, which tells each session to run that script, and the prompt alone did not stop it.

```bash
SDD_IMPLEMENTER=1 pi -p --approve --exclude-tools Agent,get_subagent_result,steer_subagent \
  --session-id <change>-task-<N> \
  "$("$S"/dispatch-prompt --skills "<task skills>" TASKS_FILE N "$CTX")" \
  </dev/null
```

Run it as a background command, and wait for its notification. Wait for the pi process to exit before you verify.
A report file can appear before the last checks of pi end.

## Re-dispatch

Use the same session id, so that pi keeps its context. Send ONLY the new information:

```bash
SDD_IMPLEMENTER=1 pi -p --approve --exclude-tools Agent,get_subagent_result,steer_subagent \
  --session-id <change>-task-<N> "$(cat "$MSG")" </dev/null
```

The fix wave is a fresh seat with the same environment variable: `--session-id <change>-fix`, with `"$("$S"/dispatch-prompt --skills "<skills of the findings>" TASKS_FILE fix "$FIX_CTX")"`.

## Detective control — after each dispatch

Read only the turns that THIS dispatch added:

```bash
for f in ~/.pi/agent/sessions/*/*<change>-task-<N>*.jsonl; do
  [ -e "$f" ] || continue
  skip=$(awk -v F="$f" '$2 == F { print $1 }' "$STAMP")
  tail -n +$(( ${skip:-0} + 1 )) "$f"
done \
  | jq -r 'select(.type=="message") | .message.content[]?
           | select(.type=="toolCall")
           | if .name == "bash" then .arguments.command
             else "TOOLCALL:" + .name end' \
  | grep -cE '(^|[;&|(]|[[:space:]])(pi|codex)[[:space:]]|^TOOLCALL:.*([Aa]gent|[Ss]ubagent)'   # expect 0
```

The skill check reads the whole transcript of the task, with no boundary. pi has no preload, so each core skill
and each task skill must show a tool call that names its `SKILL.md`:

```bash
cat ~/.pi/agent/sessions/*/*<change>-task-<N>*.jsonl \
  | "$S"/skill-check pi <workspace>/task-<N>-skills   # expect exit 0, no MISSING line
```

Then check the working tree: `git status --porcelain` must not be empty for DONE.
SKILL.md, step 2, says why the check has this shape and what a hit means.
