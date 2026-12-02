# 74 — Partner ID Integrity Test Results

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `93a56c2`.
Honest status: tests that **were run** vs the planned matrix for not-yet-implemented challan families. No production access.

## Implemented & TESTED — Sales dispatch (CUSTOMER) `[VERIFIED]`
Backend DB-free suites (part of the 347 green):
- `test/dispatch-partner-identity.test.js` (9): valid partner stored; **missing** → NULL (no inference); **invalid** (999/0/−1/'abc'/object) → badRequest, nothing written; display-name preserved; historical NULL → MANUAL_REVIEW; retrieval returns stored id; ambiguous name-only → never auto-selected; **no free-text matching**; customer_name still required.
- `test/dispatch-mandatory-partner.test.js` (5): commercial without partner → badRequest (rule ON); with valid partner → created; JOBWORK excluded; non-priced excluded; **default OFF** → unchanged.
- Real-DB (scratch): dispatch with valid `partner_id` → stored; loader READY; inactive/invalid rejected by `findPartner(is_active)`.

| Partner-identity case | Dispatch | Other families |
|---|---|---|
| Valid partner | ✅ tested | ⏳ planned (report 73) |
| Missing partner | ✅ tested | ⏳ |
| Inactive partner | ✅ tested (`findPartner` filters `is_active`) | ⏳ |
| Wrong role | ◑ dispatch validates existence/active; **role filter is a planned enhancement** (selector queries `role=CUSTOMER`) | ⏳ |
| Invalid partner | ✅ tested | ⏳ |
| Partial-receipt identity preservation | n/a (dispatch has no partial receipt) | ⏳ (subcontract receipts inherit via challan — report 73) |
| Return partner consistency | ⏳ (sales-return → dispatch consistency planned) | ⏳ |

## NOT yet implemented (therefore NOT claimed tested)
GRN/material inward, purchase order, purchase return, knitting/dyeing/finishing issue & receipt, job work, sales return — partner-identity validation is **planned** (report 73), not built, so **no integrity tests were run** for them. Per instruction, these are reported as **gaps**, not as tested.

## Role-filter note
The dispatch selector already queries `?active=true&role=CUSTOMER`; the **backend `findPartner` validates existence + active but not yet role**. Adding a role argument to `findPartner` (and per-family role) is a small, planned enhancement listed in report 73 step 1. Until then, "wrong role" is enforced only at the selector (frontend), not the API.

## Regression context
Full backend **30 suites / 347 tests**, frontend **5**, build green — the dispatch partner-identity suites are included and passing. No other challan family has partner-identity tests because the feature is not yet implemented there.

---
*Dispatch partner identity implemented & tested (valid/missing/inactive/invalid/no-inference); role-filter + other families planned & untested (gaps, not claimed); no production access; nothing committed/pushed.*
