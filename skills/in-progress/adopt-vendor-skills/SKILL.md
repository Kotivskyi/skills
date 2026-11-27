---
name: adopt-vendor-skills
description: Use when an external tool (openspec, a plugin installer, etc.) has dropped skills into `.claude/skills/` and/or `.codex/skills/` and they need to be brought under this repo's convention. Also use when the user says "rework/move/relocate these skills to .agents", asks why a freshly-installed skill isn't tracked, or when `scripts/sync-agents.sh --check` reports drift involving a skill the sync pipeline doesn't know about. Reconciles vendor-installed skills into `.agents/skills/` (the single source of truth) and regenerates the `.claude/skills/` copies via the sync script.
type: reference
---

# Adopt Vendor-Installed Skills

## Why this exists

Vendor tools (openspec, plugin installers) install skills by
writing directly into `.claude/skills/<name>/` and often `.codex/skills/<name>/`
too. That violates this repo's convention: **`.agents/skills/` is the single
source of truth**, and `scripts/sync-agents.sh` mirrors it one-way into
`.claude/skills/`. `AGENTS.md` explicitly forbids hand-creating `.claude/skills/`
or `.codex/skills/` (see the "Skill Scope" section).

A skill that lives only in `.claude/skills/` is a problem: the next
`scripts/sync-agents.sh` run **deletes it** (the script does `rm -rf .claude/skills`
and re-mirrors from `.agents/skills`), and CI's `--check` flags the drift. So a
vendor-installed skill must be relocated to the source of truth, not left where
the tool put it.

## What is — and isn't — a skill

Reconcile **skills** only. Vendor tools often install three different things in
the same pass; treat them differently:

- **Skills** (`.claude/skills/<name>/SKILL.md`, `.codex/skills/<name>/SKILL.md`) —
  reconcile these. The Codex and Claude copies a vendor writes are normally
  byte-identical, so one canonical copy in `.agents/skills/` feeds both.
- **Slash commands** (`.claude/commands/**/*.md`) — a *separate artifact*. They
  are not skills. `scripts/sync-agents.sh` copies them to `.codex/prompts/`. Do
  not move them into `.agents/skills/`. Their content legitimately differs from the matching skill (slash-specific frontmatter like
  `category`/`tags`, and bodies that reference `/cmd:foo` invocation syntax
  instead of skill names). **Leave commands where the tool put them** unless the
  user explicitly asks to manage them too. Do not try to fold them into the
  skills pipeline.
- **Tool workspaces** (e.g. `openspec/`) — the tool's own working
  directory. Not a skill; leave it alone.

## Workflow

Run from the repo root.

### 1. Inventory what the tool installed

```bash
ls -d .claude/skills/*/ .codex/skills/*/ 2>/dev/null
ls -d .claude/commands/*/ 2>/dev/null   # commands — note but do not move
git status --short .claude .codex .agents
```

Identify the new skill directories (those present in `.claude/skills/` and/or
`.codex/skills/` but missing from `.agents/skills/`).

### 2. Verify the copies are identical before collapsing them

Never assume the Claude and Codex copies match — confirm it, because you're
about to keep only one. For each new skill:

```bash
diff -r ".claude/skills/<name>" ".codex/skills/<name>"
```

- **Identical** → safe to keep one copy as the canonical source (step 3).
- **They differ** → stop and surface the diff to the user. Decide together which
  is canonical (or whether the differences are meaningful) before proceeding.
  Do not silently pick one.

If a skill exists in only one vendor folder, that single copy is the source.

### 3. Move one copy into the source of truth

```bash
mkdir -p ".agents/skills/<name>"
cp ".claude/skills/<name>/SKILL.md" ".agents/skills/<name>/SKILL.md"
# copy the whole tree if the skill bundles scripts/references/assets:
# rsync -a ".claude/skills/<name>/" ".agents/skills/<name>/"
```

### 4. Remove the forbidden vendor `.codex/skills/` copies

The sync pipeline only targets `.claude/skills/`; Codex reads `.agents/skills/`
directly (that's why no other skill in this repo has a `.codex/skills/` copy).
The vendor `.codex/skills/` copies are redundant and `AGENTS.md` forbids them:

```bash
rm -rf .codex/skills
# drop .codex entirely if it's now empty:
[ -d .codex ] && [ -z "$(ls -A .codex)" ] && rmdir .codex
```

Do **not** hand-edit `.claude/skills/` — the next step regenerates it.

### 5. Regenerate and verify

```bash
scripts/sync-agents.sh            # regenerate .claude/skills from .agents/skills
scripts/sync-agents.sh --check    # must report no drift
```

Confirm each regenerated copy matches its source:

```bash
for d in .agents/skills/<name> ...; do
  n=$(basename "$d")
  diff -q ".agents/skills/$n/SKILL.md" ".claude/skills/$n/SKILL.md"
done
```

Per the repo's completion gate, the task is not done until
`scripts/sync-agents.sh --check` passes.

### 6. Commit

Stage the source, the regenerated copies, and (if the user wants them tracked)
the commands and tool workspace. The pre-commit hook runs the staged sync, so
`.claude/skills/` stays consistent with what you committed.

## Checklist

1. Inventory vendor-installed skills/commands → verify: list of new skill dirs.
2. `diff -r` Claude vs Codex copies → verify: identical, or differences resolved with the user.
3. Copy canonical copy into `.agents/skills/<name>/` → verify: source present.
4. `rm -rf .codex/skills` → verify: forbidden vendor copies gone.
5. `scripts/sync-agents.sh` then `--check` → verify: no drift, copies match source.
6. Commit source + regenerated copies (commands left as-is unless asked).
