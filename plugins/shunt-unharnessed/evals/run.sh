#!/bin/bash
# Offline checks of shunt-unharnessed: the session hook and code-task.sh with a fake worker.
# Usage: bash evals/run.sh
# Live comparison with real workers: bash evals/live-compare.sh (see README).
set -uo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PASSED=0 FAILED=0

echo ""
echo "Session hook (session-start.sh)"
echo "────────────────────────────────────────────────────────────────"
if bash "$SCRIPT_DIR/../hooks/session-start.sh" < /dev/null |
  jq -e '.hookSpecificOutput.hookEventName == "SessionStart" and
    (.hookSpecificOutput.additionalContext | contains("shunt-unharnessed:code-task"))' >/dev/null; then
  printf '  PASS  %s\n' session_start; PASSED=$((PASSED + 1))
else
  printf '  FAIL  %s\n' session_start; FAILED=$((FAILED + 1))
fi

echo ""
echo "Transport (code-task.sh, fake Unharnessed)"
echo "────────────────────────────────────────────────────────────────"
output=$(bash "$SCRIPT_DIR/transport-evals.sh" 2>&1) || true
printf '%s\n' "$output" | grep -v '^## ' || true
counts=$(printf '%s\n' "$output" | grep '^## ' | tail -1 || true)
if [ -z "$counts" ]; then
  printf '  FAIL  %s\n' 'transport-evals: no result line'; FAILED=$((FAILED + 1))
else
  PASSED=$((PASSED + $(printf '%s' "$counts" | awk '{print $2}')))
  FAILED=$((FAILED + $(printf '%s' "$counts" | awk '{print $3}')))
fi

echo ""
echo "════════════════════════════════════════════════════════════════"
printf 'Total: %d passed, %d failed, %d total\n' "$PASSED" "$FAILED" "$((PASSED + FAILED))"
[ "$FAILED" -eq 0 ]
