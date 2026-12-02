# 47 — roll_id Type/Identity Compatibility Investigation

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **Baseline:** `421f180`.
**Read-only investigation.** No workflow/schema/data change, no cast added, no connector registration, no live call, no Purchase work, no commit/push. Scope limited to `dispatch_items.roll_id`, `rolls.roll_id`, the loader join, and the production join.

## Verdict (summary)
The join `rolls r ON r.roll_id = di.roll_id` is **semantically correct** — both sides are meant to hold the *same* roll identity — but it is **physically broken by a column-type defect**: `dispatch_items.roll_id` is declared **`integer`** while the roll identity domain is an **alphanumeric string** (`rolls.roll_id` = `varchar(50)`). An integer column cannot hold or match an alphanumeric roll id. The smallest safe correction is a **schema change** (`ALTER COLUMN dispatch_items.roll_id TYPE varchar(50)`), which is **out of scope here and NOT applied**. The identical defect exists in production (`dispatch.repository.js`), so no source change should be made until verified against a real DB. **DB verification: NOT RUN** (no isolated database reachable this session).

---

## STEP 1 — Schema verification

### 1a. Baseline schema — CONFIRMED
| Column | Declared type | Evidence |
|---|---|---|
| `dispatch_items.roll_id` | **`integer`** | `schema/00_baseline_schema.sql:571` (`roll_id integer,`) |
| `rolls.roll_id` | **`character varying(50)` NOT NULL** (table PK) | `schema/00_baseline_schema.sql:1904` |

Supporting: `dispatch_items.roll_id` has **no** foreign key to `rolls` (only `dispatch_id`→challans CASCADE `:4865-4866` and `fg_id`→finished_goods `:4873-4874`). `rolls.fabric_item_id`→`items(item_id)` FK exists (`:5102-5106`).

### 1b. Migration source — CONFIRMED (not schema drift; the integer type is intentional)
`migration_dispatch_types.js:30-34` adds the column explicitly as integer:
```
ALTER TABLE dispatch_items
  ADD COLUMN IF NOT EXISTS item_type VARCHAR(20) DEFAULT 'FG',
  ADD COLUMN IF NOT EXISTS roll_id   INTEGER,          <-- declared INTEGER
  ADD COLUMN IF NOT EXISTS lot_id    INTEGER,
  ...
```
Contrast — when another table legitimately references rolls it uses the matching type **with a real FK**: `migration_quality_inspection.js:21` → `roll_id VARCHAR(50) REFERENCES rolls(roll_id) ON DELETE CASCADE`. This is the correct pattern; `dispatch_items` does not follow it.

No migration anywhere alters `dispatch_items.roll_id` back to a string type (searched all `migration_*.js`, `migrations/`, `schema/*.sql`).

### 1c. Isolated local/test DB — NOT INSPECTED (unreachable)
No PostgreSQL server is reachable from this container: `psql` client exists but nothing listens on 5432, there are no DB env vars, and the user's isolated `dhown_mes_local` lives on their laptop, which is not attached this session. **Types 1a/1b are CONFIRMED from source; the deployed/live column type is INFERRED to match the baseline+migration (both say `integer`) but is UNVERIFIED against a running database.**

### 1d. Production — NOT CONNECTED (per task rule)
No already-authorized read-only production schema mechanism was used; production was not contacted.

---

## STEP 2 — Data / identity-domain compatibility

### 2a. `rolls.roll_id` domain = alphanumeric composite string — CONFIRMED
Generated in `src/lib/rolls.js:32`:
```
const roll_id = `${prefix}-${machine_id}${fabricPart}${gaugePart}-${datePart}-${shift}-${seq}`;
```
With `prefix` default `DHM` (`:26`), `datePart` = `YYYYMMDD` (`:12`), `seq` zero-padded (`:29`) — e.g. **`DHM-SJ03-COT-G24-20260115-A-001`**. This is unambiguously **non-numeric** (letters + hyphens). Stored in `rolls.roll_id varchar(50)` (the PK).

### 2b. What the code stores in `dispatch_items.roll_id` = that SAME alphanumeric value — CONFIRMED
In the GREIGE dispatch write path, the one `item.roll_id` value is used consistently as the alphanumeric roll key:
- `dispatch.repository.js:120` — `SELECT ... FROM rolls r WHERE r.roll_id=$1` with `[item.roll_id]` (varchar=varchar via bound param — works).
- `dispatch.repository.js:163-168` — `INSERT INTO dispatch_items (... roll_id ...) VALUES ($1,$2,...)` with `item.roll_id` as `$2`.
- `dispatch.repository.js:169` — `UPDATE rolls SET warehouse_status='DISPATCHED' WHERE roll_id=$1` with `[item.roll_id]`.

So the **intended identity domains are identical** (`dispatch_items.roll_id` is meant to equal `rolls.roll_id`). The defect is purely that the *column type* chosen for `dispatch_items.roll_id` (integer) cannot represent that domain.

### 2c. Consequence — the write itself is incompatible
Inserting an alphanumeric value such as `DHM-SJ03-COT-G24-20260115-A-001` into an `integer` column raises `ERROR: invalid input syntax for type integer` at **INSERT** time (`dispatch.repository.js:163`). This means, on a schema matching the baseline, GREIGE dispatch *creation* fails before any read/join is reached. (Possible real-world explanations, unverifiable offline: GREIGE dispatch is rarely/never used; or the deployed column was manually altered to varchar; or legacy roll ids were numeric. See Step-5 uncertainty.)

### 2d. Existing conversion elsewhere? — NONE found
No code casts `dispatch_items.roll_id`/`rolls.roll_id` (no `::text`/`::int` on either, no `CAST(... roll_id ...)`). The only nearby cast is unrelated: `src/lib/profitability.js:89` casts `rolls.roll_id::text` for a `cost_entries.reference_id` comparison — evidence that `rolls.roll_id` is treated as text, reinforcing 2a.

### 2e. Safe cast / alternate join supported? — NO cast is appropriate
A cast would only paper over the type defect. `di.roll_id::text = r.roll_id` cannot work because the integer column cannot even hold the alphanumeric identity (2c); and `r.roll_id::int = di.roll_id` would error on real alphanumeric roll ids. **Do not add a cast.** The identity is the same domain; the column type is simply wrong.

---

## STEP 3 — Exact SQL join behaviour

Loader: `dispatch-loader.js:39` — `LEFT JOIN rolls r ON r.roll_id = di.roll_id`.
Production: `dispatch.repository.js:34` — `LEFT JOIN rolls r ON r.roll_id = di.roll_id` (GREIGE branch only; YARN joins `yarn_lots ON lot_id` `:42`, FG joins `finished_goods ON fg_id` `:50`).

Against the baseline types this is `varchar = integer`. PostgreSQL has **no implicit operator** for `character varying = integer`, so the query raises `ERROR: operator does not exist: character varying = integer` at execution. If the column were varchar (the correct type), the comparison would be a normal, correct string-equality join needing no cast.

**Is production affected?** **Yes — identically.** `dispatch.repository.js:34` carries the same join, and additionally the GREIGE INSERT at `:163-168` cannot store an alphanumeric roll id in the integer column. The loader did not introduce the problem; it faithfully mirrors the production relationship, so the defect is pre-existing and shared.

---

## STEP 4 — Testing

**DB verification: NOT RUN.** No isolated/test PostgreSQL is reachable from this session (Step 1c). The exact loader query was therefore **not** executed against a real database. The DB-free fixture tests (`busy-dispatch-loader.test.js`) pass but cannot validate this join: the fake `db.query` pattern-matches SQL text and returns fixtures (`:11-19`) and uses a string `roll_id:'R1'` that does not reflect the integer column — so they give no signal on type compatibility. Per the task, I did not rely on them to clear this item.

---

## STEP 5 — Recommendation

### Proven relationship
- Intended identity: `dispatch_items.roll_id` **=** `rolls.roll_id`, both the **alphanumeric** roll key (CONFIRMED from code: `rolls.js:32`, `dispatch.repository.js:120/163/169`).
- Defect: `dispatch_items.roll_id` is declared **`integer`** (CONFIRMED: baseline `:571`, `migration_dispatch_types.js:33`), which cannot hold or match that key.

### Smallest safe correction — DO NOT APPLY HERE (schema change, out of scope)
A single column-type migration, mirroring the proven-correct pattern in `migration_quality_inspection.js:21`:
```sql
-- proposed only; NOT executed; requires its own approved migration + data check
ALTER TABLE dispatch_items ALTER COLUMN roll_id TYPE varchar(50) USING roll_id::varchar;
-- optionally add the missing FK once data is proven clean:
-- ADD CONSTRAINT dispatch_items_roll_id_fkey FOREIGN KEY (roll_id) REFERENCES rolls(roll_id);
```
After that, **both** the loader join (`dispatch-loader.js:39`) and the production join (`dispatch.repository.js:34`) become correct **with no cast and no application-code change**. No cast should be added to either join.

### No source code changed
The identity relationship is established (same alphanumeric domain), but the fix is a schema migration that is explicitly out of scope, and the column-type incompatibility is **not** resolvable in application code without a cast (which this investigation rejects). Therefore **no source code was altered** and no cast was introduced, per the task's stop condition.

---

## Remaining uncertainty
1. **Deployed column type (UNVERIFIED).** Baseline + migration both say `integer`; the live/test DB column type was not read (no DB reachable). If a deployed environment has already altered it to `varchar`, the join works there today and only the baseline/migration source needs correcting — must be checked against the isolated DB when online.
2. **Whether GREIGE dispatches exist/succeed in production.** If the integer column is real, GREIGE inserts (`:163`) would fail on alphanumeric roll ids; the frequency of GREIGE dispatch use and whether it has ever succeeded is unknown offline.
3. **Historical numeric roll ids.** If older rolls once used numeric ids, legacy `dispatch_items.roll_id` integers could exist; a type migration's `USING roll_id::varchar` must be validated against actual data before running.

**Next step requires the isolated `dhown_mes_local` (or another sanctioned test DB) online** to: read `information_schema.columns` for both columns, and run the exact join read-only against seeded GREIGE data. Until then this item stays a confirmed-by-source, unverified-against-DB blocker.

---
*Read-only; no schema/data/workflow change; no cast added; no source modified; connector not registered; no live call; new uncommitted report only. Stop — identity domain proven from source, column-type fix is a schema change out of scope, DB verification NOT RUN.*
