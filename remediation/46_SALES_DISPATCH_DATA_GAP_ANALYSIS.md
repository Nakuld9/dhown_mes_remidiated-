# 46 — Sales/Dispatch → BUSY (DocBridge Sale): MES Data-Gap Analysis

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **Baseline:** `421f180`.
**Read-only investigation.** No MES workflow/schema change, no new columns/migrations, no Purchase work touched, DocBridge connector not registered/activated, no live API call, no commit/push. Every mapping below cites the **actual** table.column verified in source.

## Verified source paths
- **Dispatch header `dispatch_challans`** (`backend/schema/00_baseline_schema.sql`): `dispatch_id` PK, `dispatch_number` (UNIQUE, NOT NULL), `customer_name` (NOT NULL, free text), `customer_contact`, `partner_id`→`partners` (FK exists), `dispatch_date`, `dispatch_type`, `total_weight_kg`, `total_taxable_value`, `total_gst`, `grand_total`, `notes`, `created_by`.
- **Dispatch lines `dispatch_items`**: `dispatch_id`→challan (CASCADE), `fg_id`→`finished_goods` (FK), `roll_id` (column, **no FK**), `lot_id` (column, no FK), `weight_kg`, `rate_per_kg`, `gst_rate`, `taxable_value`, `gst_amount`, `line_total`, `fabric_type`, `color_name`, `item_description`. **No `item_id`, no unit, no location column.**
- **Write path** (`dispatch.service.js` / `dispatch.repository.js`): request carries `customer_name` + `items[]`; repository `INSERT INTO dispatch_challans (dispatch_number, customer_name, customer_contact, vehicle_number, dispatch_date, total_weight_kg, notes, dispatch_type, created_by)` — **`partner_id` is NOT inserted** (verified: `partner_id` is never written by any dispatch route/service/repository). Line inserts: an **FG path** (`fg_id`, `fabric_type`, `color_name` from `finished_goods`), a **roll path** (`roll_id` from `rolls`), or an ad-hoc path (`fabric_type`/`item_description` only).
- **Routes** (`dispatch.routes.js`): `POST /` (create; wraps `busyEvents.captureMw('dispatch')`), `GET /`, `GET /:id`, `POST /:id/jobwork-return`, `DELETE /:id` (ADMIN). **There is no edit/update route** — but a dispatch can be **deleted**.
- **Masters:** `finished_goods` (`fg_id`, `fabric_type`, `color_name`, `location` text, `lot_no`; **no `item_id`**); `rolls.fabric_item_id`→`items(item_id)` (FK); `items.uom_id`→`uom`, `items.item_code`/`item_name`; `partners.partner_id`/`company_name`/`partner_code`.
- **Stock ledger on dispatch** (`dispatch.repository.js ledgerOut`): one aggregate row `stock_ledger{ doc_type:'DISPATCH', doc_id:dispatch_number, warehouse_id = warehouses.code='FG-STORE', movement_type:'OUT', uom_code:'KG', quantity:total_kg }`. So dispatches leave the single **FG-STORE** warehouse, unit **KG**.
- **BUSY capture** (`operational-events.js`): workflow `dispatch` → thin payload `{dhown_entity_id: dispatch_number, customer: customer_name, dispatch_type}`; flag OFF.

## Answers to the 8 questions
**1. Item master link per dispatch line — PARTIAL / not a single reliable FK.**
- No `dispatch_items.item_id`. Reachable paths: `roll_id`→`rolls.fabric_item_id`→`items` (gives `items.item_code`/`item_name`) **but** `roll_id` is unenforced and null on FG/ad-hoc lines; `fg_id`→`finished_goods` has **no** item link (only `fabric_type`/`color`). → reliable item-master identity exists **only for roll-sourced lines**; FG/ad-hoc lines carry just `fabric_type` (name). Mapping needs a resolver + **VENDOR CONFIRMATION** of the BUSY item-name match. *(Source: `dispatch_items.roll_id`, `rolls.fabric_item_id`, `items.item_name`; `dispatch_items.fg_id`, `finished_goods.fabric_type`.)*

**2. Unit of measure — derivable (KG) on the MES side.**
- Dispatch quantity is weight: `dispatch_items.weight_kg`; the dispatch ledger posts `uom_code='KG'`. So the MES UOM is unambiguously **KG**. Ambiguity is only on the BUSY side: the DocBridge item entry has **no unit field**, and `items.uom_id`→`uom` may be a different stocking unit. → MES UOM = KG (clear); how BUSY should receive it = **VENDOR/MANAGEMENT decision**. *(Source: `dispatch_items.weight_kg`, `dispatch.repository.js ledgerOut uom_code='KG'`, `items.uom_id`.)*

**3. Originating warehouse / material centre — derivable (FG-STORE).**
- Dispatches always go OUT of the warehouse `warehouses.code='FG-STORE'` (hardcoded in `ledgerOut`). A per-line secondary hint is `finished_goods.location` (text, via `fg_id`). → the originating MC is effectively **FG-STORE**; needs a name→BUSY material-centre mapping. *(Source: `warehouses.code='FG-STORE'` via `stock_ledger.warehouse_id`; `finished_goods.location`.)*

**4. Customer identity as a reliable FK — NO (gap).**
- `dispatch_challans.partner_id`→`partners` exists in schema **but is never populated** by the dispatch code; only free-text `dispatch_challans.customer_name` is stored. → party identity is **free text**, not a dependable FK. BigNext party resolution would have to match `customer_name` text to a BUSY ledger (fragile). *(Source: `dispatch_challans.customer_name` written; `partner_id` never written.)*

**5. Partial dispatches / order linkage — partial.**
- There is **no sales-order reference** on `dispatch_challans`/`dispatch_items` (no `so_id`/order column/FK). Multiple dispatches are distinguishable by distinct `dispatch_number`, but **cannot be linked to a sales order** or recognised as partials of one from the dispatch tables. *(Source: absence of any order column/FK on the dispatch tables.)*

**6. MES voucher number preserved — YES.**
- `dispatch_challans.dispatch_number` (UNIQUE, NOT NULL) → maps to DocBridge `transaction_number` and is carried **unchanged** end-to-end; it is also the `stock_ledger.doc_id` and the capture `dhown_entity_id`, giving a single stable key. *(Source: `dispatch_number`.)*

**7. All required BigNext fields without inventing accounting defaults — NO.**
- Derivable from MES: `transaction_number` (dispatch_number), `transaction_date` (dispatch_date), item `quantity/list_price/net_amount/tax_rate/tax_amount` (dispatch_items), `document_type/transaction_type=sale/9`.
- **Cannot be derived — must be supplied, not invented:** `receiver` (UUID), `transaction_tax_type` (GST classification), `transaction_series_name`; and effectively `party_name` (free-text match), `location_name` (FG-STORE→BUSY MC name), item UOM/GST split. These are **accounting-critical** → **VENDOR / MANAGEMENT** input required.

**8. Enrich capture event vs separate full-dispatch loader — LOADER is safer.**
- The capture payload is thin and the capture fires at creation only. A snapshot would (a) miss the line/join data, (b) not reflect a later **DELETE** (ADMIN route exists), and (c) require changing the capture write path. A **read-only full-dispatch loader** keyed by `dispatch_number` reflects the current persisted state (skips deleted/invalid), traverses the fg/roll→item and finished_goods.location joins, and needs **no** change to the capture event or schema. → **Recommend the loader.**

## Recommended minimal implementation design (NOT to implement now)
1. **Read-only loader** `loadDispatchForSale(dispatch_number)` (new function, pure SELECTs; no schema/workflow change): join `dispatch_challans` + `dispatch_items` + `finished_goods` (fabric/location/lot) + `rolls`→`items` (item_code/item_name); return the full-dispatch object the existing `sale-mapping.js` already consumes. Returns null if the dispatch was deleted.
2. **Resolvers** over `busy_master_mapping`: party_name ← (`customer_name`, and `partner_id`→`partners.company_name` when available) → BUSY ledger name via `mapping(CUSTOMER)`; item_name ← `items.item_name` (roll path) or `fabric_type` → `mapping(ITEM)`; location_name ← FG-STORE / `finished_goods.location` → `mapping(WAREHOUSE)`. Unmapped → MANUAL_REVIEW (already enforced by the connector).
3. **Config** supplies `receiver`, `transaction_tax_type`, `transaction_series_name` (vendor/management).
4. Wire the loader as the connector's `dispatchLoader`; **connector/flags unchanged, not registered, no live call.**

## Decisions requiring management / vendor approval
- **Management (data quality):** should dispatch **capture `partner_id`** (so party identity is a reliable FK instead of free text)? Current gap makes name-based party matching fragile. *(Recommendation only — do not change the workflow now.)*
- **Management/vendor:** UOM semantics (send KG vs item stocking unit); whether a **sales-order link** is needed to reconcile partial dispatches; `transaction_tax_type` and `transaction_series_name` values; GST model (CGST/SGST/IGST, inclusive/exclusive).
- **Vendor (BigNext):** `receiver` UUID for our org; exact name-match rules for party/item/location; response body (voucher no./internal id); idempotency; cancellation — per docs 44/45 §9.

## Gaps summary
| Field | Reliable source? | Status |
|---|---|---|
| transaction_number / date | `dispatch_number` / `dispatch_date` | ✅ reliable |
| quantity / prices / tax amounts | `dispatch_items.*` | ✅ reliable (values); UOM/GST semantics vendor-pending |
| party_name | `customer_name` (free text; `partner_id` unpopulated) | ⚠ gap — no reliable FK |
| item_name | roll→`items` (partial) else `fabric_type` | ⚠ partial / name-based |
| location_name | FG-STORE / `finished_goods.location` | ⚠ derivable, needs MC name mapping |
| receiver / tax_type / series | — | ❌ must be supplied (vendor/mgmt) |
| sales-order / partial link | — | ❌ not available |

## Implementation (2026-12-02) — read-only loader built & tested

The recommended loader was implemented **exactly as scoped** (read-only, no schema/workflow change, connector NOT registered, no live call).

### Files added
- `backend/src/lib/busy/dispatch-loader.js` — `createDispatchLoader(db)` → `{ loadDispatchForSale, toSaleEnvelope }`.
- `backend/test/busy-dispatch-loader.test.js` — 11 DB-free tests (fake `db.query` returns fixtures and **throws on any non-SELECT**).

### SQL read (all parameterized SELECT; nothing else)
1. `SELECT * FROM dispatch_challans WHERE dispatch_number = $1` — header; 0 rows → `INVALID/UNKNOWN_DISPATCH`, >1 → `INVALID/DUPLICATE_DISPATCH_NUMBER`.
2. `SELECT di.*, fg.location, fg.fabric_type, r.fabric_item_id, it.item_code, it.item_name FROM dispatch_items di LEFT JOIN finished_goods fg ON fg.fg_id=di.fg_id LEFT JOIN rolls r ON r.roll_id=di.roll_id LEFT JOIN items it ON it.item_id=r.fabric_item_id WHERE di.dispatch_id=$1 ORDER BY di.item_id` — lines + reachable masters; 0 rows → `INVALID/NO_ITEM_LINES`.
3. `SELECT warehouse_id, code, name FROM warehouses WHERE code=$1 LIMIT 1` (`'FG-STORE'`) — origin MC; missing → reason `MISSING_FG_STORE_WAREHOUSE`.
4. `SELECT partner_id, company_name FROM partners WHERE partner_id=$1` — **only when `dispatch_challans.partner_id` is set**; unset → reason `UNRESOLVED_CUSTOMER_IDENTITY` (free-text `customer_name` is never used as identity).

### Mapping / validation behaviour
- Item identity resolved **only** via the reliable `roll_id → rolls.fabric_item_id → items.item_name` path (`item_ref.source='ROLL'`). FG lines (`fg_id`, no item link) and ad-hoc lines → `item_ref.source='FG'|'ADHOC'` with `resolved_item_name=null` and reason `UNRESOLVED_ITEM_IDENTITY`.
- `dispatch_number` preserved **exactly** (passthrough, incl. slashes); unit preserved as **KG**; FG-STORE recorded as `location_ref` plus per-line `fg_location` hint. No BigNext accounting defaults invented (receiver/tax-type/series remain the connector's `MISSING_*` concern).
- Structured result: **INVALID** (structural — unknown/duplicate/no-lines) · **MANUAL_REVIEW** (any field-level reason) · **READY** (MES-side complete & reliable), each reason `{field, code, detail}`.
- `toSaleEnvelope()` blocks any non-READY load **before** mapping/API — a MANUAL_REVIEW/INVALID dispatch can never produce a submittable envelope. A READY load is handed to the unchanged `sale-mapping.js`.

### Test results — 11/11 pass; full suite 30 suites / 366 tests pass (no regressions)
| # | Case | Result |
|---|---|---|
| 1 | Valid roll-based dispatch | READY, item via `fabric_item_id` |
| 2 | FG/ad-hoc line, no item map | MANUAL_REVIEW `UNRESOLVED_ITEM_IDENTITY` |
| 3 | Missing customer identity (partner_id null) | MANUAL_REVIEW `UNRESOLVED_CUSTOMER_IDENTITY`, not inferred from free text |
| 4 | Missing FG-STORE warehouse | MANUAL_REVIEW `MISSING_FG_STORE_WAREHOUSE` |
| 5 | Multiple dispatch lines | READY, order preserved |
| 6 | Unknown dispatch number | INVALID `UNKNOWN_DISPATCH` |
| 7 | Duplicate dispatch number | INVALID `DUPLICATE_DISPATCH_NUMBER` |
| 8 | Read-only behaviour | only SELECTs issued (write fixture throws) |
| 9 | Parameterized query safety | injection string stays in `params[0]`, never in SQL text |
| 10 | Mapping errors prevent API submission | non-READY → `envelope:null`; READY → sale type 9, number preserved |
| + | dispatch_number exactness / no writes | preserved; zero write calls |

**No stock / status / ledger / voucher change:** the loader issues SELECTs only; test 8 proves any attempted write throws, and the "no writes" test asserts zero INSERT/UPDATE/DELETE calls.

### Still open (vendor / management — unchanged from above)
`receiver` UUID, `transaction_tax_type`, `transaction_series_name`, party name-match rules, UOM semantics, GST model, and whether dispatch should **capture `partner_id`** (the one change that would make party identity a reliable FK). None implemented — out of scope.

---
*Read-only loader implemented & tested; no schema/workflow/Purchase change; connector not registered/activated; no live call; uncommitted. Stop and report — awaiting direction.*
