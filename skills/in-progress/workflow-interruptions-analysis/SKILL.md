---
name: workflow-interruptions-analysis
description: Use when the user asks why Claude Code sessions stop and wait for them mid-run, wants fewer questions, approvals, permission blocks, or "continue" nudges, or asks to mine session logs for interruptions — and for the weekly interruptions review that a scheduled task runs. Extracts every stop from ~/.claude/projects session logs with a deterministic script, labels each stop with a fixed taxonomy, ranks the fixes (AGENTS.md, skills, memory, permissions, hooks, harness steps), and compares the KPIs with the baseline and the previous week.
---

# Workflow interruptions analysis

The user wants to answer questions **at the start** of a task. The user
wants to review the result **at the QA stage**. Each stop between those two
points costs a context switch, and the session waits idle. This skill counts
those stops, finds their causes, and ranks the fixes.

Keep a baseline study of one week, with a "Top 10" list. Read it first. The weekly
review checks whether each item still occurs.

## What counts

`scripts/extract_interruptions.py` writes one event for each of these:

| Event | Source in the log |
|---|---|
| `ask_user_question` | an `AskUserQuestion` tool call and its answer |
| `exit_plan_mode` | an `ExitPlanMode` call (plan approval) |
| `follow_up` | a human prompt after the first one, with the agent text before it |
| `mid_run_message` | a human message that the agent absorbed mid-turn |
| `user_interrupt` | `[Request interrupted by user]` |
| `user_rejected_tool` | a rejected permission prompt |
| `auto_mode_denial` | a block by the auto-mode classifier, with its reason |
| `rule_denial` | a block by a `permissions.deny` rule |
| `hook_block` | a block by a `PreToolUse` hook |

The script keeps only human sessions (entrypoint `cli` or `claude-desktop`).
It skips these:

- subagent files and `sdk-cli` eval runs;
- sessions that a scheduled task started, this weekly review too
  (`--include-scheduled` keeps them);
- the session in `$CLAUDE_CODE_SESSION_ID`, so a run does not count itself;
- the project folders that match `--exclude`.

The KPIs in `summary.md`:

- `agent_stops` — `AskUserQuestion` calls, plan approvals, and follow-ups
  after an agent question. Lower is better.
- `ask_user_question_mid_run` — a question that comes after project work.
  Project work is an edit outside the scratchpad, a commit, a push, a build,
  a deploy, or an MCP write. The test is approximate.
- `recommended_pick_rate` — for each question with a "(Recommended)"
  option, the share where the human picked it. Dismissed questions do not
  count. A high rate shows questions with a known answer.
- `stop_wait_sum_h_capped` — idle hours, with a cap of 4 hours for each
  stop.
- `sessions_without_agent_stop` — the target state.

## Procedure

Do every step without a question to the user. When a step fails, write the
failure into the report. Then continue with the steps that do not need it.

1. **Extract.** Set `RUN=~/.claude/interruptions-analysis/runs/<today>`.
   Then run this command from the repo root:

   ```bash
   python3 .agents/skills/workflow-interruptions-analysis/scripts/extract_interruptions.py --days 7 --out-dir "$RUN"
   ```

   Use `--since YYYY-MM-DD` for a fixed window.

2. **Batch.** Run
   `python3 .agents/skills/workflow-interruptions-analysis/scripts/make_batches.py --run-dir "$RUN"`.
   It writes `batches/batch-NN.txt` with whole sessions, and `index.json`.

3. **Label and rank.** Run the Workflow tool with these inputs:
   - `scriptPath`: `.agents/skills/workflow-interruptions-analysis/scripts/label-and-rank.workflow.js`
   - `args`: `{"repo": "<repo root>", "skill_dir": "<this folder>", "batches": <index.json content>, "previous_report": "<last report path or null>"}`

   This skill tells you to run that workflow. That instruction is the
   opt-in that the Workflow tool needs. When the Workflow tool is not
   available, start one `Agent` for each batch with the label prompt of the
   script. Then merge the results yourself.

4. **Report.** Write `~/.claude/interruptions-analysis/reports/<today>.md`
   with `references/report-template.md`. Add one line to
   `~/.claude/interruptions-analysis/trend.csv`. The template gives the
   header. Keep the run folder out of git, because it holds session text.

5. **Tell the user.** End with a short summary. Give the KPI change against
   the previous week and the top three items. Then give the report path.

## Rules

- **Do not ask during the run.** This analysis is about fewer questions. A
  weekly run has no human at the keyboard.
- **Propose, do not apply.** Write each fix as exact text: a rule, a skill
  step, or a settings entry. Do not edit `AGENTS.md`, skills, memory, or
  settings during the weekly run. The user applies a fix in a normal
  session, with a PR.
- **Keep the safety gates.** A written gate stays: a deployed run, a
  `staging` merge, an outward-facing post. For such a stop, get the yes at
  the start, in one batch. Do not remove the gate.
- **Read big files with `sed -n`.** A `PreToolUse` hook blocks the `Read`
  tool on files over 350 lines. The batch files are larger.
- **Quote little.** Quote 15 words or less from a session. Never quote a
  secret, a token, or a personal detail.
- **Use the taxonomy as written.** `references/taxonomy.md` holds the labels.
  Change a label only in a PR that also changes that file. Then the weekly
  numbers stay comparable.

## Files

| File | Use |
|---|---|
| `scripts/extract_interruptions.py` | logs → `events.jsonl`, `sessions.jsonl`, `summary.json`, `summary.md` |
| `scripts/make_batches.py` | events → session batches for the label step |
| `scripts/label-and-rank.workflow.js` | Workflow: label each batch, rank the fixes, check them |
| `references/taxonomy.md` | the category, avoidable, and lever labels |
| `references/report-template.md` | the weekly report shape and the `trend.csv` header |

## Learnings log

- **2026-10-12 — Logs live 30 days.** Claude Code deletes transcripts after
  `cleanupPeriodDays` (default 30). On 2026-10-12 the oldest log was from
  2026-09-07. The user chose the last 7 days as the window, because recent
  sessions show the current instructions. Each weekly run reads 7 days, so
  the trend survives the delete.
- **2026-10-12 — Queue records double-count.** A queued message that the
  agent later dequeues becomes a normal prompt. Count a `queue-operation`
  only when its `remove` reason is `absorbed_mid_turn`.
- **2026-10-12 — Answers can be lists.** A multi-select `AskUserQuestion`
  answer is a list, not a string.
- **2026-10-12 — Two denial formats.** The auto-mode classifier writes
  `Reason: [Label]` for local tools and `Reason: <sentence>.` for others. An
  Artifact notice "repeat the identical call" is not a denial.
- **2026-10-12 — Eval runs look like sessions.** Skill evals run as
  `sdk-cli` sessions in the home folder. They have human-like prompts, but
  no human. The entrypoint filter drops them.
- **2026-10-12 — Turn durations are partial.** Most desktop sessions write
  no `turn_duration` record. Do not use it as an "active time" KPI.
- **2026-10-12 — A review found six parser bugs.** Copies of a session (a
  worktree folder, a fork) counted twice. Now the script skips record uuids
  that it saw before. Plain tool output that quoted a denial counted
  as a denial, so a denial must now start the result text. Scheduled
  prompts carry the origin kind `task-notification`. `<bash-stdout>`
  records looked like human prompts. A rejection also writes an interrupt
  marker. A Bash output over 30 KB shows only a preview, so the label
  agents read 80 lines at a time.
- **2026-10-12 — Other sessions write while you read.** The user runs
  several sessions at once. Two runs a minute apart give different counts.
  A changed memory file during a run can come from another session. Check
  the transcripts before you blame an agent of this run.
