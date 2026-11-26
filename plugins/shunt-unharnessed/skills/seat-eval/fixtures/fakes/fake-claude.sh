#!/usr/bin/env bash
# Test double for `claude -p --output-format json`. It copies FAKE_SOLUTION_DIR into the
# current folder (when set) and prints one JSON result line like the real CLI.
set -u
session="fake-session"
while [ $# -gt 0 ]; do
  case "$1" in
    --resume) session="$2"; shift 2 ;;
    *) shift ;;
  esac
done
if [ -n "${FAKE_SOLUTION_DIR:-}" ]; then cp -R "$FAKE_SOLUTION_DIR"/. .; fi
result="${FAKE_RESULT:-Changed the files. Check passed.}"
json_result="$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$result")"
printf '{"type":"result","subtype":"success","is_error":false,"num_turns":3,"session_id":"%s","total_cost_usd":%s,"result":%s}\n' \
  "$session" "${FAKE_COST:-0.20}" "$json_result"
