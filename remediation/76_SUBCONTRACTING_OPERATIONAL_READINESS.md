# 76 — Subcontracting Operational Readiness (Knitting / Dyeing / Finishing)

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `93a56c2`.
Builds on report 69 with the accounting-removal + partner_id context. `[VERIFIED]` from source / scratch runs. Issue & receipt remain **operational stock movements, not accounting vouchers** (confirmed independent of the removed `acct` schema).

## Lifecycle status (from actual code)
| Capability | Knitting | Dyeing | Finishing | Status |
|---|---|---|---|---|
| Issue challan | ✅ `knitting-challans` | ✅ `/challans` (job_type=DYEING) | ✅ `/challans` (FINISHING) | VERIFIED |
| Subcontractor partner_id | ◑ column exists, **free-text `vendor_name` used** | ◑ | ◑ | **GAP** — validate+populate (role KNITTING_SUB/DYE_HOUSE/FINISHING_HOUSE); report 73 |
| Roll-wise tracking | ✅ (rolls generated) | ◑ fabric items | ◑ | VERIFIED knitting; ◑ dyeing/finishing roll granularity `[REVIEW]` |
| Original challan reference (receipt→issue) | ✅ `challan_id` | ✅ | ✅ | VERIFIED |
| Issued qty/weight | ✅ `sent_weight_kg` | ✅ | ✅ | VERIFIED |
| Received qty/weight | ✅ `received_weight_kg` | ✅ | ✅ | VERIFIED |
| Expected receipt | ✅ `expected_return_date` | ✅ | ✅ | VERIFIED |
| Partial receipts | ✅ `SUM(received)` | ✅ | ✅ | VERIFIED |
| Shortage / process loss | ✅ WASTAGE cost entry (`sent−received`) | ✅ | ✅ | VERIFIED |
| **Excess receipt** (received>sent) | ❌ | ❌ | ❌ | **GAP** — no explicit path; **do not invent a rule** (needs business decision) |
| Rejected / damaged | ✅ `rejected_weight_kg`, `quality_status` | ✅ | ✅ | VERIFIED |
| Process loss / wastage | ✅ `WASTAGE` component | ✅ | ✅ | VERIFIED (operational cost) |
| Outstanding material | ◑ `balance_yarn_kg` returned per receipt | ◑ | ◑ | **GAP** — no consolidated "outstanding-at-subcontractor" view |
| Subcontractor-wise reconciliation | ◑ per-challan; `JobworkReconciliation` page | ◑ | ◑ | **GAP** — confirm an **operational** (non-accounting) vendor-wise recon view |
| Service rates / charges | ✅ `rate_per_kg`+`addCostEntry` | ✅ | ✅ | VERIFIED operational costing |
| Stock-movement traceability | ✅ `stock_ledger` + yarn return | ✅ | ✅ | VERIFIED |

## Gaps (not assumed — confirmed from source)
1. **Subcontractor partner identity** is free-text `vendor_name`; `subcontract_challans.partner_id` exists but is unvalidated/unpopulated → apply the dispatch pattern per process role (report 73). **GAP.**
2. **Excess receipt** has no handling (only shortage/loss) — needs a business decision; **do not invent.** **GAP.**
3. **Outstanding-at-subcontractor** and **operational vendor-wise reconciliation** need consolidated views (some recon leaned on the now-removed accounting routes) → provide operational equivalents. **GAP.**
4. **AP split:** `vendor_invoice_no`/`vendor_bill_amount`/`payment_status` in the subcontract route are finance-adjacent → the bill/payment side belongs to BUSY; the **material** side stays in MES `[REVIEW]`.

## Verified safe after accounting removal
- `party_issue`/`party_recovery` DocBridge capture is flag-OFF; the subcontract **material** flows do **not** depend on the `acct` schema — confirmed on the no-accounting scratch DB (allocation/logistics e2e green; subcontract SQL surface intact).
- No subcontracting operation was removed; `costing.js` (`addCostEntry`/`postToLedger`) retained.

## Readiness verdict
Subcontracting **operational lifecycle is present and preserved** (issue/receipt/partial/wastage/rates/stock). The **GAP** items (partner_id validation per role, excess handling, outstanding/recon views, AP split) form a **separate operational-hardening milestone**; none is an accounting feature. No new subcontracting API integration built (per instruction).

---
*Subcontracting verified from source + scratch; gaps reported not assumed; issue/receipt are operational stock movements; no accounting dependency; no integration built; nothing committed/pushed.*
