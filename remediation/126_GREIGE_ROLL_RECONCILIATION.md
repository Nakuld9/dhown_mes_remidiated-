# 126 — Greige Roll Reconciliation (Milestone 108, Phase 3 + the greige FAIL)

**Date:** 2026-12-03 · Scratch DB only.

## Roll-level reconciliation (PASS)

| Check | Result | Evidence |
|---|---|---|
| Approved roll-level entry creates the expected rolls | **PASS** | per-roll entry [12.5, 11] → 2 rolls; total-only(15) → 1 lot roll |
| Roll IDs unique | **PASS** | `rolls.roll_id` PK; manual format `…-Mnnn` with day-scoped sequence |
| Roll weights = source production quantities | **PASS** | Σ roll `actual_weight_kg` = entry `total_weight_kg` (38.5) |
| Total roll weight = approved production weight | **PASS** | = `production_records` (38.5) |
| Roll status transitions valid | **PASS** | manual: CLOSED→(CANCELLED on correction); never auto-APPROVED |
| Cancelled rolls excluded from available stock | **PASS** | correction sets `status=CANCELLED, warehouse_status=CANCELLED`; excluded by all stock filters |
| Correction leaves no orphan rolls | **PASS** | original rolls CANCELLED, not deleted; new entry materialises fresh rolls only on its own approval |
| Total-only entries don't invent per-roll weights | **PASS** | one lot roll of the exact total; `roll_count` kept on the header |

The shared `src/lib/roll-materialize.js` is the single roll-id + greige-roll
implementation (used by both the legacy shift-entry path and M107 approval), so there
is one format and one row shape. Verified byte-identical in M107 (doc 124).

## The greige stock FAIL (F-11) — four divergent definitions

Manual-production rolls are written as `status='CLOSED', warehouse_status='IN_STOCK'`.
Live-collector approved rolls are written as `status='APPROVED', warehouse_status='GREIGE'`.
Five code paths answer "greige on hand" with five different filters:

| # | Where | Filter | Sees live GREIGE? | Sees manual IN_STOCK? |
|---|-------|--------|:---:|:---:|
| A | `greige.repository` (`/api/greige`, warehouse views) | `status='APPROVED' AND warehouse ∈ (NULL,'GREIGE')` | ✅ | ❌ |
| B | `inventory-views.inventoryDashboard` | `warehouse_status='GREIGE'` (sums `weight_kg`) | ✅ | ❌ |
| C | `inventory-views.warehouseOverview` | `status='APPROVED' AND warehouse ∈ (NULL,'GREIGE')` | ✅ | ❌ |
| D | `dashboard-kpi.js` (Main Dashboard greige KPI) | `warehouse_status='IN_STOCK' AND quarantine='NONE'` (sums `actual_weight_kg`) | ❌ | ✅ |
| E | `stock-valuation.js` | `warehouse NOT IN ('DISPATCHED') AND status NOT IN ('CANCELLED')` | ✅ | ✅ (+ open & sent-out) |

### Reproduced numerically (identical dataset, scratch DB)

Two approved manual entries = 38.5 kg of greige (3 rolls):

```
A  greige.repository (APPROVED & GREIGE/NULL) ...... 0 kg   (0 rolls)
B  inventoryDashboard (warehouse=GREIGE) ........... 0 kg   (0 rolls)
C/D dashboard-kpi (IN_STOCK & quar NONE) ........... 38.50 kg (3 rolls)
E  stock-valuation (not DISPATCHED/CANCELLED) ...... 38.50 kg (3 rolls)
```

The Main Dashboard and Stock Valuation show 38.5 kg; the Warehouse/Greige/Inventory
screens show **0 kg** of the same stock. (In a live factory the live GREIGE rolls would
populate A/B/C and manual rolls D/E — still disjoint.) Encoded as a guard test in
`production-inventory-recon.integration.test.js` so the suite fails if this silently
changes.

### F-12 — manual greige is un-dispatchable / un-batchable

The greige picker (`/api/greige` → repository filter A) only lists `APPROVED/GREIGE`
rolls, so manual `CLOSED/IN_STOCK` rolls are never offered to dispatch (GREIGE type) or
to batch/subcontract. Dispatch's own guard only blocks already-`DISPATCHED` rolls, so a
manual roll passed by id would dispatch, but the UI never surfaces one. Net effect:
manually-produced greige cannot move downstream through the standard flow.

### Root cause

Two production paths adopted two different "in the greige warehouse" encodings
(`APPROVED/GREIGE` for live, `CLOSED/IN_STOCK` for manual), and each dashboard was
written against one of them. This **pre-dates M107** (the legacy `production-entry.js`
already created `IN_STOCK` rolls); M107 followed the same manual convention, so it is
not a new regression — but M107 makes manual production a first-class, high-volume path,
which makes the divergence material.

### Fix plan (NOT APPLIED — needs a migration milestone)

Because any correction changes historical reported stock and/or existing roll rows,
this is deferred per Phase 9. Recommended, in one coordinated milestone:
1. Choose one canonical "greige in stock" definition. Recommended: `status='APPROVED'
   AND warehouse_status='GREIGE'` (the warehouse/costing/dispatch convention — the one
   downstream flows already consume).
2. Make manual approval (`manual-production.js`) + legacy `production-entry.js` create
   rolls as `status='APPROVED', warehouse_status='GREIGE', approved_at=NOW()` (matching
   live), **and** add them to the greige picker. (This also brings manual rolls into
   costing — decide whether that is wanted, see doc 128.)
3. Change `dashboard-kpi.js` greige KPI from `IN_STOCK` to the canonical definition.
4. Additive data migration to re-tag existing manual `IN_STOCK` rolls to the canonical
   `APPROVED/GREIGE` — **this changes historical stock reporting**, so it requires
   explicit owner sign-off and a backup (per the project's disaster-recovery policy).
5. Re-run doc 130's reconciliation; definitions A–E must then agree for manual stock.
