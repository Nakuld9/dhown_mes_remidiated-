# 77 — Purchase & Sales Return Operational Readiness

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `93a56c2`.
`[VERIFIED]` from source. Purchase and sales-return operational workflows are **preserved** (not removed). Purchase/inbound Stage-A work untouched. No BigNext Purchase doc type invented.

## Purchase & material inward
| Capability | Status | Evidence / note |
|---|---|---|
| Supplier partner selection | **GAP** | `grn.partner_id` exists but `supplier_name` free-text is used; validate + selector (role SUPPLIER) per report 73 |
| Purchase records / challans | ✅ preserved | purchase operational tables + routes intact |
| Material inward (GRN) | ✅ preserved | `/api/grn`; stock IN via `postToLedger`; `grn`/`grn_items` |
| Qty / weight verification | ✅ | GRN item weights |
| Roll identification | ✅ | roll references on receipts where applicable |
| Supplier references | ◑ | `supplier_name`, `supplier_invoice`; partner_id to be validated |
| Purchase returns | **PLAN/VERIFY** | locate the purchase-return header; add/validate `partner_id`; link to original purchase |
| Stock updates | ✅ | `stock_ledger` IN; `cost_entries` |
| Data for future DocBridge | ✅ preserved | operational tables retained; `purchase=2` documented but **inbound semantics unconfirmed** (report 44 §2) |
| Inbound integration files | ✅ **preserved untouched** | `src/lib/busy/inbound/`, `mock-purchase-api.js`, `busy-inbound-purchase.test.js`, reports 42–43 — separate workstream |

**Constraints honoured:** Purchase not removed; no BigNext Purchase document type invented; inbound files untouched. Purchase originates in BUSY (approved rule) → BUSY→MES read remains **PAUSED/vendor-dependent**.

## Sales returns
| Capability | Status | Evidence / note |
|---|---|---|
| Customer partner selection | **PLAN** | `sales_returns.partner_id` to verify/add; validate CUSTOMER; selector |
| Returned roll identification | ✅ | `sales_return_items.roll_id` (`src/lib/returns.js`) |
| Return qty / weight | ✅ | return item weights |
| Quality inspection | ◑ | QC on returned rolls `[REVIEW]` depth |
| Restocking / rejection | ✅/◑ | stock IN on restock; rejection path `[REVIEW]` |
| **Original transaction reference** | **PLAN** | link sales return → original dispatch; **validate same partner_id** (consistency) |
| Customer-wise history | ◑ | via partner_id once populated |
| Does NOT create MES tax invoice | ✅ | dispatch decoupled; returns are operational |

## Sales dispatch (context — intact)
Customer partner selection + mandatory-partner gate (frontend selector, env-gated), roll-wise dispatch, qty/weight, pricing/rates, taxable values, GST fields, DocBridge Sale **type 9** — all **preserved & verified** (reports 57–72). Freight/other charges: **no documented DocBridge field** → vendor-dependent (questionnaire 53).

## Readiness verdict
Purchase and sales-return **operational workflows are intact and preserved**. The **GAP/PLAN** items are: validated `partner_id` (SUPPLIER for purchase/GRN, CUSTOMER for sales return), purchase-return header location, and sales-return→dispatch partner consistency — a follow-up operational milestone (report 73 pattern). No Purchase/subcontract API integration built; no vendor doc type invented; inbound Stage-A preserved.

---
*Purchase & sales-return operational flows preserved; partner_id validation planned (GAP); inbound files untouched; no doc type invented; nothing committed/pushed.*
