<!-- Based on Spotify Shunt's design. The Unharnessed worker contract is new. See NOTICE. -->
# shunt-unharnessed

A Claude Code plugin that sends a bounded coding task to the [Unharnessed](https://github.com/unharnessed-agent/Unharnessed) agent and gives the parent agent a short, checked report.

Unharnessed gives the model one tool: `ipython`, a Python REPL that stays alive for the session. The model reads files, edits them, and runs commands with Python and `bash()`. Its system prompt is about 5,000 characters. This plugin runs it on `gpt-6.1-sol`, thinking `high`, through your ChatGPT sign-in (provider `openai-codex`). No API key is used.

## Choose a variant

This repository ships two Shunt plugins. See [Choose a variant](../shunt/README.md#choose-a-variant) for the full table.

- Pick **shunt-unharnessed** for the largest saving of parent-model tokens on a coding task with clear bounds: a fix, a small feature, or tests for existing code.
- Pick **[shunt](../shunt/README.md)** (Pi) when the worker needs Pi extensions or MCP tools, another provider, or when the job is a read-only analysis of large files.

You can install both. The session hook of this plugin tells the parent to use `code-task` for changes to project files and `shunt:code-writer` only to return one generated file.

### What it saves, and what it does not

It saves parent context and parent-model cost:

- The parent does not read the source files in detail, does not write the code, and does not read test logs.
- The parent sends a task of a few hundred tokens and reads a report of about 30 to 60 lines.

It does not save:

- Total tokens. The worker reads the project and runs an agent loop. That use goes to your ChatGPT plan quota. The cost line gives it at the OpenAI list price, for comparison only.
- The review. The parent must still check the diff of the reported files. The script checks the bounds and runs the check command, but it does not judge the code.

### Limits

- The worker is not a sandbox. It runs commands with your user permissions. Use it in a repository where that is acceptable, or in a container.
- The bounds are checked after the run, with git. A file changed outside `--allow` makes the call fail and is listed, but the script does not revert it.
- Files that git ignores are not checked. One call at a time in a repository.
- It has no Pi-style extensions. Unharnessed can reach MCP servers from its Python kernel (`unharnessed mcp add ...`), but this plugin does not set up any.
- The worker reads `AGENTS.md` and `CLAUDE.md` of the repository and the names of the skills in `.agents/skills`. Instructions there apply to it too. The worker gets `SHUNT_WORKER=unharnessed` in its environment, so a project script can tell that a worker runs it.

## How it works

1. A `SessionStart` hook tells the parent when to load the `code-task` skill.
2. The skill tells the parent how to write the task and call [`scripts/code-task.sh`](scripts/code-task.sh).
3. The script checks that Unharnessed is installed and signed in, records the git state, starts one Unharnessed run in the repository root, and waits for it with a timeout.
4. After the run, the script compares the git state, runs the check command, and prints the report.

The script keeps each run in a session folder outside the repository: the Unharnessed transcript, the JSON events, the full worker report, the check log, and the summary. A follow-up call with `--continue <folder>` continues the same Unharnessed session, with its context and its Python variables.

## Measure it on your own work: `seat-eval`

The plugin also ships the [`seat-eval`](skills/seat-eval/SKILL.md) skill. Ask Claude Code, for example, "is Unharnessed as good as an Opus subagent on my repos?". The skill:

1. Mines your Claude Code session history for bounded coding tasks that really happened: the prompt, the repository, the base commit, the changed files, and the test command.
2. Turns them into runnable cases. Each case runs in a fresh clone at the base commit, never in your checkout.
3. Runs each case with two arms: the Unharnessed worker through `code-task.sh`, and a native Claude Code agent on Opus.
4. Grades both: the check command, reference tests, and a blind rubric judge. Then it writes a cost, time, and pass-rate report.

Cases from your history stay in `~/.seat-eval/runs/` on your machine. The skill ships only three small generic fixture cases (`--fixtures all`) for a run without history. A live run has a budget cap (default 20 USD at list price, both arms). See the skill for the steps.

## Setup

You need Bash 3.2 or later, `jq`, git, and macOS or Linux.

1. Install Unharnessed with its own installer. It needs [uv](https://docs.astral.sh/uv/) to build its Python kernel:

   ```bash
   curl -fsSL https://unharnessed.dev/install.sh | sh
   ```

   It links `~/.local/bin/unharnessed`. The plugin finds it on `PATH` or in `~/.local/bin`. Set `UNHARNESSED_BIN` to use another binary.

2. Sign in with ChatGPT one time on each host. Run `unharnessed` in a terminal, open the providers screen, and sign in with ChatGPT. On a remote host, forward the OAuth callback port first (`ssh -L 1455:127.0.0.1:1455 <host>`).

3. Check that the model is ready:

   ```bash
   unharnessed model list </dev/null | grep -E '^openai-codex +gpt-6\.1-sol '
   ```

   If the model is not listed, your build may not know it yet. `unharnessed update` gets a newer catalog. You can also add the model to `~/.unharnessed/models.json` or pick another model with `SHUNT_UNHARNESSED_MODEL`.

4. Install the plugin and restart Claude Code:

   ```bash
   claude plugin marketplace add Kotivskyi/skills
   claude plugin install shunt-unharnessed@kotivskyi-skills
   ```

   For local development, run `claude --plugin-dir ./plugins/shunt-unharnessed` from the repository root.

If Unharnessed is missing or signed out, each call stops before the worker starts. It prints one error line with the fix, and it changes nothing.

## Script

Run it from inside the git repository:

```bash
plugins/shunt-unharnessed/scripts/code-task.sh \
  --task "Add retry with backoff to fetchUser in src/api/user.ts. Match the retry helper in src/api/order.ts. Do not change the public signature." \
  --allow src/api/user.ts test/api/user.test.ts \
  --check "npm test -- test/api/user.test.ts"
```

| Option | Required | Meaning |
| --- | --- | --- |
| `--task <text>` | Yes | The goal, acceptance criteria, constraints, and the files to start from. |
| `--allow <path>...` | Yes | Files or folders that the worker may change, relative to the current folder. A path may not exist yet. |
| `--check <command>` | No | A command that the script runs in the repository root after the worker. Its result is part of the status. |
| `--continue <folder>` | No | Continue the session of an earlier report. Send only the new information in `--task`. |

Stdout is the report:

```text
Status: DONE
Changed inside --allow:
  src/api/user.ts
  test/api/user.test.ts
Git refs and HEAD: unchanged
Check: npm test -- test/api/user.test.ts: PASS (exit 0)
  | ...last lines of the check...
Worker report:
  DONE
  ...
Session: ~/.unharnessed/sessions/shunt/<repo>/<time>-<pid> (follow-up: --continue ...)
```

Stderr ends with a cost line: model, wall time, turns, tokens, and the list-price USD.

| Exit | Meaning |
| --- | --- |
| 0 | The worker reported DONE, nothing changed outside `--allow`, git refs and HEAD did not move, and the check passed. |
| 1 | The worker ran, but there is a problem. `Status: PROBLEM: ...` lists each one: a timeout, a worker error, BLOCKED, a change outside `--allow`, a git change, or a failed check. |
| 2 | The script stopped before the worker started, for example a bad argument or a missing sign-in. Nothing changed. |

## Configuration

Set these in your shell or in the `env` block of `.claude/settings.json`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `UNHARNESSED_BIN` | `unharnessed` on `PATH`, then `~/.local/bin/unharnessed` | The Unharnessed executable. |
| `SHUNT_UNHARNESSED_PROVIDER` | `openai-codex` | Provider (the ChatGPT sign-in). |
| `SHUNT_UNHARNESSED_MODEL` | `gpt-6.1-sol` | Model. |
| `SHUNT_UNHARNESSED_THINKING` | `high` | Thinking level. |
| `SHUNT_UNHARNESSED_SESSIONS` | `~/.unharnessed/sessions/shunt` | Folder for the session folders. It must be outside the repository. |
| `SHUNT_TIMEOUT_SECONDS` | `1800` | Maximum time of one worker run. |
| `SHUNT_CHECK_TIMEOUT_SECONDS` | `1200` | Maximum time of the check command. |
| `SHUNT_READY_TIMEOUT_SECONDS` | `60` | Maximum time of the readiness check. |
| `SHUNT_REPORT_MAX_LINES` | `40` | Lines of the worker report in stdout. The full report stays in the session folder. |
| `SHUNT_MAX_TASK_BYTES` | `100000` | Maximum size of `--task`. |

## Checks

Offline checks, with a fake Unharnessed and no provider call:

```bash
bash plugins/shunt-unharnessed/evals/run.sh
```

They also run the `seat-eval` unit tests (`node --test`, with a fake Claude CLI and a fake worker). The transport checks cover the dispatch flags, the allowed paths, the parent's own edits, a commit by the worker, the check command, timeouts and left-over child processes, incomplete answers, `--continue`, and the error lines for a missing or signed-out Unharnessed.

Live comparison of both Shunt variants on one small, self-made fixture (a Node.js module and a test-writing task). It makes real model calls:

```bash
bash plugins/shunt-unharnessed/evals/live-compare.sh --runs 1
```

The grader runs `node --test`, and then five mutants of the module. Good tests fail on each mutant. See [the live record](evals/results-2026-11-26.md) for the measured numbers.

## Plugin structure

```text
shunt-unharnessed/
├── .claude-plugin/plugin.json
├── hooks/
│   ├── hooks.json
│   └── session-start.sh
├── scripts/code-task.sh
├── skills/
│   ├── code-task/SKILL.md
│   └── seat-eval/            (SKILL.md, scripts/, references/, fixtures/)
├── evals/
│   ├── run.sh
│   ├── transport-evals.sh
│   ├── live-compare.sh
│   └── fixtures/fake-unharnessed.sh
├── LICENSE
└── NOTICE
```

## License

Apache-2.0. This plugin keeps the hook, script, and skill design of Spotify Shunt. See [LICENSE](LICENSE) and [NOTICE](NOTICE). Unharnessed itself is MIT and is not bundled.
