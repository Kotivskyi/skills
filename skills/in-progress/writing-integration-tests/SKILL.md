---
name: writing-integration-tests
description: Use BEFORE writing, extending, or reviewing an integration test — any `*.int.spec.ts` under `apps/*/test/integration/`, run by `pnpm test:int` against a real Postgres container. Decides when a real-database test earns its cost, when a deployed harness must carry the proof instead, and the shared-server rules that keep each new file cheap. Do NOT use for plain unit specs (see `writing-unit-test`) or for proof that needs the real external system.
---

# Writing an integration test

## This layer works. Protect it.

A 2026-09 census classified all 3,573 test blocks in the repo. The integration layer
lost **16 of 387 blocks — 4%**. Every other layer lost far more. The unit layer lost
49%.

The reason is simple. These tests run real SQL against a real Postgres, over the real
migrations. They see transactions, locks, constraints, and JSONB round-trips that
no fake reproduces.

So the rule is not "write fewer". It is **write them instead of the unit twin**.

## The cost you are spending

The Jest `globalSetup` starts one `postgis/postgis:18-3.6` server for each worker.
`startPostgresContainer()` gives each suite a new database on the server of its worker.
The suite then runs its own migrations. This takes about 0.3 s.

In CI, `pnpm test:int` took about 100 s in 2026-10. The test bodies use about half
of it. A new int file adds about 1 s of fixed cost.

## Write an int test for these

| Write it when the behaviour is… | Example |
|---|---|
| **Real SQL semantics** | a supersede predicate, a list filter, a partial index, an `ON CONFLICT` branch |
| **Transactional or lock-bound** | advisory locks, row locks, atomic multi-table writes, concurrent-writer races |
| **A constraint or migration** | unique constraints, foreign keys, a generated column, anything a migration creates |
| **Round-trip fidelity** | JSONB in and out, numeric precision, timestamp zones |
| **Tenant isolation** | cross-tenant reads returning 404, per-tenant monotonic counters |

## Do NOT write an int test for these

| Do not write it when… | Where it belongs |
|---|---|
| The behaviour depends on the timing or scheduling of a real external system | A deployed harness. No in-repo test proves the behaviour of the real system. |
| The logic is pure and needs no database | A unit test with dirty fixtures |
| Only static document shape matters | `pnpm contracts:check` |
| An existing int file already covers the table and flow | Add a block to **that** file. Do not create a new one — see the container cost above. |

## The twin rule

When you write an int test, **delete the unit test that covered the same scenario.**

A 2026-09 scan found **13 unit/int pairs whose titles are near-identical**, several
word for word. In each pair the unit copy runs against an in-memory fake and the int
copy runs against real Postgres. The unit copy proves the fake works.

Cite the int test's `path:line` in the deletion commit.

## Container discipline

1. Add blocks to an existing int file whenever the tables overlap. Prefer this always.
2. Create a new int file only for a genuinely new table or flow.
3. Get Postgres only from `startPostgresContainer()`. Do not start a `PostgreSqlContainer`
   in a test file. A new container costs 4 s to 5 s.
4. Change only your own database. The next suite of the worker uses the same server.
   Do not change roles, server settings, or the sessions of other databases.
5. Keep `testTimeout` at the configured 120000. Do not raise it to mask a real hang.

## Before you commit

1. Run `pnpm test:int` in full. `pnpm test` **skips** `*.int.spec.ts` entirely — a
   green `pnpm test` says nothing about this layer. Run it in a cloud sandbox,
   on a Linux dev box, or on the laptop.
2. Run the mutation probe: break the production SQL or predicate the test covers,
   confirm the test fails, revert.
3. Lift the gate: `pnpm typecheck && pnpm test && pnpm contracts:check`.

## Precedence

Inside `/opsx:apply`, `tasks.md` governs the test strategy and this skill does not.
Raise a conflict as a plan defect rather than substituting your own plan.

## Learnings log

Append in the PR that discovers it.

- **2026-10-19** — The Postgres `globalSetup` now tries a container start again when
  its host port is in use, up to 3 times. In a held-port test, the old code failed on the held port.
  The new code started on the next port. The Ryuk start can get the same error, and the retry covers
  it too. A failed start leaves a container in the Created state, with no port. Ryuk removes it when
  its session ends. On a Mac with Rancher Desktop, the VM has 2 vCPUs, and PostGIS runs under amd64
  emulation. There, the 120 s health check failed while the local stack of another session shared
  the VM. Even one serial start failed, so the setup keeps the parallel start. On the Linux dev box, 4
  servers took 25 s to 31 s in series. In parallel, they took 10 s to 13 s. On that Mac, keep the
  default of one worker. Do not share the VM with another int run or a `make up` stack.

- **2026-10-18** — One suite with an MQTT broker hung in `beforeAll` until the 120 s hook timeout,
  with no cause in the output. Its broker wait loop called `mqtt.connectAsync` with
  `reconnectPeriod: 0`. Before Mosquitto listens, the Rancher Desktop port proxy accepts the TCP
  connection and closes it. `connectAsync` does not reject on that close, so the loop never tried
  again. A 3 s start delay gave the timeout every time. Pass `false` as the third argument, so that
  a close rejects the attempt. Give each setup step a limit, and keep the sum under the hook timeout.
  Rootless Docker does not check that its host port pick is free on the host. On the Linux dev box, one
  of 10 runs failed in `globalSetup` with "address already in use". Retry a start on that error.

- **2026-10-18** — Container starts used half of the CI time of `pnpm test:int`. Each of 38
  Postgres starts took about 4 s, and the type check of ts-jest took about 55 s. Three changes
  made the CI step take about 100 s, not 371 s. They are one server for each worker, ts-jest
  transpile mode, and an image pull during the install. More Jest workers did not help on the
  2-vCPU runner.
  Four workers made the run about 60% slower. Two workers made the MQTT suite time out.

- **2026-10-16** — A fake at the port hid a broken adapter. The projector tests used a fake
  source port, so no test ran the real BigQuery adapter. On dev, every cycle failed with
  400 "ProjectId must be non-empty". `new BigQuery()` leaves the project id empty until a
  call resolves it. `createQueryJob` copies that empty id into the job. The emulator check was
  waived, so the first real run was on dev. When a port has a fake, give the real adapter one block
  with a stub client that acts like the library. Pin the call order and the request options.
- **2026-10-13** — In a single-table Drizzle select, a column object inside a `sql` subquery renders
  without its table name. `${child.parentId} = ${parent.id}` became `"parent_id" = "id"`, so the subquery
  compared `child` with itself. A change shipped a count that was always 0 and an id list with every
  tenant's rows past green int tests. No fixture had a child row or a second parent when it read
  those fields. Alias the inner table (`from ${child} c where c.parent_id = ${parent}.id`). Give the test a
  non-zero row and a row of another parent and of another tenant.
- **2026-09-16** — The int layer survived a full deletion audit at 96%. Its cost is
  structural, not per-test: 24 container boots and 24 migration replays per run.
  Cutting int tests is the wrong lever; sharing one container is the right one.
