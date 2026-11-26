#!/bin/bash
# Black-box Bash + jq + git checks of code-task.sh with a fake Unharnessed.
# No account, model, network, or Python is used.
set -uo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
PLUGIN_DIR="$(cd "$SCRIPT_DIR/.." && pwd -P)"
WORKDIR=$(mktemp -d "${TMPDIR:-/tmp}/shunt-uh-evals.XXXXXX")
WORKDIR=$(cd "$WORKDIR" && pwd -P)
trap 'rm -rf "$WORKDIR"' EXIT
mkdir "$WORKDIR/bin"
cat > "$WORKDIR/bin/python3" <<'STUB'
#!/bin/bash
printf 'Python was invoked\n' > "$PYTHON_TRAP"
exit 91
STUB
cp "$WORKDIR/bin/python3" "$WORKDIR/bin/python"
chmod +x "$WORKDIR/bin/python3" "$WORKDIR/bin/python"
export PATH="$WORKDIR/bin:$PATH"
PASSED=0 FAILED=0

fail() { printf '%s\n' "$*" >&2; exit 1; }
assert() { "$@" || fail "Check failed: $*"; }
eq() { [ "$1" = "$2" ] || fail "Expected [$1], got [$2]"; }
out_has() { grep -Fq -- "$1" "$OUT" || { cat "$OUT" "$ERR" >&2; fail "stdout lacks: $1"; }; }
err_has() { grep -Fq -- "$1" "$ERR" || { cat "$ERR" >&2; fail "stderr lacks: $1"; }; }
captured() {
  assert test -s "$FAKE_UH_CAPTURE"
  jq -e "$@" "$FAKE_UH_CAPTURE" >/dev/null || { jq . "$FAKE_UH_CAPTURE" >&2; fail "Captured dispatch failed: $*"; }
}
configure() { # report text, stop reason
  jq -n --arg text "${1-DONE
- src/a.js: added a function}" --arg reason "${2:-stop}" '
    {events: [{type:"agent_start"}, {type:"agent_end", messages:[
      {role:"user", content:[{type:"text", text:"task"}]},
      {role:"assistant", stopReason:"toolUse", content:[{type:"toolCall", name:"ipython", arguments:{code:"1"}}],
       usage:{input:1000, output:50, cacheRead:200, cost:{total:0.25}}},
      {role:"toolResult", toolName:"ipython", content:[{type:"text", text:""}]},
      {role:"assistant", stopReason:$reason, content:[{type:"thinking", thinking:"x"}, {type:"text", text:$text}],
       usage:{input:300, output:20, cacheRead:900, cost:{total:0.5}}}]}]}' > "$FAKE_UH_CONFIG"
}
patch() { jq "$@" "$FAKE_UH_CONFIG" > "$CASE/next.json" || fail 'Invalid patch'; mv "$CASE/next.json" "$FAKE_UH_CONFIG"; }
setup() {
  local key
  for key in $(compgen -A variable SHUNT_); do unset "$key"; done
  CASE="$WORKDIR/case-$((PASSED + FAILED))"
  REPO="$CASE/repo dir"
  mkdir -p "$REPO/src" "$REPO/test" "$REPO/docs"
  printf 'export const a = 1;\n' > "$REPO/src/a.js"
  printf 'keep\n' > "$REPO/docs/readme.md"
  printf 'parent edit\n' > "$REPO/docs/notes.md"
  git -C "$REPO" init -q
  git -C "$REPO" add -A
  git -C "$REPO" -c user.name=t -c user.email=t@t commit -qm init
  printf 'parent edit, not committed\n' > "$REPO/docs/notes.md"
  cp "$SCRIPT_DIR/fixtures/fake-unharnessed.sh" "$CASE/fake unharnessed"
  chmod +x "$CASE/fake unharnessed"
  export UNHARNESSED_BIN="$CASE/fake unharnessed" SHUNT_UNHARNESSED_SESSIONS="$CASE/sessions"
  export FAKE_UH_CONFIG="$CASE/config.json" FAKE_UH_CAPTURE="$CASE/capture.json" PYTHON_TRAP="$CASE/python-used"
  OUT="$CASE/stdout" ERR="$CASE/stderr"
  configure
}
invoke() { # runs code-task.sh from $REPO/src
  local worker guard
  rm -f "$FAKE_UH_CAPTURE" "$CASE/guard-fired"
  (cd "$REPO/src" && "$PLUGIN_DIR/scripts/code-task.sh" "$@") > "$OUT" 2> "$ERR" &
  worker=$!
  ( trap 'kill "$sleeper" 2>/dev/null; exit' TERM; sleep 5 & sleeper=$!; wait "$sleeper"
    printf 'timeout\n' > "$CASE/guard-fired"; kill -TERM "$worker" 2>/dev/null ) &
  guard=$!
  wait "$worker"; RC=$?
  kill "$guard" 2>/dev/null || true; wait "$guard" 2>/dev/null || true
  assert test ! -e "$CASE/guard-fired"
  assert test ! -e "$PYTHON_TRAP"
}
task() { invoke --task 'Add a function.' --allow . "$@"; }
before_worker() { assert test "$RC" -eq 2; assert test ! -e "$FAKE_UH_CAPTURE"; eq '' "$(cat "$OUT")"; untouched; }
untouched() {
  eq 'export const a = 1;' "$(cat "$REPO/src/a.js")"
  eq '' "$(git -C "$REPO" status --porcelain -- src test docs/readme.md)"
}
writes() { patch --argjson w "$1" '.writes = $w'; }

test_dispatch() {
  writes '[{"path":"src/a.js","content":"export const a = 2;\n"}]'
  task --check 'test -f src/a.js'; eq 0 "$RC"
  captured --arg repo "$(cd "$REPO" && pwd -P)" '.args as $a | .cwd == $repo and
    ($a | index("-p") != null) and $a[($a | index("--mode")) + 1] == "json" and
    $a[($a | index("--provider")) + 1] == "openai-codex" and $a[($a | index("--model")) + 1] == "gpt-6.1-sol" and
    $a[($a | index("--thinking")) + 1] == "high" and $a[($a | index("--cwd")) + 1] == $repo and
    ($a | index("-c") == null) and ($a[-2] == "--") and ($a[-1] | startswith("Task:\nAdd a function.")) and
    ($a[-1] | contains("parent runs this check in the repository root: test -f src/a.js")) and
    ($a[($a | index("--append-system-prompt")) + 1] | contains("- src\n") and contains("Do not create commits")) and
    .shunt_worker == "unharnessed" and .stdin_is_device == "yes"'
  out_has 'Status: DONE'; out_has '  src/a.js'; out_has 'Git refs and HEAD: unchanged'
  out_has 'Check: test -f src/a.js: PASS (exit 0)'; out_has '  DONE'; out_has 'Session: '
  err_has '2 turns, 1300 in + 1100 cached + 70 out tokens, $0.75 at list price'
}
test_allow_paths() {
  writes '[{"path":"src/a.js","content":"changed\n"},{"path":"test/new.test.js","content":"t\n"}]'
  invoke --task T --allow a.js ../test; eq 0 "$RC"
  captured '.args | .[index("--append-system-prompt") + 1] | contains("- src/a.js\n- test\n")'
  out_has '  test/new.test.js'; out_has 'Status: DONE'
}
test_outside_allow() {
  writes '[{"path":"src/a.js","content":"changed\n"},{"path":"docs/readme.md","content":"worker\n"}]'
  invoke --task T --allow a.js; eq 1 "$RC"
  out_has 'files changed outside --allow'; out_has 'Changed OUTSIDE --allow'; out_has '  docs/readme.md'
  eq 'worker' "$(cat "$REPO/docs/readme.md")"
}
test_parent_edits_kept_apart() {
  writes '[{"path":"src/a.js","content":"changed\n"}]'
  invoke --task T --allow a.js; eq 0 "$RC"
  if grep -Fq 'docs/notes.md' "$OUT"; then fail 'A parent edit was reported as a worker change'; fi
  writes '[{"path":"docs/notes.md","content":"worker rewrote the parent edit\n"}]'
  invoke --task T --allow a.js; eq 1 "$RC"; out_has '  docs/notes.md'
}
test_new_paths() {
  writes '[{"path":"lib/deep/new.js","content":"n\n"}]'
  invoke --task T --allow ../lib/deep; eq 0 "$RC"; out_has '  lib/deep/new.js'
  invoke --task T --allow ../lib/missing/../x; before_worker; err_has 'without . or ..'
}
test_commit_detected() {
  writes '[{"path":"src/a.js","content":"committed\n"}]'
  patch '.commit = true'
  task; eq 1 "$RC"; out_has 'Git refs and HEAD: CHANGED'; out_has 'the git refs or HEAD changed'
}
test_check_failure() {
  task --check 'echo failing test 1>&2; exit 3'; eq 1 "$RC"
  out_has 'FAIL (exit 3)'; out_has '  | failing test'; out_has 'the check failed'
}
test_check_timeout() {
  SHUNT_CHECK_TIMEOUT_SECONDS=0.5 task --check 'sleep 3'; eq 1 "$RC"; out_has 'FAIL: timed out after 0.5s'
}
test_blocked_report() {
  configure 'BLOCKED: needs a schema change in db/'
  task; eq 1 "$RC"; out_has 'did not report DONE: BLOCKED: needs a schema change in db/'
}
test_incomplete_answers() {
  local reason
  for reason in length error aborted toolUse; do
    configure 'DONE' "$reason"; task; eq 1 "$RC"; out_has 'no completed answer'
  done
  configure 'DONE'; patch '.raw = "not json\n"'; task; eq 1 "$RC"; out_has 'no completed answer'
  configure 'DONE'; patch '.events[-1].willRetry = true'; task; eq 1 "$RC"
}
test_wake_up_turn() {
  configure $'DONE\n- src/a.js: added a function'
  patch '.events += [{type:"agent_start"}, {type:"agent_end", messages:[
    {role:"custom", content:"[bash-done] node --test"},
    {role:"assistant", stopReason:"stop", content:[{type:"text", text:"No changes to report."}],
     usage:{input:10, output:5, cacheRead:0, cost:{total:0.01}}}]}]'
  task; eq 0 "$RC"; out_has '  - src/a.js: added a function'
  if grep -Fq 'No changes to report' "$OUT"; then fail 'The wake-up answer replaced the report'; fi
  err_has '3 turns, 1310 in'
}
test_worker_exit() {
  writes '[{"path":"src/a.js","content":"half done\n"}]'
  patch '.exit_code = 7 | .stderr = "provider error\n"'
  task; eq 1 "$RC"; out_has 'the worker exited 7: provider error'; out_has '  src/a.js'
}
test_timeout() {
  writes '[{"path":"src/a.js","content":"partial\n"}]'
  patch '.spawn_child = true | .delay = 5'
  SHUNT_TIMEOUT_SECONDS=1 task --check 'true'; eq 1 "$RC"
  out_has 'the worker timed out after 1s'; out_has '  src/a.js'; out_has 'not run: the worker timed out'
  assert test -s "$FAKE_UH_CAPTURE.child.pid"
  sleep 1.2
  assert test ! -e "$FAKE_UH_CAPTURE.child-survived"
}
test_report_cap() {
  configure "$(printf 'DONE\n'; seq 1 50)"
  SHUNT_REPORT_MAX_LINES=5 task; eq 0 "$RC"; out_has '[46 more lines in '
  if grep -Fq '  10' "$OUT"; then fail 'The report was not capped'; fi
}
test_continue() {
  task; eq 0 "$RC"
  local session; session=$(sed -n 's/^Session: \(.*\) (follow-up.*/\1/p' "$OUT")
  assert test -s "$session/report-1.md"; assert test -s "$session/dispatch-1.events.jsonl"
  invoke --task 'Also handle zero.' --allow . --continue "$session"; eq 0 "$RC"
  captured --arg s "$session/session" '.args as $a | ($a | index("-c") != null) and $a[($a | index("--session-dir")) + 1] == $s'
  assert test -s "$session/report-2.md"
  invoke --task T --allow . --continue "$CASE/nowhere"; before_worker; err_has '--continue needs a session folder'
}
test_not_installed() {
  UNHARNESSED_BIN="$CASE/missing" task; before_worker
  eq 1 "$(wc -l < "$ERR" | tr -d ' ')"; err_has 'curl -fsSL https://unharnessed.dev/install.sh | sh'
  PATH="$WORKDIR/bin:/usr/bin:/bin" HOME="$CASE/home" UNHARNESSED_BIN= task; before_worker
  err_has 'not found on PATH or in ~/.local/bin'
}
test_signed_out() {
  patch '.models = "provider  model  context\n"'
  task; before_worker; eq 1 "$(wc -l < "$ERR" | tr -d ' ')"
  err_has 'not signed in for openai-codex/gpt-6.1-sol'; err_has 'sign in with ChatGPT'
  assert test ! -d "$CASE/sessions"
  patch '.models = "boom\n" | .list_exit = 3'
  task; before_worker; err_has 'did not list its models (exit 3)'
}
test_model_settings() {
  patch '.models = "p  m  1K\n"'
  SHUNT_UNHARNESSED_PROVIDER=p SHUNT_UNHARNESSED_MODEL=m SHUNT_UNHARNESSED_THINKING=low task; eq 0 "$RC"
  captured '.args | .[index("--provider")+1] == "p" and .[index("--model")+1] == "m" and .[index("--thinking")+1] == "low"'
}
test_bad_arguments() {
  invoke --allow .; before_worker; err_has '--task is required'
  invoke --task T; before_worker; err_has '--allow is required'
  invoke --task $' \n' --allow .; before_worker
  invoke --task T --allow; before_worker
  invoke --task T --allow . --typo; before_worker
  invoke --task T --allow /etc; before_worker; err_has 'outside the repository'
  SHUNT_TIMEOUT_SECONDS=0 task; before_worker
  SHUNT_REPORT_MAX_LINES=x task; before_worker
  SHUNT_MAX_TASK_BYTES=3 task; before_worker; err_has 'byte limit'
  (cd "$CASE" && "$PLUGIN_DIR/scripts/code-task.sh" --task T --allow .) > "$OUT" 2> "$ERR"; RC=$?
  eq 2 "$RC"; err_has 'inside a git work tree'
}
test_session_outside_repo() {
  SHUNT_UNHARNESSED_SESSIONS="$REPO/.sessions" task; before_worker; err_has 'outside the repository'
}

tests=(dispatch allow_paths outside_allow parent_edits_kept_apart new_paths commit_detected check_failure \
  check_timeout blocked_report incomplete_answers wake_up_turn worker_exit timeout report_cap continue not_installed \
  signed_out model_settings bad_arguments session_outside_repo)
[ "$#" -eq 0 ] || tests=("$@")
for name in "${tests[@]}"; do
  if (setup; "test_$name") > "$WORKDIR/test.log" 2>&1; then
    printf '  PASS  %s\n' "$name"; PASSED=$((PASSED + 1))
  else
    printf '  FAIL  %s\n' "$name"; cat "$WORKDIR/test.log"; FAILED=$((FAILED + 1))
  fi
done
printf '## %s %s\n' "$PASSED" "$FAILED"
[ "$FAILED" -eq 0 ]
