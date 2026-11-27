---
name: tdd-loop
description: Use when the user asks for TDD, says "write the test first", adds a new behavioral feature (a new function, method, endpoint, service, event, controller, or handler under apps/ or libs/), or starts a bug fix in TypeScript code under apps/ or libs/. Drives the Red-Green-Refactor inner loop with the repo's existing Jest + NestFastify toolchain. Do NOT use for OpenAPI/proto source edits, generated artifacts, decision logs, docs, or infra/CI YAML — those have their own gates.
---

# TDD Loop

The authoritative playbook lives in `docs/tdd/README.md`. This skill is a pointer plus the trigger contract.

## When to activate — fast lookup

Match the path or intent of the change against this table before anything else. The table is the trigger contract; the bullets below it explain the *why*.

| Change touches…                                                | TDD?       | Right discipline                                                                 |
| -------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------- |
| `apps/**/src/**/*.ts` behavioral code                          | **Yes**    | Red-Green-Refactor; co-located `*.spec.ts`                                       |
| `libs/**/src/**/*.ts` behavioral code (helpers, pure logic)    | **Yes**    | Red-Green-Refactor; co-located `*.spec.ts`                                       |
| Bug fix anywhere in `apps/` or `libs/`                         | **Yes**    | Failing reproduction test FIRST, then fix                                        |
| New repo tooling (npm script, Makefile target, CI helper)      | **No**     | The doc-guard specs that pinned these were retired in 2026-09; no Jest test guards them |
| `contracts/openapi/**.yaml` or proto source                    | **No**     | Contract-source-first: edit YAML/proto, regenerate, then let the contract test catch the server. A generated contract (`*-api.yaml`) changes through the Nest handler. |
| `contracts/generated/**` artifacts                             | **No**     | Run `pnpm contracts:openapi:generate` and `pnpm contracts:check`                  |
| `decisions/log/**` markdown                                    | **No**     | Use the `decision-auto-tracker` skill + `validate.mjs`                           |
| `docs/**`, `*.md`, `README.md`, `AGENTS.md`, `CLAUDE.md`, `QA.md` | **No**   | Documentation; no Jest test guards markdown                                       |
| `docs/**` wiki pages                                      | **No**     | Follow `docs/AGENTS.md`; `doc-precheck` checks the wiki                     |
| `infra/**`, `.github/workflows/*.yml`, Terraform stubs         | **No**     | Validation/CI guardrails own this; no unit test                                  |

Plain-English triggers also work: "use TDD", "write the test first", "red-green-refactor", an OpenSpec apply step on behavioral code, or any bug fix starting with a reproduction.

## Test-value policy — lives in two other skills

**The write and skip rules for tests are in two other skills.** Load the skill for the
test that you write:

| Before you write a… | Load |
|---|---|
| unit test — a new `*.spec.ts` or a new `it()` in `apps/**` or `libs/**` | **`writing-unit-test`** |
| integration test — a `*.int.spec.ts` run by `pnpm test:int` | **`writing-integration-tests`** |

Those skills hold the admission test, the six banned patterns, the per-change block
budget, the dirty-fixture rule, and the container-reuse rule. Sources:
`decisions/log/2026-08-19-02-unit-tests-pin-not-discover.md` and the 2026-09 census
of all 3,573 blocks.

**Red-first is for bugs and non-trivial branching, not ceremony.** Skip the
deliberate RED run for config-value changes, renames, and trivial wiring — write the
test and go green. Keep RED-first for bug reproductions and real branching logic.
Mutation-kill checks in the review gates are unaffected and stay.

## Precedence: inside an OpenSpec apply, `tasks.md` governs

**The table above decides whether TDD applies when nothing else has already decided.
Inside `/opsx:apply`, the change's `tasks.md` (the merged implementation plan) is authoritative and this rubric is not.**

`tasks.md` was written from the specs and `technical-design.md`, reviewed by the adversarial plan
gate, and approved by a human at the `review.html` gate. Re-deciding its test strategy
mid-apply discards all three.

| Situation | What wins |
|---|---|
| `tasks.md` gives a step an explicit RED → GREEN sequence | **`tasks.md`** — follow it verbatim, including the order and the named test files |
| `tasks.md` prescribes a different order (e.g. contract source first, then regenerate, then the server test) | **`tasks.md`** — the rubric's "Yes" row does not override it |
| `tasks.md` marks a step as needing no test, and the rubric says "Yes" | **`tasks.md`** — but say so in the task report, since the code gate requires a failing-then-passing test for any fix it raises |
| `tasks.md` is silent on a step you are implementing | **This rubric** — fall back to the table |
| You believe `tasks.md`'s test strategy is wrong | **Neither** — stop and raise it. Do not silently substitute your own. It is a plan defect: fix `tasks.md`, or record it and carry it into the code gate |

Outside an OpenSpec change — a direct-PR bug fix, a hotfix, ad-hoc work — there is no
plan, so this rubric is the whole rule.

The gate itself is never waivable by a plan: `pnpm typecheck && pnpm test
&& pnpm contracts:check` must pass regardless of which discipline produced the code.

## The four steps (Red → Green → Refactor → Gate)

Open `docs/tdd/README.md` and follow:

The inner loop is `pnpm test:watch` (or `make tdd`, which prints the loop and points at the playbook).

1. **Red** — write the failing spec next to the code under test; run `pnpm test:watch -- <pattern>` (or `pnpm test:focus -- <pattern>`). Confirm it fails for the right reason.
2. **Green** — make the smallest change that flips the test. Watch loop reports green.
3. **Refactor** — only under a green bar.
4. **Lift the gate (all three commands — no exceptions, no shortcuts)**:

   ```bash
   pnpm typecheck && pnpm test && pnpm contracts:check
   ```

   All three run together as one unit. `pnpm contracts:check` is the one most likely to be skipped if you treat the gate as "test + types" — don't. It catches drift between `contracts/openapi/*.yaml` source and the generated `contracts/generated/**` artifacts, which can silently rot otherwise. If `pnpm contracts:check` is the only one missing, the gate has not been lifted.

For the visual at-a-glance reference, open `docs/tdd/overview.html`.

## Notes

- Test types and locations are pinned in the pyramid section of `docs/tdd/README.md`.
- Inside an OpenSpec change's flow, task ordering inside `tasks.md` follows: contract test → unit specs → E2E → docs.
- This skill is project-local (`.agents/skills/`), per repo `AGENTS.md`. Do not promote it to a global skill.

## Learnings log

Append in the PR that discovers it.

- **2026-08-26** — **Who picks the mutation decides what the probe proves.** On one
  task, nine assertions were relocated after a refactor moved the values they pinned.
  Both the implementer and the controller ran executed mutation probes, both observed real
  FAILs, and both concluded the relocation was sound. An independent reviewer then found
  **four** of those assertions could not fail at all: a bare-substring path check that
  `apps/admin2` satisfies; a gate assertion satisfied by five identical strings elsewhere in
  the file; map values matched anywhere in a `.tf` file instead of scoped to their map key;
  and a caller→reusable-workflow input binding that was never asserted, so a hard-coded
  value passed. Every probe we ran passed because we probed the assertions we had just
  reasoned about — self-selected mutations confirm the author's mental model, they do not
  search for holes. Have the reviewer supply the counter-examples, and probe **those**.
- **2026-08-26** — Count assertion CALLS, not failing test cases. "9 assertions relocated"
  described nine red *test cases*; the real figures were `expect(` counts (117→126, 83→84,
  58→62). The two numbers diverge exactly when one test case carries many assertions, which
  is when a silently dropped assertion is easiest to hide.
- **2026-09-05** — A Jest name pattern can match the worktree name.
  Use exact `--runTestsByPath` file paths.
- **2026-09-05** — `Promise.all` does not prove a first-write lock race. Hold
  one transaction, observe the other blocked in `pg_stat_activity`, then release it.
- **2026-09-05** — Wake call counts do not prove commit order. Read the new
  state from another connection in the wake callback.
- **2026-09-05** — Equal `0/0` fixtures hide a swap of two mapped fields.
  Use distinct values such as `9/20`.
- **2026-09-05** — A `0xFFFF` vector hides a byte-order swap. A valid
  `0x1234` vector detects it.
- **2026-09-13** — A restored Python mutant can keep running. The macOS system
  Python writes bytecode to `~/Library/Caches/com.apple.python` (`sys.pycache_prefix`), not to
  `__pycache__`. It checks the cache by source mtime in whole seconds and by size. A same-length
  mutant, restored with `cp` in the same second, matches. The next run then executes the mutant,
  and a correct source fails. Run Python mutation probes with `python3 -B`.
