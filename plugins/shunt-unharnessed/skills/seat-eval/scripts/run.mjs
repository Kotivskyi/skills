#!/usr/bin/env node
// Runs each case with two arms and grades each result. See references/arms.md.
//
//   node run.mjs --run <run> [--case <id>]... [--arms uh,native] [--budget 20] [--redispatch 1]
//                [--uh-script <code-task.sh>] [--native-model claude-opus-5-5] [--est-usd 4]
//                [--arm-timeout-min 40] [--force] [--keep]
//
// Each arm works in its own fresh clone of the case repo at the base commit. The runner runs
// the check itself after the arm stops, so a result never depends on what the arm reports.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  InputError, SKILL_DIR, UsageError, emit, estTokens, expandHome, git, isMain, parseCli, readJson, run, runMain, sh, tail, tryGit, writeJson
} from './lib.mjs';
import { freshClone, loadCases } from './cases.mjs';

const SPEC = {
  run: { type: 'string' },
  case: { type: 'string', multiple: true },
  arms: { type: 'string', default: 'uh,native' },
  budget: { type: 'number', default: 20 },
  redispatch: { type: 'number', default: 1 },
  'uh-script': { type: 'string' },
  'native-model': { type: 'string', default: 'claude-opus-5-5' },
  'est-usd': { type: 'number', default: 4 },
  'max-dispatch-usd': { type: 'number', default: 10 },
  'arm-timeout-min': { type: 'number', default: 40 },
  'allow-draft': { type: 'boolean' },
  force: { type: 'boolean' },
  regrade: { type: 'boolean' },
  keep: { type: 'boolean' }
};

export function findCodeTask(explicit) {
  const candidates = [
    explicit,
    process.env.SEAT_EVAL_CODE_TASK,
    process.env.CLAUDE_PLUGIN_ROOT && path.join(process.env.CLAUDE_PLUGIN_ROOT, 'scripts', 'code-task.sh'),
    path.resolve(SKILL_DIR, '..', '..', 'scripts', 'code-task.sh')
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) ?? null;
}

const claudeBin = () => process.env.SEAT_EVAL_CLAUDE_BIN || 'claude';

// ---- what the coordinator would read back ----

// code-task.sh: stderr ends with a cost line in list-price USD.
export function parseUhCost(stderr) {
  const lines = String(stderr).trim().split('\n').reverse();
  for (const line of lines) {
    if (!/cost|usd|\$/i.test(line)) continue;
    const m = line.match(/\$\s*([0-9]+(?:\.[0-9]+)?)/) ?? line.match(/([0-9]+(?:\.[0-9]+)?)\s*USD/i);
    if (m) return Number(m[1]);
  }
  return null;
}

export function parseUhSession(stdout) {
  const m = String(stdout).match(/^\s*session(?:[ _-]?(?:folder|dir(?:ectory)?))?\s*[:=]\s*(\S+)/im);
  return m ? expandHome(m[1].replace(/[`'",]+$/g, '').replace(/^[`'"]+/, '')) : null;
}

// The cost line rounds to cents. The events file of the dispatch has the exact list-price cost:
// <session>/dispatch-<n>.events.jsonl, `agent_end` records, assistant `usage.cost.total`.
export function uhEventsUsage(session) {
  if (!session || !existsSync(session)) return null;
  const files = readdirSync(session)
    .map((name) => ({ name, n: Number(name.match(/^dispatch-(\d+)\.events\.jsonl$/)?.[1]) }))
    .filter((f) => Number.isFinite(f.n))
    .sort((a, b) => b.n - a.n);
  if (!files.length) return null;
  const usage = { dispatch: files[0].n, turns: 0, usd: 0, input: 0, output: 0, cacheRead: 0 };
  for (const line of readFileSync(path.join(session, files[0].name), 'utf8').split('\n')) {
    if (!line.includes('agent_end')) continue;
    try {
      const event = JSON.parse(line);
      if (event.type !== 'agent_end') continue;
      for (const m of event.messages ?? []) {
        if (m?.role !== 'assistant' || !m.usage) continue;
        usage.turns += 1;
        usage.usd += m.usage.cost?.total ?? 0;
        usage.input += m.usage.input ?? 0;
        usage.output += m.usage.output ?? 0;
        usage.cacheRead += m.usage.cacheRead ?? 0;
      }
    } catch {}
  }
  return usage;
}

export function nativePrompt(kase) {
  return [
    'You are an implementer. Work in the current folder, which is a git repository.',
    '',
    'Task:',
    kase.task.trim(),
    '',
    'Rules:',
    `- Change only files under these paths: ${kase.allow.join(', ')}.`,
    '- Do not commit, and do not move HEAD.',
    kase.check ? `- When you are done, run this check and make it pass: ${kase.check}` : null,
    '- End with a short report: the files that you changed and the check result.'
  ]
    .filter((l) => l !== null)
    .join('\n');
}

export function followUpText(checkOutput) {
  return `The check failed after your change. Fix the cause, then run the check again.\n\nLast lines of the check output:\n${tail(checkOutput, 40)}`;
}

// ---- grading ----

// Test counts from the output of common runners (node --test spec and TAP, pytest, vitest, jest).
export function testCounts(output) {
  const text = String(output ?? '');
  const num = (re) => {
    const all = [...text.matchAll(re)];
    return all.length ? Number(all[all.length - 1][1]) : null;
  };
  let pass = num(/^[ℹ#] pass (\d+)/gm);
  let fail = num(/^[ℹ#] fail (\d+)/gm);
  if (pass === null) {
    const py = text.match(/=+ (?:(\d+) failed)?(?:, )?(?:(\d+) passed)?/);
    const vt = text.match(/Tests\s+(?:(\d+) failed \| )?(\d+) passed/);
    if (vt) [fail, pass] = [Number(vt[1] ?? 0), Number(vt[2])];
    else if (py && (py[1] || py[2])) [fail, pass] = [Number(py[1] ?? 0), Number(py[2] ?? 0)];
  }
  if (pass === null && fail === null) return null;
  const failed = [
    ...new Set(
      [...text.matchAll(/^\s*(?:✖|not ok \d+ -) (.+?)(?: \([\d.]+m?s\))?$/gm)]
        .map((m) => m[1].trim())
        .filter((name) => !/^(failing tests:|.*\.test\.[cm]?[jt]s)$/.test(name))
    )
  ].slice(0, 20);
  return { total: (pass ?? 0) + (fail ?? 0), pass: pass ?? 0, fail: fail ?? 0, failed };
}

export function inAllow(file, allow) {
  return allow.some((p) => (p.endsWith('/') ? file.startsWith(p) : file === p || file.startsWith(`${p}/`)));
}

export async function grade(kase, dir, outDir, arm, base = kase.base) {
  const timeoutMs = (kase.timeoutMin ?? 20) * 60000;
  const head = git(dir, ['rev-parse', 'HEAD']);
  git(dir, ['add', '-A']);
  const changed = git(dir, ['diff', '--cached', '--name-only', base]).split('\n').filter(Boolean);
  const diff = git(dir, ['diff', '--cached', base]);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, `${arm}.diff`), diff ? `${diff}\n` : '');
  const outside = changed.filter((f) => !inAllow(f, kase.allow));
  const check = kase.check ? await sh(kase.check, dir, timeoutMs) : null;
  let hidden = null;
  if (kase.hidden?.files?.length) {
    const present = kase.hidden.files.filter((f) => tryGit(dir, ['cat-file', '-e', `${kase.ref}:${f}`]) !== null);
    if (present.length) git(dir, ['checkout', '-q', kase.ref, '--', ...present]);
    const h = await sh(kase.hidden.command ?? kase.check, dir, timeoutMs);
    hidden = { pass: h.code === 0, ms: h.ms, files: present.length, tests: testCounts(h.stdout + h.stderr), log: tail(h.stdout + h.stderr, 30) };
  }
  const checkPass = check ? check.code === 0 : null;
  return {
    changed,
    diffLines: diff ? diff.split('\n').length : 0,
    headMoved: head !== base,
    outside,
    scopeOk: outside.length === 0,
    check: check && { pass: checkPass, ms: check.ms, tests: testCounts(check.stdout + check.stderr), log: tail(check.stdout + check.stderr, 30) },
    hidden,
    pass: changed.length > 0 && outside.length === 0 && checkPass !== false && (hidden ? hidden.pass : true)
  };
}

// ---- arms ----

async function dispatchUh(ctx, kase, dir, { followUp, sessionDir }) {
  const args = [ctx.uhScript];
  if (followUp) args.push('--continue', sessionDir);
  args.push('--task', followUp ?? kase.task, '--allow', ...kase.allow);
  if (kase.check) args.push('--check', kase.check);
  const r = await run('bash', args, { cwd: dir, timeoutMs: ctx.armTimeoutMs });
  const session = parseUhSession(r.stdout) ?? sessionDir ?? null;
  const usage = uhEventsUsage(session);
  const line = parseUhCost(r.stderr);
  const cost = usage && usage.turns ? usage.usd : line;
  return {
    exit: r.code,
    ms: r.ms,
    timedOut: r.timedOut,
    costUsd: cost,
    costSource: usage && usage.turns ? 'session-events' : line !== null ? 'stderr-cost-line' : null,
    costLineUsd: line,
    usage,
    session,
    promptTokens: estTokens(followUp ?? kase.task),
    reportTokens: estTokens(r.stdout),
    report: tail(r.stdout, 60),
    stderrTail: tail(r.stderr, 20)
  };
}

async function dispatchNative(ctx, kase, dir, { followUp, sessionId, maxUsd }) {
  const prompt = followUp ?? nativePrompt(kase);
  const args = ['-p', prompt, '--model', ctx.nativeModel, '--output-format', 'json', '--setting-sources', 'project',
    '--strict-mcp-config', '--permission-mode', 'acceptEdits', '--allowedTools', 'Bash Read Edit MultiEdit Write Glob Grep',
    '--max-budget-usd', String(Math.max(0.5, maxUsd).toFixed(2))];
  if (sessionId) args.push('--resume', sessionId);
  const r = await run(claudeBin(), args, { cwd: dir, timeoutMs: ctx.armTimeoutMs });
  let json = null;
  try {
    json = JSON.parse(r.stdout.trim().split('\n').pop());
  } catch {}
  return {
    exit: r.code,
    ms: r.ms,
    timedOut: r.timedOut,
    costUsd: typeof json?.total_cost_usd === 'number' ? json.total_cost_usd : null,
    costSource: json ? 'claude-json-total_cost_usd' : null,
    session: json?.session_id ?? sessionId ?? null,
    turns: json?.num_turns ?? null,
    isError: json?.is_error ?? null,
    stopReason: json?.subtype ?? json?.terminal_reason ?? null,
    promptTokens: estTokens(prompt),
    reportTokens: estTokens(json?.result ?? r.stdout),
    report: tail(json?.result ?? r.stdout, 60),
    stderrTail: tail(r.stderr, 20)
  };
}

function spentSoFar(runDir) {
  const dir = path.join(runDir, 'results');
  let total = 0;
  const perArm = {};
  if (!existsSync(dir)) return { total, perArm };
  for (const caseId of readdirSync(dir)) {
    const caseDir = path.join(dir, caseId);
    for (const name of readdirSync(caseDir)) {
      if (!name.endsWith('.json')) continue;
      const r = readJson(path.join(caseDir, name));
      for (const d of r.dispatches ?? []) {
        total += d.costUsd ?? 0;
        (perArm[r.arm] ??= []).push(d.costUsd ?? 0);
      }
    }
  }
  return { total, perArm };
}

// Grades a finished arm again from its saved diff, without a new dispatch. Use it after a
// change to the case's reference tests or to the grader.
async function regradeArm(ctx, kase, arm, outDir, outFile) {
  const result = readJson(outFile);
  const dir = path.join(ctx.runDir, 'work', kase.id, `${arm}-regrade`);
  const { dir: clone, base } = freshClone(kase, dir, kase.base);
  if (kase.setup) await sh(kase.setup, clone, (kase.timeoutMin ?? 20) * 60000);
  // The git helper trims output, so an older diff file can miss its last newline.
  const text = readFileSync(path.join(outDir, `${arm}.diff`), 'utf8').replace(/\n*$/, '\n');
  if (text.trim()) {
    const patch = path.join(dir, '..', `${arm}-regrade.patch`);
    writeFileSync(patch, text);
    git(clone, ['apply', '--index', '--whitespace=nowarn', patch]);
    rmSync(patch, { force: true });
  }
  result.previousGrade = result.grade;
  result.grade = await grade(kase, clone, path.join(outDir, 'regrade'), arm, base);
  result.regradedAt = new Date().toISOString();
  writeJson(outFile, result);
  rmSync(dir, { recursive: true, force: true });
  return result;
}

async function runArm(ctx, kase, arm) {
  const outDir = path.join(ctx.runDir, 'results', kase.id);
  const outFile = path.join(outDir, `${arm}.json`);
  if (existsSync(outFile) && ctx.regrade) return regradeArm(ctx, kase, arm, outDir, outFile);
  if (existsSync(outFile) && !ctx.force) return { ...readJson(outFile), reused: true };
  const dir = path.join(ctx.runDir, 'work', kase.id, arm);
  const result = { case: kase.id, arm, startedAt: new Date().toISOString(), dispatches: [] };
  mkdirSync(outDir, { recursive: true });
  const { dir: clone, base: startBase } = freshClone(kase, dir, kase.base);
  result.startBase = startBase;
  result.hiddenFromWorker = kase.hide ?? [];
  if (kase.setup) {
    const s = await sh(kase.setup, clone, (kase.timeoutMin ?? 20) * 60000);
    result.setup = { code: s.code, ms: s.ms };
    if (s.code !== 0) {
      result.status = 'setup-failed';
      result.setupLog = tail(s.stdout + s.stderr);
      writeJson(outFile, result);
      return result;
    }
  }
  let followUp = null;
  let lastCheck = null;
  for (let i = 0; i <= ctx.redispatch; i += 1) {
    const spent = spentSoFar(ctx.runDir).total + result.dispatches.reduce((s, d) => s + (d.costUsd ?? 0), 0);
    const seen = spentSoFar(ctx.runDir).perArm[arm] ?? [];
    const estimate = Math.max(ctx.estUsd, ...seen);
    if (spent + estimate > ctx.budget) {
      result.status = 'budget-stop';
      result.budget = { spent, estimate, cap: ctx.budget };
      break;
    }
    const last = result.dispatches[result.dispatches.length - 1];
    const d =
      arm === 'uh'
        ? await dispatchUh(ctx, kase, clone, { followUp, sessionDir: last?.session })
        : await dispatchNative(ctx, kase, clone, {
            followUp,
            sessionId: last?.session,
            maxUsd: Math.min(ctx.maxDispatchUsd, ctx.budget - spent)
          });
    d.n = i + 1;
    result.dispatches.push(d);
    // The runner's own check decides whether a follow-up is needed.
    lastCheck = kase.check ? await sh(kase.check, clone, (kase.timeoutMin ?? 20) * 60000) : { code: 0, stdout: '', stderr: '' };
    d.checkAfter = lastCheck.code === 0;
    if (lastCheck.code === 0 || d.timedOut) break;
    if (arm === 'uh' && !d.session) break;
    followUp = followUpText(lastCheck.stdout + lastCheck.stderr);
  }
  result.endedAt = new Date().toISOString();
  result.grade = await grade(kase, clone, outDir, arm, startBase);
  result.status ??= 'done';
  result.totals = {
    costUsd: result.dispatches.reduce((s, d) => s + (d.costUsd ?? 0), 0),
    costKnown: result.dispatches.every((d) => d.costUsd !== null),
    wallMs: result.dispatches.reduce((s, d) => s + d.ms, 0),
    parentTokens: result.dispatches.reduce((s, d) => s + d.promptTokens + d.reportTokens, 0),
    redispatches: Math.max(0, result.dispatches.length - 1)
  };
  writeJson(outFile, result);
  if (!ctx.keep) rmSync(dir, { recursive: true, force: true });
  return result;
}

export async function main(argv) {
  const { values } = parseCli(argv, SPEC);
  if (!values.run) throw new UsageError('usage: run.mjs --run <run> [--case <id>] [--arms uh,native] [--budget 20]');
  const runDir = path.resolve(values.run);
  const arms = values.arms.split(',').map((a) => a.trim());
  for (const arm of arms) if (!['uh', 'native'].includes(arm)) throw new UsageError(`unknown arm ${arm}`);
  const uhScript = arms.includes('uh') ? findCodeTask(values['uh-script']) : null;
  if (arms.includes('uh') && !uhScript) {
    throw new InputError('code-task.sh of shunt-unharnessed not found. Pass --uh-script <path> or set SEAT_EVAL_CODE_TASK.');
  }
  const cases = loadCases(runDir, values.case);
  const drafts = cases.filter((c) => !c.reviewed);
  if (drafts.length && !values['allow-draft']) {
    throw new UsageError(`cases not reviewed: ${drafts.map((c) => c.id).join(', ')}. Review them (SKILL.md step 4) or pass --allow-draft.`);
  }
  const ctx = {
    runDir,
    uhScript,
    nativeModel: values['native-model'],
    budget: values.budget,
    redispatch: values.redispatch,
    estUsd: values['est-usd'],
    maxDispatchUsd: values['max-dispatch-usd'],
    armTimeoutMs: values['arm-timeout-min'] * 60000,
    force: values.force,
    regrade: values.regrade,
    keep: values.keep
  };
  writeJson(path.join(runDir, 'run-config.json'), { ...ctx, arms, cases: cases.map((c) => c.id), at: new Date().toISOString() });
  const summary = [];
  for (const [index, kase] of cases.entries()) {
    // Alternate the arm order, so neither arm always runs on a warm cache.
    const order = index % 2 === 0 ? arms : [...arms].reverse();
    for (const arm of order) {
      const r = await runArm(ctx, kase, arm);
      summary.push({ case: kase.id, arm, status: r.status, pass: r.grade?.pass ?? null, costUsd: r.totals?.costUsd ?? null, reused: !!r.reused });
      process.stderr.write(`${kase.id} ${arm}: ${r.status} pass=${r.grade?.pass ?? '-'} cost=${r.totals?.costUsd?.toFixed?.(2) ?? '-'}\n`);
    }
  }
  emit({ ok: true, spentUsd: Number(spentSoFar(runDir).total.toFixed(4)), budget: values.budget, results: summary });
  return 0;
}

if (isMain(import.meta.url)) runMain(main);
