# 48 — dispatch_items.roll_id Schema Migration Plan (INTEGER → VARCHAR(50))

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **Baseline:** `421f180`.
**IMPACT ASSESSMENT ONLY.** No source changed, no migration created/run, no DB altered, no production connection, no workflow/DocBridge/Purchase change, no commit/push. Builds on reports 46–47.

## Executive summary
`dispatch_items.roll_id` is declared **`integer`**; the roll identity domain is an **alphanumeric** `varchar(50)` (`rolls.roll_id`, the PK). The fix is a one-column type change to `varchar(50)` using the project's **already-proven** conversion pattern (`USING roll_id::varchar`, used verbatim for `sales_return_items.roll_id` in `schema.js:1226`). The forward migration is **lossless and low-risk** (an integer column cannot contain alphanumerics, so nothing is truncated; NULLs stay NULL; no FK or index references the column). It requires **no application-code change to the dispatch read/write/join paths** — those already pass the alphanumeric value and only fail today because of the column type. Two **test-code** touchpoints and a historical-data audit are the real follow-ups. **Not implemented; awaiting approval.**

---

## 1. Complete dependency inventory

### 1a. Columns named `roll_id` in the schema (only ONE is in scope)
| Table.column | Type | In scope? | Evidence |
|---|---|---|---|
| **`dispatch_items.roll_id`** | **`integer`** | **YES — the defect** | baseline `:571`; `migration_dispatch_types.js:33` |
| `rolls.roll_id` | `varchar(50)` NOT NULL (PK) | No (the target domain — unchanged) | baseline `:1904`, PK `:4322` |
| `batch_rolls.roll_id` | `varchar(100)` NOT NULL, UNIQUE | No | baseline `:146`, UNIQUE `:3762` |
| `subcontract_receipt_items.new_roll_id` | `varchar(50)` | No | baseline `:2170` |
| `sales_return_items.roll_id` | `varchar(40)` (already converted) | No — **precedent** | `schema.js:1226` |
| `quality_inspections.roll_id` | `varchar(50)` REFERENCES rolls | No | `migration_quality_inspection.js:21` |
| `roll_quarantine_log` / `lot_allocation_rolls` / others | `varchar(40/50/60)` | No | `schema.js:1259,1299,1611` |

Only `dispatch_items.roll_id` is mistyped; every other `roll_id` is already a varchar.

### 1b. Foreign keys & indexes involving either column
- **`dispatch_items.roll_id`:** **no FK**, **no index**. The only dispatch_items index is on `dispatch_id` (`idx_dispatch_items`, baseline `:4590`, `migration_warehouse.js:149`). No other table references `dispatch_items.roll_id`. → **nothing to drop/recreate.**
- **`rolls.roll_id` (PK, not being changed):** referenced by `quality_inspections`, `lot_allocation_rolls` (FK registry `schema.js:1510`), `batch_rolls` (UNIQUE). Untouched by this migration.

### 1c. Every query touching `dispatch_items.roll_id` (exhaustive)
| # | File:line | Operation | Depends on INTEGER? | Effect of change |
|---|---|---|---|---|
| 1 | `src/repositories/dispatch.repository.js:34` | GREIGE read `LEFT JOIN rolls r ON r.roll_id = di.roll_id` | No (needs varchar to work) | **FIXED** — join becomes valid varchar=varchar |
| 2 | `src/repositories/dispatch.repository.js:164-168` | GREIGE `INSERT INTO dispatch_items (... roll_id ...)` with alphanumeric `item.roll_id` | No (currently fails) | **FIXED** — insert succeeds |
| 3 | `src/lib/busy/dispatch-loader.js:39` | same join as #1 (new loader) | No | **FIXED** |
| 4 | `src/lib/accounting/mes-events.js:132-133` | costing: `SELECT DISTINCT di.roll_id::text FROM dispatch_items di WHERE di.roll_id IS NOT NULL` → matches `cost_entries.reference_id` | No — `::text` valid for both types | **Compatible; also repaired**: `varchar::text` yields the real alphanumeric id, which matches `cost_entries.reference_id` (cf. `profitability.js:89` `rolls.roll_id::text`). Today the integer→text value ('123') cannot match an alphanumeric reference, so roll-level dispatch costing is silently wrong. |
| 5 | `src/routes/traceability.routes.js:71,174` | `FROM dispatch_items di JOIN dispatch_challans dc ON dc.dispatch_id=di.dispatch_id WHERE di.fg_id=$1` (selects `di.*`) | No — joins on dispatch_id/fg_id; reads roll_id as a value | **Unaffected** (reads a varchar instead of integer) |

**No query anywhere performs integer arithmetic/SUM/MAX/range/`nextval` on `dispatch_items.roll_id`.** The sole cast is `::text` (#4), valid for both types. → **no working production query regresses.**

### 1d. Application routes/services that WRITE a dispatch roll id
- **Only** `src/repositories/dispatch.repository.js` (GREIGE branch, `:164`), reached via `POST /` dispatch create → `dispatch.service.js` → repository. The written value is `item.roll_id`, the alphanumeric `rolls.roll_id` (read at `:120`, updated at `:169`). The FG branch (`:109`) and YARN branch (`:184`) do **not** write `roll_id`. No other writer of `dispatch_items.roll_id` exists.
- Related but **different tables** (out of scope, already varchar): `sales_return_items.roll_id` (`returns.js:170-174`), `quality_inspections.roll_id`, etc.

### 1e. Tests/fixtures using NUMERIC roll ids
- **`tests/accounting.e2e.js:518`** — `DELETE FROM public.dispatch_items WHERE roll_id=90001` (numeric literal, inside `.catch(()=>{})`). This is the **only** numeric `dispatch_items.roll_id` usage. After the change it becomes `varchar = integer` → errors, but the error is swallowed, so the cleanup silently no-ops. **Requires a one-line test fix** to `roll_id='90001'`.
- `test/busy-dispatch-loader.test.js:23` already uses a **string** `roll_id:'R1'` (fake db, no type enforcement) — consistent with varchar; no change.
- `tests/dispatch-invoice.e2e.js:40` inserts an FG line **without** roll_id — unaffected. Other e2e suites referencing `roll_id` use `rolls.roll_id` (varchar) and are unaffected.

### 1f. Reporting / stock-ledger / costing affected
- **Costing:** item #4 (`mes-events.js`) is the roll-level dispatch cost lookup; today effectively broken for alphanumeric rolls, repaired by the change (future rows only).
- **Stock ledger:** dispatch posts an **aggregate** `stock_ledger` row keyed by `dispatch_number`/`warehouses.code='FG-STORE'` (per report 46), **not** by `dispatch_items.roll_id`. → **stock ledger unaffected.**
- **Traceability report:** item #5 — unaffected.

---

## 2. Migration framework (ordering, rollback, auto-run, prior type-change pattern)

- **Runner:** `src/db/migrate.js`. `listFiles()` (`:53-57`) reads `backend/migrations/`, filters `/^\d+.*\.js$/`, applies in **filename (numeric-prefix) order**, each migration a JS module exporting `up(client)` (optional `down`). `migrations/knitting_structures.sql` is **not** picked up (no numeric prefix / `.js`) — reference only. **No numeric `.js` migration exists yet; this would be `0001-...`.**
- **Transactions:** each migration runs in its own `BEGIN/COMMIT`; a throw rolls that migration back and **halts** the run (`:140-160`). Applied rows recorded in `schema_migrations` with a **checksum**; editing an applied file triggers a **drift warning** (`README`, `:124-128`). Never edit after applying — add a new one.
- **Auto-run at boot:** `server.js:1004` `await migrate.run({ by: 'boot' })`, **after** the `ensure*()` steps (`server.js:969+`). So a merged migration **auto-applies on next server start** — no manual step, but also no human gate unless deployment adds one.
- **ensure*() interaction:** no `ensure*()` function defines or re-types `dispatch_items.roll_id` (only `schema.js:1095` adds `hsn_code`). So the type change will **not be clobbered** on subsequent boots. The legacy `migration_*.js` are recorded as a single baseline row and never re-run (`:93-104`).
- **Proven type-change precedent (same defect, same fix):** `src/db/schema.js:1223-1226`
  ```sql
  -- rolls.roll_id is the printed roll number, a varchar, not a serial. This
  ALTER TABLE sales_return_items ALTER COLUMN roll_id TYPE VARCHAR(40) USING roll_id::varchar;
  ```
  plus `wa_quotes`/`wa_conversations`/`crm_leads` `ALTER COLUMN ... TYPE` at `:847,863,864`. The conversion idiom `USING roll_id::varchar` is already in production use.
- **Rollback convention (`README`, migrate.js header):** `down()` exists but is **not** the real rollback; destructive changes are reversed by **restoring a backup** (`docs/DISASTER_RECOVERY.md`, rehearsed). A `down()` that narrows a type is an untested destructive path and should not be relied on.

---

## 3. Proposed migration (NOT CREATED — text only)

File (to be created on approval): `backend/migrations/0001-dispatch-items-roll-id-to-varchar.js`

```js
// 0001-dispatch-items-roll-id-to-varchar.js
// Fix: dispatch_items.roll_id was INTEGER but holds the alphanumeric rolls.roll_id
// (varchar(50) PK). Widen the column so GREIGE dispatch inserts/joins work.
// Lossless forward: integer::varchar never truncates; NULLs stay NULL. No FK/index
// references this column, so nothing is dropped/recreated. Mirrors the proven
// sales_return_items conversion (src/db/schema.js:1226).
module.exports = {
  async up(client) {
    // PRE-CHECK (abort if anything unexpected): column must be integer and have no FK.
    const col = await client.query(`
      SELECT data_type FROM information_schema.columns
       WHERE table_schema='public' AND table_name='dispatch_items' AND column_name='roll_id'`);
    if (!col.rows.length) throw new Error('dispatch_items.roll_id not found — aborting');
    if (col.rows[0].data_type === 'character varying') return; // already fixed in this env — no-op

    // The change (idempotent-safe: only runs when still integer).
    await client.query(
      `ALTER TABLE dispatch_items ALTER COLUMN roll_id TYPE varchar(50) USING roll_id::varchar`);

    // POST-CHECK: confirm the new type.
    const after = await client.query(`
      SELECT data_type, character_maximum_length FROM information_schema.columns
       WHERE table_schema='public' AND table_name='dispatch_items' AND column_name='roll_id'`);
    if (after.rows[0].data_type !== 'character varying' || after.rows[0].character_maximum_length !== 50) {
      throw new Error('post-check failed: dispatch_items.roll_id is not varchar(50)'); // rolls back the tx
    }
  },

  // Intentionally a no-op. Reverting to integer is destructive (alphanumeric roll
  // ids cannot cast to int) — rollback is by backup restore (DISASTER_RECOVERY.md).
  async down() {},
};
```

**Deliberately NOT included in this migration:**
- **No new FK** `dispatch_items.roll_id → rolls(roll_id)`. One is not currently defined (baseline has none; it is absent from the `ensureFinancialConstraints` FK registry `schema.js:1500-1512`). Adding it (ON DELETE RESTRICT, like the registry) would require every existing `roll_id` to be a valid `rolls` PK or NULL and would block roll deletion — see §5/§8. Treat as a **separate, approval-gated** step after a data audit.
- **No index** on `roll_id` unless/until a FK is added (then add the supporting index alongside, per the registry's own rule at `schema.js:1514`).

---

## 4. Pre- / post-migration validation (run against the isolated DB)

**Pre (read-only, before applying):**
```sql
-- 1. confirm the current type really is integer in THIS environment
SELECT data_type FROM information_schema.columns
 WHERE table_name='dispatch_items' AND column_name='roll_id';            -- expect: integer
-- 2. how many rows carry a non-null roll_id, and are any non-numeric already? (should be impossible in int)
SELECT count(*) AS total, count(roll_id) AS with_roll FROM dispatch_items;
-- 3. do existing integer roll_ids correspond to any real roll? (expected: none — domain mismatch)
SELECT di.roll_id, count(*) FROM dispatch_items di
  LEFT JOIN rolls r ON r.roll_id = di.roll_id::text   -- cast FOR THE CHECK ONLY
 WHERE di.roll_id IS NOT NULL AND r.roll_id IS NULL GROUP BY di.roll_id;  -- lists orphaned legacy ids
-- 4. confirm no FK/index references the column
SELECT conname FROM pg_constraint WHERE conrelid='dispatch_items'::regclass AND contype='f';
```
**Post (after applying):**
```sql
SELECT data_type, character_maximum_length FROM information_schema.columns
 WHERE table_name='dispatch_items' AND column_name='roll_id';            -- expect: character varying, 50
-- functional proof on seeded data:
--  a) a GREIGE dispatch insert with a real alphanumeric roll_id now succeeds;
--  b) the repository join (dispatch.repository.js:34) and loader (dispatch-loader.js:39) return the roll;
--  c) npm run migrate:status fingerprint changes only dispatch_items.roll_id's data_type.
```

---

## 5. Rollback plan & limitations
- **Forward is lossless**, so the expected path is "do not roll back." If rollback is nonetheless required:
  - **Primary (per project convention):** restore the pre-migration backup (`docs/DISASTER_RECOVERY.md`, rehearsed/timed). This is the supported story.
  - **`down()` is a no-op by design.** Reverting `varchar → integer` is **destructive and will fail** once any correct alphanumeric roll id has been written (`'DHM-SJ03-...'::integer` errors), and would corrupt/lose those ids. Do not use a narrowing `down()`.
- **Limitation:** once the app starts writing alphanumeric roll ids into the widened column, point-in-time rollback to before the migration also discards those dispatches — so rollback window is effectively "before the first real GREIGE dispatch post-migration."

---

## 6. Test strategy (isolated DB)
**Safe to test in isolation — DB verification for THIS report was NOT RUN (no DB reachable this session; `dhown_mes_local` is on the unattached laptop).** Recommended on the isolated `dhown_mes_local`:
1. `npm run migrate:status` → record fingerprint; confirm `0001-...` pending.
2. Seed: one roll via the normal roll flow (alphanumeric `rolls.roll_id`), then one **GREIGE** `POST /` dispatch referencing it. On the un-migrated DB this should fail at insert (`invalid input syntax for integer`) — captures the baseline defect.
3. `npm run migrate` → applies `0001`; run the §4 post checks.
4. Re-run the GREIGE dispatch → insert succeeds; `GET /:id` (repository join) and the loader both resolve the roll→`fabric_item_id`→`items` path.
5. Regression: `npx jest` (DB-free, 366) + the dispatch e2e suites in `package.json` (`tests/dispatch-dc.e2e.js`, `tests/dispatch-invoice.e2e.js`, `tests/accounting.e2e.js`, `tests/migrate.e2e.js`) against the isolated DB. Fix `tests/accounting.e2e.js:518` first (see §7).
6. `npm run migrate` a second time → must be a clean no-op (idempotent guard in `up`).

---

## 7. Application / test code that must change alongside (small)
- **Required (test):** `tests/accounting.e2e.js:518` `roll_id=90001` → `roll_id='90001'` (varchar comparison; currently error-swallowed, so the cleanup silently stops working otherwise).
- **Not required (dispatch runtime):** `dispatch.repository.js:34/164`, `dispatch-loader.js:39`, `mes-events.js:132` all work **as-is** once the column is varchar — the type change is self-sufficient for the dispatch read/write/join. **Point 7 answer: no dispatch application-code correction is needed beyond the schema change.**
- **Recommended (coverage gap, not a correction):** add a GREIGE-dispatch e2e. The evidence (integer column vs alphanumeric insert) suggests GREIGE dispatch may **never have succeeded in production**; there is currently no e2e exercising `dispatch.repository.js:116-169`.

---

## 8. Production deployment risks
1. **Auto-apply at boot.** `migrate.run({by:'boot'})` means merging `0001` applies it on the next restart with no human gate. `ALTER COLUMN TYPE` takes an **ACCESS EXCLUSIVE lock** and rewrites the table; on a small `dispatch_items` this is sub-second, but it briefly blocks dispatch reads/writes during boot. Low risk here, but should be a **scheduled** deploy.
2. **Historical data semantics.** Any pre-existing integer `roll_id` becomes a numeric **string** ('123') that still won't match an alphanumeric `rolls.roll_id` — the migration does **not** retro-link old rows (they were already orphaned). A **data audit** (§4 query 3) must decide whether such rows exist and whether to null/backfill them. The migration deliberately does not touch data values.
3. **Two-tenant drift.** The codebase serves 2 firms (migrate.js header). The deployed column type may already differ per environment (report 47 uncertainty). The `up()` no-ops when already varchar, so it is safe either way, but **run `migrate:status` on each tenant** to confirm the fingerprint converges.
4. **FK deferred.** Not adding the FK means bad roll ids can still be written; this is the conservative choice until data is audited. Adding it later is a second approval-gated migration.
5. **Backup-based rollback only** for anything after the first post-migration dispatch (§5).

---

## 9. Items requiring management / approval
- **Approve the schema change itself** (`dispatch_items.roll_id` → `varchar(50)`) and that it may **auto-apply at boot** — or require a gated/scheduled run.
- **Historical-data decision:** if legacy integer `roll_id` rows exist, decide null vs backfill vs leave (per §4 query 3 results).
- **FK decision:** whether to later add `dispatch_items.roll_id → rolls(roll_id)` (ON DELETE RESTRICT + index), accepting that it blocks roll deletion and needs clean data.
- **GREIGE dispatch history:** confirm whether GREIGE dispatch is used in production and whether its apparent non-functioning (integer column) has masked an operational gap.
- **Isolated-DB test sign-off** before any production rollout (§6), since no DB verification was possible in this session.

---
*Impact assessment only. No source/schema/data/DB change; migration proposed as text, not created or run; no connector/DocBridge/Purchase change; no live call; new uncommitted report only. Identity domain proven from source (report 47); forward migration assessed low-risk and lossless; DB verification NOT RUN. Stop — awaiting approval.*
