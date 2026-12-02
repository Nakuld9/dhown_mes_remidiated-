# 49 — roll_id Migration: Isolated Test Results

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **Repo HEAD:** `421f180` (unchanged).
Implements the plan in report 48 **in an isolated scratch database only**. No production connection, no deployment, no commit/push, no FK, no index, no workflow change, no DocBridge/Purchase change. Reports 47 and 48 unchanged.

## Outcome
**PASS.** The migration converts `dispatch_items.roll_id` `integer → varchar(50)` losslessly, preserves all data and NULLs, touches no other table, and makes GREIGE dispatch + the Sales Dispatch loader + the stock ledger work end-to-end with a real alphanumeric roll id. Full regression (366 jest tests) and four DB-backed e2e suites pass.

---

## 1. Isolated database identity (Stage 1)
- **Target:** `dhown_mes_scratch` — a **newly created, ephemeral** PostgreSQL 18 cluster in this container, data dir `/var/lib/postgresql/scratch_pgdata`, listening **127.0.0.1:55432** only, local `trust` auth (no production credentials).
- **Confirmed NOT** `dhown_mes` and **NOT** `vdknits_mes`. Not the laptop's `dhown_mes_local` (unattached this session); a scratch DB was used per the approved "newly approved isolated scratch database" option.
- Schema built to the app's real shape: baseline `schema/00_baseline_schema.sql` (63 tables) → the full `ensure*()` boot sequence from `server.js` (37 steps, 0 failures → 150 tables) → the one legacy `migration_quality_inspection.js` (creates `quality_inspections`, which `ensure*()` does not). The DocBridge connector was **not** registered; no live call was made.

## 2. Before / after column type (Stage 4.1, 4.4)
| | `dispatch_items.roll_id` |
|---|---|
| **Before** | `integer` (no length) |
| **After** | `character varying(50)` |
Confirmed via `information_schema.columns`.

## 3. Migration result (Stage 2 + run)
- File created: `backend/migrations/0001-dispatch-items-roll-id-to-varchar.js` — `ALTER TABLE dispatch_items ALTER COLUMN roll_id TYPE varchar(50) USING roll_id::varchar`, with a pre-check (abort if column missing; idempotent no-op if already varchar) and a post-check (throws, rolling back, unless varchar(50)). `down()` is a documented no-op (rollback = backup restore).
- Applied through the **real framework** (`src/db/migrate.run`): `baseline recorded (20 pre-existing scripts)`, then `applied 0001-... (24ms)`; result `[{"status":"applied","ms":24}]`.
- `migrate:status` after: **applied=2** (legacy baseline row + `0001`), **pending=[]**.
- **Transactional:** runs in the runner's own `BEGIN/COMMIT`. **Idempotent:** a second `migrate.run` returned `[]` (already recorded); the `up()` guard is also a no-op if re-pointed at an already-varchar DB.
- Ordering/startup inspected: runner discovers `migrations/` files matching `/^\d+.*\.js$/` in filename order, runs **after** `ensure*()`, **auto-applies at boot** via `server.js:1004` (see §9 risk 1).

## 4. Data-preservation checks (Stage 4.2, 4.5, 4.6)
Pre-migration probe rows seeded into `dispatch_items` (parent challan `PROBE-DC-001`): one integer `roll_id=123`, one `roll_id=NULL`.
| Check | Pre | Post |
|---|---|---|
| total rows | 2 | 2 |
| non-null roll_id | 1 | 1 |
| null roll_id | 1 | 1 |
| integer `123` | `123` (integer) | **`'123'` (character varying)** — value preserved |
| NULL | NULL | **NULL** — preserved |
Lossless as predicted (`integer::varchar` never truncates; NULLs unaffected).

## 5. No unrelated table/data modified (Stage 4.12)
Exact row counts of **all 150 base tables** captured before and after `migrate.run` and diffed. The **only** difference: table `schema_migrations` appears post-run with 2 rows — the migration ledger itself (baseline + `0001`), created by the runner's `ensureTable()`. **Every application table is byte-identical** (same exact row counts). The migration altered one column on one table and wrote its own bookkeeping row; nothing else.

## 6. GREIGE dispatch result (Stage 4.7, 4.8, 4.9)
Seeded a fabric item (`items.item_code='COT-30S'`, `item_id=25`) and a synthetic **alphanumeric** roll `rolls.roll_id='DHM-SJ03-COT-G24-20261202-A-001'` with `fabric_item_id=25`, `warehouse_status='GREIGE'`. Then ran a real GREIGE dispatch through the **actual** `dispatch.service.create` → `dispatch.repository` (real `postToLedger`), as the project's own e2e tests do.
- `create.badRequest = null` → **dispatch succeeded** (this insert **fails** on the un-migrated integer column — the defect reproduced earlier).
- `dispatch_number = DC-26-27-001` (FY sequence intact).
- Dispatch line `roll_id = 'DHM-SJ03-COT-G24-20261202-A-001'`, `=== seeded roll id` **true**, `pg_typeof = character varying` → **complete alphanumeric id stored, untruncated**.
- Repository GREIGE read join (`dispatch.repository.js:34`) resolved the roll: `roll_fabric = COTTON 30s`.
- `rolls.warehouse_status = DISPATCHED` → existing dispatch side effect preserved.

## 7. Loader result (Stage 4.7, 4.10)
Ran the real `createDispatchLoader(pool).loadDispatchForSale('DC-26-27-001')`:
- Item identity **fully resolved** via `roll_id → rolls.fabric_item_id → items`: `resolved_item_name = 'COTTON 30s GREIGE'`, `item_ref = {source:'ROLL', roll_id:'DHM-...-001', fabric_item_id:25, item_code:'COT-30S'}`, `unit = 'KG'`.
- `status = MANUAL_REVIEW` with the **single** reason `UNRESOLVED_CUSTOMER_IDENTITY` (partner_id not set). This is the **pre-existing free-text-customer data gap** (reports 46/47), **orthogonal to this migration** — the roll/item resolution that the migration fixes works perfectly. (The loader correctly refuses to infer the party from free text; it was not asked to populate partner_id.)

## 8. Stock-ledger verification (Stage 4.11)
Real `ledgerOut` → one `stock_ledger` row: `doc_type=DISPATCH`, `doc_id=DC-26-27-001`, `movement_type=OUT`, `quantity=50.000`, `uom_code=KG`, `warehouse_id=9` (FG-STORE). Quantity/UOM/warehouse exactly as the existing dispatch behaviour defines; the migration did not alter ledger logic.

## 9. Regression results (Stage 5) — actual counts
| Suite | Command | Result |
|---|---|---|
| Full backend (DB-free jest) | `npx jest` | **30 suites / 366 tests — all pass** |
| Dispatch loader (subset) | `npx jest test/busy-dispatch-loader.test.js` | **11 / 11 pass** |
| Migration framework e2e | `node tests/migrate.e2e.js` (scratch) | **All checks passed** (fingerprint changes/reverts, retry-on-fail) |
| Dispatch DC e2e | `node tests/dispatch-dc.e2e.js` (scratch) | **All passed** (JOBWORK create/return via real service+repo) |
| Dispatch invoice e2e | `node tests/dispatch-invoice.e2e.js` (scratch) | **All passed** |
| Accounting e2e (uses the corrected fixture) | `ACCT_TEST_DB=dhown_mes_scratch node tests/accounting.e2e.js` | **All passed** — validates the `dispatch_items.roll_id='90001'` insert + costing join against the varchar column |

## 10. Source changes made (repo)
- **New:** `backend/migrations/0001-dispatch-items-roll-id-to-varchar.js` (the migration; untracked).
- **Modified:** `backend/tests/accounting.e2e.js` — two lines represent the roll id as text to match the varchar column, consistent with the test's own `cost_entries.reference_id='90001'` costing join:
  - `:367` insert `VALUES ($1,90001,10)` → `VALUES ($1,'90001',10)`
  - `:518` cleanup `WHERE roll_id=90001` → `WHERE roll_id='90001'`
  (No assertions weakened, no errors suppressed; the `.catch` on the cleanup was pre-existing and left as-is.)
- No other source, schema, config, or report changed. Reports 47/48 untouched. HEAD still `421f180`. Nothing committed or pushed.
- Scratch-only harnesses live in the session scratchpad (not in the repo).

## 11. Remaining production rollout risks
1. **Auto-apply at boot.** Merging `0001` applies it on the next restart with no human gate (`server.js:1004`). `ALTER COLUMN TYPE` takes an ACCESS EXCLUSIVE lock and rewrites the table; trivial on a small `dispatch_items`, but should be a **scheduled** deploy with a fresh backup.
2. **Historical data semantics.** Any pre-existing integer `roll_id` becomes a numeric **string** ('123') that still will not match an alphanumeric `rolls.roll_id` — the migration does not retro-link old rows (they were already orphaned). Run report 48 §4 query 3 on each real DB to decide null/backfill/leave. The migration deliberately changes no data values.
3. **Two-tenant drift.** Two firms share the codebase; the deployed column type may already differ per environment (report 47). The `up()` no-ops when already varchar, so it is safe either way, but run `migrate:status` per tenant to confirm convergence.
4. **FK still absent (by design).** No `dispatch_items.roll_id → rolls(roll_id)` FK was added; invalid roll ids can still be written. Adding it later is a separate approval-gated migration after a data audit (reports 48 §3/§9).
5. **Loader still MANUAL_REVIEW until partner identity is solved.** This migration unblocks item/roll resolution; a READY Sale still needs the `partner_id` decision (reports 46/47) and the vendor/management config (receiver, tax type, series). Unrelated to the schema fix.
6. **GREIGE dispatch may never have worked in production** on the integer column — this test is the first proof it works once corrected; confirm operational history and consider an added GREIGE e2e before rollout.

---
*Isolated scratch DB only (`dhown_mes_scratch`, 127.0.0.1:55432); no production connection, deployment, FK, index, workflow, DocBridge or Purchase change; migration + one test fixture are new/uncommitted; reports 47/48 unchanged. Stopped after isolated verification. No commit. No push.*
