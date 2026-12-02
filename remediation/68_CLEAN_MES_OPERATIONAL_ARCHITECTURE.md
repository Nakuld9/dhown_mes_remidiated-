# 68 — Clean MES Operational Architecture (target boundary)

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `93a56c2`.
Documents the responsibility boundary after the Finance/Accounting separation (reports 66–67). Planning/architecture; no code change here.

## Responsibility boundary
| System | Owns |
|---|---|
| **DHOWN MES** | Manufacturing & production (knitting, dyeing, finishing), inventory (yarn / greige / dyed / finished / rolls), material inward (GRN), job work / subcontracting (issue & receipt), dispatch & delivery challans, warehouse transfers, operational stock ledger, operational costing, operational reporting. Retains operational **pricing/quantity/GST transaction data**. |
| **BUSY 21** | Accounting (double-entry), GST accounting & returns, ledgers/vouchers, receivables, payables, banking, financial statements. **System of record for all finance.** |
| **DocBridge** | The approved exchange & reconciliation layer. MES pushes approved operational transactions to BUSY; BUSY performs the accounting postings. |

## What MES keeps (operational) `[VERIFIED present]`
- **Inventory & production:** `rolls`, `items`, `finished_goods`, yarn/greige stores, `warehouses`, `stock_ledger` (operational movements via `postToLedger`), production/knitting/QC/fabric-inspection.
- **Costing (operational):** `cost_entries` via `addCostEntry` + `/api/costing` — manufacturing cost, distinct from BUSY financial accounting.
- **Masters:** `partners` (customers + suppliers/subcontractors), items, warehouses.
- **Transactions:** `dispatch_challans`/`dispatch_items` (sales dispatch, delivery challans), subcontract challans/receipts, GRN/material inward, sales returns (operational), purchase operational records.
- **Transaction financial *fields*** (kept because operationally required, not accounting): sale rate, taxable value, GST rate/amount, dispatch totals, purchase prices, freight/other charges, inventory valuation inputs.
- **DocBridge:** `src/lib/busy/*` (Sales mapping type 9, loader, connector contract, queue `busy_sync_queue`, identity/idempotency) + flag-OFF operational capture (`operational-events.js`).

## What MES no longer does (moved to BUSY) `[VERIFIED removed/unwired]`
Double-entry engine (`acct` schema, vouchers/journals/ledgers), MES tax-invoice generation (dispatch decoupled), bank book/reconciliation, budgets, cash-flow, CFO/P&L dashboards, debt/loans, GST returns (GSTR-1/accounting), receivables/payables accounting, the accounting BUSY-inbox mirror. The `acct` schema is **not created on fresh install**.

## Data-flow (operational → BUSY, via DocBridge)
```
MES operational txn (dispatch/sale, purchase/material-inward, subcontract issue/receipt, sales return)
        │  (operational stock + costing recorded in MES: stock_ledger, cost_entries)
        ▼
DocBridge connector (mock today; real client gated)  ──push──▶  BUSY 21 (accounting postings)
        ▲                                                            │
        └───────────────  reconcile via /outbox  ◀──────────────────┘
```
- **Sales/Dispatch = `document_type` 9 (vendor-confirmed)** — live mapping built & tested (reports 44–65). Other directions are scoped but **vendor-dependent** (report 70). No `document_type` values are invented.

## Boot sequence (after separation)
`ensure*()` operational schema steps → `busy-bridge` + `busy-integration` (operational DocBridge tables) → `migrate.run` (incl. `0001`) → operational pollers/schedulers. **No `ensureAccountingSchema`, no accounting BUSY-inbox poller.**

## Preserved invariants
- All manufacturing/inventory/dispatch/subcontract/jobwork workflows unchanged (verified green).
- Sales Dispatch + DocBridge Sale mapping intact (type 9).
- Operational pricing/quantity/GST data retained on transactions.
- Purchase operational workflows untouched; Purchase/inbound Stage-A work preserved (separate track).
- No DB table dropped; no existing data migrated/deleted.

## Open architectural items `[REVIEW]`
- Relocate anything operational that still references the `acct` schema (e.g. GST summary) off the accounting schema before physical `acct` removal.
- Decide final home for `[REVIEW]` features (Mfg Profitability, ITC-04, E-way, Compliance) — operational vs BUSY.
- Real DocBridge HTTP client + connector registration remain gated (vendor + approval).

---
*Architecture/planning; no code change here; boundary reflects the verified state after report 67; no table dropped, no data migrated; nothing committed/pushed.*
