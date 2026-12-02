# 69 — Subcontracting Operational Gap Audit (Knitting / Dyeing / Finishing)

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `93a56c2`.
Read-only audit of the actual subcontracting code (`src/routes/subcontract.routes.js`, `subcontract_*`/`sc_*` tables). Functionality is reported as **✅ VERIFIED** / **◑ PARTIAL** / **❌ GAP** from source — not assumed. No code change.

## Source surface `[VERIFIED]`
- **Tables:** `subcontract_challans` (vendor_name, vendor_contact, job_type NOT NULL, expected_return_date, sent_weight_kg, roll_count, rate_per_kg, status='SENT', `partner_id`), `subcontract_challan_items`, `sc_challan_yarn_items`, `subcontract_receipts` (received_weight_kg, rolls_received_count, balance_yarn_kg, rejected_weight_kg, quality_status, vendor_invoice_no, vendor_bill_amount, payment_status), `subcontract_receipt_items`.
- **Routes:** generic `POST /challans` (job_type-driven, `busyEvents.captureMw('party_issue')`), `POST /knitting-challans` (+ yarn items → rolls), `POST /knitting-challans/:id/receive` and `POST /challans/:id/receive` (`party_recovery` capture), `GET /challans`, `GET /challans/:id`, `GET /invoices-pending`.
- **Process mapping:** **KNITTING** → `knitting-challans` (yarn issue → knitted rolls). **DYEING** & **FINISHING** → generic `/challans` with `job_type`; rule enforced: a `DYED` lot may only be sent for `FINISHING` (`:57`). Cost components `JOBWORK_DYEING` / `JOBWORK_FINISHING` / `WASTAGE`.
- Issue & receipt are **operational stock movements** (`postToLedger`, `addCostEntry`, yarn-store return) + flag-OFF BUSY capture — **not accounting vouchers** `[VERIFIED]`.

## Lifecycle checklist (per the three processes)
| Capability | KNITTING | DYEING | FINISHING | Evidence / note |
|---|---|---|---|---|
| Subcontractor selection | ◑ | ◑ | ◑ | **free-text `vendor_name`** required; `partner_id` column exists but the create handler reads `vendor_name`, not `partner_id` → **identity is free text** (same pattern dispatch had before its fix) — **❌ GAP: no enforced supplier/partner FK** |
| Material issue challan | ✅ | ✅ | ✅ | `challan_number`, `sent_weight_kg`, `rate_per_kg`, `status='SENT'` |
| Roll-wise tracking | ✅ | ◑ | ◑ | knitting generates rolls; dyeing/finishing track via `subcontract_challan_items`/fabric items — ◑ roll-level granularity for dyeing/finishing `[REVIEW]` |
| Quantity & weight | ✅ | ✅ | ✅ | `sent_weight_kg` / `received_weight_kg` |
| Expected receipt | ✅ | ✅ | ✅ | `expected_return_date` |
| Actual receipt | ✅ | ✅ | ✅ | `subcontract_receipts.received_weight_kg` |
| Partial receipts | ✅ | ✅ | ✅ | receipts sum previous (`SUM(received_weight_kg)`); multiple receipts per challan |
| Shortage / process loss | ✅ | ✅ | ✅ | final-receipt `WASTAGE` cost entry when `received < sent` (`lossKg = sent - totalReceived`) |
| **Excess (over-receipt)** | ❌ | ❌ | ❌ | **GAP: no explicit handling/flag when `received > sent`** `[REVIEW]` |
| Rejection / damage | ✅ | ✅ | ✅ | `rejected_weight_kg`, `quality_status` |
| Process loss / wastage | ✅ | ✅ | ✅ | explicit `WASTAGE` cost component |
| Outstanding material | ◑ | ◑ | ◑ | `balance_yarn_kg` returned to yarn store on each receipt; **no single "outstanding at subcontractor" view** across challans `[REVIEW/GAP]` |
| Subcontractor-wise reconciliation | ◑ | ◑ | ◑ | `JobworkReconciliation` page + per-challan receipts exist; **some reconcile endpoints lived under the (removed) accounting routes** → **GAP: confirm an operational, non-accounting vendor-wise recon view** |
| Operational job rates / service charges | ✅ | ✅ | ✅ | `rate_per_kg` + `addCostEntry` (operational costing) |

## Gaps & risks (do not assume — these are the real findings)
1. **❌ Subcontractor identity is free-text `vendor_name`** (partner_id column present but unpopulated on create) — mirrors the dispatch `partner_id` gap fixed in reports 57–65. Recommend the same optional-then-mandatory `partner_id` approach for subcontract challans (separate, approved change; not done here).
2. **❌ Excess receipt** (received > sent) has no explicit path — only shortage/loss is handled. Needs a decision (flag / reject / allow with reason).
3. **◑ Outstanding-at-subcontractor** is derivable (sent − received − rejected across challans) but there is no consolidated operational view.
4. **◑ Vendor-wise reconciliation** partly leaned on accounting routes now removed — an **operational** reconciliation view must be confirmed/added so subcontracting recon does not depend on BUSY/accounting.
5. **◑ `invoices-pending` / `vendor_bill_amount` / `payment_status`** in the subcontract route are **AP/finance-adjacent** → the bill/payment side belongs to BUSY; the **material** issue/receipt/stock side stays in MES `[REVIEW]`.
6. **◑ Dyeing/finishing roll-level granularity** vs knitting's explicit rolls — confirm roll-wise tracking depth for dyeing/finishing.

## Preserved by the finance separation
The subcontracting **operational** lifecycle (issue, receipt, partial, wastage, stock return, rates→cost_entries) does **not** depend on the `acct` schema and was verified working on the no-accounting fresh DB (allocation/logistics e2e green; `party_issue`/`party_recovery` capture flag-OFF). Removing accounting does not break subcontracting material flows.

## Recommendation
Keep the full subcontracting operational lifecycle. Treat the **GAP** items (subcontractor partner identity, excess handling, outstanding view, operational vendor-wise reconciliation, AP/material split) as a **separate operational-hardening milestone** — none is an accounting feature, so none is removed here. Add operational tests for the gaps when that milestone is approved.

---
*Read-only audit from actual source; gaps reported, not assumed; subcontracting operational flows verified independent of the accounting schema; no code change, nothing dropped/committed/pushed.*
