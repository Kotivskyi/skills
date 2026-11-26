#!/usr/bin/env node
// Blind rubric grade. For each case where both arms made a diff, a judge model sees the task,
// the reference diff, and the two diffs as "A" and "B" in a random order. It never sees which
// arm made which diff. The key stays in blind/key.json until report.mjs reads it.
//
//   node judge.mjs --run <run> [--case <id>]... [--model claude-opus-5-5] [--max-usd 2]
//   node judge.mjs --run <run> --prepare-only     (write the prompts; grade them with the Agent tool)
import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UsageError, emit, git, isMain, parseCli, readJson, run, runMain, truncate, writeJson } from './lib.mjs';
import { loadCases } from './cases.mjs';

const SPEC = {
  run: { type: 'string' },
  case: { type: 'string', multiple: true },
  model: { type: 'string', default: 'claude-opus-5-5' },
  'max-usd': { type: 'number', default: 2 },
  'prepare-only': { type: 'boolean' },
  force: { type: 'boolean' }
};

const ARMS = ['uh', 'native'];
const MAX_DIFF = 30000;

export function judgePrompt(kase, refDiff, sides) {
  const block = (label, s) =>
    [
      `### Solution ${label}`,
      `Runner check after the work: ${s.check}. Reference tests: ${s.hidden}. Changes outside the allowed paths: ${s.outside}.`,
      '```diff',
      truncate(s.diff || '(no change)', MAX_DIFF),
      '```'
    ].join('\n');
  return [
    'You grade two solutions to one coding task. Use only the text below. Do not use tools.',
    'Two different workers wrote the solutions. You do not know which worker wrote which one. Judge only the work.',
    '',
    '## Task',
    kase.task.trim(),
    '',
    `Allowed paths: ${kase.allow.join(', ')}`,
    '',
    '## One accepted solution (the reference). Other correct solutions can differ from it.',
    '```diff',
    truncate(refDiff, MAX_DIFF),
    '```',
    '',
    block('A', sides.A),
    '',
    block('B', sides.B),
    '',
    '## Rubric',
    'Score each solution from 1 to 5:',
    '5 = correct and complete, clean, tests cover the new behavior; 4 = correct with small gaps;',
    '3 = mostly correct, a real gap or a risky change; 2 = partial or wrong in an important case; 1 = no useful progress.',
    'Correctness counts most. Then scope (only what the task asks), then test quality, then code clarity.',
    '',
    'Answer with one JSON object and nothing else:',
    '{"A": {"score": <1-5>, "reason": "<one sentence>"}, "B": {"score": <1-5>, "reason": "<one sentence>"}, "better": "A" | "B" | "tie"}'
  ].join('\n');
}

export function parseVerdict(text) {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const v = JSON.parse(m[0]);
    const ok = (s) => Number.isFinite(s?.score) && s.score >= 1 && s.score <= 5;
    if (!ok(v.A) || !ok(v.B) || !['A', 'B', 'tie'].includes(v.better)) return null;
    return v;
  } catch {
    return null;
  }
}

function sideOf(runDir, kase, arm) {
  const file = path.join(runDir, 'results', kase.id, `${arm}.json`);
  const diffFile = path.join(runDir, 'results', kase.id, `${arm}.diff`);
  if (!existsSync(file) || !existsSync(diffFile)) return null;
  const r = readJson(file);
  const g = r.grade ?? {};
  return {
    diff: readFileSync(diffFile, 'utf8'),
    check: g.check ? (g.check.pass ? 'pass' : 'fail') : 'none',
    hidden: g.hidden ? (g.hidden.pass ? 'pass' : 'fail') : 'none',
    outside: g.outside?.length ? g.outside.join(', ') : 'none'
  };
}

export async function main(argv) {
  const { values } = parseCli(argv, SPEC);
  if (!values.run) throw new UsageError('usage: judge.mjs --run <run> [--case <id>] [--model <id>] [--prepare-only]');
  const runDir = path.resolve(values.run);
  const blindDir = path.join(runDir, 'blind');
  mkdirSync(blindDir, { recursive: true });
  const keyFile = path.join(blindDir, 'key.json');
  const key = existsSync(keyFile) ? readJson(keyFile) : {};
  const out = [];
  for (const kase of loadCases(runDir, values.case)) {
    const verdictFile = path.join(blindDir, `${kase.id}.verdict.json`);
    if (existsSync(verdictFile) && !values.force) {
      out.push({ case: kase.id, status: 'reused' });
      continue;
    }
    const sides = Object.fromEntries(ARMS.map((arm) => [arm, sideOf(runDir, kase, arm)]));
    if (!sides.uh || !sides.native) {
      out.push({ case: kase.id, status: 'missing-arm' });
      continue;
    }
    if (!key[kase.id] || values.force) {
      const flip = randomInt(2) === 1;
      key[kase.id] = flip ? { A: 'native', B: 'uh' } : { A: 'uh', B: 'native' };
      writeJson(keyFile, key);
    }
    const map = key[kase.id];
    const refDiff = git(kase.repo, ['diff', kase.base, kase.ref]);
    const prompt = judgePrompt(kase, refDiff, { A: sides[map.A], B: sides[map.B] });
    const promptFile = path.join(blindDir, `${kase.id}.prompt.md`);
    writeFileSync(promptFile, prompt);
    if (values['prepare-only']) {
      out.push({ case: kase.id, status: 'prepared', prompt: promptFile });
      continue;
    }
    // An empty folder, so the judge has nothing to read but the prompt.
    const empty = mkdtempSync(path.join(os.tmpdir(), 'seat-eval-judge-'));
    const r = await run(
      process.env.SEAT_EVAL_CLAUDE_BIN || 'claude',
      ['-p', '--model', values.model, '--output-format', 'json', '--setting-sources', 'project', '--strict-mcp-config',
        '--max-budget-usd', String(values['max-usd'])],
      { cwd: empty, input: prompt, timeoutMs: 15 * 60000 }
    );
    let json = null;
    try {
      json = JSON.parse(r.stdout.trim().split('\n').pop());
    } catch {}
    const verdict = parseVerdict(json?.result ?? r.stdout);
    writeJson(verdictFile, { case: kase.id, model: values.model, verdict, costUsd: json?.total_cost_usd ?? null, raw: verdict ? undefined : truncate(json?.result ?? r.stdout, 2000) });
    out.push({ case: kase.id, status: verdict ? 'graded' : 'unparsed' });
  }
  emit({ ok: out.every((o) => o.status !== 'unparsed'), results: out });
  return 0;
}

if (isMain(import.meta.url)) runMain(main);
