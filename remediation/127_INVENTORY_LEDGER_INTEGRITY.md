# 127 — Inventory Ledger Integrity (Milestone 108, Phase 4 + 7)

**Date:** 2026-12-03 · Scratch DB + source review.

## What is the authoritative source for each balance? (Phase 4)

The MES does **not** compute live balances from `stock_ledger`. Every stock screen
reads a domain table directly; `stock_ledger` is a parallel append-only movement log
written by some flows for valuation/analytics.

| Balance | Authoritative table/column | Movement log |
|---|---|---|
| Yarn in store | `yarn_lots.current_stock_kg` (decremented in place on issue/dispatch) | `yarn_lot_movements`, `stock_ledger` |
| Greige rolls | `rolls` (status/warehouse_status) | `stock_ledger` (live approvals only) |
| In batch | `rolls.warehouse_status='IN_BATCH'` / `batches` | — |
| At subcontractor | `subcontract_challans.status='SENT'` + roll `warehouse_status='SENT_OUT'` | `stock_ledger` |
| Finished goods | `finished_goods.status='IN_STOCK'` | `stock_ledger` (dispatch/GRN) |
| Dispatched | `dispatch_challans.status` / roll `warehouse_status='DISPATCHED'` | `stock_ledger` OUT |

**Implication:** because balances come from domain tables, a flow that mutates the
domain table but skips `stock_ledger` does not corrupt the on-screen balance — but it
does make `stock_ledger`-derived reports (valuation as-at-date, partner rate history,
AI stock tools) incomplete.

## F-13 — manual production writes no ledger / no cost entries (PASS by-design + RISK)

Verified on scratch: an approved manual entry produced **0** `cost_entries` and **0**
`stock_ledger` rows for its posted rolls. By contrast the live roll-approval path
(`rolls.routes.js`) calls `postToLedger` (IN) + `addCostEntry`.

- **Not a balance corruption:** greige balance screens read `rolls` directly, so manual
  rolls are counted there that read `rolls` (dashboard KPI / valuation live position).
- **Is a ledger-completeness gap:** `stock-valuation.js`'s *as-at-a-date* mode rolls the
  live position back through `stock_ledger`; manual greige has no ledger movements, so
  historical-date valuations omit manual production's arrival. The module already warns
  that ledger coverage is partial, which partly mitigates this.
- Classification: **PASS (no wrong balance) + RISK (ledger/valuation incompleteness)**.
  Posting manual production to `stock_ledger`/costing is deferred (it is an accounting
  decision — M107 doc 122 and doc 128) and tied to the greige-convention fix (doc 126).

## Double-counting check (PASS)

No balance is computed by summing two stores for the same physical unit:
- Production tonnage: `production_records` only.
- Greige rolls: `rolls` only.
- Yarn: `yarn_lots` only.
`postToLedger` is additive-log only and is not summed into any on-hand balance screen.
The manual approve path increments `production_records` **once** and creates rolls
**once**, guarded by `rolls_posted` (docs 125 F-2, 130).

## Dispatch & subcontracting regression (F-15, PASS)

- Dispatch (GREIGE) locks the roll `FOR UPDATE`, blocks re-dispatch
  (`warehouse_status='DISPATCHED'` guard), enforces inspection, sets `DISPATCHED`, and
  posts a ledger OUT — unchanged by M107/M108.
- Subcontract issue sets `SENT_OUT` + ledger OUT; receipt transitions
  `SENT_OUT→DYED→FINISHED→GREIGE` (and creates receipt rolls) + ledger IN — unchanged.
- The manual flow touches none of these paths; it only inserts new `source='MANUAL'`
  rolls and `production_records`. A regression probe confirmed non-manual rolls are
  never modified by the manual flow.
- Consequence (not a regression): manual `IN_STOCK` rolls are not offered by the greige
  picker, so they cannot enter dispatch/subcontract (doc 126 F-12).

## Phase 7 — transaction safety & authorization

| Check | Result | Evidence |
|---|---|---|
| Only SUPERVISOR+ can approve/reject/correct | **PASS** | `requireRole('SUPERVISOR')` on those routes; OPERATOR/VIEWER → 403 (route tests) |
| Operators cannot approve their own entries | **PASS** | operators cannot approve *any* entry (stricter than required) |
| Production + roll posting share one transaction | **PASS** | single `BEGIN…COMMIT` in `approve()` |
| Failed roll creation rolls back production posting (and vice-versa) | **PASS** | injected mid-transaction DB error → status stays SUBMITTED, 0 rolls, 0 production (doc 130) |
| Concurrent requests cannot duplicate rolls/stock | **PASS** | `SELECT … FOR UPDATE` + `rolls_posted`; parallel approve → 1 ok / 1 conflict, 1 roll |
| All approvals & corrections audited | **PASS** | `manual_production_entry_audit` + `audit_logs` rows per transition |

### F-18 — Segregation of duties (NOT VERIFIED)

There is no rule preventing a user who is a SUPERVISOR from approving an entry they
themselves created. The milestone's wording ("operators cannot approve their own unless
policy permits") is satisfied for operators (they cannot approve at all), but no
maker-checker separation exists for supervisors. This is a **policy** question, not a
code defect; adding SoD could break a legitimate single-supervisor factory. Documented
as a risk for owner decision — **not** changed in this audit.
