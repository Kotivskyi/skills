#!/usr/bin/env node
// Turns mined candidates (and the shipped fixtures) into eval cases, and validates them.
//
//   node cases.mjs draft    --run <run> [--top 3] [--pick <id>]... [--fixtures all|<name>,...]
//   node cases.mjs validate --run <run> [--case <id>]...
//
// A case is data: it points at a repo and a base commit on this machine. It never holds
// file contents from that repo. See references/case-schema.md.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import {
  InputError, SKILL_DIR, UsageError, emit, git, isMain, parseCli, readJson, readJsonl, runMain, sh, tail, tryGit, writeJson
} from './lib.mjs';
import { isTestFile } from './mine.mjs';

const SPEC = {
  run: { type: 'string' },
  top: { type: 'number', default: 3 },
  pick: { type: 'string', multiple: true },
  fixtures: { type: 'string' },
  case: { type: 'string', multiple: true },
  'timeout-min': { type: 'number', default: 20 }
};

export const FIXTURE_ROOT = path.join(SKILL_DIR, 'fixtures', 'cases');

// Folders the worker may change: the folder of each file that the reference commit changed.
export function allowFromFiles(files) {
  const out = new Set();
  for (const file of files) {
    const dir = path.posix.dirname(file);
    out.add(dir === '.' ? file : `${dir}/`);
  }
  // Drop a folder that a wider folder in the list already covers.
  const list = [...out].sort();
  return list.filter((p) => !list.some((q) => q !== p && q.endsWith('/') && p.startsWith(q)));
}

// A fresh clone has no installed dependencies. Guess the install step from the check and the lockfiles.
export function guessSetup(check, rootFiles) {
  const has = (name) => rootFiles.includes(name);
  const js = /^(cd\s+\S+\s*&&\s*)?(pnpm|npm|yarn|npx|bun|vitest|jest|mocha)\b/.test(check);
  const py = /\b(pytest|uv run|poetry run|tox|nox)\b/.test(check);
  if (js) {
    if (has('pnpm-lock.yaml')) return 'pnpm install --frozen-lockfile --prefer-offline';
    if (has('yarn.lock')) return 'yarn install --frozen-lockfile';
    if (has('bun.lockb') || has('bun.lock')) return 'bun install';
    if (has('package-lock.json')) return 'npm ci --no-audit --no-fund';
    return 'npm install --no-audit --no-fund';
  }
  if (py) {
    if (has('uv.lock')) return 'uv sync';
    if (has('poetry.lock')) return 'poetry install';
  }
  return null;
}

// The first draft of the task text. The agent rewrites it before the run (SKILL.md step 4).
export function draftTask(c) {
  const parts = [];
  if (c.brief) parts.push(c.prompts[0]);
  else parts.push(...c.prompts.slice(-3).map((p, i, all) => (all.length > 1 ? `Prompt ${i + 1}:\n${p}` : p)));
  return parts.join('\n\n');
}

export function caseFromCandidate(c, timeoutMin) {
  const rootFiles = (tryGit(c.repo, ['ls-tree', '--name-only', c.base]) ?? '').split('\n');
  const leaks = findLeaks(c.repo, c.base, c.ref);
  return {
    id: c.id,
    origin: 'history',
    reviewed: false,
    repo: c.repo,
    base: c.base,
    ref: c.ref,
    task: draftTask(c),
    commitMessage: c.message,
    allow: allowFromFiles(c.files),
    setup: guessSetup(c.check.command, rootFiles),
    check: c.check.command,
    hidden: c.testFiles.length ? { files: c.testFiles, command: c.check.command } : null,
    hide: leaks.map((l) => l.file),
    leaks,
    timeoutMin,
    source: { ...c.source, commits: c.commits.map((x) => x.sha), checkNeedsReview: c.check.needsReview, lines: c.lines, files: c.files }
  };
}

// Builds a small git repo from a fixture: base/ is the first commit, ref/ lays the reference on top.
export function materializeFixture(name, into) {
  const dir = path.join(FIXTURE_ROOT, name);
  const spec = readJson(path.join(dir, 'case.json'));
  const repo = path.join(into, name);
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(repo, { recursive: true });
  cpSync(path.join(dir, 'base'), repo, { recursive: true });
  const env = ['-c', 'user.name=seat-eval', '-c', 'user.email=seat-eval@example.invalid', '-c', 'commit.gpgsign=false'];
  git(repo, ['init', '-q', '-b', 'main']);
  git(repo, ['add', '-A']);
  git(repo, [...env, 'commit', '-q', '-m', 'base']);
  const base = git(repo, ['rev-parse', 'HEAD']);
  cpSync(path.join(dir, 'ref'), repo, { recursive: true });
  git(repo, ['add', '-A']);
  git(repo, [...env, 'commit', '-q', '-m', 'reference']);
  const ref = git(repo, ['rev-parse', 'HEAD']);
  const files = git(repo, ['diff', '--name-only', base, ref]).split('\n').filter(Boolean);
  return {
    id: `fixture-${name}`,
    origin: 'fixture',
    reviewed: true,
    repo,
    base,
    ref,
    task: spec.task,
    allow: spec.allow ?? allowFromFiles(files),
    setup: spec.setup ?? null,
    check: spec.check,
    hidden: spec.hidden ?? { files: files.filter(isTestFile), command: spec.check },
    timeoutMin: spec.timeoutMin ?? 10,
    source: { fixture: name }
  };
}

export function listFixtures() {
  if (!existsSync(FIXTURE_ROOT)) return [];
  return readdirSync(FIXTURE_ROOT).filter((n) => existsSync(path.join(FIXTURE_ROOT, n, 'case.json')));
}

function draft(values) {
  const runDir = path.resolve(values.run);
  const casesDir = path.join(runDir, 'cases');
  mkdirSync(casesDir, { recursive: true });
  const written = [];
  const candidates = readJsonl(path.join(runDir, 'candidates.jsonl')).filter((c) => c.status === 'candidate');
  let chosen;
  if (values.pick.length) {
    const ids = values.pick.flatMap((p) => p.split(','));
    chosen = ids.map((id) => {
      const found = candidates.find((c) => c.id === id || c.ref?.startsWith(id));
      if (!found) throw new InputError(`no candidate ${id} in candidates.jsonl`);
      return found;
    });
  } else {
    // Candidates are sorted best first. Prefer checks that need no edit.
    const ready = candidates.filter((c) => !c.check.needsReview);
    chosen = [...ready, ...candidates.filter((c) => c.check.needsReview)].slice(0, values.top);
  }
  for (const c of chosen) {
    const kase = caseFromCandidate(c, values['timeout-min']);
    writeJson(path.join(casesDir, `${kase.id}.json`), kase);
    written.push(kase.id);
  }
  if (values.fixtures) {
    const names = values.fixtures === 'all' ? listFixtures() : values.fixtures.split(',');
    for (const name of names) {
      if (!existsSync(path.join(FIXTURE_ROOT, name, 'case.json'))) throw new InputError(`no fixture ${name}`);
      const kase = materializeFixture(name, path.join(runDir, 'fixture-repos'));
      writeJson(path.join(casesDir, `${kase.id}.json`), kase);
      written.push(kase.id);
    }
  }
  emit({ ok: true, cases: written, dir: casesDir, toReview: written.filter((id) => !id.startsWith('fixture-')) });
  return 0;
}

export function loadCases(runDir, ids = []) {
  const dir = path.join(runDir, 'cases');
  if (!existsSync(dir)) throw new InputError(`no cases folder in ${runDir}; run cases.mjs draft first`);
  const all = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJson(path.join(dir, f)));
  if (!ids.length) return all;
  const want = ids.flatMap((i) => i.split(','));
  return want.map((id) => {
    const found = all.find((c) => c.id === id);
    if (!found) throw new InputError(`no case ${id}`);
    return found;
  });
}

// An isolated copy of the repo at a commit. `clone --shared` borrows the objects of the
// user's repo and never writes to it, so the user's checkout and worktrees stay as they are.
// When the case has `hide`, those files are removed in one commit on top of the base, so the
// worker cannot read the solution. Returns the folder and the commit that the arm starts from.
export function freshClone(kase, dest, commit = kase.base) {
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(path.dirname(dest), { recursive: true });
  git(path.dirname(dest), ['clone', '-q', '--shared', '--no-checkout', kase.repo, dest]);
  git(dest, ['-c', 'advice.detachedHead=false', 'checkout', '-q', '--detach', commit]);
  git(dest, ['config', 'user.name', 'seat-eval']);
  git(dest, ['config', 'user.email', 'seat-eval@example.invalid']);
  git(dest, ['config', 'commit.gpgsign', 'false']);
  const hide = (kase.hide ?? []).filter((f) => tryGit(dest, ['cat-file', '-e', `HEAD:${f}`]) !== null);
  if (hide.length) {
    git(dest, ['rm', '-q', '-r', '--', ...hide]);
    git(dest, ['commit', '-q', '--no-verify', '-m', 'seat-eval: hide files that hold the solution']);
  }
  return { dir: dest, base: git(dest, ['rev-parse', 'HEAD']) };
}

// Files at the base commit that already hold many added lines of the reference diff, for
// example a plan that has the code word for word. A worker could copy the answer from them.
export function findLeaks(repo, base, ref, { minLines = 5, share = 0.2 } = {}) {
  const added = [
    ...new Set(
      (tryGit(repo, ['diff', '-U0', base, ref]) ?? '')
        .split('\n')
        .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
        .map((l) => l.slice(1).trim())
        .filter((l) => l.length >= 30 && /[A-Za-z]{4}/.test(l))
    )
  ].slice(0, 150);
  if (!added.length) return [];
  const counts = new Map();
  for (const line of added) {
    const out = tryGit(repo, ['grep', '-F', '-l', '-e', line, base, '--']) ?? '';
    for (const hit of out.split('\n').filter(Boolean)) {
      const file = hit.slice(base.length + 1);
      counts.set(file, (counts.get(file) ?? 0) + 1);
    }
  }
  const floor = Math.max(minLines, Math.ceil(added.length * share));
  return [...counts.entries()]
    .filter(([, n]) => n >= floor)
    .sort((a, b) => b[1] - a[1])
    .map(([file, lines]) => ({ file, lines, of: added.length }));
}

// Proves the case runs: the check passes on the reference, and the reference tests fail
// on the base code (so the check can tell a solution from no solution).
export async function validateCase(kase, runDir) {
  const dir = path.join(runDir, 'work', kase.id, 'validate');
  const result = { id: kase.id, at: new Date().toISOString() };
  const timeoutMs = (kase.timeoutMin ?? 20) * 60000;
  let start;
  try {
    start = freshClone(kase, dir, kase.base);
  } catch (error) {
    return { ...result, ok: false, reason: `clone failed: ${error.message.split('\n')[0]}` };
  }
  if (kase.setup) {
    const s = await sh(kase.setup, dir, timeoutMs);
    result.setup = { code: s.code, ms: s.ms };
    if (s.code !== 0) return { ...result, ok: false, reason: 'setup failed', log: tail(s.stdout + s.stderr) };
  }
  if (kase.hidden?.files?.length) {
    const present = kase.hidden.files.filter((f) => tryGit(dir, ['cat-file', '-e', `${kase.ref}:${f}`]) !== null);
    if (present.length) git(dir, ['checkout', '-q', kase.ref, '--', ...present]);
    const before = await sh(kase.hidden.command, dir, timeoutMs);
    result.baseWithReferenceTests = { code: before.code, ms: before.ms };
    git(dir, ['reset', '-q', '--hard', start.base]);
    git(dir, ['clean', '-q', '-fd']);
  } else {
    const before = await sh(kase.check, dir, timeoutMs);
    result.baseCheck = { code: before.code, ms: before.ms };
  }
  // The reference over the started tree: hidden files stay hidden, as in a real arm.
  git(dir, ['checkout', '-q', kase.ref, '--', '.']);
  for (const f of kase.hide ?? []) rmSync(path.join(dir, f), { recursive: true, force: true });
  const after = await sh(kase.check, dir, timeoutMs);
  result.referenceCheck = { code: after.code, ms: after.ms };
  if (after.code !== 0) return { ...result, ok: false, reason: 'check fails on the reference commit', log: tail(after.stdout + after.stderr) };
  const discriminating = (result.baseWithReferenceTests ?? result.baseCheck).code !== 0;
  rmSync(dir, { recursive: true, force: true });
  return { ...result, ok: true, discriminating };
}

async function validate(values) {
  const runDir = path.resolve(values.run);
  const cases = loadCases(runDir, values.case);
  const results = [];
  for (const kase of cases) {
    const r = await validateCase(kase, runDir);
    writeJson(path.join(runDir, 'validation', `${kase.id}.json`), r);
    results.push({ id: r.id, ok: r.ok, discriminating: r.discriminating ?? null, reason: r.reason ?? null });
  }
  const bad = results.filter((r) => !r.ok).length;
  emit({ ok: bad === 0, results });
  return bad ? 1 : 0;
}

export async function main(argv) {
  const [command, ...rest] = argv;
  const { values } = parseCli(rest, SPEC);
  if (!values.run || !['draft', 'validate'].includes(command)) {
    throw new UsageError('usage: cases.mjs draft|validate --run <run> [--top N] [--pick <id>] [--fixtures all] [--case <id>]');
  }
  return command === 'draft' ? draft(values) : validate(values);
}

if (isMain(import.meta.url)) runMain(main);
