# 72 — Accounting Independence Verification

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `93a56c2`.
Evidence that DHOWN MES operates as a clean operational system without the Finance/Accounting engine. All runs this session against the **isolated scratch DB** (never production). `[VERIFIED]`.

## Accounting independence checks
| Check | Result | Evidence |
|---|---|---|
| **No accounting schema on fresh init** | ✅ | Fresh no-accounting bootstrap → `information_schema` shows **`acct` = 0 tables**; all operational tables present |
| **No accounting API exposed** | ✅ | `/api/acct`, `/api/tax-invoices`, `/api/bank`, `/api/budgets`, `/api/cashflow`, `/api/cfo`, `/api/loans` route files **deleted** and registrations removed from `server.js` |
| **No accounting engine required** | ✅ | `src/lib/accounting/` **deleted**; `node --check server.js` OK; no active `require` of any deleted file; backend jest green |
| **No accounting startup job** | ✅ | `ensureAccountingSchema` boot call and the accounting BUSY-inbox poller **removed**; boot has no accounting step |

## Regression evidence
- **Backend:** `npx jest` → **30 suites / 347 tests pass**, 0 fail (the 4 accounting jest suites were removed with the engine).
- **Frontend:** `react-scripts test` → **5 tests pass**; `react-scripts build` → **success** (all accounting pages removed).
- **Fresh isolated DB init (no accounting):** 35 operational ensures pass, `0001` migration applied, `acct` = 0 tables.

## Operational workflows verified on the no-accounting DB
| Workflow | Result |
|---|---|
| Sales dispatch (autoInvoice disabled) → loader READY → DocBridge Sale **type 9** → `stock_ledger` OUT | ✅ |
| JOBWORK dispatch (service) | ✅ (dispatch-dc.e2e) |
| Allocation (lot/roll allocation) | ✅ (allocation.e2e) |
| Logistics | ✅ (logistics.e2e) |
| DocBridge Sale mapping (loader → envelope → mock connector) | ✅ (AWAITING_BUSY; no real call) |

## Retained shared tax/GST helpers (not the accounting engine)
`tax-invoices.service.computeTax` (used by WhatsApp quotes), `gst-summary`/`gst-returns`/`gstr9`/`gst-json`/`month-end-close`/`bank-recon` (used by operational report/AI routes). These are reporting/compute helpers; they do **not** create the `acct` schema, vouchers, ledgers or the double-entry engine. Flagged for a later, approved decoupling (report 71).

## Not claimed (honest limits)
- Full operational e2e that require a DB were run only against the **scratch** DB; production was never accessed.
- Some operational e2e were not individually run this turn (e.g. subcontract-specific receipt flows) — their status is **assessed from source** in reports 76/69, not claimed as executed.
- `medium-batch.e2e.js` has a known **unrelated** scratch-schema timestamp assertion failure (pre-existing; not caused by this work).

---
*Accounting independence verified on an isolated DB; backend 347 / frontend 5 / build green; fresh-init has no accounting; operational + DocBridge flows green; no production access; nothing committed/pushed.*
