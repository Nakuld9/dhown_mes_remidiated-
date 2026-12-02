# 66 — Finance & Accounting Module Separation: Audit & Removal Plan

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `93a56c2`.
**Audit & planning only.** No application code changed, no DB table dropped, no data migrated/deleted, no deploy, no commit/push. All existing uncommitted work preserved. Goal: make **DHOWN MES = manufacturing/operations**, **BUSY 21 = accounting system of record**, **DocBridge = the exchange layer** — removing the in-MES Finance/Accounting module while preserving manufacturing, inventory, dispatch, and the Sales DocBridge path.

**Labels:** `[VERIFIED]` = confirmed in source this session · `[REVIEW]` = needs per-file confirmation at implementation.

## Key structural finding
The accounting engine is **cleanly namespaced** in a dedicated PostgreSQL schema **`acct`** (~25 tables) built by `ensureAccountingSchema` at boot (`server.js:1030`), with its own lib (`src/lib/accounting/*`) and `/api/acct` route. The **DocBridge Sales mapping** (`src/lib/busy/*`) reads **operational** dispatch data (`dispatch_challans`/`dispatch_items`) and does **not** touch `tax_invoices` or the `acct` schema `[VERIFIED]` — so Sales→BUSY is independent of the accounting module and is preserved. The one real coupling to break is **dispatch → auto tax-invoice** (`dispatchInvoicer`, `server.js:666-667`).

---

## PHASE 1 — Finance/accounting inventory `[VERIFIED]`

### Frontend (sidebar group "FINANCE & ACCOUNTS", `components/Sidebar.jsx:94`; routes in `App.js`)
AccountingWorkspace (`/accounting`), ExecutiveCFO (`/cfo`), AIAccountant (`/ai-accountant`), TaxInvoices (`/tax-invoices`), Receipts (`/receipts`), BankReconciliation, BankPayouts, DebtManagement, Budgets, CashFlowForecast, CreditTerms, GSTReport, GSTR1, FinancialDashboard, ManufacturingProfitability (`/profitability`), InvoiceOCR, ITC04, EwayCompliance, OpeningBalances, StockValuation.

### Backend routes (`server.js`)
`/api/acct` (accounting.routes), `/api/tax-invoices`, `/api/bank`, `/api/budgets`, `/api/cashflow`, `/api/cfo`, `/api/profitability`, `/api/loans`, `/api/imports` (AP payments desk), `/api/costing`; plus GST report/GSTR1 endpoints. `dispatchInvoicer = require('./src/lib/dispatch-invoice')({pool, taxInvoices})` injected into `/api/dispatch` as `autoInvoice`.

### Accounting library (`src/lib/accounting/`)
Engine: `service.js`, `schema.js` (acct schema), `posting-rules.js`, `rules.js`, `mes-posting.js`, `documents.js`, `depreciation.js`, `interest.js`, `allocations.js`, `migration.js`. Bridge/mirror: `mes-events.js`, `ops-link.js`, `outbox.js`, `busy-inbox.js`, `busy-masters-import.js`, `busy-mirror.js`, `stock-valuation.js`, `xml-lite.js`, `ai-accountant.js`.

### Database — `acct` schema (~25 tables, do NOT drop)
`vouchers`, `voucher_lines`, `voucher_items`, `voucher_types`, `voucher_series`, `journal_entries`, `journal_lines`, `ledgers`, `ledger_openings`, `account_groups`, `periods`, `posting_policies`, `bill_allocations`, `fixed_assets`, `companies`, `audit_log`, `busy_imports`, `busy_masters`, `busy_trial_balance`, `mes_event_outbox`, `migration_batches`, `migration_map`, + guard functions/triggers. Public-schema financial tables: `tax_invoices`, `payments`, `payment_allocations`, `bank_*`, `budgets`, `loans`, `credit_notes`, `collections`.

### Roles / jobs / integrations
Finance routes gate on existing `requireRole('SUPERVISOR'|'ADMIN')` — **no dedicated accountant role to remove** `[VERIFIED]`. Boot runs `ensureAccountingSchema` (`:1030`). Daily backup scheduler is operational (`scheduleDailyBackup`, keep). DocBridge (`src/lib/busy/*`) is the approved exchange layer (keep).

---

## PHASE 2 — Classification
### A. REMOVE (pure accounting; BUSY is the SoR)
- **Frontend:** AccountingWorkspace, ExecutiveCFO, AIAccountant, TaxInvoices, Receipts, BankReconciliation, BankPayouts, DebtManagement, Budgets, CashFlowForecast, CreditTerms, GSTReport, GSTR1, FinancialDashboard, InvoiceOCR, ITC04, ImportPaymentsDesk.
- **Backend:** `accounting.routes` + `src/lib/accounting/{service,posting-rules,rules,mes-posting,documents,depreciation,interest,allocations,migration}.js`; `tax-invoices.routes` + `tax-invoices.service` + `src/lib/dispatch-invoice.js`; `bank.routes`, `budgets.routes`, `cashflow.routes`, `cfo.routes`, `loans.routes`; GST report/GSTR1 endpoints; AP imports-payments. `busy-mirror`/`busy-trial-balance`/`busy-masters-import` financial mirrors `[REVIEW]`.
- **Boot:** stop calling `ensureAccountingSchema` (tables remain; not dropped).

### B. KEEP (manufacturing/operational — unchanged)
Production, knitting, rolls, machines, maintenance, QC/fabric inspection, finished goods, greige/yarn stores, GRN, **dispatch core & delivery challan**, subcontract/job-work, traceability, planning, operators, shade, **partners master**, RFID, operational reports/dashboards. **Operational inventory ledger `stock_ledger`** (via `postToLedger`), **manufacturing costing `cost_entries` + `/api/costing`** (via `addCostEntry`), **StockValuation/InventoryReports** (operational stock value) `[REVIEW valuation basis]`. **DocBridge Sales mapping + operational→BUSY capture** (`src/lib/busy/*`, `mes-events.js`, `outbox.js`, `ops-link.js`).

### C. KEEP WITH CHANGES
- **Dispatch** — **remove the `autoInvoice: dispatchInvoicer` injection** (MES stops raising tax invoices; BUSY invoices). **Preserve** `rate_per_kg`, `gst_rate`, `taxable_value`, `gst_amount`, `line_total`, header totals — **operationally required for the DocBridge Sale and the delivery challan** (do NOT remove these "financial" fields).
- **ManufacturingProfitability** — keep the manufacturing-cost side (`cost_entries`); any revenue/margin sourced from tax invoices → source from BUSY or drop that panel `[REVIEW]`.
- **EwayCompliance** — e-way bill is a goods-movement/logistics document tied to dispatch; GST-adjacent but operationally needed to ship → KEEP WITH CHANGES/`[REVIEW]`, decoupled from the accounting engine.
- **OpeningBalances** — if it seeds accounting ledger openings → REMOVE; if it seeds operational stock openings → KEEP `[REVIEW]`.
- **Sidebar.jsx / App.js** — remove the finance group + finance routes (shared files, surgical edit).
- **MasterDashboard / Reports / ReportsDashboard** — remove financial tiles only; keep operational.

### D. SHARED DEPENDENCY (keep; used by both)
- **`src/lib/costing.js`** — `postToLedger` (→ `stock_ledger`, operational), `addCostEntry` (→ `cost_entries`, costing), `numOrNull`, `getYarnRate`. Injected into rolls/dispatch/grn/yarn/subcontract. **Operational — KEEP.**
- **`nextSeq`/`nextInvSeq`** sequence helpers — KEEP.
- **`partners` master** (customers + suppliers) — KEEP (dispatch + BUSY party identity).
- **`stock_ledger`, `cost_entries`** tables — operational, KEEP.
- **`mes-events.js`** (operational event capture for BUSY) — KEEP; **`mes-posting.js`** (posts to the local acct engine) — REMOVE.

> **GST fields, sale prices/rates, taxable values, dispatch totals, purchase prices, inventory valuation, costing, DocBridge mapping** are **KEEP / KEEP-WITH-CHANGES**, not REMOVE — they are operational transaction data required for dispatch, challans, costing and BUSY exchange. Only the **accounting engine, financial statements, ledgers/vouchers, receivables/payables, banking, GST returns and MES-side invoicing** are REMOVE.

---

## PHASE 3 — Dependency matrix (removals → what they touch)
| Removal | Frontend | Backend | DB | API | Roles | Tests | Breaks ops? |
|---|---|---|---|---|---|---|---|
| Tax invoices + `dispatch-invoice` | TaxInvoices page | `tax-invoices.routes/service`, `dispatch-invoice.js` | `tax_invoices` (keep table) | `/api/tax-invoices` | SUPERVISOR | `dispatch-invoice.e2e.js`, `gstr1.e2e`, `financial.e2e` | **Dispatch depends on it** (`autoInvoice`) → must set `autoInvoice:null` first; core dispatch/DocBridge/stock-ledger unaffected |
| Accounting engine (`/api/acct`, `src/lib/accounting/*` core) | AccountingWorkspace, AIAccountant, CFO | `accounting.routes`, acct libs, boot `ensureAccountingSchema` | `acct.*` (keep) | `/api/acct` | ADMIN/SUPERVISOR | `accounting*.e2e/.test`, `accounting-*.test.js` | No — operational routes don't import the acct engine |
| Bank/Budgets/Cashflow/CFO/Loans/Debt | those pages | those routes + libs | `bank_*`,`budgets`,`loans` (keep) | those APIs | SUPERVISOR | `bank-*.e2e`, `budgets.e2e`, `cashflow.e2e`, `loans.e2e` | No |
| GST report / GSTR1 / ITC04 | those pages | GST endpoints | reads `tax_invoices` | GST APIs | SUPERVISOR | `gst-returns.e2e`, `gstr1.e2e` | No (reporting only) |
| Receipts/Collections/Credit | those pages | collections/credit routes | `payments`,`collections` (keep) | those APIs | SUPERVISOR | `collections.e2e`, `payments.e2e` | No |
| Profitability (revenue side) | ManufacturingProfitability | `profitability.routes` | `cost_entries` (keep) | `/api/profitability` | SUPERVISOR | `profitability.e2e`, `cfo-dashboard.e2e` | Keep cost side; revenue → BUSY `[REVIEW]` |

**Must-not-break (verified independent of the accounting engine):** dispatch core, `dispatch_items` pricing/GST fields, `stock_ledger`, `cost_entries`/costing, DocBridge Sales mapping (`src/lib/busy/*`), partners master, all manufacturing/inventory/QC/jobwork flows.

---

## PHASE 4 — Safe removal sequence (no table drops)
1. **Decouple dispatch first** — set `autoInvoice: null` for `/api/dispatch` (stop MES tax-invoice generation); verify dispatch, challan, DocBridge Sale mapping and `stock_ledger` all still work. *(Do before removing tax-invoices.)*
2. **Frontend nav** — remove the "FINANCE & ACCOUNTS" sidebar group (`Sidebar.jsx`) and the finance `<Route>`s/imports (`App.js`); remove financial tiles from shared dashboards.
3. **Accounting screens** — remove the REMOVE-listed pages.
4. **Accounting-only APIs/services** — unregister the REMOVE routes in `server.js`; remove their route/lib files; stop calling `ensureAccountingSchema` at boot (leave the schema in place).
5. **Accounting-only reports** — GST report/GSTR1/ITC04/financial dashboards.
6. **Roles/permissions** — no dedicated role to remove; confirm no operational route relied on a finance-only guard (none found).
7. **DB** — **identify accounting-only tables for LATER archival; DROP NOTHING this milestone.**
8. **Docs/dashboards** — update MasterDashboard/Reports and project docs to the new boundary.
9. **Tests** — remove accounting-only suites; keep/retire `dispatch-invoice.e2e.js` with the invoice feature; **add/keep tests proving dispatch + DocBridge Sale still work after decoupling**; run full regression.

## PHASE 5 — Target architecture (responsibility boundary)
- **DHOWN MES:** manufacturing, production, inventory, material inward (GRN), job work, dispatch & delivery challans, operational costing & stock valuation, operational reporting. Retains operational pricing/quantity/GST **data** on transactions.
- **BUSY 21:** accounting, GST accounting & returns, ledgers/vouchers, receivables, payables, banking, financial statements.
- **DocBridge:** the approved exchange & reconciliation layer — MES pushes operational transactions (Sales/Dispatch = type 9) to BUSY; BUSY owns the accounting postings. (`src/lib/busy/*` preserved.)

## Database impact assessment
- **No tables dropped, no data migrated/deleted this milestone.** The `acct` schema (~25 tables) and public financial tables (`tax_invoices`, `payments`, `payment_allocations`, `bank_*`, `budgets`, `loans`, `credit_notes`, `collections`) are **marked for possible later archival** under a separate, approved, backed-up plan.
- Boot stops building `acct` on new installs once `ensureAccountingSchema` is removed; existing data remains until an archival decision.
- Operational tables (`dispatch_*`, `rolls`, `items`, `finished_goods`, `warehouses`, `stock_ledger`, `cost_entries`, `partners`, etc.) are **untouched**.

## Risk assessment
- **High-watch:** the dispatch→invoice coupling (Step 1 must precede tax-invoice removal) and shared `costing.js`/`stock_ledger` (must NOT be removed). Mis-removing `postToLedger`/`addCostEntry` would break roll/dispatch/GRN/yarn/subcontract stock & costing.
- **Medium:** shared dashboards/reports with mixed tiles; `busy-mirror` tables if any operational view reads them `[REVIEW]`; EwayCompliance/OpeningBalances classification `[REVIEW]`.
- **Low:** the acct engine itself (cleanly namespaced; operational code does not import it).
- **Preserved by design:** DocBridge Sales mapping, all manufacturing/inventory/dispatch/jobwork workflows, operational pricing/GST data.

## Regression test requirements
- Full backend jest (currently **404**) and frontend (**5**) green after each step.
- Operational e2e must pass: dispatch (`dispatch-dc`, `dispatch-invoice`→retire), allocation, medium-batch, line-weights, busy-production, soft-delete, constraints, reports-extra, traceability, QC/fabric-inspection.
- **DocBridge Sales suites must stay green** (`busy-dispatch-loader`, `busy-docbridge-sale`, `busy-sales-dispatch-flow`, `dispatch-partner-identity`, `sales-pipeline-e2e`) — proving invoice-decoupling did not break the Sale path.
- Accounting-only suites (`accounting*.test.js`, `accounting*.e2e.js`, `bank-*`, `budgets`, `cashflow`, `gstr1`, `gst-returns`, `collections`, `loans`, `cfo-dashboard`, `financial`) are removed with their features.
- A new smoke test: a priced dispatch no longer auto-creates an MES tax invoice, yet still produces a valid DocBridge Sale envelope and `stock_ledger` OUT row.

---
*Audit & planning only; no code change, no table drop, no data migration/deletion, no deploy, no commit/push; all uncommitted work preserved. Per-file `[REVIEW]` items to confirm at implementation. New uncommitted report.*
