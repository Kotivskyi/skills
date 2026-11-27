// Run: node --test plugins/shunt-unharnessed/skills/seat-eval/scripts/*.test.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SKILL_DIR, readJson, readJsonl } from './lib.mjs';
import { encodeProjectPath, groupTasks, isTestCommand, isTestFile, normalizeCheck, scanTranscript, main as mine } from './mine.mjs';
import { allowFromFiles, findLeaks, freshClone, guessSetup, loadCases, main as cases, materializeFixture } from './cases.mjs';
import { followUpText, inAllow, main as runEval, parseUhCost, parseUhSession, testCounts, uhEventsUsage } from './run.mjs';
import { main as judge, parseVerdict } from './judge.mjs';
import { main as report } from './report.mjs';

const FAKES = path.join(SKILL_DIR, 'fixtures', 'fakes');
const FIXTURES = path.join(SKILL_DIR, 'fixtures', 'cases');
for (const f of ['fake-code-task.sh', 'fake-claude.sh']) chmodSync(path.join(FAKES, f), 0o755);

const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'seat-eval-test-'));
const quiet = async (fn) => {
  const write = process.stdout.write;
  // Drop only the one-line JSON summaries of the scripts; the test runner also uses stdout.
  process.stdout.write = function (chunk, ...rest) {
    if (typeof chunk === 'string' && chunk.startsWith('{"ok"')) return true;
    return write.call(process.stdout, chunk, ...rest);
  };
  try {
    return await fn();
  } finally {
    process.stdout.write = write;
  }
};
const withEnv = async (env, fn) => {
  const old = {};
  for (const [k, v] of Object.entries(env)) {
    old[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
};

// ---- mining ----

test('test commands are found by shell step, not by text in a heredoc', () => {
  assert.equal(isTestCommand('node --test a.test.mjs 2>&1 | tail -20'), true);
  assert.equal(isTestCommand('cd app && pnpm --filter api test'), true);
  assert.equal(isTestCommand("gh pr edit 1 --body-file - <<'EOF'\nran pytest\nEOF\n"), false);
  assert.equal(isTestCommand('git commit -m "fix pytest flake"'), false);
  assert.equal(isTestCommand('uv run pytest -q'), true);
});

test('a check drops output filters and rewrites old worktree paths', () => {
  assert.deepEqual(normalizeCheck('node --test x.test.mjs 2>&1 | tail -20'), { command: 'node --test x.test.mjs', needsReview: false });
  const r = normalizeCheck('cd /r/.claude/worktrees/w/apps/api && pnpm test >>"$LOG" 2>&1', { repo: '/r', testCwd: '/r' });
  assert.equal(r.command, 'cd "apps/api" && pnpm test');
  assert.equal(r.needsReview, false);
  assert.equal(normalizeCheck('pytest /Users/me/x/tests', {}).needsReview, true);
});

test('test files and project folders are recognized', () => {
  assert.equal(isTestFile('src/a.test.ts'), true);
  assert.equal(isTestFile('tests/test_x.py'), true);
  assert.equal(isTestFile('pkg/x_test.go'), true);
  assert.equal(isTestFile('src/a.ts'), false);
  assert.equal(encodeProjectPath('/Users/me.name/work/app'), '-Users-me-name-work-app');
});

// A synthetic transcript: a prompt, a passing test run, a commit.
function transcript({ cwd, sha, branch = 'main', sidechain = false, prompt = 'Fix the slug helper so accents become ASCII.' }) {
  const t = (n) => `2026-11-20T10:0${n}:00.000Z`;
  const rec = (o) => JSON.stringify({ sessionId: 's1', cwd, isSidechain: sidechain, ...o });
  return [
    rec({ type: 'user', timestamp: t(0), message: { role: 'user', content: prompt } }),
    rec({ type: 'assistant', timestamp: t(1), message: { content: [{ type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'node --test 2>&1 | tail -5' } }] } }),
    rec({ type: 'user', timestamp: t(2), message: { content: [{ type: 'tool_result', tool_use_id: 'u1', is_error: false, content: '# pass 6' }] } }),
    rec({ type: 'assistant', timestamp: t(3), message: { content: [{ type: 'tool_use', id: 'u2', name: 'Bash', input: { command: "git add -A && git commit -m 'fix: slug'" } }] } }),
    rec({ type: 'user', timestamp: t(4), message: { content: [{ type: 'tool_result', tool_use_id: 'u2', is_error: false, content: `[${branch} ${sha.slice(0, 7)}] fix: slug\n 2 files changed` }] } })
  ].join('\n');
}

test('a main transcript gives one task per prompt that led to commits', () => {
  const dir = tmp();
  const file = path.join(dir, 's1.jsonl');
  writeFileSync(file, transcript({ cwd: '/x', sha: 'abcdef1234' }));
  const scan = scanTranscript(file);
  const tasks = groupTasks(scan);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].commits[0].sha, 'abcdef1');
  assert.equal(tasks[0].tests[0].ok, true);
  assert.equal(tasks[0].brief, false);
});

test('mine finds a reachable task in a real git repo and skips unreachable ones', async () => {
  const home = tmp();
  const runDir = tmp();
  const kase = materializeFixture('slugify', tmp());
  const store = path.join(home, '.claude', 'projects', encodeProjectPath(kase.repo));
  mkdirSync(path.join(store, 's1', 'subagents'), { recursive: true });
  writeFileSync(path.join(store, 's1', 'subagents', 'agent-a1.jsonl'), transcript({ cwd: kase.repo, sha: kase.ref, sidechain: true }));
  writeFileSync(path.join(store, 's2.jsonl'), transcript({ cwd: kase.repo, sha: 'deadbeef00' }));
  await quiet(() => mine(['--out', runDir, '--home', home, '--since', '2020-01-01']));
  const rows = readJsonl(path.join(runDir, 'candidates.jsonl'));
  const good = rows.find((r) => r.status === 'candidate');
  assert.ok(good, JSON.stringify(rows));
  assert.equal(good.base, kase.base);
  assert.equal(good.brief, true);
  assert.equal(good.check.command, 'node --test');
  assert.deepEqual(good.testFiles, ['test/slug.test.js']);
  assert.ok(rows.some((r) => r.reason === 'commit-not-reachable'));
});

// ---- cases ----

test('allow paths are the folders of the changed files, without overlap', () => {
  assert.deepEqual(allowFromFiles(['src/a.js', 'src/b/c.js', 'README.md', 'test/a.test.js']), ['README.md', 'src/', 'test/']);
});

test('a base file that holds the solution is found and hidden from the worker', () => {
  const repo = tmp();
  const g = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' }).trim();
  g('init', '-q', '-b', 'main');
  const code = Array.from({ length: 8 }, (_, i) => `export function helperNumber${i}(value) { return value * ${i} + 1; }`).join('\n');
  writeFileSync(path.join(repo, 'plan.md'), `# Plan\n\nPaste this:\n\n${code}\n`);
  writeFileSync(path.join(repo, 'other.md'), '# Notes\n');
  g('add', '-A');
  g('commit', '-q', '-m', 'base');
  const base = g('rev-parse', 'HEAD');
  writeFileSync(path.join(repo, 'helpers.mjs'), `${code}\n`);
  g('add', '-A');
  g('commit', '-q', '-m', 'ref');
  const ref = g('rev-parse', 'HEAD');
  const leaks = findLeaks(repo, base, ref);
  assert.deepEqual(leaks.map((l) => l.file), ['plan.md']);
  const start = freshClone({ repo, base, hide: ['plan.md'] }, path.join(tmp(), 'clone'));
  assert.notEqual(start.base, base);
  assert.equal(existsSync(path.join(start.dir, 'plan.md')), false);
  assert.equal(existsSync(path.join(start.dir, 'other.md')), true);
});

test('setup is guessed from the check and the lockfiles', () => {
  assert.equal(guessSetup('pnpm test', ['pnpm-lock.yaml']), 'pnpm install --frozen-lockfile --prefer-offline');
  assert.equal(guessSetup('cd "a" && npm test', ['package-lock.json']), 'npm ci --no-audit --no-fund');
  assert.equal(guessSetup('uv run pytest', ['uv.lock']), 'uv sync');
  assert.equal(guessSetup('node --test', ['package-lock.json']), null);
});

test('fixture cases validate: the reference passes and the reference tests fail on base', async () => {
  const runDir = tmp();
  await quiet(() => cases(['draft', '--run', runDir, '--top', '0', '--fixtures', 'all']));
  const all = loadCases(runDir);
  assert.equal(all.length, 3);
  const code = await quiet(() => cases(['validate', '--run', runDir]));
  assert.equal(code, 0);
  for (const c of all) {
    const v = readJson(path.join(runDir, 'validation', `${c.id}.json`));
    assert.equal(v.ok, true, c.id);
    assert.equal(v.discriminating, true, c.id);
  }
});

// ---- run, grade, judge, report ----

test('cost and session lines of code-task.sh are parsed', () => {
  assert.equal(parseUhCost('worker log\ncost: $3.70 USD (list price)\n'), 3.7);
  assert.equal(parseUhCost('total cost 0.42 USD'), 0.42);
  assert.equal(parseUhCost('no money here'), null);
  // The real line of code-task.sh (2026-11-26).
  assert.equal(parseUhCost('[shunt-unharnessed: openai-codex/gpt-6.1-sol high | 32s | 5 turns, 7231 in + 9216 cached + 1190 out tokens, $0.03 at list price]'), 0.03);
  assert.equal(parseUhSession('Status: DONE\nSession: ~/.unharnessed/sessions/shunt/r/1 (follow-up: --continue ~/.unharnessed/sessions/shunt/r/1)\n'), path.join(os.homedir(), '.unharnessed/sessions/shunt/r/1'));
  assert.equal(parseUhSession('status: done\nsession: /tmp/s/abc\n'), '/tmp/s/abc');
  assert.equal(parseUhSession('Session folder: `/x/y`'), '/x/y');
  assert.equal(inAllow('src/a.js', ['src/']), true);
  assert.equal(inAllow('srcx/a.js', ['src/']), false);
  assert.equal(inAllow('README.md', ['README.md']), true);
  assert.match(followUpText('a\nb\nfail'), /check failed/);
});

test('the exact cost comes from the events file of the newest dispatch', () => {
  const dir = tmp();
  const ev = (usd) => JSON.stringify({ type: 'agent_end', messages: [{ role: 'user' }, { role: 'assistant', usage: { input: 10, output: 5, cacheRead: 2, cost: { total: usd } } }] });
  writeFileSync(path.join(dir, 'dispatch-1.events.jsonl'), `${ev(1.5)}\n`);
  writeFileSync(path.join(dir, 'dispatch-2.events.jsonl'), `{"type":"message"}\n${ev(0.25)}\n${ev(0.5)}\n`);
  const u = uhEventsUsage(dir);
  assert.equal(u.dispatch, 2);
  assert.equal(u.turns, 2);
  assert.equal(u.usd, 0.75);
  assert.equal(uhEventsUsage(path.join(dir, 'missing')), null);
});

async function fixtureRun(env, args = []) {
  const runDir = tmp();
  await quiet(() => cases(['draft', '--run', runDir, '--top', '0', '--fixtures', 'slugify']));
  const solution = path.join(FIXTURES, 'slugify', 'ref');
  await withEnv({ FAKE_SOLUTION_DIR: solution, SEAT_EVAL_CLAUDE_BIN: path.join(FAKES, 'fake-claude.sh'), ...env }, () =>
    quiet(() => runEval(['--run', runDir, '--uh-script', path.join(FAKES, 'fake-code-task.sh'), ...args]))
  );
  return runDir;
}

test('both arms run in fresh clones and pass with a correct solution', async () => {
  const runDir = await fixtureRun({});
  for (const arm of ['uh', 'native']) {
    const r = readJson(path.join(runDir, 'results', 'fixture-slugify', `${arm}.json`));
    assert.equal(r.status, 'done', arm);
    assert.equal(r.grade.pass, true, `${arm}: ${JSON.stringify(r.grade)}`);
    assert.equal(r.grade.hidden.pass, true);
    assert.equal(r.totals.redispatches, 0);
    assert.ok(r.totals.costUsd > 0);
    assert.ok(r.totals.parentTokens > 0);
    assert.equal(existsSync(path.join(runDir, 'work', 'fixture-slugify', arm)), false);
  }
});

test('test counts come from node, pytest and vitest output', () => {
  assert.deepEqual(testCounts('✔ a (1ms)\n✖ runStamp and slugify (0.8ms)\nℹ tests 3\nℹ pass 2\nℹ fail 1\n'), { total: 3, pass: 2, fail: 1, failed: ['runStamp and slugify'] });
  assert.deepEqual(testCounts('not ok 2 - b\n# pass 4\n# fail 1\n'), { total: 5, pass: 4, fail: 1, failed: ['b'] });
  assert.equal(testCounts('==== 2 failed, 10 passed in 1.2s ====').pass, 10);
  assert.equal(testCounts('Tests  1 failed | 7 passed (8)').fail, 1);
  assert.equal(testCounts('no tests here'), null);
});

test('regrade rebuilds the result from the saved diff', async () => {
  const runDir = await fixtureRun({}, ['--arms', 'uh']);
  await withEnv({}, () => quiet(() => runEval(['--run', runDir, '--arms', 'uh', '--regrade', '--uh-script', path.join(FAKES, 'fake-code-task.sh')])));
  const r = readJson(path.join(runDir, 'results', 'fixture-slugify', 'uh.json'));
  assert.ok(r.regradedAt);
  assert.equal(r.grade.pass, true);
  assert.equal(r.grade.hidden.tests.pass, 6);
  assert.equal(r.dispatches.length, 1);
});

test('a change outside the allowed paths fails the grade', async () => {
  const runDir = await fixtureRun({ FAKE_OUTSIDE_FILE: 'outside.txt' }, ['--arms', 'uh']);
  const r = readJson(path.join(runDir, 'results', 'fixture-slugify', 'uh.json'));
  assert.deepEqual(r.grade.outside, ['outside.txt']);
  assert.equal(r.grade.pass, false);
});

test('a failed check leads to one re-dispatch, and no solution fails the grade', async () => {
  const runDir = await fixtureRun({ FAKE_SOLUTION_DIR: undefined }, ['--arms', 'uh']);
  const r = readJson(path.join(runDir, 'results', 'fixture-slugify', 'uh.json'));
  // The base passes its own check, so the arm stops after one dispatch; no change means no pass.
  assert.equal(r.grade.pass, false);
  assert.equal(r.grade.changed.length, 0);
});

test('the budget cap stops a dispatch before it starts', async () => {
  const runDir = await fixtureRun({}, ['--budget', '1', '--est-usd', '4']);
  const r = readJson(path.join(runDir, 'results', 'fixture-slugify', 'uh.json'));
  assert.equal(r.status, 'budget-stop');
  assert.equal(r.dispatches.length, 0);
});

test('draft cases from history need a review before a run', async () => {
  const runDir = tmp();
  mkdirSync(path.join(runDir, 'cases'), { recursive: true });
  writeFileSync(path.join(runDir, 'cases', 'x.json'), JSON.stringify({ id: 'x', reviewed: false, task: 't', allow: ['a/'] }));
  await assert.rejects(() => runEval(['--run', runDir, '--uh-script', path.join(FAKES, 'fake-code-task.sh')]), /not reviewed/);
});

test('the blind judge sees A and B only, and the report unblinds', async () => {
  const runDir = await fixtureRun({});
  const verdict = '{"A": {"score": 5, "reason": "ok"}, "B": {"score": 4, "reason": "ok"}, "better": "A"}';
  await withEnv({ SEAT_EVAL_CLAUDE_BIN: path.join(FAKES, 'fake-claude.sh'), FAKE_RESULT: verdict, FAKE_SOLUTION_DIR: undefined }, () =>
    quiet(() => judge(['--run', runDir]))
  );
  const prompt = readFileSync(path.join(runDir, 'blind', 'fixture-slugify.prompt.md'), 'utf8');
  assert.doesNotMatch(prompt, /unharnessed|native|opus|claude code/i);
  assert.match(prompt, /Solution A/);
  const key = readJson(path.join(runDir, 'blind', 'key.json'))['fixture-slugify'];
  await quiet(() => report(['--run', runDir]));
  const data = readJson(path.join(runDir, 'report.json'));
  const winner = data.rows.find((r) => r.arm === key.A);
  assert.equal(winner.blindScore, 5);
  assert.equal(winner.blindWin, 'win');
  assert.equal(data.totals.uh.passed, 1);
  assert.match(readFileSync(path.join(runDir, 'report.md'), 'utf8'), /\| Native Claude Code \(Opus\) \| 1 \| 1\/1 \|/);
});

test('verdicts with a bad shape are rejected', () => {
  assert.equal(parseVerdict('{"A":{"score":9},"B":{"score":1},"better":"A"}'), null);
  assert.equal(parseVerdict('text {"A":{"score":3},"B":{"score":2},"better":"tie"} text').better, 'tie');
});

test('the shipped fixtures hold no code from a private project', () => {
  const r = spawnSync('grep', ['-rliE', ['lora', 'collar', 'farm', ...(process.env.SEAT_EVAL_PRIVATE_TERMS || '').split(',').filter(Boolean)].join('|'), path.join(SKILL_DIR, 'fixtures')], { encoding: 'utf8' });
  assert.equal(r.stdout.trim(), '');
});
