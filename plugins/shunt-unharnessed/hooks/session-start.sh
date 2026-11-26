#!/bin/bash
# Make the Unharnessed coding worker visible before the parent starts a coding task.
# The routing-hook idea comes from Spotify Shunt; see ../NOTICE.
set -euo pipefail
command -v jq >/dev/null || exit 0
jq -n '{hookSpecificOutput: {
  hookEventName: "SessionStart",
  additionalContext: "shunt-unharnessed sends bounded coding tasks to the Unharnessed worker (one Python REPL tool, on the ChatGPT plan). Load Skill shunt-unharnessed:code-task before you read source files in detail for a bounded change: a fix, a small feature, or tests for existing code, when you can name the paths that it may change and a check command. The worker reads the project, edits the files, and runs the checks. You get a short report. Keep design choices, changes across many modules, and small exact edits with the parent. Review the diff of the reported files before you accept it. If shunt:code-writer is also loaded, use code-task for changes to project files and code-writer only to return one generated file."
}}'
