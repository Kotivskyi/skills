#!/usr/bin/env bash
# Test double for shunt-unharnessed/scripts/code-task.sh. It follows the same contract:
# flags --task, --allow <path>..., --check, --continue; a short report on stdout;
# a cost line at the end of stderr; exit 0 only when the check passed.
# It "solves" the task by copying FAKE_SOLUTION_DIR into the work tree (when set).
set -u
task=""
check=""
cont=""
allow=()
while [ $# -gt 0 ]; do
  case "$1" in
    --task) task="$2"; shift 2 ;;
    --check) check="$2"; shift 2 ;;
    --continue) cont="$2"; shift 2 ;;
    --allow)
      shift
      while [ $# -gt 0 ] && [ "${1#--}" = "$1" ]; do allow+=("$1"); shift; done
      ;;
    *) echo "unknown flag $1" >&2; exit 2 ;;
  esac
done
[ -n "$task" ] || { echo "--task is required" >&2; exit 2; }
[ ${#allow[@]} -gt 0 ] || { echo "--allow is required" >&2; exit 2; }
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || { echo "not in a git work tree" >&2; exit 2; }
if [ -n "$cont" ]; then
  session="$cont"
else
  session="$(mktemp -d "${TMPDIR:-/tmp}/fake-uh-session.XXXXXX")"
fi
echo "dispatch" >> "$session/dispatches.txt"
if [ -n "${FAKE_SOLUTION_DIR:-}" ]; then cp -R "$FAKE_SOLUTION_DIR"/. .; fi
if [ -n "${FAKE_OUTSIDE_FILE:-}" ]; then echo "x" > "$FAKE_OUTSIDE_FILE"; fi
status=0
checkline="check: not run"
if [ -n "$check" ]; then
  if bash -lc "$check" >/dev/null 2>&1; then checkline="check: pass"; else checkline="check: fail"; status=1; fi
fi
echo "status: done"
echo "changed: $(git status --porcelain | wc -l | tr -d ' ') files"
echo "$checkline"
echo "report: fake worker"
echo "session: $session"
echo "cost: \$${FAKE_COST:-0.10} USD (list price)" >&2
exit $status
