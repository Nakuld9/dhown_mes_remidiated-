# 75 — DocBridge Transaction / Partner Matrix

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `93a56c2`.
Every operational transaction: MES source, API, partner role, partner_id source, original-challan ref, stock movement, proposed direction, known BigNext `document_type`, vendor dependency, implementation status. **Only `sale=9` is vendor-confirmed and implemented. No `document_type` invented. No undocumented API calls. Real connector not activated.** `[VERIFIED]` from source.

## Documented BigNext document types (report 44, `[DOC-FACT]`)
`sale_order=12, sale=9, sale_return=3, purchase_order=13, purchase=2, purchase_return=10`. **Job-work/subcontracting has no documented type.**

## Matrix
| MES transaction | Source table | Source API | Partner role | partner_id source | Original challan ref | Stock movement | Direction | BigNext doc_type | Vendor dependency | Status |
|---|---|---|---|---|---|---|---|---|---|---|
| **Sales dispatch** | `dispatch_challans`/`dispatch_items` | `/api/dispatch` | CUSTOMER | **validated partner_id** (selector) | — | OUT (`stock_ledger`) | MES→BUSY | **`sale=9`** | confirmed (sends built) | **IMPLEMENTED (mock); intact** |
| **Sales return** | `sales_returns`/`sales_return_items` | returns lib + `SalesReturns` | CUSTOMER | planned (verify column) | **original dispatch** (consistency) | IN (restock) | MES→BUSY | `sale_return=3` (documented) | mapping/match unconfirmed | **PLAN** (partner + mapping) |
| **Purchase** | purchase tables | `/api/purchase`* | SUPPLIER | planned | — | — | **BUSY→MES** (approved rule) | `purchase=2` (documented) | inbox semantics unconfirmed (report 44 §2) | **PAUSED** (Stage A inbound) |
| **Material inward (GRN)** | `grn`/`grn_items` | `/api/grn` | SUPPLIER | `grn.partner_id` (exists, **unvalidated**) | PO (where present) | IN (`stock_ledger`) | MES→BUSY (receipt) | *(receipt semantics TBD)* | representation unconfirmed | **GAP** (validate partner) |
| **Purchase return** | purchase-return header (verify) | TBD | SUPPLIER | planned | original purchase | OUT | MES→BUSY / BUSY-side | `purchase_return=10` (documented) | unconfirmed | **PLAN** |
| **Knitting issue** | `subcontract_challans` (job_type) | `/api/subcontract/knitting-challans` | KNITTING_SUB | `partner_id` (exists, **unvalidated**) | — | OUT→vendor (party_issue) | MES→BUSY | **none documented** | **UNKNOWN — do not invent** | **GAP** |
| **Knitting receipt** | `subcontract_receipts` | `/receive` | KNITTING_SUB | inherit via challan | **issue challan** (consistency) | IN←vendor (party_recovery) | MES→BUSY | none documented | UNKNOWN | **GAP** |
| **Dyeing issue** | `subcontract_challans` (DYEING) | `/api/subcontract/challans` | DYE_HOUSE | `partner_id` (unvalidated) | — | OUT | MES→BUSY | none documented | UNKNOWN | **GAP** |
| **Dyeing receipt** | `subcontract_receipts` | `/challans/:id/receive` | DYE_HOUSE | inherit | issue challan | IN | MES→BUSY | none documented | UNKNOWN | **GAP** |
| **Finishing issue** | `subcontract_challans` (FINISHING) | `/api/subcontract/challans` | FINISHING_HOUSE | `partner_id` (unvalidated) | — | OUT | MES→BUSY | none documented | UNKNOWN | **GAP** |
| **Finishing receipt** | `subcontract_receipts` | `/receive` | FINISHING_HOUSE | inherit | issue challan | IN | MES→BUSY | none documented | UNKNOWN | **GAP** |
| **Job work** | `subcontract_challans`/`receipts` | `/api/subcontract/*` | process role | as above | issue challan | OUT/IN | MES→BUSY | none documented | UNKNOWN | **GAP** |

\* Purchase API path exact name per the purchase routes (inbound Stage-A preserved, not modified).

## Hard constraints honoured
- `sale=9` implemented & intact; every other direction is **documented-code-at-most** or **UNKNOWN** (job-work) and **deferred** — no mapping built, no API called, no connector activated.
- No `document_type` invented; job-work has none documented and is flagged UNKNOWN (vendor dependency), not assigned a code.
- DocBridge identifies the partner from **`partner_id`** (once populated per report 73), never from a free-text name.

## Stock-movement invariant (preserved)
Every issue/receipt remains an **operational stock movement** (`stock_ledger` IN/OUT + `cost_entries`), **not** an accounting voucher. Verified independent of the (removed) `acct` schema.

---
*Full transaction/partner matrix; sale=9 intact; all else documented-or-unknown and deferred; no doc_type invented; no API call; connector not activated; nothing committed/pushed.*
