---
name: writing-unit-test
description: Use BEFORE writing, extending, or reviewing any unit test in `apps/**` or `libs/**` — a new `*.spec.ts`, a new `it()` block in an existing spec, or a test task inside an OpenSpec `tasks.md`. Carries the admission test a unit test must pass, the six patterns that are banned outright, the per-change block budget, and the file-count cost model. Do NOT use for `*.int.spec.ts` (see `writing-integration-tests`), for proof that needs the real external system, or for the Red-Green-Refactor loop itself (see `tdd-loop`).
---

# Writing a unit test

Read this before you write the test. It decides **whether** to write one. The
`tdd-loop` skill drives the loop once you decide.

## Why this skill exists

Two audits measured this suite. Both said the same thing.

- The unit layer discovered **3 bugs in one month**. `0 of 30` bug fixes were first
  found by any pre-merge test layer. Bugs are found by the deployed harness, by trace
  debugging, and by review.
- A 2026-09 census classified all 3,573 blocks. **1,439 (40%) earn nothing.**
  53 spec files are deletable in full.

The 2026-08 policy told people to write fewer tests. The test-to-prod LOC ratio then
rose from 1.37 to 1.56. Advice did not work. This skill sets a budget instead.

## The cost model — files cost, assertions are nearly free

Measured 2026-09-16: `pnpm test` runs 84s. All 208 suites execute for only **38.7s**.
The rest is the ts-jest transform and module loading. That is about **0.22s per spec
file**, whatever the file contains. The cheapest 52 suites execute 0.7s between them.

**One new spec file costs more than fifty new assertions in an existing file.**

So: add your block to the spec file that already covers the module. Create a new spec
file only when the production module is new.

## The admission test

Ask one question before you write:

> If I introduce a realistic bug in the code this test covers, does **this** test fail?

Then ask two more:

> Would a sibling block in the same file already fail on that same bug?
> Does an integration test or a deployed harness stage already prove it?

Write the test only when the first answer is yes and the other two are no.

## Never write these six

Each row carries its 2026-09 census count. These are not style preferences. They are
measured waste.

| Pattern | Count | Why it earns nothing |
|---|---|---|
| Asserting on a **test-double** — an `InMemory*Repository` or a hand-written fake | 401 | The double ships to nobody. The test proves the double works. |
| Asserting only that a **mock was called** | 404 | It restates the implementation line by line. Any rewrite breaks it. |
| Pinning an **incidental value** — an exact log string, a whole object where one field matters | 321 | Every intended change must re-edit it. This is the churn bucket. |
| Asserting on **file text** — Markdown, Terraform, YAML, Makefile, `package.json`, HTML, CSS | 145 | It breaks on reformatting. It catches no runtime bug. Put it in a lint script. |
| Repeating a scenario a **higher layer already proves** | 144 | Cite the int test or harness stage, then do not write it. |
| Asserting a module **compiles** or a provider resolves | 25 | No behavioural claim. |

The largest single example: one service spec file is 8,451 LOC. **196 of
its 205 blocks** assert against a 1,465-LOC hand-written repository fake.

## Do write these four

| Class | What it means |
|---|---|
| **Pure logic, dirty input** | Codecs, geometry, validators, parsers, reducers. Use off-grid values, empty buffers, empty arrays, wrong types, stale rows. |
| **A regression pin** | One failing reproduction per real bug fix. This rule is unchanged. |
| **Invisible behaviour** | Composition-root permutations, healthz gating, client display state. Narrow — testing through a fake is not this. |
| **A real boundary** | Executes a real HTTP or gRPC route. Asserts status codes, error codes, route order, response-key allowlists. `contracts:check` never executes a route, so it cannot see these. |

**Clean fixtures are the failure mode.** Every unit-catchable escape in the audit
slipped past a grid-aligned, happy-path, non-empty fixture. Dirty input or no test.

## The budget

State the budget before you write. Inside an OpenSpec change it belongs in
`tasks.md`. Outside one, put it in the PR body.

| Change shape | Budget |
|---|---|
| A bug fix | **1** block — the reproduction pin |
| A new pure function or codec | **≤ 6** blocks, boundary values included |
| A new endpoint or route | **≤ 4** blocks — one happy path, one auth failure, one validation failure, one error envelope |
| A new service or orchestrator | **0** blocks. Orchestration is integration or harness work. |
| Wiring, config, rename, flag | **0** blocks |

Going over the budget needs one line of justification naming the mutation each extra
block catches. No justification, no block.

## Before you commit

1. Run the block you added. Watch it fail for the right reason.
2. **Run the mutation probe.** Break the production code the block covers. Confirm
   this block fails. Revert the break. A block that survives every mutation is waste —
   delete it.
3. Lift the gate: `pnpm typecheck && pnpm test && pnpm contracts:check`.

## Precedence

Inside `/opsx:apply`, `tasks.md` governs the test strategy and this skill does not.
If `tasks.md` asks for tests this skill bans, that is a plan defect. Stop and raise
it. Do not silently substitute your own plan.

## Learnings log

Append in the PR that discovers it.

- **2026-09-16** — File count drives CI time, not assertion count. Deleting 57 files
  saves ~12.5s; deleting 15,000 assertions while keeping the files saves under 5s.
  `--runInBand` is correct: parallel measured 2.1x slower, because each worker
  re-runs the transform.

- **2026-11-06** — A five-millisecond timer fired one millisecond before its wall-clock deadline.
  `Promise.race` returned unavailable, but the pending token still started an RPC.
  Record timeout completion explicitly. Test that state with fake timers and a wall clock below the deadline.
