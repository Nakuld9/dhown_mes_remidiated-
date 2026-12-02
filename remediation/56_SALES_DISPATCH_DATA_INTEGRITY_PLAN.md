# 56 — Sales Dispatch Data Integrity & Validation Readiness (plan)

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `51b0deb`.
**Planning/read-only.** No application or frontend code modified, no migration executed, no record updated/backfilled, no production DB, no BUSY/BigNext call, no connector/flag activation, no Purchase work, nothing staged/committed/pushed. All existing uncommitted work preserved. Builds on report 55.

**Labels:** `[VERIFIED]` = confirmed in actual code/schema this session · `[ASSUMPTION]` = reasoned, needs confirmation · `[APPROVAL]` = business/management decision.

## Executive summary
The MES Sales path is identity-safe and idempotent at the MES level, but reaching reliably postable Sales needs integrity work in four places: (1) **`partner_id` is optional everywhere today**, so new dispatches do not reliably carry a customer identity; (2) **`sale-mapping` validates presence/sign but not arithmetic consistency** of amounts; (3) **header totals are never reconciled against line totals**; and (4) **loader READY does not imply Sale-mappable** (pricing/amounts are checked only later). None of these is a defect in what exists — each is an additive validation or a policy/deployment decision. This report proposes prioritized, approval-gated changes, a test matrix, and a non-production deployment checklist for migration `0001`. **No code is changed here.**

## 1. `partner_id` handling across the stack `[VERIFIED]`
- **Route** `dispatch.routes.js`: `POST /` → `requireRole('SUPERVISOR')`, `busyEvents.captureMw('dispatch')`, `controller.create`.
- **Controller** `dispatch.controller.js`: `service.create(req.body, req.user.username)` — passes the whole body through.
- **Service** `dispatch.service.js` (as of `51b0deb`): reads **optional** `partner_id`; if present, coerces to a positive integer (else `badRequest`), validates via `repo.findPartner` (exists + `is_active`; else `badRequest`); if absent → `partner_id = null`. Never inferred from `customer_name`. `customer_name` still **required**.
- **Repository** `dispatch.repository.js`: `findPartner(id)` = `SELECT … FROM partners WHERE partner_id=$1 AND is_active=true`; `createDispatch` writes `partner_id` as INSERT `$18` (nullable). `findById` returns it (`SELECT *`).
- **Frontend:** **no source in this repo** (only `frontend/build/` artifacts). Nothing currently sends `partner_id`, so in practice it stays NULL until the frontend is updated. `[VERIFIED]` (absence of `frontend/src`).

**Conclusion:** backend accepts + validates `partner_id` correctly, but **nothing makes it mandatory or supplies it**, so coverage depends on a frontend change that does not yet exist.

## 2. What is required so new dispatches always carry a valid active `partner_id`
To guarantee this for **commercial sale** dispatches (the ones that become a BUSY Sale), all of the following are needed (none done here):
1. **Frontend partner selector** (separate project): operator picks a partner from the existing master (`GET /api/erp/partners`), UI sends `partner_id` alongside `customer_name`. `[APPROVAL]` + external work.
2. **Server-side requirement rule** `[APPROVAL]`: make `partner_id` **mandatory when the dispatch is a commercial sale** — proposed predicate `hasPricing && dispatch_type !== 'JOBWORK'` — while keeping it optional for non-commercial movements (internal transfers, job-work OUT) so those flows are not broken. Today it is optional for all types `[VERIFIED]`.
3. **Active-partner enforcement** — already present (`findPartner` filters `is_active`). `[VERIFIED]`
4. **No name inference** — already guaranteed. `[VERIFIED]`
> Making `partner_id` mandatory **before** the frontend ships would break dispatch creation, so the order is: ship frontend → enable the requirement rule behind the agreed predicate. `[ASSUMPTION]` on the predicate; confirm which `dispatch_type`s must have a partner.

## 3. Historical NULL `partner_id` — assessment & backfill strategy (NO backfill performed)
- **Assessment (read-only, when a non-production DB is available):** count NULL-`partner_id` dispatches; list **distinct `customer_name`** values; for each, compute candidate matches against `partners.company_name` (exact, case-folded) and classify **1:1 match / multiple / none**. Aggregate counts only; no customer data in any shared output.
- **Safe backfill strategy (design only, `[APPROVAL]`):**
  1. Build a **human-reviewed mapping table** `customer_name → partner_id` — staff confirm each distinct name; **never auto-apply a name match**, even a 1:1 one, without review (a name is not an identity).
  2. Apply only reviewed rows, in a **separate, approved, backed-up** one-off migration on a non-production copy first, then production — **not** part of `0001`, **not** executed now.
  3. Dispatches with no confident mapping **stay NULL → MANUAL_REVIEW** (acceptable; many may be old/non-sale).
- **Do not** attempt fuzzy matching or auto-link. `[VERIFIED]` principle consistent with the loader's existing refusal to infer identity.

## 4. `sale-mapping.js` validation review — present vs gaps `[VERIFIED]`
**Present (emits error, no API call / not ok):** `MISSING_RECEIVER`, `MISSING_TRANSACTION_TAX_TYPE`, `MISSING_TRANSACTION_SERIES`; `MISSING_TRANSACTION_NUMBER`; `INVALID_OR_MISSING_DATE`; `UNMAPPED_CUSTOMER`; `UNMAPPED_LOCATION`; per line `UNMAPPED_ITEM`, `INVALID_QUANTITY` (null/≤0), `INVALID_PRICE` (null/<0), `INVALID_NET_AMOUNT` (null/<0), `INVALID_TAX_RATE` (null/<0), `INVALID_TAX_AMOUNT` (null/<0); `NO_ITEM_LINES`.
**Gaps (no check today):**
- **G4a Arithmetic consistency** — it does **not** verify `net_amount ≈ quantity × list_price` (less discount) or `tax_amount ≈ net_amount × tax_rate/100`. A line with inconsistent stored values would be sent as-is. (Confirmed: no multiplication/cross-check in `sale-mapping.js`.)
- **G4b `net_price` vs discount** — `net_price` defaults to `list_price` and `discount_percent` defaults 0; if a discounted line ever existed, `net_price`/`net_amount` consistency is unchecked.
- **G4c serial_no** — assigned by index; no explicit uniqueness/contiguity assertion (low risk).
> **Caveat `[ASSUMPTION]`:** whether BUSY recomputes amounts or trusts ours is a vendor question (53 §8). Arithmetic checks should flag/【MANUAL_REVIEW】, not silently "correct", pending that answer.

## 5. Header vs line total reconciliation `[VERIFIED gap]`
- `dispatch.service` computes `total_taxable_value`/`total_gst`/`grand_total` from the priced lines at create and stores them; **no invariant** re-derives or constrains them against `Σ dispatch_items` afterwards, and neither the loader nor `sale-mapping` reconciles header vs lines.
- **Proposed check (design):** `Σ line taxable_value == header total_taxable_value` (within a round-off tolerance), same for GST and weight; a mismatch → a MANUAL_REVIEW reason or an integrity-report row. Round-off tolerance is `[APPROVAL]` (e.g. ₹1 / 0.001 kg).

## 6. Loader READY vs Sale-envelope validation gap `[VERIFIED]`
- `loadDispatchForSale` sets READY on **identity** resolution only (customer via `partner_id`, item via roll, FG-STORE present). It does **not** validate pricing/amounts. A READY dispatch with NULL/zero pricing is still rejected by `sale-mapping` (and `toSaleEnvelope` returns `ok:false`, envelope null) — safe, but READY is **optimistic**.
- **Two options `[APPROVAL]`:** (a) extend the loader to also surface missing/zero pricing/tax/weight as field-level reasons, so READY ⇒ Sale-mappable; or (b) keep the two-stage contract (loader = identity, mapping = accounting) and **document** it explicitly. Recommend (a) for operational clarity; either is additive.

## 7. Duplicate prevention & MES-level idempotency review `[VERIFIED]`
- **`dispatch_number`**: UNIQUE constraint at the DB (`dispatch_challans_dispatch_number_key`) — no duplicate numbers possible; loader also guards `>1` defensively.
- **Outbound queue** (`queue.js`): deterministic `external_reference = document_origin:entity_type:dhown_entity_id:operation` (`identity.js`), e.g. `MES:TRANSACTION:DC-26-27-001:DISPATCH`; enqueue is `INSERT … ON CONFLICT (external_reference) DO NOTHING`, and a duplicate returns the existing row (`duplicate:true`) — **idempotent enqueue**.
- **Connector**: identical dispatch → byte-identical envelope (pure mapping); on timeout/ambiguous it does **not** self-resend (`SEND_AMBIGUOUS`, `retryable:false`) → reconcile via `/outbox`.
- **Gap/assumption:** BigNext server-side idempotency is **unconfirmed** (vendor Q 53 §12). MES-level dedup is solid; the residual duplicate risk is a lost-response-after-BUSY-created case, handled by manual reconciliation until the vendor confirms an idempotency key. `[VERIFIED]` MES side; `[ASSUMPTION]` vendor side.

## 8. Additional automated mock tests for the identified gaps (design; DB-free unless noted)
All synthetic, mock-only; to be implemented **with** the corresponding approved code change.
| ID | Target gap | Test | Expected |
|---|---|---|---|
| T1 | §2 partner mandatory | commercial (priced, non-jobwork) dispatch **without** `partner_id` | `badRequest` (once rule enabled); job-work/internal without partner → still allowed |
| T2 | §2 | commercial dispatch **with** valid active `partner_id` | created; `partner_id` stored |
| T3 | §4a | line where `taxable_value ≠ weight×rate` | mapping flags `INCONSISTENT_NET_AMOUNT` → MANUAL_REVIEW, no API call |
| T4 | §4a | line where `gst_amount ≠ taxable×gst_rate/100` | mapping flags `INCONSISTENT_TAX_AMOUNT` → MANUAL_REVIEW |
| T5 | §5 | header `total_taxable_value ≠ Σ line taxable` beyond tolerance | reconciliation flag / MANUAL_REVIEW |
| T6 | §5 | header totals within tolerance | no flag |
| T7 | §6 | loader-READY dispatch with NULL pricing | (option a) loader returns MANUAL_REVIEW `MISSING_PRICING`; (option b) READY but `toSaleEnvelope` ok:false, envelope null |
| T8 | §7 | enqueue same `external_reference` twice | second returns `duplicate:true`, one queue row |
| T9 | §7 | two dispatches, same `transaction_number` attempt | DB UNIQUE prevents; surfaced as error |
| T10 | §4 | fully valid priced READY dispatch | envelope type 9, amounts map 1:1 (regression) |
> T3–T7 depend on new validation code (P2–P4 below); they are specified now, implemented only after approval.

## 9. Migration `0001` — NON-PRODUCTION deployment checklist only
*(Do not apply to production here; execution is separately approved — reports 48/49.)*
1. **Target:** an isolated/test copy only; confirm it is **not** `dhown_mes`/`vdknits_mes`.
2. **Backup** the target first (even non-prod) — restore is the rollback path (`down()` is a no-op).
3. **Pre-check:** `information_schema.columns` shows `dispatch_items.roll_id = integer`; `npm run migrate:status` lists `0001-...` pending; record row counts.
4. **Apply:** `npm run migrate` (or boot) on the target; expect `applied 0001` once, idempotent on re-run.
5. **Post-check:** `dispatch_items.roll_id = character varying(50)`; probe rows preserved (integer→text, NULL→NULL); only `schema_migrations` changed.
6. **Functional:** a seeded GREIGE roll dispatch persists and loads READY (report 49 procedure); full regression (jest) green.
7. **Sign-off:** record fingerprint before/after; obtain management approval **before** scheduling the production run (ACCESS EXCLUSIVE lock, brief; backed-up, scheduled window).

## Prioritized proposed code changes (NONE implemented)
| Pri | Change | Files (future) | Depends on |
|---|---|---|---|
| **P1** | Require `partner_id` for commercial sale dispatches (predicate `hasPricing && !JOBWORK`) | `dispatch.service.js` | Frontend selector shipped; §2 predicate `[APPROVAL]` |
| **P2** | Add arithmetic-consistency validation (net_amount, tax_amount) to mapping | `sale-mapping.js` | Vendor answer on who computes tax (53 §8) |
| **P3** | Add header↔line total reconciliation (tolerance) | loader or a new integrity module | Tolerance `[APPROVAL]` |
| **P4** | Close loader-READY vs mappable gap (surface pricing reasons) or document two-stage contract | `dispatch-loader.js` / docs | §6 option `[APPROVAL]` |
| **P5** | Read-only data-integrity report (profiling from 55/§3) | new read-only script | — |
| **P6** | Frontend partner selection (separate repo) | frontend | external |

## Proposed test matrix (expected results)
As table in §8 (T1–T10). Each new validation lands with its tests; existing suites (loader 11, docbridge-sale 17, flow 6, partner-identity 9) remain green and serve as regression.

## Decisions requiring business approval
1. **Which `dispatch_type`s must carry a `partner_id`** (proposed: commercial/priced, non-jobwork) and the sequencing vs the frontend.
2. **Historical backfill policy** — human-reviewed mapping vs leave-NULL; who reviews; timing.
3. **Reconciliation round-off tolerance** for header↔line and GST recomputation.
4. **Loader contract** — extend READY to include pricing (option a) or keep two-stage + document (option b).
5. **Migration `0001` production timing** (non-prod validated first).
6. **Tax authority** — whether MES amounts are authoritative or BUSY recomputes (gates P2; vendor-dependent, 53 §8).

---
*Planning/read-only; no app/frontend/schema/data change; no migration executed; no backfill; no production DB; no BUSY/BigNext/connector/flag action; no Purchase work; synthetic examples only; nothing staged/committed/pushed; all uncommitted work preserved. New uncommitted report.*
