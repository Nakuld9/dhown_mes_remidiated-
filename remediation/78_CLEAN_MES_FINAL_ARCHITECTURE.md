# 78 — Clean MES Final Architecture

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `93a56c2`.
The target state after accounting removal (reports 66–72) + the universal partner-identity plan (73–77). `[VERIFIED]` where run this session.

## Responsibility boundary
- **DHOWN MES** — manufacturing, production, inventory, purchase, material inward, subcontracting (knitting/dyeing/finishing/job work), sales, sales returns, dispatch, warehousing, operational costing, operational reporting. Keeps operational pricing/quantity/GST **transaction fields**.
- **BUSY 21** — all accounting: ledgers/vouchers, GST accounting & returns, receivables, payables, banking, financial statements. **System of record for finance.**
- **DocBridge** — approved exchange & reconciliation layer; identifies the party from **`partner_id`**, never a free-text name. **Sales `document_type=9` live & intact**; all other directions deferred/vendor-dependent.

## Operational flow (intact & verified)
`PURCHASE → MATERIAL INWARD (GRN) → KNITTING → DYEING → FINISHING → FINISHED GOODS → SALES → SALES RETURNS`
- Sales dispatch → loader READY → DocBridge Sale type 9 → `stock_ledger` OUT → mock connector AWAITING_BUSY `[VERIFIED]`.
- Subcontract issue/receipt (all three processes) = operational stock movements (`stock_ledger`, `cost_entries`), partial receipts, wastage — present `[VERIFIED from source]`.
- No accounting engine, no `acct` schema on fresh install `[VERIFIED]`.

## What was removed
Accounting engine (`src/lib/accounting/`), accounting + tax-invoice/bank/budgets/cashflow/cfo/loans routes, 29 accounting frontend pages + nav + App.js routes, accounting jest/e2e suites, `ensureAccountingSchema` + accounting BUSY-inbox poller, MES tax-invoice on dispatch (decoupled). **68 files deleted.** No table dropped, no data deleted.

## What is preserved (operational / shared)
- `dispatch_challans`/`dispatch_items`, purchase tables, subcontracting tables, `rolls`↔`items` (roll_id `varchar(50)`), `partners` masters, `stock_ledger`, `cost_entries`, operational costing (`costing.js`), inventory/warehouse tables, `busy_sync_queue`, DocBridge (`src/lib/busy/*`).
- **Shared tax/GST helpers retained** (not the engine): `tax-invoices.service.computeTax` (WhatsApp quotes), `gst-summary`/`gst-returns`/`gstr9`/`gst-json`/`month-end-close`/`bank-recon` (operational report/AI routes) — flagged for later decoupling.
- **Purchase/inbound Stage-A** workstream untouched.

## Partner identity (new standard — plan in reports 73–75)
Every external-party challan carries a **validated `partner_id`** (exists + active + role); name kept as snapshot; never inferred. Roles: CUSTOMER (sales/returns), SUPPLIER (purchase/GRN), KNITTING_SUB/DYE_HOUSE/FINISHING_HOUSE (subcontracting), process-role for job work. **Dispatch implemented; other families planned (GAP).**

## Database changes
- **None destructive.** `acct` schema not created on fresh install; roll_id migration `0001` applied (prior). No table dropped; no data migrated/deleted.

## Remaining gaps & vendor dependencies
- **Operational hardening (follow-up):** partner_id validation for GRN/subcontract/sales-return/purchase-return/PO; subcontract excess handling, outstanding + vendor-wise recon views; role-filter in `findPartner`; decouple retained GST libs; App/`[REVIEW]` features (profitability/eway/compliance).
- **Vendor (BigNext, questionnaire 53):** sandbox/creds/receiver UUID, name-match, UOM/GST/tax-type/series, response schema, idempotency; `sale_return=3`/`purchase=2` field semantics; job-work has **no documented type**.
- **Not activated:** real DocBridge HTTP client, connector registration, production flags.

## Deployment prerequisites
Production migration `0001` (scheduled/backed-up), frontend partner selector rollout before the mandatory-partner gate, operational-hardening milestone for the partner_id GAP families, and BigNext answers before any live send. No deployment performed.

---
*Target architecture: MES operational, BUSY accounting, DocBridge exchange via partner_id; accounting removed & verified; partner_id standard planned (dispatch done); no table dropped/data deleted; nothing committed/pushed.*
