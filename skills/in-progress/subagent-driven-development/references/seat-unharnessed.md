# The Unharnessed Seat (default)

Part of subagent-driven-development. Read it when the seat is `unharnessed`. It is the default seat
of each controller (decision 2026-11-17-40). Do not load `pi-agent-coding` for this seat.

Unharnessed (github.com/unharnessed-agent/Unharnessed) gives the model ONE tool, `ipython`.
It is a Python REPL that stays alive for the session. The model reads, edits, and runs commands
with Python and `bash()`. It has no sub-agent tool and no permission prompts.
It runs `gpt-6.1-sol` on the ChatGPT plan of the user (provider `openai-codex`). No API key reaches it.

- `U` is `${UNHARNESSED_BIN:-$HOME/.local/bin/unharnessed}`: the wrapper of `scripts/unharnessed/install.sh`.
- `S` is `.agents/skills/subagent-driven-development/scripts`.
- `SESS` is the session folder of the task, in the central folder `~/.unharnessed/sessions/`. One task, one folder.
  The CLI has no session id: the folder takes its place. A worktree cleanup does not delete it, so the transcripts
  stay for cost and quality reviews (pi keeps its logs in `~/.pi/agent/sessions/` for the same reason).
  The worktree name keeps two worktrees of the same change apart. The fix wave uses `fix` in place of `task-<N>`:

```bash
SESS="$HOME/.unharnessed/sessions/$(basename "$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")")/$(basename "$(git rev-parse --show-toplevel)")/<change>/task-<N>"
```

## Install, sign-in, and environments

`scripts/unharnessed/install.sh` installs or updates the seat. It checks git, curl, a C compiler, jq,
and uv. It builds the pinned commit with its own Rust toolchain in `~/.local/share/unharnessed`,
builds the Python kernel, adds `gpt-6.1-sol` to `~/.unharnessed/models.json`, and runs a smoke dispatch.
Its last line is `UNHARNESSED: READY` when the smoke passes. `--check` changes nothing.

The ChatGPT sign-in needs a browser, so a person does it one time on each host.
`~/.local/share/unharnessed/bin/unharnessed-login` prints a URL. On a remote host, forward the
OAuth callback port, so that the laptop browser reaches the agent:

```bash
ssh -t -L 1455:127.0.0.1:1455 <ssh-alias> '~/.local/share/unharnessed/bin/unharnessed-login'
```

Each host has its own sign-in. Do not copy `~/.unharnessed/auth.json` to another host:
a refresh on one host can make the token of the other host stop.

| Host | Who runs a seat there | Status (2026-11-17) |
|---|---|---|
| The laptop of the user | Claude Code and Codex sessions | READY: installed, signed in, smoke PASS (5 s). Codex `workspace-write` sandbox: PASS with the writable root below |
| A remote Linux dev box | Claude Code (Desktop SSH and CLI) | READY: installed, signed in (forwarded port 1455), smoke PASS (5 s) |

A cloud sandbox runs the tests of a task, not the seat. The seat runs on the host of the controller.

A Codex controller in the `workspace-write` sandbox must be able to write `~/.unharnessed`.
Else the seat stops with "could not lease the fresh session file: Operation not permitted" and "No models available".
Add the folder to `sandbox_workspace_write.writable_roots` in `~/.codex/config.toml`.
Tested on 2026-11-17 with `codex sandbox -c sandbox_mode=workspace-write`: without it FAIL, with it PASS.
The laptop `~/.codex/config.toml` has it since 2026-11-17.

## Readiness

```bash
U=${UNHARNESSED_BIN:-$HOME/.local/bin/unharnessed}
"$U" model list </dev/null 2>/dev/null | grep -qE '^openai-codex +gpt-6\.1-sol ' ; echo "unh-ready=$?"
```

The model list is empty until the sign-in. So exit 0 means that the seat is installed and signed in.
With any other exit, use the next seat ("Seat selection" in SKILL.md), and write `Seat: native; unharnessed not ready on <host>`.

## Boundary — before each dispatch

Record the line count of each transcript in `SESS`. In zsh, run `setopt null_glob` first.

```bash
STAMP=$(mktemp)
for f in "$SESS"/*.jsonl; do [ -e "$f" ] && printf '%s %s\n' "$(wc -l < "$f")" "$f"; done > "$STAMP"
```

## Dispatch

Every flag is necessary. Pass the model and the thinking level on each call: the seat has no project settings file.

- Keep `</dev/null`. With an open stdin the CLI waits 250 ms for piped input, prints a notice, and does no work.
- `SDD_IMPLEMENTER=1` makes `scripts/agent-session-start.sh` change nothing in the seat.
  The seat reads `AGENTS.md`, which tells each session to run that script. In exp7 it ran the script.
- `--cwd` is the worktree root. Dispatch from the worktree root, also for a mobile task.

```bash
mkdir -p "$SESS"
SDD_IMPLEMENTER=1 "$U" -p --provider openai-codex --model gpt-6.1-sol --thinking high \
  --session-dir "$SESS" --cwd "$PWD" \
  "$("$S"/dispatch-prompt --skills "<task skills>" TASKS_FILE N "$CTX")" \
  </dev/null > "$SESS.dispatch-1.out" 2>&1
```

Run it as a background command, and wait for its notification. `-p` exits after the final answer.
It also waits, up to 10 min, for `bash()` commands that the seat left running in the background.
The short status is at the end of the `.out` file, next to `SESS`. The full report is in the report file.

Put these lines in `$CTX` of each dispatch (exp7 caveats):

- "`bash()` stops a command after 600 s. For a test run, pass `timeout=1800` (1200 to 2400 s)."
- "In the report, cite only the result lines of a test run (the totals and each failure). Do not paste whole logs."
  The exp7 reports pasted whole test logs, and each report was very large.

## Re-dispatch

`-c` continues the last session in `SESS`. The model keeps its context, and its Python variables come back.
Send ONLY the new information:

```bash
SDD_IMPLEMENTER=1 "$U" -p -c --provider openai-codex --model gpt-6.1-sol --thinking high \
  --session-dir "$SESS" --cwd "$PWD" "$(cat "$MSG")" </dev/null > "$SESS.dispatch-<n>.out" 2>&1
```

The fix wave is a fresh session in the `fix` folder of the change (see `SESS`), with
`"$("$S"/dispatch-prompt --skills "<skills of the findings>" TASKS_FILE fix "$FIX_CTX")"`.

## Detective control — after each dispatch

The seat has no sub-agent tool. So a delegation can only be a program that `bash()` starts,
a Python subprocess, or an MCP call from the kernel. Read only the cells that THIS dispatch added.
A tool other than `ipython` is a hit too.

```bash
for f in "$SESS"/*.jsonl; do
  [ -e "$f" ] || continue
  skip=$(awk -v F="$f" '$2 == F { print $1 }' "$STAMP")
  tail -n +$(( ${skip:-0} + 1 )) "$f"
done \
  | jq -r 'select(.type=="message") | .message.content[]? | select(.type=="toolCall")
           | if .name == "ipython" then .arguments.code else "TOOLCALL:" + .name end' \
  | grep -nE '(^|[;&|("'"'"'[:space:]])(pi|codex|claude|unharnessed)[[:space:]]|^TOOLCALL:|mcp\.call_tool|subprocess|os\.system'   # expect no line
```

A hit is not always a delegation (for example `pi = 3.14`, or `subprocess` in a test that the task writes).
Read each hit line before you judge it.

The skill check reads the whole transcript of the task, with no boundary. The seat has no preload,
so each core skill and each task skill must be loaded. A skill counts only when a tool result shows its
frontmatter line `name: <name>`. A cell that reads a SKILL.md into a variable shows the model nothing:

```bash
cat "$SESS"/*.jsonl | "$S"/skill-check unharnessed <workspace>/task-<N>-skills   # expect exit 0, no MISSING line
```

Then check the working tree: `git status --porcelain` must not be empty for DONE.
SKILL.md, step 2, says why the checks have this shape and what a hit means.

## Cost, model, and plan evidence

Each assistant line of the transcript has `provider`, `model`, and `usage`. `usage.cost.total` is at the
OpenAI list price of `~/.unharnessed/models.json` ($2 / $10 / $0.10 / $2.50 for each 1M input, output,
cache read, and cache write tokens). The ChatGPT plan pays the real bill.

```bash
cat "$SESS"/*.jsonl | jq -s '[.[] | select(.type=="message" and .message.role=="assistant") | .message]
  | {models: (map(.provider + "/" + .model) | unique), turns: length,
     out: (map(.usage.output) | add), cache_read: (map(.usage.cacheRead) | add),
     usd: (map(.usage.cost.total) | add)}'
```

`~/.local/share/unharnessed/bin/unharnessed-usage` prints the quota use of the account, in whole percent.
It counts the whole account, so pi and Codex use on the same account count too.

## Known gaps

- The CLI reads `AGENTS.md` from the worktree and from each parent folder. A worktree under
  `<repo>/.worktree/` or `.claude/worktrees/` also gets the `AGENTS.md` of the primary checkout. pi does the same.
- The seat discovers the skills of the worktree (`.agents/skills`), of `~/.agents/skills`, and three built-in skills.
  Only their names and descriptions are in its prompt. It reads a SKILL.md with Python.
- `--session-dir` writes a `session-artifacts` folder next to `SESS`, in the folder of the change.
- Before 2026-11-17 the seat file put `SESS` in `<workspace>/unh/` of the worktree, and a cleanup deleted it.
  The exp7 transcripts are kept in the notes of the experiment (`exp7-unharnessed/results/sessions/`).
- The pinned commit has no `gpt-6.1-sol` in its model catalog. `install.sh` adds it to `models.json`.
