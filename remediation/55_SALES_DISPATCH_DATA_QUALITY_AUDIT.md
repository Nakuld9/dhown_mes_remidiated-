# 55 — Sales Dispatch Data Quality Audit (read-only)

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `51b0deb`.
**Read-only.** No code/schema/data change, no migration run, no BUSY/BigNext connection, no connector/flag activation, no Purchase work, nothing staged/committed/pushed. All existing uncommitted work preserved.

**Evidence labels:** `[CODE-VERIFIED]` = confirmed in schema/source this session · `[DATA — NOT VERIFIED]` = requires a populated database that is not accessible here · `[RISK]` = potential problem, not yet observed.

## Database availability (scope limit — read first)
- **No database is accessible from this session.** Production (`dhown_mes` / `vdknits_mes`) is forbidden by policy; the isolated PG18 scratch DB used in reports 49/51 was **ephemeral and has been reclaimed** (nothing listens on 5432/55432).
- Therefore every finding below about **structure, constraints, and code behaviour is [CODE-VERIFIED]**, but every finding about **actual row contents** (how many dispatches lack `partner_id`, whether rolls carry `fabric_item_id`, header-vs-line drift, etc.) is **[DATA — NOT VERIFIED]** and is expressed as a profiling query to run when a non-production DB is available. Synthetic examples are used; no real/customer data appears (none was accessible).

## Executive summary
The MES Sales/Dispatch data model is structurally sound for building a DocBridge Sale, and the loader/mapping enforce identity safety well. The data-quality exposure is concentrated in **four areas**: (1) the `dispatch_items.roll_id` type fix (migration `0001`) is **committed but not applied to production**, so roll-sourced GREIGE dispatches cannot persist/join there yet; (2) **`partner_id` is populated only by the new create path and a frontend that is not in this repo**, so existing and near-term dispatches will have NULL `partner_id` → MANUAL_REVIEW; (3) the loader's **READY status proves MES identity resolution, not full Sale-mappability** (pricing/amount completeness is checked only later, at `sale-mapping`); and (4) **name-based matching of party/item/location to BUSY masters is unverified** (vendor-dependent). None of these is a code defect in the Sales stack — they are data/deployment/vendor dependencies. No Sales-stack code change is recommended from this audit beyond one optional loader enhancement (see §Recommendations).

## Tables & relationships inspected `[CODE-VERIFIED]`
| Table | Key columns | Relationship / note |
|---|---|---|
| `dispatch_challans` | `dispatch_id` PK, `dispatch_number` UNIQUE NOT NULL, `customer_name` NOT NULL, `partner_id` (nullable) FK→`partners`, `dispatch_date` NOT NULL, `dispatch_type`, `total_weight_kg`, `total_taxable_value`, `total_gst`, `grand_total`, `status`, `notes` | `partner_id` FK present (baseline `:4857`), nullable |
| `dispatch_items` | `item_id` PK, `dispatch_id` FK→challans CASCADE, `fg_id` (nullable) FK→`finished_goods`, `roll_id` (nullable, **integer** in baseline/prod), `lot_id` (nullable, no FK), `weight_kg`, `rate_per_kg`, `gst_rate`, `taxable_value`, `gst_amount`, `line_total`, `item_description` | **No `item_id`→`items` FK; no unit column; no location column.** All pricing/weight columns **nullable** |
| `rolls` | `roll_id` PK **varchar(50)** (alphanumeric), `fabric_item_id` (nullable) FK→`items` | roll→item path depends on `fabric_item_id` being set |
| `items` | `item_id` PK, `item_code` NOT NULL, `item_name` NOT NULL, `uom_id` | item identity target for roll-sourced lines |
| `finished_goods` | `fg_id` PK, `fabric_type`, `color_name`, `location` | **no `item_id`** — FG lines have no reliable item-master link |
| `warehouses` | `warehouse_id` PK, `code` NOT NULL, `name` | `FG-STORE` **seeded at boot** by `ensureReferenceData` (`schema.js:2439`) |
| `partners` | `partner_id` PK, `partner_code`, `company_name`, `is_active` | validated by `dispatch.repository.findPartner` (active only) |

## Findings by focus area
**1. Dispatch records & `dispatch_items` `[CODE-VERIFIED]`** — Structure supports multi-line dispatches; `dispatch_items` has **no `item_id` FK**, so item identity is only reachable via `roll_id→rolls.fabric_item_id→items`. All pricing/weight columns are nullable (pricing is optional in `dispatch.service`). `[DATA — NOT VERIFIED]`: proportion of lines with NULL pricing/weight.

**2. Customer/partner identity & `partner_id` validation `[CODE-VERIFIED]`** — As of `51b0deb`, create accepts an **optional** `partner_id`, validates it against `partners` (exists + `is_active`), rejects invalid ids, and never infers from `customer_name`. `customer_name` is always present (NOT NULL). `[DATA — NOT VERIFIED]`: how many existing rows have `partner_id` set.

**3. Customer names & missing partner relationships `[CODE-VERIFIED + RISK]`** — Historical dispatches (pre-`51b0deb`) were written **without** `partner_id` (the column was never populated); they carry only free-text `customer_name`. New dispatches get `partner_id` **only if the caller supplies it**, and the frontend that would let an operator pick a partner is **not in this repository** (build artifacts only) and not yet wired. **[RISK]** Until the frontend ships, most dispatches will still have NULL `partner_id` → MANUAL_REVIEW. Free-text `customer_name` must **not** be used to infer identity, and it is **not** assumed to match any BUSY ledger.

**4. Roll-to-fabric-item relationships `[CODE-VERIFIED]`** — `rolls.fabric_item_id` is a **nullable** FK to `items`. The loader resolves an item name only when a line has `roll_id` **and** the roll has `fabric_item_id` **and** the item exists (gives `items.item_name`). A roll with NULL `fabric_item_id`, or an FG/YARN/ad-hoc line, yields `UNRESOLVED_ITEM_IDENTITY`. `[DATA — NOT VERIFIED]`: how many rolls lack `fabric_item_id`; how many dispatch lines are roll- vs FG- vs YARN-sourced.

**5. FG-STORE warehouse mapping `[CODE-VERIFIED]`** — `FG-STORE` is seeded at boot, so the loader's `warehouses.code='FG-STORE'` lookup resolves in any properly booted DB (missing → `MISSING_FG_STORE_WAREHOUSE`). **Separate gap:** the BUSY **material-centre name** that `FG-STORE` maps to is **not established** (config/vendor) — the loader records the MES code, not a BUSY MC name.

**6. Quantity & weight `[CODE-VERIFIED]`** — Sale `quantity` = `dispatch_items.weight_kg` (KG, nullable). A line with NULL or ≤0 `weight_kg` → `sale-mapping` `INVALID_QUANTITY`. `total_weight_kg` is a stored header aggregate computed in `dispatch.service` as Σ line weight. `[DATA — NOT VERIFIED]`: lines with NULL/0 weight.

**7. Rate, taxable value & GST `[CODE-VERIFIED]`** — `dispatch.service.priceLine` computes `taxable = weight×rate` and `gst_amount = taxable×gst/100` only when `rate_per_kg>0`; otherwise rate/taxable/gst are **NULL** (non-priced dispatch, e.g. internal/GREIGE movement). Non-priced lines → `sale-mapping` `INVALID_PRICE/INVALID_NET_AMOUNT/INVALID_TAX_RATE/INVALID_TAX_AMOUNT` (correctly not Sale-eligible). **MES GST values are passed verbatim and are not proof of BUSY tax semantics.** `[DATA — NOT VERIFIED]`: priced vs non-priced distribution; any rows where `gst_amount ≠ taxable×gst_rate/100`.

**8. Missing fields required by `sale-mapping` `[CODE-VERIFIED]`** — Not derivable from MES, must be supplied/resolved (mapper emits explicit errors, never invents): `receiver`, `transaction_tax_type`, `transaction_series_name` (config); `party_name` (resolver over `partner_id`→`company_name`); `item_name` (resolver); `location_name` (FG-STORE→BUSY MC). Defaults: `discount_percent`=0, `net_price`=`list_price` when undiscounted.

**9. Duplicate dispatch numbers & inconsistent records `[CODE-VERIFIED + RISK]`** — `dispatch_number` has a **UNIQUE** constraint (baseline `:3897`), so DB-level duplicates are impossible; the loader still guards `>1 row` → `DUPLICATE_DISPATCH_NUMBER` (INVALID) defensively. **[RISK]** The header aggregates (`total_taxable_value`/`total_gst`/`grand_total`) are stored at create and are **not re-derived or constrained** against Σ line values — later edits (none via API today) or round-off could cause header-vs-line drift. `[DATA — NOT VERIFIED]`: any drift.

**10. READY vs MANUAL_REVIEW classification** — see next section.

## READY vs MANUAL_REVIEW vs INVALID criteria (exact, from `dispatch-loader.js`) `[CODE-VERIFIED]`
- **INVALID (structural, no envelope ever):** no `dispatch_challans` row (`UNKNOWN_DISPATCH`); >1 row (`DUPLICATE_DISPATCH_NUMBER`); no line items (`NO_ITEM_LINES`).
- **MANUAL_REVIEW (loaded, but ≥1 field-level reason):** `partner_id` not set (`UNRESOLVED_CUSTOMER_IDENTITY`); `partner_id` set but no partners row (`CUSTOMER_PARTNER_NOT_FOUND`); any line not roll-resolvable (`UNRESOLVED_ITEM_IDENTITY` — FG/YARN/ad-hoc, or roll without `fabric_item_id`/`item_name`); `FG-STORE` missing (`MISSING_FG_STORE_WAREHOUSE`).
- **READY:** structural OK **and** zero reasons — i.e. `partner_id` resolves to a partner, **every** line is roll-sourced with a resolved `item_name`, and FG-STORE exists.
- **Important nuance [RISK]:** the loader does **not** validate pricing/amounts. A READY dispatch with NULL/zero `rate_per_kg`/`taxable_value`/`gst_*` will still be rejected later by `sale-mapping` (and `toSaleEnvelope` returns `ok:false`, envelope null). So **READY means "MES identity resolved," not "fully Sale-mappable."** The pipeline stays safe (no bad envelope), but READY is optimistic relative to a postable Sale.
- Empirical confirmation of this classification on synthetic rows was shown in reports 49/51 (a seeded GREIGE roll dispatch with `partner_id` → READY → envelope type 9; the same without `partner_id` → MANUAL_REVIEW). Those runs used the now-gone scratch DB.

## Critical issues
- **C1 — roll_id type fix not applied to production `[CODE-VERIFIED | deployment]`.** Migration `0001` (varchar(50)) is committed/pushed but **not applied to any production DB**. On an unmigrated DB, `dispatch_items.roll_id` is `integer`, so a GREIGE roll-sourced dispatch **cannot store its alphanumeric roll id and the loader's roll join errors** — meaning roll-sourced Sales are unavailable there until the migration is deployed (scheduled, backed-up; see reports 48/49).
- **C2 — `partner_id` largely unpopulated `[CODE-VERIFIED + DATA — NOT VERIFIED]`.** The capture path is in place, but historical rows are NULL and the frontend selector is not shipped; without it, operators cannot attach a partner, so the dominant loader outcome will be MANUAL_REVIEW on customer identity. Needs the frontend change + a management decision on historical backfill (name ≠ reliable identity).

## Potential risks
- **R1 — READY ≠ Sale-mappable** (pricing/amounts unchecked by the loader; see nuance above).
- **R2 — header/line total drift** (no enforced invariant between stored totals and Σ lines).
- **R3 — name-match to BUSY unverified** — a resolved MES `company_name`/`item_name`/MC name may still not match a BUSY master; rules are vendor-dependent (questionnaire 53).
- **R4 — FG and YARN dispatches never READY** (no reliable item-master link; by design).
- **R5 — partial dispatches** become multiple independent Sales with no documented order link (reconciliation is per `dispatch_number`).

## Recommended corrections (NOT implemented here)
1. **Deploy migration `0001`** to the target (non-production first) via a scheduled, backed-up run before any roll-sourced Sale (C1).
2. **Ship the frontend partner selector** and decide a historical `partner_id` policy (backfill vs leave-as-MANUAL_REVIEW); never infer from `customer_name` (C2, R3).
3. **Optional loader enhancement:** have `loadDispatchForSale` also surface missing/zero pricing, tax, or weight as explicit field-level reasons, so READY implies Sale-mappable — or formally document the two-stage contract (loader = identity, mapping = accounting). (R1) *Proposal only; do not implement without approval.*
4. **Add a read-only integrity report** for header-vs-line total drift and duplicate/`NULL` key checks (R2).
5. **Resolve BUSY name-match rules** with BigNext (questionnaire 53) before trusting any resolved name (R3).

## Read-only profiling to run when a non-production DB is available (SELECT-only; do NOT run against production)
```sql
-- partner identity coverage
SELECT count(*) total, count(partner_id) with_partner, count(*)-count(partner_id) null_partner FROM dispatch_challans;
-- dispatches by type (GREIGE/FG/YARN/JOBWORK) — only roll-sourced GREIGE can be READY
SELECT dispatch_type, count(*) FROM dispatch_challans GROUP BY dispatch_type;
-- lines with no reliable item path (roll missing fabric_item_id, or FG/ad-hoc)
SELECT count(*) FROM dispatch_items di LEFT JOIN rolls r ON r.roll_id = di.roll_id   -- NOTE: valid only after migration 0001 (varchar)
  WHERE di.roll_id IS NULL OR r.fabric_item_id IS NULL;
-- lines missing pricing/weight (not Sale-mappable)
SELECT count(*) FROM dispatch_items WHERE weight_kg IS NULL OR weight_kg<=0 OR rate_per_kg IS NULL OR taxable_value IS NULL OR gst_amount IS NULL;
-- header vs line total drift
SELECT dc.dispatch_number, dc.total_taxable_value, SUM(di.taxable_value) line_sum
  FROM dispatch_challans dc JOIN dispatch_items di ON di.dispatch_id=dc.dispatch_id
  GROUP BY dc.dispatch_id HAVING ROUND(COALESCE(dc.total_taxable_value,0),2) <> ROUND(COALESCE(SUM(di.taxable_value),0),2);
-- duplicate dispatch numbers (expected: none, UNIQUE enforces)
SELECT dispatch_number, count(*) FROM dispatch_challans GROUP BY dispatch_number HAVING count(*)>1;
-- GST recomputation sanity (MES-internal, not BUSY semantics)
SELECT count(*) FROM dispatch_items WHERE taxable_value IS NOT NULL AND gst_rate IS NOT NULL
  AND ROUND(gst_amount,2) <> ROUND(taxable_value*gst_rate/100,2);
```
Aggregate counts only — no customer-identifying columns in outputs.

## Tests needed before sandbox testing
1. **Deployment test:** apply `0001` on an isolated copy, confirm `dispatch_items.roll_id` = `varchar(50)` and a GREIGE roll dispatch persists + loads READY (as in report 49).
2. **Data profiling:** run the queries above on a non-production snapshot; quantify NULL `partner_id`, missing `fabric_item_id`, non-priced lines, FG/YARN share, and any total drift.
3. **Loader classification sample:** run `loadDispatchForSale` over a representative set; record the READY/MANUAL_REVIEW/INVALID distribution and the reason histogram.
4. **Mapping-after-READY:** confirm every READY dispatch also passes `sale-mapping` once pricing is present (addresses R1); flag any READY-but-unmappable cases.
5. **Reconciliation:** for a READY+priced synthetic dispatch, confirm quantity/taxable/GST equal the envelope item entries (already covered by the flow tests; extend to DB-backed).
6. **Partner-identity e2e:** the committed DB-free suite (9 tests) plus a DB-backed create with a valid/invalid/absent `partner_id`.

---
*Read-only; no DB accessible this session (production forbidden, scratch reclaimed) — structure/code [CODE-VERIFIED], row contents [DATA — NOT VERIFIED]; no code/schema/data change, no migration, no BUSY/BigNext/connector/flag action, no Purchase work; synthetic examples only, no customer data; nothing staged/committed/pushed; all uncommitted work preserved. New uncommitted report.*
