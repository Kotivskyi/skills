# In-progress skills

Drafts not yet ready to ship. These skills come from a project repo. They still
assume its tools and paths: `pnpm`, Jest, OpenSpec, `.agents/skills/`, and
`scripts/sync-agents.sh`. Adapt a skill before you move it to another bucket.

## Model-invoked

| Skill | Description |
| :---- | :---------- |
| [adopt-vendor-skills](./adopt-vendor-skills/SKILL.md) | Move skills that an external installer wrote into `.claude/skills/` or `.codex/skills/` under the `.agents/skills/` convention of the repo. |
| [building-acceptance](./building-acceptance/SKILL.md) | Write or review an OpenSpec `acceptance.md`: an AI QA section, a tier ladder from simulator to human, and executable evidence for each item. |
| [git-worktrees](./git-worktrees/SKILL.md) | Create, initialize, and remove a git worktree from a fresh `origin/main`, with the safety checks before a removal. |
| [html-spec-review](./html-spec-review/SKILL.md) | Make a one-page HTML review of an OpenSpec change with the `am` CLI of `answer-me-with-html`. |
| [pi-agent-coding](./pi-agent-coding/SKILL.md) | The reference for the manual `pi` seat of `subagent-driven-development`. |
| [subagent-driven-development](./subagent-driven-development/SKILL.md) | A controller dispatches one fresh implementer for each task, checks its transcript, then verifies and commits. Seats: Unharnessed, native, and `pi`. Adapted from obra/superpowers (MIT). The agent file is in `agents/`. |
| [tdd-loop](./tdd-loop/SKILL.md) | The Red-Green-Refactor inner loop for TypeScript code with Jest. It routes to the two test-writing skills. |
| [workflow-interruptions-analysis](./workflow-interruptions-analysis/SKILL.md) | Mine Claude Code session logs for each stop that waits for the user, label the causes, and rank the fixes in a weekly report. |
| [writing-integration-tests](./writing-integration-tests/SKILL.md) | Decide when a real-database integration test earns its cost, and keep each new file cheap on a shared Postgres server. |
| [writing-unit-test](./writing-unit-test/SKILL.md) | The admission test for a unit test, the banned patterns, the block budget for each change, and the file-count cost model. |
