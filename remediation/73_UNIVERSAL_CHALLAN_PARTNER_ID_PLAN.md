# 73 — Universal Challan Partner Identity Plan

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `93a56c2`.
Plan to enforce **validated `partner_id`** on every external-party operational challan. No name inference, ever. Dispatch is the **implemented template** (reports 57–65); the rest is planned with exact steps. `[VERIFIED]` from source. No schema change executed here.

## Business rule
Every new operational challan involving an external party stores a **validated `partner_id`** (exists + active + correct role) as the permanent identity; the free-text party name is kept only as a historical display snapshot; identity is **never inferred from a name**.

## Partner role model `[VERIFIED]` (`erp-partners.routes.js` `VALID_ROLES`)
`SUPPLIER, CUSTOMER, KNITTING_SUB, DYE_HOUSE, FINISHING_HOUSE, TRANSPORTER, AGENT`.
| Challan family | Required role |
|---|---|
| Sales dispatch, Sales return | **CUSTOMER** |
| Purchase, Material inward (GRN) | **SUPPLIER** |
| Knitting issue/receipt | **KNITTING_SUB** |
| Dyeing issue/receipt | **DYE_HOUSE** |
| Finishing issue/receipt | **FINISHING_HOUSE** |
| Job work | **process-specific** (KNITTING_SUB / DYE_HOUSE / FINISHING_HOUSE) — **there is no generic SUBCONTRACTOR/JOBWORK role; do not invent one.** Job-work uses the role matching its process. |
> **Master-data note:** if a job-work type arises that is none of the above (e.g. embroidery), a **new role must be added to `VALID_ROLES`** (a master-data change), not improvised at the transaction.

## Identity lives on the challan HEADER (not every table) `[VERIFIED]`
Party identity is header-level. Receipts and line items **reference the header challan** and inherit its `partner_id` — so **do not add `partner_id` to receipt/line-item tables**; instead add a **consistency check** that a receipt's challan and any referenced original challan share the same `partner_id`.

## Column status & per-challan plan
| Transaction (header table) | `partner_id` column | Current party | Role | Status / plan |
|---|---|---|---|---|
| **Sales dispatch** (`dispatch_challans`) | ✅ baseline | validated partner_id + `customer_name` snapshot | CUSTOMER | **IMPLEMENTED** — service validates (exists+active), frontend selector, mandatory-gate (OFF until frontend live). Reports 57–65. |
| **Sales return** (`sales_returns`) | ⚠ verify (FK exists via ensure; not in baseline) | — | CUSTOMER | **PLAN:** confirm/add `partner_id`; validate; **consistency check vs the original dispatch's partner_id**; frontend selector. |
| **Purchase order** (`purchase_orders`) | ❌ none (baseline) | supplier ref | SUPPLIER | **PLAN (schema change):** add `partner_id`; validate SUPPLIER; selector. `[REVIEW]` whether PO is in MES scope vs BUSY-origin. |
| **Material inward / GRN** (`grn`) | ✅ baseline (+ `supplier_name` free text) | free-text `supplier_name`; `partner_id` unpopulated | SUPPLIER | **GAP:** column exists, not validated/populated → add service validation + selector (dispatch pattern). |
| **Purchase return** | ⚠ verify table | — | SUPPLIER | **PLAN:** locate/define the purchase-return header; add/validate `partner_id`; link to original purchase. |
| **Knitting issue** (`subcontract_challans`, job_type=KNITTING via `knitting-challans`) | ✅ baseline | free-text `vendor_name`; `partner_id` unpopulated | KNITTING_SUB | **GAP:** validate + populate; selector. |
| **Dyeing issue** (`subcontract_challans`, job_type=DYEING) | ✅ baseline | free-text `vendor_name` | DYE_HOUSE | **GAP:** validate + populate; selector. |
| **Finishing issue** (`subcontract_challans`, job_type=FINISHING) | ✅ baseline | free-text `vendor_name` | FINISHING_HOUSE | **GAP:** validate + populate; selector. |
| **Knitting/Dyeing/Finishing receipt** (`subcontract_receipts` → `challan_id`) | inherit | via challan | (as challan) | **PLAN:** no new column; **consistency check** receipt.challan partner_id; preserve across **partial receipts**. |
| **Job work issue/receipt** | `subcontract_challans`/`receipts` | as above | process role | **GAP/PLAN:** same as subcontract. |

## Implementation pattern (per the dispatch template, to apply to each GAP/PLAN row)
1. **Backend service:** accept optional `partner_id`; coerce to positive integer; validate via a `findPartner(id, role)` helper (exists + `is_active` + **role matches** the challan family); reject invalid/inactive/wrong-role; store it; keep the free-text name snapshot. Never name-match.
2. **Repository:** persist `partner_id` through create and any sub-transactions; **preserve through partial receipts** (receipts reference the challan).
3. **Original-challan consistency:** when a transaction references an original challan (sales return → dispatch; purchase return → purchase; receipt → issue challan), validate the **same `partner_id`**.
4. **Frontend:** a searchable partner selector filtered by the required role (`GET /api/erp/partners?active=true&role=<ROLE>`), mirroring `Dispatch.jsx`; mirror the chosen `company_name` into the name snapshot.
5. **Mandatory gate:** enforce `partner_id` for new challans once the selector is live (env-gated, as dispatch), not before.
6. **Tests:** valid / missing / inactive / wrong-role / invalid; partial-receipt preservation; return/receipt partner consistency; no name inference.

## Historical data (read-only, prepared)
`remediation/73_universal_challan_partner_id_profiling.sql` (SELECT-only; per-challan NULL-partner counts + human-review candidates) and `remediation/73_partner_id_mapping_template.csv` (human-reviewed CONFIRM/REJECT/LEAVE_NULL). **No auto-match, no backfill** without separate approval; ambiguous/none → LEAVE_NULL (MANUAL_REVIEW).

## Status summary
- **IMPLEMENTED & tested:** Sales dispatch (CUSTOMER).
- **Columns present, validation GAP:** GRN (SUPPLIER), subcontract_challans (KNITTING_SUB/DYE_HOUSE/FINISHING_HOUSE).
- **Schema/verification needed:** purchase_orders, sales_returns, purchase-return header.
- **Receipts:** inherit + consistency check (no new column).
- Implementing the GAP/PLAN rows is a **follow-up operational milestone** (backend+frontend+tests per family) — not completed in this turn; dispatch is the proven template.

---
*Plan + role model + profiling + template; dispatch implemented as template; other families GAP/PLAN with exact steps; no blind column additions; no name inference; no schema change executed; no backfill; nothing committed/pushed.*
