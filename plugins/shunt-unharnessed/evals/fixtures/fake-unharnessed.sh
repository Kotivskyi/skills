#!/bin/bash
# A local Unharnessed double. It answers `model list`, captures a dispatch,
# applies the configured file writes and git actions, and prints JSON events.
set -euo pipefail
if [ "${1:-}" = model ] && [ "${2:-}" = list ]; then
  jq -jr '.models // "provider      model        context  max-out  thinking  images\nopenai-codex  gpt-6.1-sol  500K     128K     yes       yes\n"' "$FAKE_UH_CONFIG"
  exit "$(jq -r '.list_exit // 0' "$FAKE_UH_CONFIG")"
fi
printf '%s\n' "$$" > "$FAKE_UH_CAPTURE.worker.pid"
stdin_null=no; [ -c /dev/stdin ] && stdin_null=yes
jq -n --arg cwd "$PWD" --arg worker "${SHUNT_WORKER:-}" --arg stdin "$stdin_null" --args \
  '{args: $ARGS.positional, cwd: $cwd, shunt_worker: $worker, stdin_is_device: $stdin}' -- "$@" > "$FAKE_UH_CAPTURE"
session_dir=$(jq -r '.args | .[index("--session-dir") + 1]' "$FAKE_UH_CAPTURE")
mkdir -p "$session_dir"
printf '{"type":"session"}\n' >> "$session_dir/fake-session.jsonl"
jq -r '.writes // [] | .[] | @base64' "$FAKE_UH_CONFIG" | while IFS= read -r item; do
  path=$(printf '%s' "$item" | base64 --decode | jq -r .path)
  mkdir -p "$(dirname "$path")"
  printf '%s' "$item" | base64 --decode | jq -jr .content > "$path"
done
if jq -e '.commit // false' "$FAKE_UH_CONFIG" >/dev/null; then
  git add -A >/dev/null && git -c user.name=t -c user.email=t@t commit -qm worker >/dev/null
fi
if jq -e '.spawn_child // false' "$FAKE_UH_CONFIG" >/dev/null; then
  (sleep 1; printf 'survived' > "$FAKE_UH_CAPTURE.child-survived") &
  printf '%s\n' "$!" > "$FAKE_UH_CAPTURE.child.pid"
fi
sleep "$(jq -r '.delay // 0' "$FAKE_UH_CONFIG")"
if jq -e 'has("raw")' "$FAKE_UH_CONFIG" >/dev/null; then
  jq -jr '.raw' "$FAKE_UH_CONFIG"
else
  jq -c '.events[]' "$FAKE_UH_CONFIG"
fi
jq -jr '.stderr // ""' "$FAKE_UH_CONFIG" >&2
exit "$(jq -r '.exit_code // 0' "$FAKE_UH_CONFIG")"
