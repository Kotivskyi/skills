#!/usr/bin/env node
// Writes <run>/report.md and <run>/report.json from the results and the blind verdicts.
//
//   node report.mjs --run <run>
import { existsSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { UsageError, emit, isMain, parseCli, readJson, runMain, writeJson } from './lib.mjs';
import { loadCases } from './cases.mjs';

const ARMS = ['uh', 'native'];
const ARM_NAME = { uh: 'Unharnessed (code-task.sh)', native: 'Native Claude Code (Opus)' };

const usd = (v) => (v === null || v === undefined ? '-' : `${v.toFixed(2)}`);
const min = (ms) => (ms === null || ms === undefined ? '-' : (ms / 60000).toFixed(1));
const yn = (v) => (v === null || v === undefined ? '-' : v ? 'pass' : 'fail');
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function collect(runDir) {
  const cases = loadCases(runDir);
  const key = existsSync(path.join(runDir, 'blind', 'key.json')) ? readJson(path.join(runDir, 'blind', 'key.json')) : {};
  const rows = [];
  for (const kase of cases) {
    const verdictFile = path.join(runDir, 'blind', `${kase.id}.verdict.json`);
    const verdict = existsSync(verdictFile) ? readJson(verdictFile).verdict : null;
    for (const arm of ARMS) {
      const file = path.join(runDir, 'results', kase.id, `${arm}.json`);
      if (!existsSync(file)) {
        rows.push({ case: kase.id, arm, status: 'not-run' });
        continue;
      }
      const r = readJson(file);
      const label = key[kase.id] ? Object.keys(key[kase.id]).find((l) => key[kase.id][l] === arm) : null;
      rows.push({
        case: kase.id,
        origin: kase.origin,
        arm,
        status: r.status,
        pass: r.grade?.pass ?? null,
        check: r.grade?.check?.pass ?? null,
        hidden: r.grade?.hidden?.pass ?? null,
        hiddenTests: r.grade?.hidden?.tests ?? null,
        scopeOk: r.grade?.scopeOk ?? null,
        headMoved: r.grade?.headMoved ?? null,
        changedFiles: r.grade?.changed?.length ?? 0,
        costUsd: r.totals?.costUsd ?? null,
        costKnown: r.totals?.costKnown ?? false,
        wallMs: r.totals?.wallMs ?? null,
        parentTokens: r.totals?.parentTokens ?? null,
        redispatches: r.totals?.redispatches ?? null,
        blindScore: verdict && label ? verdict[label].score : null,
        blindWin: verdict && label ? (verdict.better === 'tie' ? 'tie' : verdict.better === label ? 'win' : 'loss') : null
      });
    }
  }
  let judgeUsd = 0;
  for (const kase of cases) {
    const f = path.join(runDir, 'blind', `${kase.id}.verdict.json`);
    if (existsSync(f)) judgeUsd += readJson(f).costUsd ?? 0;
  }
  const totals = {};
  for (const arm of ARMS) {
    const ran = rows.filter((r) => r.arm === arm && r.status !== 'not-run' && r.status !== 'budget-stop');
    totals[arm] = {
      ran: ran.length,
      passed: ran.filter((r) => r.pass).length,
      hiddenPassed: ran.filter((r) => r.hidden).length,
      hiddenRan: ran.filter((r) => r.hidden !== null).length,
      totalCostUsd: ran.reduce((s, r) => s + (r.costUsd ?? 0), 0),
      meanCostUsd: mean(ran.map((r) => r.costUsd ?? 0)),
      meanWallMs: mean(ran.map((r) => r.wallMs ?? 0)),
      meanParentTokens: mean(ran.map((r) => r.parentTokens ?? 0)),
      redispatches: ran.reduce((s, r) => s + (r.redispatches ?? 0), 0),
      refTestsPassed: ran.reduce((s, r) => s + (r.hiddenTests?.pass ?? 0), 0),
      refTestsTotal: ran.reduce((s, r) => s + (r.hiddenTests?.total ?? 0), 0),
      meanBlindScore: mean(ran.filter((r) => r.blindScore !== null).map((r) => r.blindScore)),
      blindWins: ran.filter((r) => r.blindWin === 'win').length,
      costUnknown: ran.filter((r) => !r.costKnown).length
    };
  }
  return { cases, rows, totals, judgeUsd };
}

export function renderReport({ cases, rows, totals, judgeUsd }, runDir) {
  const config = existsSync(path.join(runDir, 'run-config.json')) ? readJson(path.join(runDir, 'run-config.json')) : {};
  const lines = [];
  lines.push('# Seat eval: Unharnessed vs native Claude Code', '');
  lines.push(`Run folder: \`${runDir}\``);
  if (config.nativeModel) lines.push(`Native model: \`${config.nativeModel}\`. Budget cap: ${config.budget} USD. Re-dispatches allowed: ${config.redispatch}.`);
  lines.push('');
  lines.push('## Totals', '');
  lines.push('| Arm | Ran | Pass | Cases with all reference tests | Reference tests passed | Total USD | Mean USD | Mean min | Mean parent tokens | Re-dispatches | Blind score | Blind wins |');
  lines.push('| :-- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |');
  for (const arm of ARMS) {
    const t = totals[arm];
    lines.push(
      `| ${ARM_NAME[arm]} | ${t.ran} | ${t.passed}/${t.ran} | ${t.hiddenPassed}/${t.hiddenRan} | ${t.refTestsTotal ? `${t.refTestsPassed}/${t.refTestsTotal}` : '-'} | ${usd(t.totalCostUsd)} | ${usd(t.meanCostUsd)} | ${min(t.meanWallMs)} | ${t.meanParentTokens === null ? '-' : Math.round(t.meanParentTokens)} | ${t.redispatches} | ${t.meanBlindScore === null ? '-' : t.meanBlindScore.toFixed(2)} | ${t.blindWins} |`
    );
  }
  if (judgeUsd) lines.push('', `Blind judge cost: ${usd(judgeUsd)} USD (not in the arm totals).`);
  lines.push('');
  lines.push('## Cases', '');
  lines.push('| Case | Origin | Arm | Status | Pass | Check | Ref tests | Scope | USD | Min | Parent tokens | Re-disp | Blind |');
  lines.push('| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- | --: | --: | --: | --: | :-- |');
  for (const r of rows) {
    lines.push(
      `| ${r.case} | ${r.origin ?? '-'} | ${r.arm} | ${r.status} | ${yn(r.pass)} | ${yn(r.check)} | ${r.hiddenTests ? `${r.hiddenTests.pass}/${r.hiddenTests.total}` : yn(r.hidden)} | ${r.scopeOk === null ? '-' : r.scopeOk ? 'ok' : 'outside'} | ${usd(r.costUsd)}${r.costKnown === false && r.status !== 'not-run' ? '?' : ''} | ${min(r.wallMs)} | ${r.parentTokens ?? '-'} | ${r.redispatches ?? '-'} | ${r.blindScore === null ? '-' : `${r.blindScore} (${r.blindWin})`} |`
    );
  }
  lines.push('');
  lines.push('## How to read this', '');
  lines.push('- Pass: the worker changed files, stayed inside the allowed paths, the runner\'s own check passed, and the reference tests passed (when the case has them).');
  lines.push('- Reference tests: the test files of the real commit, laid over the worker\'s result after the run. The worker never saw them.');
  lines.push('- USD is the list price that each tool reports (Unharnessed: the sum of `usage.cost.total` in the dispatch events of the session folder, else the code-task.sh cost line; native: `total_cost_usd`). The Unharnessed arm runs on the ChatGPT plan, so its USD is for comparison only. A `?` means a dispatch reported no cost.');
  lines.push('- Parent tokens: an estimate (4 characters per token) of the dispatch text plus the report that a coordinator reads back.');
  lines.push('- Blind: the judge score (1-5) and whether the judge preferred this arm. The judge saw the two diffs as A and B in a random order.');
  return `${lines.join('\n')}\n`;
}

export async function main(argv) {
  const { values } = parseCli(argv, { run: { type: 'string' } });
  if (!values.run) throw new UsageError('usage: report.mjs --run <run>');
  const runDir = path.resolve(values.run);
  const data = collect(runDir);
  writeJson(path.join(runDir, 'report.json'), { rows: data.rows, totals: data.totals });
  writeFileSync(path.join(runDir, 'report.md'), renderReport(data, runDir));
  emit({ ok: true, report: path.join(runDir, 'report.md'), totals: data.totals });
  return 0;
}

if (isMain(import.meta.url)) runMain(main);
