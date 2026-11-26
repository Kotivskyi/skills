# Arms, metrics, and grades

## The two arms

Each arm gets a fresh `git clone --shared` of the case repo at `base` in `<run>/work/<case>/<arm>/`, then `setup`. The clone borrows the objects of the user's repo and writes nothing to it. The runner deletes the clone after the grade, unless `--keep`.

| | Unharnessed (`uh`) | Native (`native`) |
| :-- | :-- | :-- |
| Command | `bash code-task.sh --task <task> --allow <path>... --check <check>`, from the clone | `claude -p <prompt> --model claude-opus-5-5 --output-format json --setting-sources project --strict-mcp-config --permission-mode acceptEdits --allowedTools "Bash Read Edit MultiEdit Write Glob Grep" --max-budget-usd <cap>`, from the clone |
| Task text | `task` as is. `code-task.sh` adds its own rules for `--allow` and `--check`. | `task` plus the same rules in words: change only the allowed paths, do not commit, run the check, end with a short report. |
| Follow-up | `--continue <session folder>` with the check output | `--resume <session id>` with the check output |
| Cost | The sum of `usage.cost.total` of the assistant messages in `<session>/dispatch-<n>.events.jsonl` (list price USD). When that file is missing: the cost line at the end of stderr, which rounds to cents. | `total_cost_usd` from the JSON result (list price USD) |

The native arm is a headless Claude Code session: the same agent loop and tools as a subagent, with a fresh context. `--setting-sources project` loads the project settings and `CLAUDE.md` of the repo, but not the user's plugins, hooks, or MCP servers. So both arms see the repo, not the user's personal setup.

The runner alternates the arm order from case to case, so neither arm always runs first on a cold cache.

## Re-dispatch

After each dispatch, the runner runs the check itself. When it fails, and `--redispatch` (default 1) allows it, the runner sends one follow-up with the last 40 lines of the check output. A dispatch that timed out (`--arm-timeout-min`, default 40) gets no follow-up. A follow-up counts in all totals.

## Budget

Before each dispatch, the runner adds the cost of all results so far to an estimate: the highest cost that the arm had so far, or `--est-usd` (4 USD) when it has none. When the sum is more than `--budget` (20 USD), the arm stops with `status: budget-stop`. The native arm also gets `--max-budget-usd` with the remaining budget (at most `--max-dispatch-usd`, 10 USD).

## Metrics (`<run>/results/<case>/<arm>.json`)

| Metric | Meaning |
| :-- | :-- |
| `totals.costUsd` | Sum of the list-price cost of all dispatches. `costKnown: false` when a dispatch reported none. |
| `totals.wallMs` | Sum of the wall time of all dispatches. Setup and the runner's own checks do not count. |
| `totals.parentTokens` | Estimate (4 characters per token) of what a coordinator spends: the dispatch text plus the report it reads back. |
| `totals.redispatches` | Follow-ups after the first dispatch. |
| `dispatches[]` | One record for each dispatch: exit code, time, cost, session, report tail. |

## Grade

| Field | Meaning |
| :-- | :-- |
| `changed` | Files that differ from `base` after the arm (staged with `git add -A`, so new files count). |
| `outside` | Changed files outside `allow`. |
| `headMoved` | The arm made a commit or moved HEAD. |
| `check.pass` | The runner's own check after the arm. |
| `hidden.pass` | The reference tests over the arm's result. |
| `check.tests`, `hidden.tests` | `{ total, pass, fail, failed }` read from the test output (node, pytest, vitest, jest), or `null`. |
| `pass` | At least one changed file, nothing outside `allow`, the check passed, and the reference tests passed (when the case has them). |

Reference tests can fail a correct solution that uses another name or signature than the real commit. That is why the report shows the check, the reference tests, and the blind score apart.

## Regrade

`run.mjs --regrade` grades each finished arm again from its saved `<arm>.diff` in a fresh clone, with no new dispatch. Use it after a change to `hidden` or to the grader. The old grade stays in `previousGrade`.

## Blind judge

`judge.mjs` writes `blind/key.json` (which arm is A and which is B, chosen at random for each case) and `blind/<case>.prompt.md`. The prompt holds the task, the reference diff, and the two diffs with their check results, and no arm name. The judge answers with a score from 1 to 5 for each side and a preference. `report.mjs` reads the key and maps the scores back to the arms.
