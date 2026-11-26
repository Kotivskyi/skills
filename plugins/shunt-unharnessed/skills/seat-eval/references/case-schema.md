# Candidates and cases

## How `mine.mjs` finds a task

It reads each transcript under `~/.claude/projects/` (main sessions, `subagents/agent-*.jsonl`, and the app copies of SSH sessions, `ssh-<id>/`). From each transcript it takes, in order:

| Event | Source |
| :-- | :-- |
| prompt | Human text in a main session. In a subagent file, the first message: the brief from the parent agent. |
| test | A `Bash` tool call with a test step (`pytest`, `node --test`, `pnpm test`, `go test`, `cargo test`, and more) and its result. `is_error: false` is a pass. Text inside a heredoc never counts. |
| commit | A `Bash` tool call with `git commit` whose result has the line `[<branch> <sha>] <subject>`. |

A subagent file is one task: its brief and all its commits. In a main session, each prompt starts a task that holds the commits up to the next prompt. A short follow-up prompt with no commit keeps the prompts before it as context.

Then it checks each task against git, in the main checkout of the repo (a deleted worktree resolves to the repo that held it):

| Skip reason | Meaning |
| :-- | :-- |
| `repo-not-on-this-machine` | The session ran on another host, or the repo is gone. |
| `commit-not-reachable` | The commit is not in the object store (a squash merge or a gc removed it). |
| `merge-commit`, `root-commit` | No single parent to use as the base. |
| `commits-not-linear` | The commits of the task are not one line on top of the base. |
| `no-code-change`, `binary-change`, `empty-diff` | Nothing a worker can write. |
| `too-many-files`, `too-many-lines` | Larger than `--max-files` (12) or `--max-lines` (800). |
| `no-passing-check` | No test command passed in the task. |

The check is the last test step that passed. `mine.mjs` drops output filters (`| tail`, `2>&1`, `>> log`), and changes old worktree paths into paths from the repo root. When an absolute path or a shell variable stays, `check.needsReview` is `true`.

Score (higher first): +3 for a clean check (+1 when it needs review), +2 for a subagent brief, +2 when the commit changed test files, +1 for 200 changed lines or fewer, -1 for more than 5 files.

## Case file (`<run>/cases/<id>.json`)

| Field | Meaning |
| :-- | :-- |
| `id` | The first 10 characters of the reference commit, or `fixture-<name>`. |
| `origin` | `history` or `fixture`. |
| `reviewed` | `run.mjs` refuses a case with `false`, unless `--allow-draft`. |
| `repo` | Absolute path of the repo on this machine. |
| `base` | The commit that each arm starts from. |
| `ref` | The real result: the last commit of the task. |
| `task` | The text that both arms get. |
| `commitMessage` | The messages of the real commits. Context for the review only; no arm sees it. |
| `allow` | Paths the worker may change. A path that ends with `/` is a folder. |
| `setup` | A shell command that runs in each fresh clone before the arm, or `null`. |
| `check` | A shell command from the repo root. The arm gets it, and the runner runs it again after the arm. |
| `hidden` | `{ files, command }`: the test files of the reference commit. The runner lays them over the arm's result after the arm stops, then runs `command`. `null` when the commit changed no test file. |
| `hide` | Files that the runner removes in one commit on top of `base` before the arm starts, so the worker cannot read the solution. The arm diff and the grade start from that commit. |
| `leaks` | What `draft` found: base files that already hold many added lines of the reference diff (`{ file, lines, of }`). `draft` puts each one in `hide`. |
| `timeoutMin` | The time limit for setup and for each check. |
| `source` | Where the case came from: transcript file, session id, commits, size. |

A case holds no file contents from the repo. The diff of each arm and the judge prompt are in the run folder only.

## Leaks

A plan written for subagent-driven work often holds the test and the code word for word. When such a plan is in the repo at `base`, a worker can copy the answer, and the case measures nothing. `draft` takes up to 150 distinct added lines of the reference diff (30 characters or more) and runs `git grep -F` for each one at `base`. A file that holds at least 5 of them and at least 20 % of them is a leak. Keep the design documents that tell what to build; hide the files that tell how, word for word.

## Validation (`<run>/validation/<id>.json`)

1. Clone the repo at `base`, remove the `hide` files, and run `setup`.
2. Lay the reference test files over the base code and run the hidden command. Expected: fail. When the case has no reference tests, run the check on the base. A pass here means `discriminating: false`: the check cannot tell a solution from no change.
3. Lay the files of `ref` over the tree (the `hide` files stay removed) and run the check. It must pass, or the case is not valid.
