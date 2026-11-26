#!/bin/bash
# Send one bounded coding task to the Unharnessed agent and check its bounds.
# Shunt's hook, script, and skill layering comes from Spotify Shunt; this worker
# contract is new. See ../NOTICE.
#
# Usage: code-task.sh --task <text> --allow <path>... [--check <command>] [--continue <session-dir>]
# Exit: 0 done and checked; 1 done with a problem (see the report); 2 stopped before the worker ran.
set -euo pipefail

die() { printf 'Error: %s\n' "$*" >&2; exit 2; }

task= check= continue_dir= allow=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --task) [ "$#" -ge 2 ] || die '--task needs a value.'; task="$2"; shift 2 ;;
    --check) [ "$#" -ge 2 ] || die '--check needs a value.'; check="$2"; shift 2 ;;
    --continue) [ "$#" -ge 2 ] || die '--continue needs a session folder.'; continue_dir="$2"; shift 2 ;;
    --allow)
      shift
      [ "$#" -gt 0 ] && [[ "$1" != --* ]] || die '--allow needs a path.'
      while [ "$#" -gt 0 ] && [[ "$1" != --* ]]; do allow+=("$1"); shift; done ;;
    *) die "Unknown argument: $1" ;;
  esac
done
[[ "$task" =~ [^[:space:]] ]] || die '--task is required.'
[ "${#allow[@]}" -gt 0 ] || die '--allow is required. Name the files or folders that the worker may change.'

command -v jq >/dev/null || die 'jq is required.'
command -v git >/dev/null || die 'git is required.'
positive() { [[ "$2" =~ ^([0-9]+([.][0-9]*)?|[.][0-9]+)$ ]] && awk -v v="$2" 'BEGIN {exit !(v > 0)}' || die "$1 must be a positive number."; }
seconds="${SHUNT_TIMEOUT_SECONDS-1800}"; positive SHUNT_TIMEOUT_SECONDS "$seconds"
check_seconds="${SHUNT_CHECK_TIMEOUT_SECONDS-1200}"; positive SHUNT_CHECK_TIMEOUT_SECONDS "$check_seconds"
max_lines="${SHUNT_REPORT_MAX_LINES-40}"
[[ "$max_lines" =~ ^[0-9]+$ ]] && [ "$max_lines" -gt 0 ] || die 'SHUNT_REPORT_MAX_LINES must be a positive integer.'
max_bytes="${SHUNT_MAX_TASK_BYTES-100000}"
[[ "$max_bytes" =~ ^[0-9]+$ ]] && [ "$max_bytes" -gt 0 ] || die 'SHUNT_MAX_TASK_BYTES must be a positive integer.'
[ "${#task}" -le "$max_bytes" ] || die "--task is over the $max_bytes byte limit. Put long context in a file in the repository and name it."
provider="${SHUNT_UNHARNESSED_PROVIDER:-openai-codex}"
model="${SHUNT_UNHARNESSED_MODEL:-gpt-6.1-sol}"
thinking="${SHUNT_UNHARNESSED_THINKING:-high}"

root=$(git rev-parse --show-toplevel 2>/dev/null) || die 'Run code-task.sh inside a git work tree. The script uses git to check the bounds.'
root=$(cd "$root" && pwd -P)

# An absolute, physical path for a file or folder that may not exist yet.
resolve() {
  local p="$1" rest=
  case "$p" in /*) ;; *) p="$PWD/$p" ;; esac
  while [ ! -e "$p" ] && [ "$p" != / ]; do rest="/$(basename "$p")$rest"; p=$(dirname "$p"); done
  case "$rest/" in */../*|*/./*) die "Use a path without . or .. parts that do not exist yet: $1" ;; esac
  if [ -d "$p" ]; then p=$(cd "$p" && pwd -P); else p="$(cd "$(dirname "$p")" && pwd -P)/$(basename "$p")"; fi
  printf '%s%s' "${p%/}" "$rest"
}
allowed=()
for path in "${allow[@]}"; do
  abs=$(resolve "$path")
  if [ "$abs" = "$root" ]; then allowed+=(.)
  elif [ "${abs#"$root"/}" != "$abs" ]; then allowed+=("${abs#"$root"/}")
  else die "--allow path is outside the repository $root: $path"; fi
done

# Readiness: installed, and the ChatGPT sign-in lists the model.
fix_install='Install: curl -fsSL https://unharnessed.dev/install.sh | sh, then run unharnessed once and sign in with ChatGPT.'
if [ -n "${UNHARNESSED_BIN:-}" ]; then
  bin=$(type -P -- "$UNHARNESSED_BIN") || die "Unharnessed not found: UNHARNESSED_BIN=$UNHARNESSED_BIN. $fix_install"
else
  bin=$(type -P unharnessed) || { [ -x "$HOME/.local/bin/unharnessed" ] && bin="$HOME/.local/bin/unharnessed"; } ||
    die "Unharnessed not found on PATH or in ~/.local/bin. $fix_install"
fi
case "$bin" in /*) ;; *) bin="$(pwd -P)/$bin" ;; esac

work=$(mktemp -d)
run_pid= watchdog_pid=
cleanup() {
  for pid in "$run_pid" "$watchdog_pid"; do [ -z "$pid" ] || kill -KILL -- "-$pid" 2>/dev/null || true; done
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

# run_bounded <seconds> <stdout> <stderr> <dir> <command>...: sets rc; rc 124 means timed out.
run_bounded() {
  local limit="$1" out="$2" err="$3" dir="$4"
  shift 4
  rm -f "$work/timed-out"
  rc=0
  set -m
  (cd "$dir"; exec "$@" < /dev/null) > "$out" 2> "$err" &
  run_pid=$!
  (sleep "$limit"; : > "$work/timed-out"; kill -KILL -- "-$run_pid" 2>/dev/null || true) < /dev/null > /dev/null 2>&1 &
  watchdog_pid=$!
  set +m
  wait "$run_pid" 2>/dev/null || rc=$?
  kill -KILL -- "-$watchdog_pid" 2>/dev/null || true
  wait "$watchdog_pid" 2>/dev/null || true
  # The worker can leave a process group behind, for example a test server.
  kill -KILL -- "-$run_pid" 2>/dev/null || true
  run_pid= watchdog_pid=
  [ ! -f "$work/timed-out" ] || rc=124
}

run_bounded "${SHUNT_READY_TIMEOUT_SECONDS-60}" "$work/models" "$work/models.err" "$root" "$bin" model list
[ "$rc" -eq 0 ] || die "Unharnessed did not list its models (exit $rc): $(tail -1 "$work/models.err"). $fix_install"
awk -v p="$provider" -v m="$model" '$1 == p && $2 == m {found = 1} END {exit !found}' "$work/models" ||
  die "Unharnessed is not signed in for $provider/$model. Fix: run unharnessed in a terminal and sign in with ChatGPT, then check that 'unharnessed model list' shows $provider $model."

# The session folder stays outside the repository, so it is not a change in the work tree.
sessions="${SHUNT_UNHARNESSED_SESSIONS:-$HOME/.unharnessed/sessions/shunt}"
if [ -n "$continue_dir" ]; then
  [ -d "$continue_dir/session" ] && ls "$continue_dir"/session/*.jsonl >/dev/null 2>&1 ||
    die "--continue needs a session folder from an earlier code-task.sh report: $continue_dir"
  session=$(cd "$continue_dir" && pwd -P)
else
  mkdir -p "$sessions"
  session="$(cd "$sessions" && pwd -P)/$(basename "$root")/$(date +%Y%m%d-%H%M%S)-$$"
fi
case "$session/" in "$root"/*) die "The session folder must be outside the repository: $session" ;; esac
# Unharnessed keeps its transcript in session/. The script keeps its own records beside it.
mkdir -p "$session/session"
n=1; while [ -e "$session/dispatch-$n.events.jsonl" ]; do n=$((n + 1)); done

snapshot() { # git refs and the content of each changed or untracked file
  git -C "$root" for-each-ref --format='%(refname) %(objectname)' > "$1.refs"
  printf 'HEAD %s %s\n' "$(git -C "$root" rev-parse -q --verify HEAD || echo none)" \
    "$(git -C "$root" symbolic-ref -q HEAD || echo detached)" >> "$1.refs"
  git -C "$root" status --porcelain=v1 -z --untracked-files=all --no-renames | tr '\0' '\n' | cut -c4- |
    while IFS= read -r p; do
      [ -n "$p" ] || continue
      if [ -f "$root/$p" ] || [ -L "$root/$p" ]; then h=$(git -C "$root" hash-object --no-filters -- "$p"); else h=deleted; fi
      printf '%s\t%s\n' "$h" "$p"
    done | LC_ALL=C sort > "$1.files"
}
snapshot "$work/before"

allowed_list=$(printf -- '- %s\n' "${allowed[@]}")
contract="You are a bounded coding worker for a parent agent. Work in the git repository at $root.
Change only files under these repository paths:
$allowed_list
If the task needs a change outside these paths, do not make it. Report BLOCKED with the reason.
Do not create commits, branches, tags, or stashes. Do not run git commit, git push, git reset, git checkout, git switch, git rebase, git stash, or git clean.
Do not start other agent CLIs, such as pi, codex, claude, or unharnessed. Do not install global packages.
Run the project checks that cover your change. Pass a long timeout to bash() for slow test runs.
End with a report of at most 30 lines. Line 1 is DONE or BLOCKED: <reason>. Then one line for each file you changed. Then each check you ran with only its result lines (totals and each failure). Then your assumptions and open questions. Do not paste whole files or logs."
message="Task:
$task"
[ -z "$check" ] || message="$message

After you finish, the parent runs this check in the repository root: $check"

args=(-p --mode json --provider "$provider" --model "$model" --thinking "$thinking"
  --session-dir "$session/session" --cwd "$root" --append-system-prompt "$contract")
[ -z "$continue_dir" ] || args+=(-c)
start=$(date +%s)
run_bounded "$seconds" "$session/dispatch-$n.events.jsonl" "$session/dispatch-$n.err" \
  "$root" env SHUNT_WORKER=unharnessed "$bin" "${args[@]}" -- "$message"
worker_rc=$rc
# From here on, every problem goes into the report. The script must not stop silently.
set +e
elapsed=$(( $(date +%s) - start ))
snapshot "$work/after"

# The report of this dispatch, and its usage. A finished `bash()` command can wake the
# session for one more short run, so take the last answer that starts with DONE or BLOCKED.
problems=()
if [ "$worker_rc" -eq 124 ]; then problems+=("the worker timed out after ${seconds}s (SHUNT_TIMEOUT_SECONDS)")
elif [ "$worker_rc" -ne 0 ]; then problems+=("the worker exited $worker_rc: $(tail -1 "$session/dispatch-$n.err")"); fi
report=
if jq -enj '
  [inputs | if type != "object" then error("Invalid event") else . end | select(.type == "agent_end")] as $ends
  | if ($ends | length) == 0 then error("No completed answer") else . end
  | [$ends[] | select(.willRetry != true)
      | .messages | if type != "array" then error("Invalid messages") else . end
      | map(select(type == "object" and .role == "assistant")) | last
      | select(. != null and .stopReason == "stop")
      | .content | if type != "array" then error("Invalid content") else . end
      | map(if .type == "text" and (.text | type) == "string" then .text
            elif .type == "thinking" then "" else error("Invalid text") end) | join("")
      | select(test("\\S"))] as $texts
  | if ($texts | length) == 0
    then ($ends[-1].messages // [] | map(select(type == "object" and .role == "assistant")) | last // {}) as $m
      | error($m.errorMessage // $m.stopReason // "No completed answer")
    else . end
  | ([$texts[] | select(test("\\A\\s*(DONE|BLOCKED)"))] | last) // ($texts | last)
' "$session/dispatch-$n.events.jsonl" > "$session/report-$n.md" 2> "$work/parse.err"; then
  report=$(cat "$session/report-$n.md")
  first=$(printf '%s\n' "$report" | sed -n '/[^[:space:]]/{p;q;}')
  case "$first" in DONE*) ;; *) problems+=("the worker did not report DONE: ${first:0:200}") ;; esac
elif [ "$worker_rc" -eq 0 ]; then
  problems+=("the worker gave no completed answer: $(tail -1 "$work/parse.err")")
fi
usage=$(jq -sc '[.[] | select(.type == "agent_end") | .messages[]? | select(.role == "assistant") | .usage // empty]
  | {turns: length, input: (map(.input // 0) | add // 0), output: (map(.output // 0) | add // 0),
     cache: (map(.cacheRead // 0) | add // 0), usd: (map(.cost.total // 0) | add // 0)}' \
  "$session/dispatch-$n.events.jsonl" 2>/dev/null || echo '{"turns":0,"input":0,"output":0,"cache":0,"usd":0}')

# Bounds: no git history change, and no file change outside --allow.
git_state=unchanged
if ! cmp -s "$work/before.refs" "$work/after.refs"; then
  git_state="CHANGED: $({ diff "$work/before.refs" "$work/after.refs" || true; } | sed -n 's/^> //p' | head -3 | tr '\n' ';')"
  problems+=('the git refs or HEAD changed')
fi
LC_ALL=C comm -3 "$work/before.files" "$work/after.files" | sed $'s/^\t//' | cut -f2- | LC_ALL=C sort -u > "$work/changed"
inside= outside=
while IFS= read -r p; do
  ok=
  for a in "${allowed[@]}"; do
    if [ "$a" = . ] || [ "$p" = "$a" ] || [ "${p#"$a"/}" != "$p" ]; then ok=1; break; fi
  done
  if [ -n "$ok" ]; then inside="$inside  $p"$'\n'; else outside="$outside  $p"$'\n'; fi
done < "$work/changed"
[ -z "$outside" ] || problems+=('files changed outside --allow')

check_line=
if [ -n "$check" ]; then
  if [ "$worker_rc" -eq 124 ]; then check_line="not run: the worker timed out"
  else
    run_bounded "$check_seconds" "$session/check-$n.log" "$session/check-$n.log.err" "$root" bash -c "$check"
    cat "$session/check-$n.log.err" >> "$session/check-$n.log"; rm -f "$session/check-$n.log.err"
    if [ "$rc" -eq 0 ]; then check_line="PASS (exit 0)"
    elif [ "$rc" -eq 124 ]; then check_line="FAIL: timed out after ${check_seconds}s"; problems+=('the check timed out')
    else check_line="FAIL (exit $rc)"; problems+=('the check failed'); fi
  fi
fi

if [ "${#problems[@]}" -eq 0 ]; then status=DONE; code=0
else status="PROBLEM: $(printf '%s; ' "${problems[@]}")"; status="${status%; }"; code=1; fi
{
  printf 'Status: %s\n' "$status"
  printf 'Changed inside --allow:\n%s' "${inside:-  (none)
}"
  [ -z "$outside" ] || printf 'Changed OUTSIDE --allow (not reverted; review them):\n%s' "$outside"
  printf 'Git refs and HEAD: %s\n' "$git_state"
  if [ -n "$check" ]; then
    printf 'Check: %s: %s\n' "$check" "$check_line"
    [ ! -f "$session/check-$n.log" ] || case "$check_line" in
      PASS*) tail -n 3 "$session/check-$n.log" | sed 's/^/  | /' ;;
      *) tail -n 15 "$session/check-$n.log" | sed 's/^/  | /' ;;
    esac
  fi
  printf 'Worker report:\n'
  if [ -n "$report" ]; then
    printf '%s\n' "$report" | head -n "$max_lines" | sed 's/^/  /'
    lines=$(printf '%s\n' "$report" | wc -l | tr -d ' ')
    [ "$lines" -le "$max_lines" ] || printf '  [%s more lines in %s]\n' "$((lines - max_lines))" "$session/report-$n.md"
  else
    printf '  (none)\n'
  fi
  printf 'Session: %s (follow-up: --continue %s)\n' "$session" "$session"
} | tee "$session/summary-$n.txt"
printf '[shunt-unharnessed: %s/%s %s | %ss | %s]\n' "$provider" "$model" "$thinking" "$elapsed" \
  "$(jq -r '"\(.turns) turns, \(.input) in + \(.cache) cached + \(.output) out tokens, $\(.usd * 100 | round / 100) at list price"' <<< "$usage")" >&2
exit "$code"
