// Shared helpers for the seat-eval scripts. No dependencies; Node 18 or later.
// The CLI parser and the redaction rules follow skills/engineering/skill-finder/scripts/lib,
// copied here because this plugin installs on its own.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync, appendFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export class UsageError extends Error {}
export class InputError extends Error {}

export const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// spec: { flag: { type: 'string' | 'number' | 'boolean', multiple?: true, default?: value } }
export function parseCli(argv, spec) {
  const values = {};
  for (const [name, option] of Object.entries(spec)) {
    if (option.multiple) values[name] = [];
    else if ('default' in option) values[name] = option.default;
    else values[name] = option.type === 'boolean' ? false : undefined;
  }
  const positionals = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const name = arg.slice(2);
    const option = spec[name];
    if (!option) throw new UsageError(`unknown flag --${name}`);
    if (option.type === 'boolean') {
      values[name] = true;
      continue;
    }
    const raw = argv[i + 1];
    if (raw === undefined) throw new UsageError(`--${name} needs a value`);
    i += 1;
    let value = raw;
    if (option.type === 'number') {
      value = Number(raw);
      if (!Number.isFinite(value)) throw new UsageError(`--${name} needs a number, got ${raw}`);
    }
    if (option.multiple) values[name].push(value);
    else values[name] = value;
  }
  return { values, positionals };
}

export function emit(summary) {
  process.stdout.write(`${JSON.stringify(summary)}\n`);
}

export function isMain(metaUrl) {
  try {
    return pathToFileURL(realpathSync(process.argv[1])).href === metaUrl;
  } catch {
    return false;
  }
}

// Exit codes: 0 success, 1 usage or validation failure, 2 missing or unreadable input.
export function runMain(main) {
  Promise.resolve()
    .then(() => main(process.argv.slice(2)))
    .then((code) => {
      process.exitCode = typeof code === 'number' ? code : 0;
    })
    .catch((error) => {
      const known = error instanceof UsageError || error instanceof InputError;
      process.stderr.write(`${known ? error.message : error.stack}\n`);
      process.exitCode = error instanceof InputError ? 2 : 1;
    });
}

// ---- files ----

export function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new InputError(`cannot read JSON ${file}: ${error.message}`);
  }
}

export function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

export function readJsonl(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
}

export function appendJsonl(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(value)}\n`);
}

export function expandHome(p, home = os.homedir()) {
  if (!p) return p;
  return p === '~' ? home : p.startsWith('~/') ? path.join(home, p.slice(2)) : p;
}

// ---- redaction (same rules as skill-finder) ----

const EMAIL_SOURCE = '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}';
const RULES = [
  { pattern: /\b[A-Z][A-Z0-9_]*(?:API_KEY|TOKEN|SECRET|PASSWORD)\s*=\s*[^"'\s]+/g, replace: () => '[REDACTED_ENV_SECRET]' },
  { pattern: /\bsk-[A-Za-z0-9_-]+/g, replace: () => '[REDACTED_API_KEY]' },
  { pattern: /\bBearer\s+[A-Za-z0-9._-]+/g, replace: () => 'Bearer [REDACTED]' },
  { pattern: /https?:\/\/(?:private|internal|[^"'\s/]*\.internal)[^"'\s)]+/g, replace: () => '[REDACTED_PRIVATE_URL]' },
  { pattern: new RegExp(EMAIL_SOURCE, 'g'), replace: () => '[REDACTED_EMAIL]' },
  { pattern: /[A-Za-z0-9+/=_-]{40,}/g, replace: (m) => (looksLikeSecret(m) ? '[REDACTED_TOKEN]' : null) }
];

function looksLikeSecret(token) {
  if (/^[~.]?\//.test(token) || /\/[a-z0-9._-]+\//.test(token)) return false;
  return /[A-Z]/.test(token) && /[a-z]/.test(token) && /[0-9]/.test(token);
}

export function redact(text) {
  let output = String(text ?? '');
  for (const rule of RULES) {
    output = output.replace(rule.pattern, (match) => rule.replace(match) ?? match);
  }
  return output;
}

export function truncate(text, max) {
  const s = String(text ?? '');
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

// ---- git ----

export function git(cwd, args, opts = {}) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
    ...opts
  }).trim();
}

export function tryGit(cwd, args) {
  try {
    return git(cwd, args);
  } catch {
    return null;
  }
}

// A session cwd can be a deleted worktree. Walk up to the nearest folder that exists and
// is inside a git work tree, then return the main checkout (worktrees share its objects).
export function resolveRepo(cwd) {
  let dir = cwd;
  while (dir && dir !== path.dirname(dir)) {
    if (existsSync(dir)) {
      const top = tryGit(dir, ['rev-parse', '--show-toplevel']);
      if (top) {
        const common = tryGit(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
        if (common && path.basename(common) === '.git') return path.dirname(common);
        return top;
      }
    }
    dir = path.dirname(dir);
  }
  return null;
}

// ---- processes ----

// The environment for a check or a worker. A test runner marker from the parent process
// changes how a nested `node --test` reports, so it never passes down.
export function cleanEnv() {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return env;
}

// Runs a command with a time limit. Resolves with { code, stdout, stderr, ms, timedOut }.
export function run(cmd, args, { cwd, env, input, timeoutMs = 0, shell = false } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(cmd, args, { cwd, env: env ?? cleanEnv(), shell, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let timer = null;
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), 5000).unref();
      }, timeoutMs);
    }
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    child.on('error', (error) => {
      stderr += String(error.message);
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? (timedOut ? 124 : 1), stdout, stderr, ms: Date.now() - started, timedOut });
    });
    if (input) child.stdin.write(input);
    child.stdin.end();
  });
}

// Runs a shell command string (a case's check or setup) in a folder.
export function sh(command, cwd, timeoutMs = 20 * 60 * 1000) {
  return run('bash', ['-lc', command], { cwd, timeoutMs });
}

export function tail(text, lines = 40) {
  return String(text ?? '').split('\n').slice(-lines).join('\n');
}

// Rough token estimate for text that a coordinator would read: 4 characters per token.
export function estTokens(text) {
  return Math.ceil(String(text ?? '').length / 4);
}

export function defaultRunsRoot(home = os.homedir()) {
  return path.join(home, '.seat-eval', 'runs');
}
