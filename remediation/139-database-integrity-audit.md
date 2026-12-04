# 139 — Database Integrity Audit (Milestone 110)

**Date:** 2026-12-03 · verified against an isolated scratch PostgreSQL 18
(`/tmp/pgpreview:55432`). No production database was accessed.

## 1. Constraint coverage — verified on the live schema

A prior remediation added broad, defensive constraints; this audit confirmed them on
the critical tables (`rolls`, `production_records`, `manual_production_entries`,
`dispatch_challans`, `dispatch_items`, `batch_rolls`, `subcontract_challans`,
`yarn_lots`, `users`):

- **Primary keys** on every table.
- **Business-key uniqueness**: `dispatch_challans.dispatch_number`,
  `subcontract_challans.challan_number`, `manual_production_entries.entry_no`,
  `yarn_lots.lot_number`, `production_records(machine_id, record_date, shift)`,
  and `batch_rolls.roll_id` (a roll can be in at most one batch — the no-double-
  reservation guard). `users.username` is unique among live rows via the partial
  index `ux_users_username_live … WHERE deleted_at IS NULL`.
- **Foreign keys** linking rolls→machines/items/lots, dispatch_items→dispatch_challans,
  batch_rolls→batches, subcontract/dispatch→partners, yarn_lots→items/grn, etc.
- **Non-negative CHECKs** (`ck_*_nonneg`) on **every** weight, quantity, rate and money
  column across the critical tables — negative quantities/weights are rejected at the DB.
- **NOT NULL** on all required business fields; status columns are NOT NULL with a
  sensible default where applicable.
- **Status value CHECKs** exist on `manual_production_entries.status` and
  `manual_production_entries.total_weight_kg`.

## 2. Numeric precision

Every money/weight/rate column on the audited tables is **fixed-point `NUMERIC`** — there
are **no `float`/`real`/`double precision`** columns in the stock/cost path. Quantities
and currency cannot drift through binary-float rounding.

## 3. Referential integrity & duplicate prevention

- Duplicate production postings are prevented structurally:
  `production_records(machine_id, record_date, shift)` is UNIQUE and manual approval
  increments it with `ON CONFLICT … DO UPDATE` + a `rolls_posted` idempotency guard.
- Duplicate greige allocation is prevented by `batch_rolls.roll_id` UNIQUE.
- Double dispatch is prevented by `SELECT … FOR UPDATE` + a `warehouse_status='DISPATCHED'`
  guard inside the dispatch transaction.
- (See 140 for the concurrency proof of all of the above.)

## 4. Indexes

`rolls` already indexes `machine_id`, `lot_id`, `quarantine_status`, `fabric_item_id`,
`issue_id`. The one operational query without a supporting index was the canonical
greige-availability predicate `status='APPROVED' AND warehouse_status IN (NULL,'GREIGE')`
(run by every greige view, the dispatch/subcontract picker, the dashboard KPI and
stock-valuation). **Added** migration `0005-greige-availability-index.js` — an additive
composite index `idx_rolls_status_warehouse (status, warehouse_status)`; reversible,
`IF NOT EXISTS`, safe on fresh and existing databases. (At 18 machines the table is
small, so this is forward-looking, not a correctness fix.)

## 5. Observations (not fixed — see §142 for rationale)

- **O-1 (Low/Medium):** `rolls.status` and `rolls.warehouse_status` have **no DB-level
  CHECK** constraining them to the known lifecycle values (APPROVED/CLOSED/CANCELLED/…,
  GREIGE/IN_STOCK/IN_BATCH/SENT_OUT/DYED/FINISHED/DISPATCHED/CANCELLED). They are
  application-enforced. A CHECK was **not** added: doing so safely requires enumerating
  every value in use across the codebase and data, and an incomplete list would reject a
  legitimate value and break a workflow (milestone stop-condition). Recommended as a
  separate, evidence-gathered change.
- **O-2 (Low):** `dispatch_items.roll_id` / `lot_id` carry no FK (roll_id is a varchar
  since migration 0001). Integrity is enforced in the dispatch transaction (the roll/lot
  is locked `FOR UPDATE` and validated before an item row is written). Adding an FK would
  need a null/value-shape review first.

## 6. Verdict

Database integrity is **strong**. No Critical/High integrity defect. One additive index
added (0005); one migration hardened (0004, see 137/140); two Low observations documented
with recommendations rather than risky blind changes.
