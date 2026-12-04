# 140 — Concurrency & Transaction Test Report (Milestone 110)

**Date:** 2026-12-03 · isolated scratch PostgreSQL 18 · real repositories, real
transactions, real row locks. Opt-in via `MP_INTEGRATION=1` + scratch DB env.

## 1. Result

**49 integration tests pass / 49**, across four suites run against the scratch DB:

| Suite | Tests |
|-------|------:|
| `manual-production.integration.test.js` | lifecycle + idempotency |
| `production-inventory-recon.integration.test.js` | reconciliation + atomicity |
| `greige-lifecycle.integration.test.js` (M109) | 13 scenarios incl. concurrency |
| `production-sim.integration.test.js` | production simulation |

## 2. The milestone's required concurrency scenarios — where each is proven

| Scenario | Expected | Test | Mechanism |
|----------|----------|------|-----------|
| Two users approve the **same** production entry | exactly one posts; other → 409 | M108 "concurrent approval cannot double-post" | `SELECT … FOR UPDATE` + `rolls_posted` guard |
| Two users **dispatch** the same roll | one ships; other → "already dispatched" | M109 **S13** | `FOR UPDATE OF r` + `warehouse_status='DISPATCHED'` guard |
| Two users **reserve** the same roll into a batch | roll in exactly one batch | M109 **S9** | `batch_rolls.roll_id` UNIQUE + `ON CONFLICT DO NOTHING` |
| Duplicate production transaction | one row only | M107/M108 | `production_records(machine,date,shift)` UNIQUE + `ON CONFLICT` |
| Transaction fails mid-operation | whole op rolls back | M108 "mid-transaction DB error rolls back" | single `BEGIN…COMMIT`; forced real error (roll shift `char(1)` violation) leaves zero rolls, zero production, status not flipped |
| User submits the same request twice | duplicate blocked / idempotent | M107 "duplicate submission blocked", "re-approve is idempotent (409)" | duplicate-entry guard + `rolls_posted` |

## 3. What the results establish

- **No duplicate stock / rolls** — unique keys + idempotency guards hold under parallel calls.
- **No double dispatch** — the `FOR UPDATE`+status-guard serialises two concurrent
  dispatches of one roll; the loser is rejected, not silently ignored (M109 S13:
  exactly one `dispatch_items` row).
- **No double reservation** — the loser's `INSERT … ON CONFLICT (roll_id) DO NOTHING`
  no-ops; the roll stays with the first batch (M109 S9).
- **No partial transactions** — a forced mid-transaction failure rolls the entire posting
  back atomically (rolls + production_records + status flip together).
- **Clear conflict responses** — losers get `409` / a `badRequest` message, never a
  corrupted write.

## 4. How to reproduce

```bash
cd backend
export MP_INTEGRATION=1 DB_HOST=/tmp/pgpreview DB_PORT=55432 \
       DB_NAME=dhown_scratch DB_USER=postgres DB_PASSWORD= PORT=4999
npx jest test/manual-production.integration.test.js \
         test/production-inventory-recon.integration.test.js \
         test/greige-lifecycle.integration.test.js \
         test/production-sim.integration.test.js --runInBand
```

No new concurrency defect was found; the existing locking/constraint strategy is sound
and is now covered end-to-end by the passing suites above.
