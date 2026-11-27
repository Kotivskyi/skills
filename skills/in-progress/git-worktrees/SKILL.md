---
name: git-worktrees
description: Use whenever creating, initializing, or removing a git worktree in this repo — starting isolated feature work, running an agent in its own checkout, or cleaning up after a merged branch. It gives the create command (always from a fresh `origin/main`), the rule to run every later command in the worktree, the safety checks before a removal, and the one-time cleanup for a clone or worktree from before 2026-11 that still holds the old `docs/shared` submodule (git refuses a plain `git worktree remove` of such a worktree with "working trees containing submodules cannot be moved or removed"). Read this before running either command, and when a worktree will not delete.
type: reference
---

# Git Worktrees

Worktrees live under `.worktree/` at the repo root (gitignored). The wiki is the
folder `docs/`, so a new worktree holds it with no extra step. Only a clone or
a worktree from before 2026-11 can still hold the old `docs/shared` submodule. See
[Clones from before 2026-11](#clones-from-before-2026-11).

## Session start

Each new session first runs `scripts/agent-session-start.sh` (`AGENTS.md`, "Session start").
The SessionStart hook does it. The script fetches origin and moves a new session branch to
`origin/main`. On `RESULT=STOP`, do not change the checkout. Make a worktree as in [Create](#create).

## Create

```bash
git fetch origin
git worktree add .worktree/<branch-slug> -b <branch> origin/main
cd .worktree/<branch-slug>
git branch --show-current      # MUST print <branch>, not main
```

Fetch first. Nobody updates the local `origin/main` ref for you, so without a fetch the new
branch starts from an old commit.

**Every later Bash call must `cd` into the worktree first.** Use the template in
[Run every later command in the worktree](#run-every-later-command-in-the-worktree).

**`git worktree add` needs no `-c core.hooksPath=/dev/null`.** The
`.githooks/post-checkout` hook now only runs `scripts/sync-agents.sh`. That step
regenerates the `CLAUDE.md` and `.claude/skills/` copies in the new worktree.

**Always pass the `origin/main` start point.** It is optional to git
(`git worktree add <path> [<commit-ish>]`), and omitting it has two consequences,
the second of which is dangerous:

1. The new branch is cut from whatever HEAD you happen to be on. Run from a
   feature branch, the new task silently inherits that branch's unrelated commits.
2. The new branch gets **no upstream**, which breaks the `git log @{u}..` check in
   the removal section below — and breaks it *silently*, see there.

One creation gotcha:

- **`main` cannot be checked out twice.** If the primary checkout is on `main`,
  `git worktree add ... main` fails with `'main' is already used by worktree at ...`.
  Branch from `origin/main` instead: `git worktree add .worktree/x -b <branch> origin/main`.

## Run every later command in the worktree

The Bash tool's cwd does not follow the worktree. It resets to the primary checkout
after any compound command that `cd`s elsewhere. A `run_in_background` command
inherits whatever cwd the tool holds at launch. So the `cd` is not optional. A gate
that omits it verifies the wrong tree and still exits 0.

Start from this template. The first two lines are required slots. Fill in the paths.
Never drop the lines:

```bash
WT=/abs/path/to/.worktree/<branch-slug>   # absolute; a relative path resolves elsewhere
LOG=/abs/path/to/scratch/gate.log

cd "$WT" || exit 1                        # line 1 of EVERY call, background gates included
git branch --show-current                 # MUST print <branch>
echo "cwd=$(pwd)" > "$LOG"                # line 1 of the log

scripts/with-node.sh pnpm typecheck       >>"$LOG" 2>&1; echo "### $? typecheck" >>"$LOG"
scripts/with-node.sh pnpm test            >>"$LOG" 2>&1; echo "### $? test"      >>"$LOG"
scripts/with-node.sh pnpm contracts:check >>"$LOG" 2>&1; echo "### $? contracts" >>"$LOG"

head -1 "$LOG"; grep '^### ' "$LOG"       # read the cwd BEFORE the exit codes
```

Read the `cwd=` line first. A green exit code from the wrong tree is not evidence.

Write each command out. zsh does not word-split an unquoted `$c`. So
`for c in "pnpm typecheck" …; do $c; done` fails with exit 127 `command not found`.

**Relaunching after a fix: re-read the command text.** Copying the previous call
forward reproduces the bug you just diagnosed. One gate ran four times that way.

## Remove

Run `make slot-down` before slot worktree removal: Admin writes can make `git worktree remove --force` fail with `Directory not empty`.

```bash
git worktree remove .worktree/<branch-slug>
git worktree prune
```

Plain `git worktree remove` works for a worktree that you created after the wiki
import (2026-11-04). It refuses a worktree with modified or untracked files. That
refusal protects your work.

**An old worktree still needs `--force`.** A worktree from before the import can
still hold the `docs/shared` submodule. Git then refuses unconditionally:

```
fatal: working trees containing submodules cannot be moved or removed
```

`git submodule deinit docs/shared` first does **not** help (verified 2026-08-06).
Do the checks below, then run `git worktree remove --force .worktree/<branch-slug>`.

**Never `rm -rf` a worktree.** It skips git's metadata update. Plain `remove` does
not look for unpushed commits, and `--force` skips every safety. So do these
checks first:

```bash
git -C .worktree/<slug> status --short --branch     # expect no modified files
git -C .worktree/<slug> rev-parse --abbrev-ref @{u} # MUST print an upstream, not error
git -C .worktree/<slug> log --oneline @{u}..        # expect no output
```

Only then remove. `git worktree prune` afterwards clears any stale metadata.

**Never suppress stderr on the `@{u}` checks.** On a branch with no upstream —
exactly what `git worktree add` produces when the `origin/main` start point is
omitted — `git log @{u}..` fails with `no upstream configured`. Written as
`git log --oneline @{u}.. 2>/dev/null | wc -l` it reports **0**, which reads as
"no unpushed commits" and green-lights a `--force` removal of a worktree whose
work has never been pushed. The check fails in the safe-*looking* direction, which
is the worst way for a safety check to fail. That is why the upstream is asserted
on its own line first: no upstream means verify by hand, not proceed.

### Old worktrees

A long `git worktree list` usually holds merged branches. Do the checks above on
each one before you remove it.

## Clones from before 2026-11

Until 2026-11-04 the wiki was the git submodule `docs/shared`. The wiki import
removed it. `scripts/agent-session-start.sh` removes a stale submodule tree when it
moves a checkout to a commit without it. A laptop clone that does not run that
script needs these commands once, from the clone root. The first two commands must
print nothing: they find changed files, ignored files, and local commits in the old submodule. Save
that work first, because the next steps delete it. A plain `deinit` (no `-f`) also
refuses a changed submodule.

```bash
git -C docs/shared status --porcelain --ignored
git -C docs/shared log --branches --not --remotes --oneline
git submodule deinit docs/shared
rm -rf "$(git rev-parse --git-dir)/modules/docs/shared"
git pull
```

After that, `docs/shared/` is gone and `docs/` holds the wiki.

## Mobile area

Use the same `.worktree/<slug>` path for backend and mobile work.
Start new worktrees from `origin/main`. Do not create a nested worktree in a linked worktree.
Confirm the branch as shown above.

In Claude Desktop, reuse the session worktree at `.claude/worktrees/<name>`.
Do not create another worktree there. The Desktop Edit guard blocks edits outside the session worktree.
Rename its branch with `git branch -m feature/PASE-nnn-<slug>`.
The app cuts the session worktree from the HEAD of the primary checkout, which can be any branch.
The SessionStart hook moves the new session branch to `origin/main`.
Run each later command from the absolute session worktree path.
Run mobile commands with `(cd apps/mobile && <command>)` from that worktree.

## Learnings log

Append here in the SAME PR that discovers something, per repo convention.

- **2026-08-06** — `git worktree remove` without `--force` fails on EVERY worktree in
  this repo because of `docs/shared`. The error names submodules, not uncommitted
  work, so it reads like a repo-integrity problem rather than a missing flag.
  `submodule deinit` beforehand does not change it. This is why ~60 stale worktrees
  had accumulated: the documented cleanup command could not work, and the failure
  looked serious enough to stop rather than retry with `--force`. (Before 2026-11-04.
  A worktree from after the wiki import has no submodule.)
- **2026-08-06** — Checking a `git worktree remove` result through a pipe hides the
  failure: `git worktree remove ... | tail -2 && echo REMOVED` reports success
  because the exit code belongs to `tail`, not git. A worktree was reported removed
  while still present. Check `$?` from git directly, or re-list and confirm.
- **2026-08-06** — `git worktree add` fires the docs-sync post-checkout hook, and at that
  moment `docs/shared` is EMPTY, so the hook's `git -C docs/shared checkout main` walks up
  to the enclosing repo and targets the new worktree instead of the submodule. Observed
  directly: creating a worktree without `-c core.hooksPath=/dev/null` printed
  `fatal: 'main' is already used by worktree at ...` — proof the checkout aimed at the
  worktree, and it was blocked only because the primary checkout happened to hold `main`.
  With the primary on any other branch that guard is absent and the switch succeeds
  SILENTLY. `git log --oneline -1` cannot detect it (a branch cut from `origin/main` and
  `main` share a tip) — use `git branch --show-current`. The hook runs `set -eu`, so the
  failing checkout also skips the `sync-agents.sh` self-heal that follows it, leaving a
  partial add. Whether you are affected depends on what branch someone else left the
  primary checkout on, which is why this is intermittent and confusing. (Before
  2026-11-04. The post-checkout hook now only runs `sync-agents.sh`.)
- **2026-08-06** — Omitting the `origin/main` start point on `git worktree add` leaves
  the new branch with **no upstream**, which makes the removal safety check fail
  SILENTLY in the safe-looking direction: `git log --oneline @{u}.. 2>/dev/null | wc -l`
  prints `0` — indistinguishable from "nothing unpushed" — so a worktree holding
  unpushed commits reads as safe to `--force` remove. Two lessons, and the second is
  the general one: always pass the start point, and **never suppress stderr on a check
  whose whole job is to stop you**. Both errors in this repo's worktree flow have now
  been the same shape — a swallowed failure read as success.
- **2026-09-03** — A `run_in_background` verification gate ran against the PRIMARY
  checkout, not the worktree. The command had no leading `cd`. The relaunch
  was re-pasted verbatim FOUR times before the `cd` was added. Four gate runs were
  stopped and restarted for nothing. Two lessons. First, the gate log's first line
  must be `cwd=$(pwd)`. Read it back. A green exit code from the wrong tree is not
  evidence. Second, re-read a relaunched command against the fix it claims to carry.
  Also, zsh does not word-split an unquoted `$c` in
  `for c in "pnpm lint" …; do $c; done`. It fails with exit 127
  `command not found: pnpm lint`. Write the commands out or use `eval "$c"`.

- **2026-10-16** — Three parallel full lint runs used about 6.6 GiB during a Mac memory check.
  The Git hook only syncs agent files; copied gate instructions started these lint runs.
  Keep the local command template aligned with `AGENTS.md`; full lint stays required in PR CI.

- **2026-10-19** — On the Linux dev box, Claude Desktop cut a new session worktree from the HEAD of the
  primary checkout. That HEAD was the detached PR tip of another session, so the new session started
  on the wrong base. The local `main` was old too, because nobody fetched it. In the same worktree,
  `docs/shared` held a failed clone: a git dir with only a `config` file. Each submodule command then
  failed with `could not get a repository handle`. A plain init fails there with
  `transport 'file' not allowed`. `scripts/agent-session-start.sh` now runs as the SessionStart hook.
  It fetches, moves a new session branch to `origin/main`, and repairs that git dir.
  (Before 2026-11-04. There is no submodule now.)

- **2026-11-04** — A linked worktree keeps its own submodule git dir
  (`.git/worktrees/<name>/modules/<path>`), but `submodule.<path>.url` lives in the shared
  `.git/config`. A `git config --remove-section submodule.docs/shared` in a worktree breaks the primary
  checkout and every other worktree. Delete only `$(git rev-parse --git-dir)/modules/<path>`.
