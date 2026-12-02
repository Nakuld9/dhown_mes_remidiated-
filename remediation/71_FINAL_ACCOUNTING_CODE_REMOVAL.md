# 71 — Final Accounting Code Removal

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `93a56c2` (uncommitted).
Completes the accounting removal begun in report 67. No DB table dropped, no data deleted, no production access, no commit/push. Purchase/inbound workstream preserved. `[VERIFIED]` = confirmed by running this session.

## Removed (deleted files) — 68 files
### Backend accounting engine (cleanly isolated — only `accounting.routes.js` imported it) `[VERIFIED]`
- `src/lib/accounting/` (whole dir, 19 files): `service, schema, rules, posting-rules, mes-posting, mes-events, outbox, documents, depreciation, interest, allocations, migration, ops-link, stock-valuation, xml-lite, busy-inbox, busy-masters-import, busy-mirror, ai-accountant`.
- `src/routes/accounting.routes.js`.
### Backend accounting-only leaf routes + invoicer (no operational importer) `[VERIFIED]`
- `src/routes/{tax-invoices,bank,budgets,cashflow,cfo,loans}.routes.js`, `src/lib/dispatch-invoice.js`.
### Accounting-only tests
- jest: `test/accounting-{mes-posting,posting,rules,xml}.test.js`.
- e2e: `tests/{accounting,busy-mirror,dispatch-invoice,budgets,cashflow,cfo-dashboard,loans}.e2e.js`.
### Frontend accounting pages (29 files) + nav + routes
- Pages: `AccountingWorkspace` + `pages/accounting/*` (14 sub-pages/css), `ExecutiveCFO, AIAccountant, TaxInvoices, Receipts, BankReconciliation, BankPayouts, DebtManagement, Budgets, CashFlowForecast, CreditTerms, GSTReport, GSTR1, FinancialDashboard, InvoiceOCR, ITC04`.
- `App.js`: 16 accounting imports + 16 routes removed.
- `Sidebar.jsx`: "FINANCE & ACCOUNTS" group removed (report 67); dangling `/itc04` link removed.

## Removed (unwired, report 67) — server.js
- Dispatch decoupled: `autoInvoice: null` (no MES tax invoice on dispatch).
- Accounting API registrations removed; `ensureAccountingSchema` boot call removed; accounting BUSY-inbox poller removed. **The `acct` schema is no longer created on fresh install.**

## RETAINED — shared dependencies (documented, NOT accounting-only)
| File | Why retained |
|---|---|
| `src/services/tax-invoices.service.js` | `computeTax` is used by **`src/lib/wa-quote-service.js`** (operational WhatsApp quotes) and `test/gst.test.js` — shared tax helper, not the accounting engine. Its **route** (`tax-invoices.routes.js`) was removed. |
| `src/lib/gst-summary.js` | Imported by **`src/routes/reports.routes.js`** (operational reports), `gstr9.js`, `gst-json.js`. |
| `src/lib/gst-returns.js` | Imported by **`src/routes/ai.routes.js`** and `month-end-close.js`. |
| `src/lib/{gstr9,gst-json,month-end-close,bank-recon,bank-statement-files}.js` | Reached via the above operational routes / AI routes. |
> These are GST/tax **reporting/helper** libs still referenced by operational report/AI routes. Removing them requires decoupling those routes first — a separate, approved step (flagged `[REVIEW]`). They do **not** resurrect the double-entry engine, vouchers, ledgers or the `acct` schema.

## Database `[VERIFIED]`
- **No table dropped. No data deleted.** The `acct` schema is simply **not created on fresh install** (boot call removed). On the fresh no-accounting scratch DB, `acct` schema = **0 tables**; all operational tables present.
- Existing accounting data in any already-built DB is retained for a separate, approved archival decision.

## Verification `[VERIFIED]`
- `node --check server.js` OK; no active `require` of any deleted file.
- **Backend regression: 30 suites / 347 tests pass** (was 34/404; the 4 accounting jest suites removed).
- **Frontend: 5 tests pass; production build: success** (after page/App.js/Sidebar deletions).
- **Fresh DB init without accounting:** 35 operational ensures, acct=0 tables, `0001` applied.
- **Operational flow on the no-accounting DB:** Sales dispatch → loader READY → DocBridge Sale **type 9** → stock OUT; JOBWORK ✓; allocation ✓; logistics ✓.

## Not done (documented)
- Removal of the retained shared GST/tax libs (needs operational report/AI decoupling) `[REVIEW]`.
- `[REVIEW]` classification of `/profitability`, `/eway`, `/compliance`, OpeningBalances (retained as possibly-operational).
- Physical removal of `acct` schema from existing DBs (archival) — separate approved op; **no destructive SQL run**.

---
*Accounting engine, routes, pages, nav and startup removed & verified; shared tax/GST helpers retained with reasons; no table dropped, no data deleted; operational + DocBridge + fresh-no-accounting init green; nothing committed/pushed.*
