---
name: code-task
description: "Delegate a bounded coding task to the Unharnessed worker before reading source files in detail: a bug fix, a small feature, a refactor in a few files, or tests for existing code, when you can name the paths it may change. The worker reads the project, edits files, and runs checks; you get a short report. Keep design choices, wide changes, and small exact edits with the parent."
---
<!-- New skill for the Unharnessed worker. Shunt's hook, script, and skill layering comes from Spotify Shunt. See ../../NOTICE. -->

Use the Unharnessed worker for a coding task with clear bounds. The worker is an agent with one tool, a Python REPL. It reads files, edits them, and runs commands in the repository by itself. You do not send file contents, and you do not read its work log. You get a short report.

Delegate before you read the source files in detail. Read only what you need to write the task: file names, the interface to change, and the check command.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/code-task.sh" \
  --task "<goal, acceptance criteria, constraints, and files to start from>" \
  --allow "<file-or-folder>" "<file-or-folder>" \
  --check "<command that proves the change, for example npm test -- src/foo>"
```

Run it from inside the git repository. Paths in `--allow` are relative to your current folder. A folder allows all files under it. A path can be a file that does not exist yet.

Write the task as for a new team member:

- The goal and the acceptance criteria. Name the functions, types, or endpoints.
- The files to start from, and a pattern file to copy if there is one.
- The constraints that matter. The worker reads `AGENTS.md` and `CLAUDE.md` of the repository by itself, so do not repeat them.
- What not to change.

`--check` is optional but strongly recommended. The script runs it after the worker, in the repository root, and reports PASS or FAIL with the last lines of its output.

## Read the result

The script prints a report on stdout and a cost line on stderr:

- `Status: DONE` and exit 0: the worker reported DONE, no file changed outside `--allow`, git refs and HEAD did not move, and the check passed.
- `Status: PROBLEM: ...` and exit 1: the problem is listed. Files changed outside `--allow` are listed and are NOT reverted. Decide what to keep.
- Exit 2: the script stopped before the worker started. Nothing changed. The error line gives the fix. Do not retry the same call; tell the user the fix when it needs a sign-in or an install.

Then review the diff of the reported files with `git diff -- <files>`. The worker is not sandboxed, and its report is a claim. The check result from the script is evidence.

## Follow-ups

The report ends with `Session: <folder>`. To send a correction or the next step, keep the worker's context:

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/code-task.sh" --continue "<folder>" \
  --task "<only the new information>" --allow "<paths>" --check "<command>"
```

## Bounds and limits

- One call at a time in a repository. The script compares the work tree before and after, so a parallel change looks like a worker change.
- Your own uncommitted edits are kept apart from the worker's changes, unless the worker edits the same file.
- Files that git ignores are not checked.
- The worker runs commands with your user permissions. It is not a sandbox.
- The default timeout is 1800 seconds. Split larger tasks.
