# 67 — Finance & Accounting Removal: Implementation

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `93a56c2` (uncommitted).
Implements the safe, dependency-verified part of report 66. No production access, no DB table dropped, no data migrated/deleted, no BigNext/BUSY call, no connector/flag activation, no commit/push. All unrelated uncommitted work preserved. `[VERIFIED]` = confirmed by running this session.

## Dependency verification (gate — performed first) `[VERIFIED]`
- The double-entry **accounting engine** (`src/lib/accounting/{service,posting-rules,rules,mes-posting,documents,depreciation,interest,allocations,outbox,mes-events}`) is imported **only** by `src/routes/accounting.routes.js` — **no operational route/lib imports it**.
- `src/lib/busy/*` (DocBridge Sales mapping) imports **no** accounting/tax-invoice code — independent.
- The operational→BUSY queue `busy_sync_queue` is created by `src/lib/busy/schema.js` (the `busy-integration` boot ensure), **separate** from `ensureAccountingSchema`. The DocBridge capture (`src/lib/busy/operational-events.js`) is flag-OFF and uses the operational queue, **not** `acct.mes_event_outbox`.
- **No core operational code queries the `acct` schema.** (Only GST-summary and bank-recon libs reference it; both are in the REMOVE/accounting set. The `acct.` hits in bank libs are a local variable named `acct`, not the schema.)
- `dispatch-invoice.e2e.js` constructs its **own** invoicer, so decoupling dispatch does not break it.

## Changes implemented (2 files)
### `backend/server.js`
1. **Dispatch decoupled from MES tax-invoicing** — removed `taxInvoicesService` + `dispatchInvoicer` construction; `/api/dispatch` now receives `autoInvoice: null`. Dispatch pricing/GST fields (`rate_per_kg`, `gst_rate`, `taxable_value`, `gst_amount`) are **retained** for the delivery challan and the DocBridge Sale (type 9).
2. **Accounting-only API registrations removed** (commented out, traceable): `/api/acct`, `/api/tax-invoices`, `/api/bank`, `/api/loans`, `/api/budgets`, `/api/cashflow`, `/api/cfo`.
3. **Accounting startup removed:** the boot `ensureAccountingSchema(pool)` call and the accounting **BUSY-inbox poller** (`accounting/busy-inbox` mirror into `acct`) are removed — the `acct` schema is **no longer created on fresh install**.
- **Retained (operational / `[REVIEW]`):** `/api/costing` (manufacturing costing), `/api/profitability` (mfg margin — `[REVIEW]`), `/api/imports` (import logistics), the operational BUSY bridge (`busy-bridge`, `busy-integration`), and `/api/dispatch`.

### `frontend/src/components/Sidebar.jsx`
- The **"FINANCE & ACCOUNTS"** navigation group is removed. Pure-accounting links deleted (Ledger, Executive CFO, AI Accountant, Invoices, Receipts, Bank Reconciliation, Supplier Payments, Debt & Loans, Budgets, Cash-flow, Financial, Credit Limits, GST Report, GSTR-1). The operational/bridge/compliance links are retained under a relabeled group **"BUSY INTEGRATION & COMPLIANCE"** (Busy Reconciliation, Production→Busy, Costing, Mfg Profitability, ITC-04, E-way Bills, Compliance Board — the last three `[REVIEW]`).

## Verification `[VERIFIED]`
- `node --check server.js` OK; **no active dangling references** to removed symbols.
- **Backend regression: 34 suites / 404 tests pass** (jest imports libs directly, not `server.js`; retained lib files keep the suite green).
- **Frontend tests: 5 pass; production build: success.**
- **Fresh database initialization WITHOUT the accounting engine** (rebuilt isolated scratch DB, no-accounting bootstrap): 35 operational ensures pass, **`acct` schema has 0 tables**, roll-id migration `0001` applied, all operational tables present (`dispatch_*`, `rolls`, `items`, `stock_ledger`, `cost_entries`, `busy_sync_queue`, `partners`).
- **Operational workflows on the no-accounting DB:** Sales dispatch (autoInvoice disabled) → partner stored, loader **READY**, DocBridge Sale **type 9**, connector AWAITING_BUSY, `stock_ledger` OUT ✓; JOBWORK dispatch ✓; allocation e2e ✓; logistics e2e ✓.

## Implemented vs deferred (honest status)
**Implemented & verified:** dispatch decoupling; accounting API unexposure; accounting startup removal (fresh-install no longer builds `acct`); finance navigation removal.
**Deferred (documented, NOT done this turn — to keep the change safe and the suite green):**
- **Physical deletion** of the accounting route/lib files (`accounting.routes.js`, `src/lib/accounting/*`, `bank/budgets/cashflow/cfo/loans/tax-invoices` routes+services) and their jest/e2e suites (`accounting*.test.js`, `accounting.e2e.js`, `bank-*`, `budgets`, `cashflow`, `gstr1`, `gst-returns`, `collections`, `loans`, `cfo-dashboard`, `financial`). These files remain on disk **unwired**; deleting them must be paired with removing their tests in one coordinated step so regression stays green.
- **App.js** finance routes/page imports: the pages are now unreachable via nav and their APIs are unexposed; removing the `<Route>`s + imports + page files is the paired cleanup.
- **`acct` schema removal from the canonical fresh-install SQL / existing DBs:** fresh installs no longer build it; **no table was dropped** and **no existing DB touched** (per instruction). Archival of existing accounting data is a separate approved operation.
- **`[REVIEW]` items** to classify at deletion: `/api/profitability`, ITC-04, E-way Bills, Compliance Board, GST-summary, OpeningBalances, busy-mirror/trial-balance tables.

## Safety
No DB table dropped; no data migrated/deleted; no production/BigNext/BUSY/connector/flag action; no commit/push; unrelated Purchase/inbound work preserved.

---
*Dependency-verified removal of accounting wiring, APIs, startup and navigation; operational + DocBridge + fresh-no-accounting init verified; file/schema deletion deferred & documented; nothing dropped/committed/pushed.*
