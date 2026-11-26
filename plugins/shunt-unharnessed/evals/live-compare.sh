#!/bin/bash
# Live comparison on a small self-made fixture: the same test-writing task through
# Shunt for Pi (code-write.sh, one file out) and Shunt for Unharnessed (code-task.sh).
# It makes real model calls. It needs node 18+, git, jq, a signed-in Unharnessed CLI,
# and, for the pi arm, an authenticated Pi CLI.
#
# Usage: bash evals/live-compare.sh [--arms pi,unharnessed] [--runs N] [--out DIR] [--shunt PATH]
#        bash evals/live-compare.sh --make-fixture DIR   (only create the fixture repository)
# The fixture holds no code from any real project.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
PLUGIN_DIR="$(cd "$SCRIPT_DIR/.." && pwd -P)"
SHUNT_DIR="$(cd "$PLUGIN_DIR/../shunt" 2>/dev/null && pwd -P || true)"
arms=pi,unharnessed runs=1 out= make_only=
while [ "$#" -gt 0 ]; do
  case "$1" in
    --arms) arms="$2"; shift 2 ;;
    --runs) runs="$2"; shift 2 ;;
    --out) out="$2"; shift 2 ;;
    --shunt) SHUNT_DIR="$(cd "$2" && pwd -P)"; shift 2 ;;
    --make-fixture) make_only="$2"; shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done
command -v node >/dev/null || { echo 'node is required' >&2; exit 2; }

make_fixture() { # a small project: one module to test, one pattern test
  local dir="$1"
  mkdir -p "$dir/src" "$dir/test"
  cat > "$dir/src/duration.js" <<'JS'
'use strict';
const UNITS = { ms: 1, s: 1000, m: 60000, h: 3600000 };

// Parse "1h30m", "45s", "500ms", or "1h 5m" into milliseconds.
function parseDuration(text) {
  if (typeof text !== 'string' || text.trim() === '') {
    throw new TypeError('duration must be a non-empty string');
  }
  const pattern = /(\d+)(ms|s|m|h)/g;
  let total = 0;
  let used = 0;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    total += Number(match[1]) * UNITS[match[2]];
    used += match[0].length;
  }
  if (used !== text.replace(/\s+/g, '').length) {
    throw new SyntaxError(`invalid duration: ${text}`);
  }
  return total;
}

// Format milliseconds as "1h30m", "45s", "1s500ms", or "0ms".
function formatDuration(ms) {
  if (!Number.isInteger(ms) || ms < 0) {
    throw new RangeError('milliseconds must be a non-negative integer');
  }
  if (ms === 0) return '0ms';
  let rest = ms;
  let result = '';
  for (const unit of ['h', 'm', 's', 'ms']) {
    const count = Math.floor(rest / UNITS[unit]);
    if (count > 0) result += `${count}${unit}`;
    rest -= count * UNITS[unit];
  }
  return result;
}

module.exports = { parseDuration, formatDuration };
JS
  cat > "$dir/src/slug.js" <<'JS'
'use strict';
function slugify(text) {
  return text.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
module.exports = { slugify };
JS
  cat > "$dir/test/slug.test.js" <<'JS'
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { slugify } = require('../src/slug');

test('slugify lowercases and joins words', () => {
  assert.equal(slugify('Hello World'), 'hello-world');
});

test('slugify trims separators', () => {
  assert.equal(slugify('  --Hello--  '), 'hello');
});
JS
  printf '{ "name": "fixture", "private": true, "scripts": { "test": "node --test" } }\n' > "$dir/package.json"
  git -C "$dir" init -q
  git -C "$dir" add -A
  git -C "$dir" -c user.name=fixture -c user.email=fixture@example.invalid commit -qm fixture
}

if [ -n "$make_only" ]; then make_fixture "$make_only"; exit 0; fi
[ -n "$out" ] || out=$(mktemp -d "${TMPDIR:-/tmp}/shunt-live.XXXXXX")
mkdir -p "$out"; out=$(cd "$out" && pwd -P)

# Each mutant is one sed edit of src/duration.js that good tests must catch.
mutants=(
  's/m: 60000/m: 6000/'
  "s/text.trim() === ''/false/"
  "s/return '0ms'/return ''/"
  's/used !== text/used > text/'
  's/|| ms < 0/|| false/'
)
grade() { # dir -> JSON with check, tests, mutants caught
  local dir="$1" caught=0 i tests pass=false
  if (cd "$dir" && node --test > "$dir.check.log" 2>&1); then pass=true; fi
  tests=$(grep -E '^# tests [0-9]+' "$dir.check.log" | awk '{print $3}' | tail -1)
  for i in "${!mutants[@]}"; do
    cp "$dir/src/duration.js" "$dir.orig.js"
    sed -i.bak "${mutants[$i]}" "$dir/src/duration.js"; rm -f "$dir/src/duration.js.bak"
    (cd "$dir" && node --test test/duration.test.js > "$dir.mutant-$i.log" 2>&1) || caught=$((caught + 1))
    cp "$dir.orig.js" "$dir/src/duration.js"
  done
  jq -n --argjson pass "$pass" --arg tests "${tests:-0}" --argjson caught "$caught" --argjson total "${#mutants[@]}" \
    '{check_pass: $pass, tests: ($tests | tonumber), mutants_caught: $caught, mutants: $total}'
}

task='Write test/duration.test.js: tests for parseDuration and formatDuration in src/duration.js. Follow the style of test/slug.test.js (node:test and node:assert/strict). Cover each unit, combined units, input with spaces, invalid text, empty input, zero, and negative or non-integer milliseconds. Assert the error type for each error case. All tests must pass with: node --test'

run_pi() { # dir -> JSON
  local dir="$1" start end rc=0
  [ -n "$SHUNT_DIR" ] && [ -x "$SHUNT_DIR/scripts/code-write.sh" ] || { echo '{"error":"shunt plugin not found"}'; return; }
  local real_pi; real_pi=$(type -P "${PI_BIN:-pi}")
  cat > "$dir.pi-tee" <<EOF
#!/bin/bash
"$real_pi" "\$@" | tee "$dir.pi-events.jsonl"
exit "\${PIPESTATUS[0]}"
EOF
  chmod +x "$dir.pi-tee"
  start=$(date +%s)
  (cd "$dir" && PI_BIN="$dir.pi-tee" "$SHUNT_DIR/scripts/code-write.sh" --spec "$task" \
    --reference src/duration.js test/slug.test.js --target test/duration.test.js) > "$dir.stdout" 2> "$dir.stderr" || rc=$?
  end=$(date +%s)
  jq -s --argjson secs "$((end - start))" --argjson rc "$rc" \
    --argjson parent "$(cat "$dir.stdout" "$dir.stderr" | wc -c)" '
    [.[] | select(.type == "agent_end") | .messages[] | select(.role == "assistant") | .usage] as $u
    | {arm: "pi", exit: $rc, seconds: $secs, parent_bytes: $parent, turns: ($u | length),
       input: ($u | map(.input // 0) | add), output: ($u | map(.output // 0) | add),
       cache_read: ($u | map(.cacheRead // 0) | add), usd_list: ($u | map(.cost.total // 0) | add)}' \
    "$dir.pi-events.jsonl" 2>/dev/null || echo "{\"arm\":\"pi\",\"exit\":$rc,\"seconds\":$((end - start))}"
}

run_unharnessed() { # dir -> JSON
  local dir="$1" start end rc=0 session
  start=$(date +%s)
  (cd "$dir" && SHUNT_UNHARNESSED_SESSIONS="$out/sessions" "$PLUGIN_DIR/scripts/code-task.sh" --task "$task" \
    --allow test/duration.test.js --check 'node --test') > "$dir.stdout" 2> "$dir.stderr" || rc=$?
  end=$(date +%s)
  session=$(sed -n 's/^Session: \(.*\) (follow-up.*/\1/p' "$dir.stdout")
  cat "$session"/dispatch-*.events.jsonl 2>/dev/null | jq -s --argjson secs "$((end - start))" --argjson rc "$rc" \
    --argjson parent "$(cat "$dir.stdout" "$dir.stderr" | wc -c)" --arg session "$session" '
    [.[] | select(.type == "agent_end") | .messages[] | select(.role == "assistant") | .usage] as $u
    | {arm: "unharnessed", exit: $rc, seconds: $secs, parent_bytes: $parent, turns: ($u | length),
       input: ($u | map(.input // 0) | add), output: ($u | map(.output // 0) | add),
       cache_read: ($u | map(.cacheRead // 0) | add), usd_list: ($u | map(.cost.total // 0) | add),
       session: $session}' || echo "{\"arm\":\"unharnessed\",\"exit\":$rc,\"seconds\":$((end - start))}"
}

: > "$out/results.jsonl"
IFS=, read -r -a arm_list <<< "$arms"
for ((r = 1; r <= runs; r++)); do
  for arm in "${arm_list[@]}"; do
    dir="$out/$arm-$r"
    rm -rf "$dir"; make_fixture "$dir"
    echo "run $r: $arm ..." >&2
    result=$("run_$arm" "$dir")
    if [ -f "$dir/test/duration.test.js" ]; then score=$(grade "$dir"); else score='{"check_pass":false,"tests":0,"mutants_caught":0}'; fi
    jq -c -n --argjson a "$result" --argjson b "$score" --argjson run "$r" '$a + $b + {run: $run}' | tee -a "$out/results.jsonl"
  done
done
echo "Results: $out/results.jsonl" >&2
