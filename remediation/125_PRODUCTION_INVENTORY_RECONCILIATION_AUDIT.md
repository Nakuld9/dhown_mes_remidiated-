# 125 — Production ↔ Inventory Reconciliation Audit (Milestone 108)

**Date:** 2026-12-03 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `4b95b37` (unchanged)
**Nature:** audit & verification. All checks run against source code, schema, and an
**isolated scratch Postgres** (`/tmp/pgpreview:55432 / dhown_scratch`). No production DB,
no BUSY, no vendor APIs, no fabricated data. **No code fixes were applied** (see §6).

> **Headline verdict:** Manual **production** (entry → approval → production_records)
> is internally consistent and safe. **Greige inventory is NOT yet trustworthy across
> screens** — "greige stock on hand" has four divergent definitions and manually-
> produced greige is invisible to the warehouse/greige views and un-dispatchable.
> This must be resolved before external ERP integration. See doc 126/127.

## Findings index (every finding classified)

| ID | Area | Classification | Summary |
|----|------|----------------|---------|
| F-1 | Production posting | **PASS** | Only APPROVED entries post; draft/submitted/rejected never post. |
| F-2 | Double-post / idempotency | **PASS** | `rolls_posted` guard + `SELECT … FOR UPDATE`; re-approve → 409. |
| F-3 | Concurrency | **PASS** | Two parallel approvals → exactly one posts, one 409 (row lock). |
| F-4 | Transaction atomicity | **PASS** | A mid-transaction DB error rolls back rolls + production_records + status together. |
| F-5 | Corrections | **PASS** | Original preserved (SUPERSEDED), postings reversed exactly, new linked entry, audited. |
| F-6 | Audit trail | **PASS** | Every create/submit/approve/reject/correct recorded with actor+role+reason. |
| F-7 | production_records reconciliation | **PASS** | Σ approved entries = production_records = Σ posted-roll weight (38.5 kg verified). |
| F-8 | Roll uniqueness & weights | **PASS** | Unique ids; per-roll weights reconcile; total reconciles. |
| F-9 | Total-only entries | **PASS** | Create ONE lot roll of the exact total; no invented per-roll weights. |
| F-10 | Cancelled rolls | **PASS** | Excluded from every stock definition after correction. |
| **F-11** | **Greige stock definition** | **FAIL** | **Four divergent "greige on hand" definitions; manual greige invisible to warehouse/greige views (doc 126).** |
| **F-12** | **Greige dispatchability** | **FAIL** | **Manual (`CLOSED`/`IN_STOCK`) rolls are not offered by the greige picker → cannot be dispatched or batched (doc 126).** |
| F-13 | Stock ledger authority | **PASS (by-design) + RISK** | `stock_ledger` is a movement log, NOT the balance source; manual production writes none (doc 127). |
| F-14 | Costing | **PASS** | Manual rolls cleanly excluded from costing (status filter); no mis-cost, no double count (doc 128). |
| F-15 | Dispatch/subcontract regression | **PASS** | Unaffected by the manual flow; stock transitions intact (doc 127). |
| F-16 | Production-report reconciliation | **PASS** | daily/shift/dashboard production KPIs reconcile with approved manual (doc 129). |
| F-17 | Inventory-report reconciliation | **FAIL** | greige/warehouse inventory totals diverge (consequence of F-11; doc 129). |
| F-18 | Segregation of duties | **NOT VERIFIED** | No rule stops a supervisor approving an entry they themselves created (doc 127 §SoD). |

## Phase 2 — Production entry reconciliation (PASS)

Verified in code and reproduced on scratch (doc 130 for the run):
- Draft/submitted entries do **not** affect `production_records` or inventory; only
  APPROVED posts. A DRAFT(50) + SUBMITTED(60) left `production_records`=0 until the
  submitted one was approved (→ 60).
- `approve()` is only legal from SUBMITTED and guarded by `rolls_posted` + a
  `SELECT … FOR UPDATE` row lock, so a repeat or concurrent approval returns 409 and
  posts nothing twice (F-2, F-3).
- Duplicate create guard (same machine/date/shift/operator/weight, still-live) → 409.
- Corrections preserve the original and reverse its postings exactly (F-5).
- Rejected entries never post; reject requires a reason.
- `manual_production_entries(APPROVED)` Σweight == `production_records` Σ == Σ posted
  manual-roll weight (F-7): **38.500 == 38.5 == 38.500 kg** on the test dataset.

## Source of truth per balance (Phase 4 summary; detail in doc 127)

| Balance | Authoritative source | Notes |
|---|---|---|
| Yarn in store | `yarn_lots.current_stock_kg` | mutated in-place by issues/dispatch; `yarn_lot_movements` is the log |
| Greige rolls | `rolls` table | **four different filters used across screens (F-11)** |
| Finished goods | `finished_goods.status` | |
| At subcontractor | `subcontract_challans` + roll `warehouse_status` | |
| Dispatched | `dispatch_challans` / roll `warehouse_status='DISPATCHED'` | |
| `stock_ledger` | **movement log, not a balance** | feeds valuation/AI; incomplete for manual production (F-13) |

## §6 — Why no code fix was applied

The only balance-level defect (F-11/F-12) cannot be corrected without changing how
historical greige stock is reported and/or rewriting the `warehouse_status` of
existing rolls. Milestone 108 Phase 9 is explicit: *"If a fix could change historical
stock or production records, stop and report the issue instead of applying it
automatically."* The recommended remediation is therefore specified (doc 126 §Fix
plan) for a dedicated, migration-backed milestone, and **not** applied here. All other
findings are PASS or documented scope limits, so there is nothing else safe to change.

## Do not infer production-readiness

Automated tests pass, but F-11/F-12 mean greige inventory figures disagree between the
Main Dashboard, the Warehouse/Inventory views and the Stock Valuation report, and
manual greige cannot currently move downstream. **Production/rolls data is trustworthy;
greige inventory is not, until F-11/F-12 are remediated.**
