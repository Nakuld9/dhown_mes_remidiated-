# 57 — Commercial Dispatch Customer Identity Implementation (plan)

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `51b0deb`.
**Planning/read-only.** No application or frontend code modified, no schema change, no migration/backfill, no BUSY/BigNext call, no connector/flag activation, no Purchase work, nothing staged/committed/pushed. All existing uncommitted work preserved.

**Labels:** `[VERIFIED]` = confirmed in actual source this session · `[PROPOSED]` = design, not implemented · `[APPROVAL]` = business decision.

## Frontend availability — RESOLVED
**Frontend source IS present in this workspace** at `frontend/src/` (repo root) — a Create-React-App project (`frontend/package.json`, `frontend/src/pages/*.jsx`, `frontend/src/components/*.jsx`). *(Earlier reports noted "no frontend source"; that was because only `backend/frontend/build/` was checked. Correction: the editable source lives at the top-level `frontend/`.)* So the full implementation can be designed against real files. No missing repository dependency. `[VERIFIED]`

## 1. Commercial Sales Dispatch creation workflow `[VERIFIED]`
- **Page:** `frontend/src/pages/Dispatch.jsx` (419 lines).
- **Form state:** `emptyForm()` (line 15) = `{ customer_name:'', customer_contact:'', vehicle_number:'', dispatch_date, notes, … }` — **no `partner_id`**. `dispatchType` state (line 31) ∈ `FG | GREIGE | YARN | JOBWORK`.
- **Customer field:** generated at line 240 — label `'Customer / Buyer *'` (or `'Processor / Job worker *'` when `JOBWORK`), bound to free-text `form.customer_name`.
- **Submit:** line 133 requires `form.customer_name`; line 136 `POST ${API}/api/dispatch` with body `{ ...form, dispatch_type: dispatchType, items: selectedItems }`.
- **Dispatch types that become a commercial Sale:** `FG` and `GREIGE` (line 19–20, "to customer" / "Direct sale"). `JOBWORK` is explicitly **not a sale** (line 22). `YARN` exists in filters but has no documented sale path here.

## 2. How customer/partner data is currently loaded `[VERIFIED]`
- In `Dispatch.jsx`: **it is not** — the customer is typed as free text (`customer_name`); no partner list is fetched.
- **Established partner-selector pattern** already used elsewhere — `frontend/src/pages/Receipts.jsx`: `fetch(\`${API}/api/erp/partners\`, { headers: auth() })` → `setPartners(d.data || …)` (line 97–99); renders `<select>` of `partner_id → company_name` (lines 428–432); on choose, sets `form.partner_id` (line 114). This is the pattern to reuse for consistency.

## 3. Correct API endpoint for active partners `[VERIFIED]`
- **`GET /api/erp/partners`** (`src/routes/erp-partners.routes.js:18`, `requireRole('OPERATOR')` — dispatch creators are SUPERVISOR, so allowed).
- Query params supported: `active=true` (filters `p.is_active=TRUE`), `role=CUSTOMER` (joins `partner_roles`), `q` (search), `page`/`limit`.
- Response: `{ data: [ { partner_id, partner_code, company_name, is_active, roles:[…], city, state, … } ], total, page, pages }`.
- **Contract for the selector:** `GET /api/erp/partners?active=true&role=CUSTOMER&limit=500` → use `data[]`, option value `partner_id`, label `company_name` (optionally `company_name (partner_code)`).

## 4. Proposed partner selector (design — NOT implemented) `[PROPOSED]`
Mirror the `Receipts.jsx` pattern, scoped to **commercial** dispatch types only.
- Add `partner_id: ''` to `emptyForm()`.
- On entering "new" / changing type to `FG` or `GREIGE`, fetch active customer partners once:
  ```js
  // PROPOSED — not applied
  const [partners, setPartners] = useState([]);
  useEffect(() => {
    if (dispatchType === 'FG' || dispatchType === 'GREIGE') {
      fetch(`${API}/api/erp/partners?active=true&role=CUSTOMER&limit=500`, { headers: auth() })
        .then(r => r.json()).then(d => setPartners(d.data || [])).catch(() => setPartners([]));
    }
  }, [dispatchType, mode]);
  ```
- Replace the free-text customer field **for commercial types** with a `<select>`; on change set **both** ids:
  ```js
  // PROPOSED — not applied
  const choosePartner = (pid) => {
    const p = partners.find(x => String(x.partner_id) === String(pid));
    setForm(f => ({ ...f, partner_id: p ? p.partner_id : '', customer_name: p ? p.company_name : '' }));
  };
  ```
- Keep `customer_name` as the required field (§6); the selected partner's `company_name` fills it so display/history stays consistent.

## 5. Submitting `partner_id` `[PROPOSED]`
Because the POST body is `{ ...form, … }` (line 136), adding `partner_id` to `form` means it is **submitted automatically**; no change to the request shape is needed beyond the form state. The backend already accepts and validates it (`dispatch.service` → `repo.findPartner`, commit `51b0deb`). `[VERIFIED backend]`

## 6. Preserving `customer_name` `[PROPOSED]`
- `customer_name` stays a **required** field (unchanged server contract) and is **set from the selected partner's `company_name`** for commercial types, so the free-text value and the linked partner agree.
- Optionally allow a manual override of the display name while keeping `partner_id` (edge cases like a ship-to alias) — `[APPROVAL]`; default is to mirror the partner name.

## 7. JOBWORK must not change `[VERIFIED requirement + PROPOSED guard]`
- `JOBWORK` is not a sale; its counterparty is a **processor**, which may not be a `CUSTOMER` partner. **Do not** attach the customer selector to `JOBWORK`: keep its existing free-text `'Processor / Job worker *'` field exactly as today (line 240 branch).
- Because the backend keeps `partner_id` optional, JOBWORK dispatches continue to post with no `partner_id` and unchanged behaviour. The selector is rendered **only** when `dispatchType ∈ {FG, GREIGE}`.
- *(If, later, processors should also be linked to a partner via a different role, that is a separate, explicitly-approved change — out of scope here.)*

## 8. Tests for missing / inactive / valid partner IDs `[PROPOSED]`
Backend (service-level) already covers these DB-free (`test/dispatch-partner-identity.test.js`, 9 passing): valid active id stored; invalid id → `badRequest`; absent → NULL; inactive is rejected because `findPartner` filters `is_active=true`. New **frontend** tests (to add with the implementation, CRA + React Testing Library):
| ID | Case | Expected |
|---|---|---|
| F1 | FG/GREIGE: select a valid active partner | `form.partner_id` set; `customer_name` = partner's `company_name`; POST body includes `partner_id` |
| F2 | FG/GREIGE: no partner selected, commercial | submit blocked once the mandatory rule is active (§sequencing); until then, submit allowed with NULL (current behaviour) |
| F3 | Inactive partner not offered | selector list (from `active=true`) excludes inactive partners; if a stale inactive id is somehow submitted, backend returns `badRequest` (covered by backend tests) |
| F4 | JOBWORK | no partner selector rendered; free-text processor field unchanged; body has no `partner_id` |
| F5 | partners fetch fails | selector degrades gracefully (empty list, no crash); existing flow still usable |
Backend regression (existing): loader 11, docbridge-sale 17, flow 6, partner-identity 9 remain green.

## Sequencing plan — making `partner_id` mandatory on commercial sales (DO NOT ACTIVATE YET) `[APPROVAL]`
1. **Phase 0 — done:** backend accepts + validates optional `partner_id` (commit `51b0deb`). No mandatory rule.
2. **Phase 1 — ship frontend selector** (§4–§7, this design, under separate approval). `partner_id` sent for FG/GREIGE; still **optional** server-side. Operators begin attaching partners; data coverage grows.
3. **Phase 2 — assess/backfill historical NULLs** (report 56 §3) under approval; never auto-match on name.
4. **Phase 3 — enable the mandatory rule** in `dispatch.service.create`: require `partner_id` when `hasPricing && dispatch_type !== 'JOBWORK'` (commercial sale). Add test T1 (report 56 §8). **Not activated now** — only after Phases 1–2 are live and operators are trained, so existing/legacy flows are not broken. The exact predicate (which types/pricing conditions) is `[APPROVAL]`.
5. **Phase 4 — (optional)** tighten reporting so any remaining NULL-partner commercial dispatch is surfaced for review.

## Verified facts vs missing dependencies vs proposed
- **Verified:** frontend source exists; `Dispatch.jsx` workflow; current free-text customer; `GET /api/erp/partners` contract; `Receipts.jsx` selector pattern; backend already accepts/validates `partner_id`.
- **Missing dependencies:** none blocking — all needed pieces (page, endpoint, pattern, backend validation) are present. (External: operator training, and the business decisions below.)
- **Proposed (not implemented):** the selector wiring (§4–§6), the JOBWORK guard (§7), the frontend tests (§8), and the phased mandatory-rule activation (sequencing) — all require approval before any code change.

## Decisions requiring business approval
1. Whether commercial dispatch types are exactly `{FG, GREIGE}` (and whether `YARN` is ever a commercial sale here).
2. Whether to allow a manual `customer_name` override while a `partner_id` is linked.
3. The mandatory-rule predicate and activation timing (Phase 3).
4. Historical NULL-partner policy (ties to report 56 §3).

---
*Planning/read-only; frontend source confirmed present but unchanged; no app/frontend/schema/data change; no migration/backfill; no BUSY/BigNext/connector/flag action; no Purchase work; nothing staged/committed/pushed; all uncommitted work preserved. New uncommitted report.*
