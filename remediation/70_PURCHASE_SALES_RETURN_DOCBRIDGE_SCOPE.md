# 70 — Purchase & Sales-Return DocBridge Scope (operational transactions → BUSY)

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `93a56c2`.
Read-only scoping of which operational transactions MES exchanges with BUSY via DocBridge, their MES sources, proposed direction, and vendor dependency. **No new Purchase or subcontracting API integration is implemented in this task. The existing Sales `document_type` 9 work remains intact. No `document_type` values or API capabilities are invented.**

## Documented DocBridge document types (vendor docs, report 44 — `[DOC-FACT]`)
`sale_order=12`, `sale=9`, `sale_return=3`, `purchase_order=13`, `purchase=2`, `purchase_return=10`. Job-work/subcontracting has **no documented document type**. Response schema, name-match rules, idempotency, etc. are vendor-unconfirmed (questionnaire 53).

## Per-transaction scope
| Transaction | MES source tables & API `[VERIFIED]` | Current operational workflow | Proposed DocBridge direction | document_type | Status / vendor dependency |
|---|---|---|---|---|---|
| **Sales dispatch / Sale** | `dispatch_challans`, `dispatch_items`; `/api/dispatch`; `src/lib/busy/{dispatch-loader,sale-mapping,adapters/docbridge-sale}` | Create dispatch → delivery challan → stock OUT; loader READY → Sale envelope | **MES → BUSY** | **`sale=9`** | **BUILT & TESTED (mock), vendor-confirmed code** (reports 44–65). **Intact — unchanged by this milestone.** Live send still gated on vendor config + real HTTP client. |
| **Sales return** | `sales_return_items` + `src/lib/returns.js`; `SalesReturns` page | Returned goods/rolls recorded, QC, restock/reject, linked to original sale | **MES → BUSY** | `sale_return=3` (documented) | **NOT implemented / NOT confirmed-for-us.** Vendor dependency: field mapping, party/item match, linkage to the original sale voucher, credit-note handling. No mapping built here. |
| **Purchase** | purchase operational tables; GRN; `operational-events` workflow `purchase` | Approved rule: **purchase originates in BUSY** | **BUSY → MES (inbound)** | `purchase=2` (documented) | **PAUSED (Stage A inbound).** Report 44 §2: it is **unconfirmed** whether DocBridge `inbox` returns BUSY-internal purchase vouchers. Vendor dependency unresolved. **No integration this task.** |
| **Material inward (GRN)** | GRN tables; `/api/grn`; `operational-events` workflow `grn_receipt` (MATERIAL_RECEIPT) | Goods receipt against PO/supplier; stock IN; costing | **MES → BUSY** (receipt) or BUSY-origin | *(no single documented type — maps to purchase/receipt semantics)* | **Vendor dependency:** how material receipt is represented in BUSY via DocBridge is unconfirmed. No mapping built. |
| **Subcontract issue** (knitting/dyeing/finishing) | `subcontract_challans`; `/api/subcontract/challans`; `operational-events` `party_issue` | Material issued to subcontractor (stock movement, not a sale) | **MES → BUSY** | **none documented** (job-work not in the 6 types) | **Vendor dependency — UNKNOWN.** No DocBridge document type for job-work issue; **do not invent.** No mapping built. |
| **Subcontract receipt** | `subcontract_receipts`; `/receive`; `operational-events` `party_recovery` | Processed material received back (partial/final, wastage, rejects) | **MES → BUSY** | **none documented** | Same — **vendor dependency UNKNOWN**; no mapping built. |

## What is in scope now vs deferred
- **In scope / preserved:** Sales `document_type=9` mapping (built, tested, intact); the operational capture directions in `operational-events.js` (flag-OFF); the DocBridge connector contract + queue + idempotency (`src/lib/busy/*`); the paused Purchase/inbound Stage-A scaffolding (preserved, untouched).
- **Deferred / vendor-dependent (NOT implemented here):** sales_return (type 3), purchase (type 2, inbound — paused), material-inward, subcontract issue/receipt (no documented type). Each needs BigNext confirmation (questionnaire 53) and a separate, approved mapping milestone before any build.

## Preserved operational data required for exchange `[VERIFIED present]`
`dispatch_challans`/`dispatch_items` (+ pricing/GST fields), purchase operational tables, subcontract operational tables, roll↔fabric-item relationships (`rolls.fabric_item_id`→`items`, roll_id now `varchar(50)`), `partners` (customer + supplier/subcontractor masters), `stock_ledger`, `cost_entries`. None depends on the removed accounting schema.

## Hard constraints honoured
- No `document_type` invented; only vendor-documented codes cited, and only `sale=9` is implemented.
- No new Purchase or subcontracting API integration built.
- Existing Sales `document_type=9` work unchanged.
- Existing Purchase/inbound Stage-A work preserved.

---
*Read-only scoping; sale=9 intact; all other directions vendor-dependent and deferred; no document_type/API invented; no new integration built; nothing dropped/committed/pushed.*
