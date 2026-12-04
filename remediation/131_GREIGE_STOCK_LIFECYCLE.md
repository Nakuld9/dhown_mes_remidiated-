# 131 — Canonical Greige Stock Lifecycle

**Milestone:** 109 · **Date:** 2026-12-03 · **Status:** IMPLEMENTED & VERIFIED

This document defines the ONE greige inventory lifecycle that the whole MES now
follows. It is the source of truth that resolves the F-11 / F-12 divergence
documented in `125_PRODUCTION_INVENTORY_RECONCILIATION_AUDIT.md`.

## 1. The problem it replaces

Before M109 there were two different physical states for a greige roll that was
"on hand and available":

| Origin | status | warehouse_status |
|--------|--------|------------------|
| Live collector (approved) | `APPROVED` | `GREIGE` (or NULL) |
| Manual production (M107) + legacy manual | `CLOSED` | `IN_STOCK` |

Downstream code did not agree on which of these counted as greige. Four views
gave four different answers for the same physical stock (see §125). The fix is
to make there be **one** on-hand state, and route every origin into it.

## 2. Canonical states

A greige roll (a knitted fabric roll before dyeing/finishing) moves through:

| Lifecycle state | `status` | `warehouse_status` | Meaning |
|-----------------|----------|--------------------|---------|
| **Produced / pending approval** | `CLOSED` | `IN_STOCK` *(legacy live only)* | Knitted, not yet approved into greige stock. Live-collector rolls may sit here awaiting QC approval. |
| **Greige available** ✅ | `APPROVED` | `GREIGE` or `NULL` | In the greige warehouse, available to allocate, dispatch or subcontract. **This is the one "on hand / available" state.** |
| **Reserved (in batch)** | `APPROVED` | `IN_BATCH` | Allocated to a dyeing/finishing batch; no longer offered as available. |
| **Issued (subcontract out)** | `APPROVED` | `SENT_OUT` | Physically sent to a vendor for dyeing/finishing. |
| **At vendor (dyed/finished)** | `APPROVED` | `DYED` / `FINISHED` | Returned stage markers during the subcontract cycle. |
| **Dispatched** | `APPROVED` | `DISPATCHED` | Shipped to a customer (greige sale). Terminal for stock purposes. |
| **Cancelled** | `CANCELLED` | `CANCELLED` | Voided (e.g. by a manual-production correction). Excluded everywhere. |

### The single definition of "greige available"

```sql
status = 'APPROVED' AND (warehouse_status IS NULL OR warehouse_status = 'GREIGE')
  AND COALESCE(quarantine_status,'NONE') = 'NONE'
```

Every greige view, the dispatch/subcontract picker, the dashboard KPI and the
inventory AI tool now use this exact predicate.

## 3. Where each origin enters the lifecycle

- **Live collector production** — unchanged. A collector roll is `CLOSED`/
  `IN_STOCK` until QC approval flips it to `APPROVED`/`GREIGE`. Legacy approved
  live rolls are already in the canonical state and are **preserved as-is**.
- **Manual production (M107)** — `lib/manual-production.approve()` →
  `lib/roll-materialize.js` now creates the roll **directly** in the canonical
  `APPROVED`/`GREIGE` state (previously `CLOSED`/`IN_STOCK`). A manual entry is
  already supervisor-approved at the point rolls are posted, so the roll is
  greige-available immediately — the correct business lifecycle, not a silent
  state rename.
- **Legacy manual rolls** (created `CLOSED`/`IN_STOCK` before M109) — brought
  into the canonical state by the additive backfill migration
  `0004-greige-stock-unification.js` (see §135).

`source='MANUAL'` is **retained** on manual rolls. It carries no stock meaning —
a manual roll is as real as a live one — but it lets yarn-variance costing
exclude rolls that have no yarn-issue basis (see §134).

## 4. Valuation & historical treatment

- **Current valuation** reads the live roll table through the canonical
  definition, so manual and live greige now value identically and consistently.
- **Historical valuation** is unaffected: the backfill only advances a roll's
  *state*; it changes no weight, no date earlier than the roll's own
  closed_at/created_at, and writes no cost or ledger rows. Date-based greige
  reports that key on `approved_at` now see manual rolls at their original
  production date (`approved_at = COALESCE(approved_at, closed_at, created_at)`).

## 5. Invariants (asserted by the M109 test suite, §136)

1. Produced-approved greige = live-approved + manual-approved, under one predicate.
2. Reserved, issued, dispatched and cancelled rolls are **excluded** from available.
3. Legacy approved live rolls remain selectable (no regression).
4. A roll is in at most one batch (`batch_rolls.roll_id` UNIQUE) — no double reservation.
5. A roll is dispatched at most once (FOR UPDATE + `warehouse_status='DISPATCHED'` guard) — no double issue.
6. Manual rolls never enter yarn-variance costing (`source <> 'MANUAL'` guard).
