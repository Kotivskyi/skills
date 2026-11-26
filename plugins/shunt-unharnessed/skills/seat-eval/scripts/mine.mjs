#!/usr/bin/env node
// Mines Claude Code session transcripts for bounded coding tasks that really happened:
// the prompt, the commits that the session made, the repo and base commit, and the
// last test command that passed before the commit. Writes <run>/candidates.jsonl.
//
// Usage:
//   node mine.mjs --out <run> [--since 2026-08-01] [--project <path>]... [--store <dir>]...
//                 [--repo <path>]... [--max-files 12] [--max-lines 800] [--home <dir>]
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  InputError, UsageError, emit, expandHome, isMain, parseCli, redact, resolveRepo, runMain, truncate, tryGit, writeJson
} from './lib.mjs';

const COMMIT_LINE = /^\[([^\]\s]+)(?: \(root-commit\))? ([0-9a-f]{7,40})\] (.*)$/m;
const TEST_CMD =
  /\b(pytest|py\.test|go test|cargo test|(?:npm|pnpm|yarn|bun)(?: run)? (?:test|vitest|jest)\b|pnpm (?:-r |--filter \S+ |-F \S+ )*(?:run )?test\b|node --test|vitest|jest|mocha|rspec|phpunit|swift test|dotnet test|mvn (?:-\S+ )*test|gradlew? (?:\S+ )*test|make (?:\S+ )*test|tox\b|nox\b|deno test|uv run (?:python -m )?pytest|bats\b)/;
const TEST_FILE = /(^|\/)(tests?|__tests__|spec|specs)\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(go|py|rb|exs?)$|(^|\/)test_[^/]+\.py$|_spec\.rb$|Tests?\.(swift|kt|java|cs)$/;
const MAX_LINE = 2 * 1024 * 1024;

const SPEC = {
  out: { type: 'string' },
  since: { type: 'string' },
  until: { type: 'string' },
  project: { type: 'string', multiple: true },
  store: { type: 'string', multiple: true },
  repo: { type: 'string', multiple: true },
  'max-files': { type: 'number', default: 12 },
  'max-lines': { type: 'number', default: 800 },
  home: { type: 'string' },
  'no-verify': { type: 'boolean' }
};

export function encodeProjectPath(p) {
  return p.replace(/[^A-Za-z0-9]/g, '-');
}

// `cd <dir> && git commit ...` and `git -C <dir> commit ...` run in another folder.
export function commandCwd(command, cwd) {
  const cd = command.match(/^\s*cd\s+("([^"]+)"|'([^']+)'|(\S+))\s*(&&|;)/);
  if (cd) {
    const dir = expandHome(cd[2] ?? cd[3] ?? cd[4]);
    return path.isAbsolute(dir) ? dir : path.resolve(cwd ?? '/', dir);
  }
  const dashC = command.match(/\bgit\s+-C\s+("([^"]+)"|'([^']+)'|(\S+))/);
  if (dashC) {
    const dir = expandHome(dashC[2] ?? dashC[3] ?? dashC[4]);
    return path.isAbsolute(dir) ? dir : path.resolve(cwd ?? '/', dir);
  }
  return cwd;
}

// Splits a shell command into simple steps. Heredoc bodies are dropped, so text inside
// a commit message or a PR body never counts as a test run.
export function shellSteps(command) {
  const noHeredoc = command.replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(\n|$)/g, '\n');
  return noHeredoc
    .split(/\s*(?:&&|\|\||;|\n)\s*/)
    .map((step) => step.trim())
    .filter(Boolean);
}

const TEST_STEP = new RegExp(`^(?:[A-Z_][A-Z0-9_]*=\\S+\\s+)*${TEST_CMD.source.replace(/^\\b/, '')}`);

export function testStep(command) {
  const steps = shellSteps(command);
  let cd = null;
  let found = null;
  for (const step of steps) {
    const head = step.split(/\s*\|\s*/)[0];
    if (/^cd\s/.test(head)) cd = head;
    else if (TEST_STEP.test(head)) found = { cd, step: head };
  }
  return found;
}

export function isTestCommand(command) {
  return testStep(command) !== null;
}

export function isTestFile(file) {
  return TEST_FILE.test(file);
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((b) => (typeof b === 'string' ? b : b?.type === 'text' ? b.text : ''))
    .filter(Boolean)
    .join('\n');
}

// Only text that a human (or, in a sidechain, the parent agent) typed.
function promptText(record) {
  if (record.isMeta || record.isCompactSummary || record.isVisibleInTranscriptOnly) return null;
  const kind = record.origin?.kind;
  if (kind && kind !== 'human') return null;
  const content = record.message?.content;
  if (Array.isArray(content) && content.some((b) => b?.type === 'tool_result')) return null;
  let text = textOf(content);
  if (!text) return null;
  if (/^\s*<(local-command|bash-|task-notification)/.test(text)) return null;
  const args = text.match(/<command-args>([\s\S]*?)<\/command-args>/);
  if (/<command-name>/.test(text)) text = args ? args[1] : '';
  text = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
  if (!text || /^\[Request interrupted/.test(text)) return null;
  return text;
}

// Parses one transcript file into prompts, test runs and commits, in order.
export function scanTranscript(file) {
  const raw = readFileSync(file, 'utf8');
  const events = [];
  const uses = new Map();
  let sessionId = null;
  const sidechain = /\/(subagents\/)?agent-[^/]+\.jsonl$/.test(file);
  const lines = raw.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || line.length > MAX_LINE) continue;
    if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    sessionId = record.sessionId ?? sessionId;
    // Old transcripts keep sidechain records in the main file. They belong to a subagent.
    if (record.isSidechain && !sidechain) continue;
    const ts = record.timestamp ?? null;
    const content = record.message?.content;
    if (record.type === 'assistant' && Array.isArray(content)) {
      for (const block of content) {
        if (block?.type === 'tool_use' && block.name === 'Bash' && typeof block.input?.command === 'string') {
          uses.set(block.id, { command: block.input.command, cwd: record.cwd ?? null, ts, line: i + 1 });
        }
      }
      continue;
    }
    if (record.type !== 'user') continue;
    if (Array.isArray(content) && content.some((b) => b?.type === 'tool_result')) {
      for (const block of content) {
        if (block?.type !== 'tool_result') continue;
        const use = uses.get(block.tool_use_id);
        if (!use) continue;
        const ok = block.is_error !== true;
        const out = textOf(block.content);
        const where = commandCwd(use.command, use.cwd);
        if (/\bgit\b[^\n]*\bcommit\b/.test(use.command) && ok) {
          const m = out.match(COMMIT_LINE);
          if (m) events.push({ kind: 'commit', branch: m[1], sha: m[2], subject: m[3], cwd: where, ts: use.ts, line: use.line });
        }
        if (isTestCommand(use.command)) {
          events.push({ kind: 'test', command: use.command.trim(), cwd: where, ok, ts: use.ts, line: use.line });
        }
      }
      continue;
    }
    const text = promptText(record);
    if (text) events.push({ kind: 'prompt', text, ts, line: i + 1, cwd: record.cwd ?? null });
  }
  return { file, sessionId, sidechain, events };
}

// Groups commits into tasks. A sidechain is one task: its brief and all its commits.
// In a main transcript, each prompt opens a task that holds the commits up to the next prompt.
export function groupTasks(scan) {
  const tasks = [];
  const { events, sidechain } = scan;
  if (sidechain) {
    const brief = events.find((e) => e.kind === 'prompt');
    const commits = events.filter((e) => e.kind === 'commit');
    if (brief && commits.length) {
      const last = commits[commits.length - 1];
      const tests = events.filter((e) => e.kind === 'test' && e.line <= last.line);
      tasks.push({ prompts: [brief], commits, tests, brief: true });
    }
    return tasks;
  }
  let current = null;
  for (const event of events) {
    if (event.kind === 'prompt') {
      if (current?.commits.length) tasks.push(current);
      // A short follow-up ("yes", "go") keeps the earlier prompts as context.
      const keep = current && !current.commits.length ? current.prompts.slice(-2) : [];
      current = { prompts: [...keep, event], commits: [], tests: [], brief: false };
      continue;
    }
    if (!current) continue;
    if (event.kind === 'commit') current.commits.push(event);
    if (event.kind === 'test') current.tests.push(event);
  }
  if (current?.commits.length) tasks.push(current);
  return tasks;
}

function listTranscripts(stores) {
  const files = [];
  for (const store of stores) {
    let entries;
    try {
      entries = readdirSync(store, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(store, entry.name);
      if (entry.isFile() && entry.name.endsWith('.jsonl')) files.push(full);
      if (entry.isDirectory()) {
        const sub = path.join(full, 'subagents');
        if (existsSync(sub)) {
          for (const name of readdirSync(sub)) if (name.endsWith('.jsonl')) files.push(path.join(sub, name));
        }
      }
    }
  }
  return files;
}

function chooseStores({ home, projects, stores }) {
  const root = path.join(home, '.claude', 'projects');
  if (stores.length) return stores.map((s) => expandHome(s, home));
  if (!existsSync(root)) throw new InputError(`no Claude Code session folder at ${root}`);
  const all = readdirSync(root).map((name) => path.join(root, name));
  if (!projects.length) return all;
  const prefixes = projects.map((p) => encodeProjectPath(path.resolve(expandHome(p, home))));
  // A prefix match also takes the worktree folders, such as <project>--claude-worktrees-<name>.
  return all.filter((dir) => prefixes.some((prefix) => path.basename(dir).startsWith(prefix)));
}

// Checks a task against git: the commits exist, they form one line, and the diff is bounded.
export function verifyTask(task, { maxFiles, maxLines }) {
  const first = task.commits[0];
  const last = task.commits[task.commits.length - 1];
  const repo = resolveRepo(last.cwd ?? first.cwd ?? task.prompts[0]?.cwd ?? '/nonexistent');
  if (!repo) return { status: 'skipped', reason: 'repo-not-on-this-machine' };
  const ref = tryGit(repo, ['rev-parse', '--verify', '--quiet', `${last.sha}^{commit}`]);
  const firstFull = tryGit(repo, ['rev-parse', '--verify', '--quiet', `${first.sha}^{commit}`]);
  if (!ref || !firstFull) return { status: 'skipped', reason: 'commit-not-reachable', repo };
  const parents = tryGit(repo, ['rev-list', '--parents', '-n', '1', firstFull])?.split(' ') ?? [];
  if (parents.length !== 2) return { status: 'skipped', reason: parents.length > 2 ? 'merge-commit' : 'root-commit', repo };
  const base = parents[1];
  const count = Number(tryGit(repo, ['rev-list', '--count', `${base}..${ref}`]) ?? 0);
  if (count !== task.commits.length) return { status: 'skipped', reason: 'commits-not-linear', repo };
  const numstat = tryGit(repo, ['diff', '--numstat', base, ref]) ?? '';
  const files = numstat
    .split('\n')
    .filter(Boolean)
    .map((row) => {
      const [add, del, ...rest] = row.split('\t');
      return { path: rest.join('\t'), added: Number(add) || 0, deleted: Number(del) || 0, binary: add === '-' };
    });
  const lines = files.reduce((sum, f) => sum + f.added + f.deleted, 0);
  const testFiles = files.filter((f) => isTestFile(f.path)).map((f) => f.path);
  const codeFiles = files.filter((f) => !isTestFile(f.path) && !/\.(md|txt|rst|adoc)$/i.test(f.path)).map((f) => f.path);
  const message = tryGit(repo, ['log', '--format=%B%n---', `${base}..${ref}`]) ?? '';
  const info = { repo, base, ref, files: files.map((f) => f.path), lines, testFiles, codeFiles, message: truncate(redact(message), 3000) };
  if (!files.length) return { status: 'skipped', reason: 'empty-diff', ...info };
  if (files.some((f) => f.binary)) return { status: 'skipped', reason: 'binary-change', ...info };
  if (!codeFiles.length) return { status: 'skipped', reason: 'no-code-change', ...info };
  if (files.length > maxFiles) return { status: 'skipped', reason: 'too-many-files', ...info };
  if (lines > maxLines) return { status: 'skipped', reason: 'too-many-lines', ...info };
  return { status: 'candidate', ...info };
}

// Output filters hide the exit code of the test run, so a check drops them.
const FILTER_TAIL = /\s*(2>&1\s*)?\|\s*(tail|head|grep|sed|less|cat|tee|awk|cut|sort|uniq|wc)\b[\s\S]*$/;
const LEADING_STEP = /^\s*(cd\s+("[^"]*"|'[^']*'|\S+)|[A-Z_][A-Z0-9_]*=("[^"]*"|'[^']*'|\S+)|export\s+[A-Z_][A-Z0-9_]*=\S+)\s*(&&|;)\s*/;
const WORKTREE_ROOT = /(\/[^\s"'$]*?\/(?:\.claude\/worktrees|\.worktrees?|worktrees)\/[^\/\s"']+)/g;

// Turns a test command from a transcript into a check that runs from the root of a fresh
// worktree. Returns { command, needsReview } — needsReview when absolute paths or variables stay.
export function normalizeCheck(raw, { repo, testCwd } = {}) {
  const found = testStep(raw);
  let command = found ? [found.cd, found.step].filter(Boolean).join(' && ') : raw.trim();
  let cwd = testCwd ?? null;
  for (let guard = 0; guard < 8; guard += 1) {
    const m = command.match(LEADING_STEP);
    if (!m) break;
    if (m[1].startsWith('cd')) {
      const target = m[2].replace(/^["']|["']$/g, '');
      if (!target.includes('$')) cwd = path.isAbsolute(target) ? target : path.resolve(cwd ?? repo ?? '/', target);
    }
    command = command.slice(m[0].length);
  }
  command = command
    .replace(FILTER_TAIL, '')
    .replace(/\s*;\s*echo\b[\s\S]*$/, '')
    .replace(/\s+\d?>&\d/g, '')
    .replace(/\s+(?:\d?>>?|&>)\s*("[^"]*"|'[^']*'|\S+)/g, '')
    .trim();
  // Old worktree roots and the main checkout become paths relative to the new worktree.
  const roots = new Set();
  for (const m of `${raw} ${cwd ?? ''}`.matchAll(WORKTREE_ROOT)) roots.add(m[1]);
  if (repo) roots.add(repo);
  let rel = '.';
  if (cwd) {
    for (const root of [...roots].sort((a, b) => b.length - a.length)) {
      if (cwd === root || cwd.startsWith(`${root}/`)) {
        rel = path.relative(root, cwd) || '.';
        break;
      }
    }
  }
  for (const root of [...roots].sort((a, b) => b.length - a.length)) {
    command = command.split(`${root}/`).join('').split(root).join('.');
  }
  if (rel !== '.') command = `cd ${JSON.stringify(rel)} && ${command}`;
  const needsReview = /(^|[\s"'=])\/(Users|home|private|tmp|var)\//.test(command) || /\$[A-Za-z_{]/.test(command);
  return { command, needsReview };
}

// Picks the check: the last test command that passed in the task.
export function pickCheck(task, repo) {
  const passed = task.tests.filter((t) => t.ok);
  const last = passed[passed.length - 1];
  if (!last) return null;
  const { command, needsReview } = normalizeCheck(last.command, { repo, testCwd: last.cwd });
  return { command, needsReview, original: truncate(redact(last.command), 600), failedBeforeIt: task.tests.filter((t) => !t.ok && t.line < last.line).length };
}

export function scoreCandidate(c) {
  let score = 0;
  if (c.check) score += c.check.needsReview ? 1 : 3;
  if (c.brief) score += 2;
  if (c.testFiles?.length) score += 2;
  if (c.lines <= 200) score += 1;
  if (c.files?.length > 5) score -= 1;
  return score;
}

export async function main(argv) {
  const { values } = parseCli(argv, SPEC);
  if (!values.out) throw new UsageError('usage: mine.mjs --out <run> [--since <date>] [--project <path>] [--store <dir>] [--repo <path>]');
  const home = values.home ?? os.homedir();
  const since = values.since ? Date.parse(values.since) : Date.now() - 90 * 86400000;
  const until = values.until ? Date.parse(values.until) : Infinity;
  if (!Number.isFinite(since)) throw new UsageError(`bad --since ${values.since}`);
  const stores = chooseStores({ home, projects: values.project, stores: values.store });
  const repos = values.repo.map((r) => realpathSync(path.resolve(expandHome(r, home))));
  const files = listTranscripts(stores).filter((f) => {
    try {
      return statSync(f).mtimeMs >= since;
    } catch {
      return false;
    }
  });

  const out = path.resolve(values.out);
  mkdirSync(out, { recursive: true });
  const rows = [];
  const reasons = {};
  const seen = new Set();
  let tasksFound = 0;
  for (const file of files) {
    let scan;
    try {
      scan = scanTranscript(file);
    } catch {
      continue;
    }
    for (const task of groupTasks(scan)) {
      const last = task.commits[task.commits.length - 1];
      const ts = Date.parse(last.ts ?? '');
      if (Number.isFinite(ts) && (ts < since || ts > until)) continue;
      tasksFound += 1;
      const key = task.commits.map((c) => c.sha).join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      const verdict = values['no-verify'] ? { status: 'unverified' } : verifyTask(task, { maxFiles: values['max-files'], maxLines: values['max-lines'] });
      if (verdict.repo && repos.length) {
        let real = verdict.repo;
        try {
          real = realpathSync(verdict.repo);
        } catch {}
        if (!repos.includes(real)) continue;
      }
      const check = verdict.repo ? pickCheck(task, verdict.repo) : null;
      const row = {
        id: `${(verdict.ref ?? last.sha).slice(0, 10)}`,
        status: verdict.status === 'candidate' && !check ? 'skipped' : verdict.status,
        reason: verdict.reason ?? (verdict.status === 'candidate' && !check ? 'no-passing-check' : null),
        source: { file, line: task.prompts[0]?.line ?? null, sessionId: scan.sessionId, sidechain: scan.sidechain },
        brief: task.brief,
        prompts: task.prompts.map((p) => truncate(redact(p.text), 4000)),
        commits: task.commits.map((c) => ({ sha: c.sha, branch: c.branch, subject: truncate(redact(c.subject), 200), ts: c.ts })),
        repo: verdict.repo ?? null,
        base: verdict.base ?? null,
        ref: verdict.ref ?? null,
        files: verdict.files ?? [],
        codeFiles: verdict.codeFiles ?? [],
        testFiles: verdict.testFiles ?? [],
        lines: verdict.lines ?? null,
        message: verdict.message ?? null,
        check,
        endedAt: last.ts
      };
      row.score = scoreCandidate(row);
      reasons[row.reason ?? row.status] = (reasons[row.reason ?? row.status] ?? 0) + 1;
      rows.push(row);
    }
  }
  rows.sort(
    (a, b) =>
      (b.status === 'candidate') - (a.status === 'candidate') || b.score - a.score || String(b.endedAt).localeCompare(String(a.endedAt))
  );
  writeFileSync(path.join(out, 'candidates.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
  writeJson(path.join(out, 'mine-summary.json'), { stores: stores.length, transcripts: files.length, tasksFound, rows: rows.length, byStatus: reasons });
  const candidates = rows.filter((r) => r.status === 'candidate').length;
  emit({ ok: true, transcripts: files.length, tasks: tasksFound, candidates, skipped: rows.length - candidates, reasons, out: path.join(out, 'candidates.jsonl') });
  return 0;
}

if (isMain(import.meta.url)) runMain(main);
