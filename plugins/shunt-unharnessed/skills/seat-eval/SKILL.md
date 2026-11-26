---
name: seat-eval
description: Compare implementer seats on real work. Mines Claude Code session history for bounded coding tasks (prompt, repo, base commit, changed files, the test command that proved it), turns them into runnable eval cases, runs each case with the Unharnessed worker (shunt-unharnessed code-task.sh) and with a native Claude Code agent on Opus, grades both blind, and writes a cost / time / pass-rate report. Use when the user asks whether Unharnessed (or another cheap seat) is as good as an Opus subagent, wants evals built from their own Claude Code history, wants to benchmark or A/B test coding agents on their repos, or asks "which implementer seat should I use", even if they do not say "eval".
---

# seat-eval

Answer one question with numbers from the user's own work: on real tasks, how does the Unharnessed worker compare with a native Claude Code agent on Opus? The skill measures cost, wall time, parent-context tokens, re-dispatches, check result, reference tests, and a blind rubric score.

## Rules

- Keep the cases local. A history case points at a repo and a commit on this machine. Write cases only to the run folder under `~/.seat-eval/runs/`. Never copy a case, a diff, or a task text into a repo, a commit, or a public place. The skill ships only its own generic fixtures.
- Never touch the user's checkout. Each arm works in a fresh `git clone --shared` of the repo at the base commit, inside the run folder.
- A live run costs money. Stay inside the budget cap (default 20 USD list price, both arms together). The runner stops before a dispatch that could pass the cap.
- Do not commit, push, or open a PR for a case.

## Scripts

The scripts are in `${CLAUDE_SKILL_DIR}/scripts/`. Each script prints one JSON line. Exit 0 is success, 1 is a usage or validation failure, and 2 is a missing input. `<run>` is the run folder.

| Script | Job |
| :-- | :-- |
| `mine.mjs` | Find tasks in `~/.claude/projects/**` and check them against git. Writes `candidates.jsonl`. |
| `cases.mjs draft` / `validate` | Turn candidates and fixtures into cases. Prove that each case runs. |
| `run.mjs` | Run each case with both arms. Grade each result. |
| `judge.mjs` | Blind rubric grade of the two diffs. |
| `report.mjs` | Write `report.md` and `report.json`. |

## Procedure

### 1. Check

1. Run `node --version` (18 or later), `git --version`, and `claude --version`.
2. For the Unharnessed arm, run `unharnessed model list`. It must list `openai-codex gpt-6.1-sol`. When it does not, tell the user to sign in to Unharnessed, and offer a run with `--arms native` only.
3. Find `code-task.sh`: `${CLAUDE_PLUGIN_ROOT}/scripts/code-task.sh`. When it is not there, ask the user for its path and pass `--uh-script <path>`.

### 2. Start a run folder

Use `~/.seat-eval/runs/<YYYY-MM-DD>-<short-name>/`. Ask nothing when the user named the repo and the window. Otherwise use the default: all Claude Code sessions of the last 90 days.

### 3. Mine

```bash
node "${CLAUDE_SKILL_DIR}/scripts/mine.mjs" --out <run> --since <YYYY-MM-DD> [--project <repo path>]... [--repo <repo path>]...
```

`--project` limits the session folders to one project and its worktrees. `--repo` keeps only tasks whose commits are in that repo. Show the summary line: transcripts, tasks, candidates, and the skip reasons. [references/case-schema.md](references/case-schema.md) tells what makes a candidate.

When `candidates` is 0, say so, offer the fixture run (step 4, `--fixtures all`), and stop.

### 4. Draft and review the cases

```bash
node "${CLAUDE_SKILL_DIR}/scripts/cases.mjs" draft --run <run> --top 3 [--pick <id>]... [--fixtures all]
```

The default is 3 cases. Prefer a mix of repos and sizes when the top candidates all come from one place; use `--pick` for that. Then review each history case in `<run>/cases/<id>.json`. This step needs judgment, because a transcript prompt is rarely a good task by itself:

- Rewrite `task` so that a worker with no other context can do it. Say what must change and how to know it is done. Keep file and function names. Remove session talk: ticket steps, "commit and push", review loops, links to plans that the base commit does not have. Do not paste the reference diff or name the solution; the reference tests must stay hidden.
- Use `commitMessage` and the reference diff (`git -C <repo> diff <base> <ref>`) to understand the task. Read them; do not copy them into `task`.
- Check `leaks`. A plan or a brief in the repo that holds the solution word for word goes in `hide`, so the worker cannot copy it. A design document that says what to build, not the code, can stay; point the task at it. A plan's "interfaces" part (names, flags, file shapes) is a good base for the task text.
- When a reference test imports a helper that the same commit added (for example a fixture builder), add that helper to `hidden.files`, so the grade uses the real one.
- Fix `check` when `source.checkNeedsReview` is true: it must run from the repo root of a fresh clone.
- Set `setup` when the check needs installed packages. The draft guesses it from the lockfiles.
- Narrow or widen `allow` when the folders of the reference change do not fit the task.
- Set `reviewed` to `true`.

### 5. Validate

```bash
node "${CLAUDE_SKILL_DIR}/scripts/cases.mjs" validate --run <run>
```

A case is valid when the check passes on the reference commit. `discriminating: true` means the reference tests fail on the base code, so the grade can tell a solution from no solution. Replace a case that fails or that is not discriminating with the next candidate (`draft --pick <id>`), then validate again.

### 6. Run

Tell the user the case count, the arms, and the budget cap. A request to run the comparison is the yes for that run. Run in the background, because one case can take 20 minutes for each arm:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/run.mjs" --run <run> --budget 20 [--arms uh,native] [--redispatch 1] [--uh-script <path>]
```

[references/arms.md](references/arms.md) tells how each arm runs, what each metric means, and how the grade works. A run that stops can start again with the same command: finished results stay, and only missing arms run. `--force` runs them all again. `--regrade` grades the finished arms again from their saved diffs, with no new dispatch.

### 7. Judge and report

```bash
node "${CLAUDE_SKILL_DIR}/scripts/judge.mjs" --run <run>
node "${CLAUDE_SKILL_DIR}/scripts/report.mjs" --run <run>
```

The judge runs `claude -p` on Opus with the diffs as "A" and "B" in a random order. When the user does not want a judge on Opus, use `--model <id>`, or `--prepare-only` and grade each `blind/<id>.prompt.md` with the Agent tool; save the answer as `blind/<id>.verdict.json` with a `verdict` key.

Show the totals table from `report.md`. Then list, in plain words:

- the cases (id, repo name, size, what the task was);
- for each arm: pass count, reference tests (cases and single tests), total and mean USD, mean minutes, parent tokens, re-dispatches, blind score;
- for a reference test that both arms failed: whether the task text stated that detail. A test that checks an unstated detail measures the task text, not the worker;
- what the run did not verify, for example a cost that a dispatch did not report, a case that was not discriminating, or an arm that the budget stopped.

Three cases are a smoke signal, not a verdict. Say so when the arms differ by one case.

## Fixture run

The skill ships three small generic Node cases (`fixtures/cases/`): a slug fix, CSV quoting, and an LRU cache. Use them to test the setup with no history, or as a control set next to history cases:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/cases.mjs" draft --run <run> --top 0 --fixtures all
```

The unit tests use fake workers in `fixtures/fakes/`: `node --test "${CLAUDE_SKILL_DIR}"/scripts/*.test.mjs`.
