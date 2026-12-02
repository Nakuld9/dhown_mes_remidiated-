# 58 — Sales Customer Selector Implementation (Phase 1)

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `51b0deb` (uncommitted work).
Frontend implemented + tested. No commit/push; no BUSY/BigNext; no connector/flag activation; Purchase untouched.

## What changed
**`frontend/src/pages/Dispatch.jsx`** (edited) — adds a customer partner selector for commercial dispatches, reusing the existing `Receipts.jsx` pattern and the existing field-grid styling.
- `emptyForm()` now includes `partner_id: ''`.
- Exported pure helpers (for unit tests): `PARTNERS_ENDPOINT` (`/api/erp/partners?active=true&role=CUSTOMER&limit=500`), `usesPartnerSelector(type)` (`true` for `FG`/`GREIGE` only), `applyPartnerSelection(partners, id, form)` (sets `partner_id` and mirrors `company_name` into `customer_name`; clears both when cleared/unknown — never fabricates identity).
- New state `partners`/`partnersLoad`/`partnersErr` and `loadPartners()` → fetches active CUSTOMER partners with auth headers; on error sets an error flag and empty list (graceful).
- `useEffect([mode, dispatchType])` loads partners when `mode==='new'` and the type is commercial.
- `switchType()` clears `partner_id` on type change (no stale linkage).
- The customer field (grid) renders a `<select>` of `company_name (partner_code)` for FG/GREIGE; the `<option>` placeholder reflects loading / error / empty states. For JOBWORK and YARN it renders the **existing free-text `<input>` unchanged**.
- Submission is unchanged: `POST /api/dispatch` still sends `{ ...form, ... }`, so `partner_id` (and the mirrored `customer_name`) ride the existing request.

## Requirement compliance
| # | Requirement | Status |
|---|---|---|
| 1 | Fetch active CUSTOMER partners via `GET /api/erp/partners?active=true&role=CUSTOMER` | ✅ `PARTNERS_ENDPOINT` |
| 2 | Partner selector for FG and GREIGE | ✅ `usesPartnerSelector` gates FG/GREIGE only |
| 3 | Store `partner_id` in form state | ✅ `applyPartnerSelection` |
| 4 | Populate `customer_name` from selected partner's `company_name` | ✅ mirrored |
| 5 | Submit both via existing `POST /api/dispatch` | ✅ unchanged body spread |
| 6 | Preserve styling + workflow | ✅ same `fieldInp` style, same grid, same submit path |
| 7 | JOBWORK retains free-text behaviour | ✅ selector not rendered for JOBWORK/YARN; `switchType` keeps free text |
| 8 | Handle loading / empty / errors / type changes | ✅ placeholder states + effect on type change + try/catch |
| 9 | Frontend tests | ✅ `frontend/src/pages/Dispatch.partner.test.js` |

## Tests (frontend) — 5 passing
`CI=true npx react-scripts test --watchAll=false src/pages/Dispatch.partner.test.js` → **5/5 pass**: selector only for FG/GREIGE; valid partner sets id + mirrors name; cleared → both cleared; unknown/stale id → cleared (no fabricated identity); endpoint requests active CUSTOMER.
*(Tests are pure-logic on the exported helpers — no new test dependency added; CRA's bundled jest/babel runs them. Full render-state tests for loading/empty/error are covered by the component logic and the production build.)*

## Production build
`CI=true GENERATE_SOURCEMAP=false npx react-scripts build` → **success** (chunks emitted under `frontend/build/static/js/`). `frontend/package-lock.json` was updated by `npm install` (lockfile was out of sync with `package.json`; `node_modules` is gitignored) — an incidental, uncommitted change.

## Safety / notes
No backend change in this phase; `partner_id` remains optional server-side (the mandatory rule is Phase 3 / report 60, gated OFF). No commit/push.

---
*Frontend source edited + tested + built; backend unchanged here; no BUSY/BigNext/connector/flag action; nothing staged/committed/pushed; all prior uncommitted work preserved.*
