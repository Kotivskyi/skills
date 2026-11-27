---
name: building-acceptance
description: Use when authoring or reviewing an OpenSpec `acceptance.md` artifact, deciding how to prove a change works, or answering ad-hoc questions such as “how do we prove this works?”. Select the strongest practical acceptance machinery and record executable evidence.
type: reference
---

# Building acceptance

## When to use

Each repo schema with an `acceptance` artifact PRECHECK-loads this skill. Use it when authoring or reviewing `acceptance.md`, and for ad-hoc “how
do we prove this works?” questions.

## Section 1 — AI QA acceptance (before the ladder)

`acceptance.md` opens with an **AI QA acceptance** section, above the tiered
items. It is a different instrument, not a duplicate of them.

The tiered items below are per-scenario and mechanical: each proves one
requirement with one command. AI QA acceptance asks the question none of them
ask — **"if I sit down and use this, does the story hold up?"** You act as the
manual QA engineer who would otherwise be handed the build, using the tools you
actually have: terminal, Chrome (`mcp__claude-in-chrome__*`), API calls, logs,
the database. On a remote Linux box, the browser is Playwright Chromium
(`mcp__playwright__*`) and never the Chrome extension.

Two obligations, and the second is the one that gets skipped:

1. **Test everything you can** — in user language, past the happy path. The
   boundary, the ugly input, the wrong order, the stale tab.
2. **State clearly what you could not test.** The `Not verified` table is
   MANDATORY: what, why it was unreachable, what would unblock it.

An honest gap is a result. A **silent** gap is a defect — "I tested the
feature" while quietly skipping the half that needed an environment you did not
have is exactly what this section exists to catch. `PASSES WITH GAPS` plus an
explicit Not-verified table is a good outcome; dressing it up as a clean pass
is not.

Quote what you observed — the text on screen, the status code, the log line.
If you did not run it, it is Not verified, not PASS.

Pure refactors, tooling, and docs ship no user-visible behaviour: say so in one
line and record the verdict as not applicable. Do not fabricate a user story.

## The ladder

Choose the highest practical automation tier for each item:

1. **Simulator** — a simulator harness for the external system, when the project has one.
2. **Integration test** — `pnpm test:int` or `make e2e-local`.
3. **AI acceptance** — an agent executes the flow on the live environment and
   asserts results through logs, traces, or the data store.
4. **Human acceptance** — a person follows a recorded manual protocol.

A human-tier item MUST record why tiers 1–3 are impossible and the exact manual
protocol. Claiming human tier where the mapping below offers automation is
plan-gate attack surface.

## AUTHORIZATION

Every live or shared-environment item is **SUBORDINATE** to the authorization
rules of the project: its execution-time authorization, preview, and
confirmation controls govern the run. Plan approval is NEVER execution authorization.

## Change class → machinery

| Change class | Acceptance machinery |
|---|---|
| communication with a device or an external system | A simulator harness for that system |
| HTTP/API surface | `qa-api-tests` and `docs/api-tests` `.http` files |
| local behavioral flow | `pnpm test:int` or `make e2e-local` |
| workflow/schema tooling | Graph smokes, word-precise greps, and bundled suites |
| UI | `debuging-in-browser` |
| live assertion | Logs and traces, under the authorization rules |
| contracts | `pnpm contracts:check` |

## What a good acceptance item is

Each item names an executable command, expected evidence, and the spec scenarios
it covers. System-integrity items name what the change could break beyond its
feature: regression surfaces, adjacent flows, the three-command local `pnpm` gate, and
key E2E paths.

The PASS gate is absolute. Before verify, archive, or completion, each item
needs one of these results:

- **PASS**.
- **POST-MERGE**, only for an item whose When is `post-merge`. The item names
  its surface by a `post-merge` row of the schema's `prompts/deploy-lanes.md`.
  Its record holds the exact command and the expected evidence.
  POST-MERGE is not a waiver.
- An explicit per-item user waiver.

Each other result blocks the gate: FAIL, no result, or a POST-MERGE that
breaks these rules. Give each row one result. When an item has a local part
and a Dev part, write a `pre-merge` row and a `post-merge` row.
An item that a branch deploy can prove is `pre-merge`, also when it needs Dev: deploy the branch.
After the merge, the agent runs each `post-merge` item on Dev.
It records the result in the QA handoff of the ticket.

Reconcile every spec scenario to an acceptance item (or record where
equivalent coverage lives).

## Anti-patterns

- “Works as expected.”
- “Manually verified” with no protocol.
- Human tier selected without an automation-impossibility reason.
- An item with no command.
- Deferring a check with no automated equivalent.
- An empty or deleted `Not verified` table when gaps exist — the section is
  mandatory, and "nothing" is a claim that the story was exercised end to end.
- A QA verdict of PASS with nothing quoted from the screen, response, or log.
- A QA row written in internal language (“called the validator”) instead of
  user language (“picked a date a year out”) — if it does not describe what a
  user does, it is a unit test wearing a QA hat.
- Reaching for human tier because a UI is involved. Chrome is a tool you have;
  “it needs a browser” is not an automation-impossibility reason.
- POST-MERGE on an item that a branch deploy or the local stack can prove.
- One result cell with two results, such as “PASS (local); Dev part POST-MERGE”.

## Mobile area

Use this section for acceptance items under `apps/mobile/`.
Use the backend ladder above for backend items in a full-stack change.
Write no mobile unit test. Include `(cd apps/mobile && scripts/local-gate.sh)` in system-integrity checks.

## The mobile ladder

Use the first practical tier for each mobile item:

1. Maestro flow (`maestro-flow-author`).
2. Simulator acceptance on `iPhone 17 Pro` and `iPad mini (A17 Pro)` (`simulator-acceptance`).
3. Human acceptance with exact steps and a reason that tiers 1–2 cannot prove the item.

Items against `local` run after `make local-with-ios-sim` from the repo root.
Run each mobile command with `(cd apps/mobile && <command>)`.
Record each item's backend and expected evidence. Compare screens with the approved design references.
The design is a reference: at the screens gate the human accepts a different production design or sends it back to build.
Quote the observed result. Keep every gap in the Not verified table.
Each required item needs PASS or a per-item human waiver before verification or completion.
A mobile item of a `fullstack-sdd` change can be POST-MERGE by the rule above.
This applies when it needs a `post-merge` backend surface on Dev.
Dev writes follow the authorization rules of the project. Record each one.
Use synthetic data.

## Learnings log

Append a new entry in the PR that discovers it.

- **2026-08-19** — Acceptance items become verification tasks, so a missing item
  becomes a missing task; this has historically been the most repeated process
  defect.
- **2026-08-19** — Transmission is not reception: evidence that a message was
  enqueued does not prove that the receiver has the state; a later report
  from the receiver does.
- **2026-08-19** — Red-green proves that a test runs; an executed mutation
  proves that it bites.
- **2026-10-01** — The order of acceptance calls can hide a defect. Each planned run
  called the schema tool before the SQL tool. The schema call set up state that the SQL call needed.
  Give each tool one run as the first call of a fresh process.
- **2026-10-23** — An item in "Not verified" or deferred to a deployed environment must
  name why no cheaper tier can prove it. One PR deferred four QA checks to dev, and listed six gap
  scenarios in "Not verified", when the local stack or a unit block could prove each one. The
  reviewer read the PR as "most of the testing is deferred" and asked for changes. Before an item
  goes to dev or to "Not verified", try the local stack (`--local-stack`, the MCP Inspector on
  `local`) and a unit or integration block first. Defer only what truly needs the deployed topology,
  and give that reason in the item.
- **2026-11-17** — Verify accepted a POST-MERGE item on a surface that deploys from a
  branch. The item needed only services that deploy from a branch. No check compared the When
  field with `deploy-lanes.md`. Name the deploy-lanes row in each `post-merge` item.
