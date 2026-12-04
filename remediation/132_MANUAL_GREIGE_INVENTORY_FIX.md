# 132 — Manual Greige Inventory Fix (F-11)

**Milestone:** 109 · **Date:** 2026-12-03 · **Status:** FIXED & VERIFIED

## 1. Root cause of F-11

Manual-production greige rolls were written as `status='CLOSED',
warehouse_status='IN_STOCK'`, while the greige warehouse, inventory dashboard
and dispatch picker all recognise greige-available stock as `status='APPROVED'
AND warehouse_status IN (NULL,'GREIGE')`. Four consumers each applied a
different predicate, so the **same physical roll** was counted by some views and
invisible to others:

| View | Predicate before M109 | Saw manual greige? |
|------|-----------------------|--------------------|
| A. `greige.repository` / `warehouseOverview` | `APPROVED` & `GREIGE`/NULL | ❌ no |
| B. `inventory-views.inventoryDashboard` | `warehouse_status='GREIGE'` | ❌ no |
| C. `dashboard-kpi` greige KPI | `warehouse_status='IN_STOCK'` | ✅ yes |
| D. `stock-valuation.livePosition` | NOT DISPATCHED & NOT CANCELLED | ✅ yes (superset) |

§130 proved numerically on scratch: one 38.5 kg manual entry → views A/B = 0 kg,
views C/D = 38.5 kg. That is the F-11 defect.

## 2. The fix — one state, one predicate

The authoritative source of greige stock is the **`rolls` table**. There is no
separate greige balance table; `stock_ledger` is a movement log, not a balance
source (confirmed in §127). So the fix unifies the roll *state* rather than
reconciling divergent tables:

`available = produced-approved − reserved − issued − dispatched − cancelled`,
all read from `rolls` under the single canonical predicate (§131 §2).

### Code changes

| File | Change |
|------|--------|
| `backend/src/lib/roll-materialize.js` | Manual rolls now INSERT as `status='APPROVED', warehouse_status='GREIGE', approved_at=<stamp>` (was `CLOSED`/`IN_STOCK`). One shared builder, used by both the legacy shift-entry path and M107 manual approval. |
| `backend/src/lib/dashboard-kpi.js` | Greige KPI switched from `warehouse_status='IN_STOCK'` to the canonical `APPROVED` & `GREIGE`/NULL & quarantine NONE. |
| `backend/src/ai/tools/inventory.tools.js` | `get_stock_summary` greige count switched to the same canonical predicate. |

Views A, B and D already used the canonical predicate (A/B) or a compatible
superset (D), so **after the roll state is unified they include manual greige
automatically — no change needed** to `greige.repository`, `inventory-views`,
`wa-production` or `stock-valuation`. This is why the fix is small: the roll
state was the single thing out of alignment.

### Double-counting prevention

- There is exactly **one** stock row per greige roll (the `rolls` row). Manual
  production does **not** also write a `stock_ledger` or `cost_entries` row
  (verified — §136 S11, and §130 P5), so a manual roll cannot be counted twice
  across `rolls` + ledger.
- `production_records` is incremented **once** per approved manual entry
  (`ON CONFLICT (machine_id,record_date,shift)` idempotency, M107), and a
  re-approval is blocked by the `rolls_posted` guard — so production totals and
  roll weight stay in lock-step (verified — §136 and §130 P2/P3).

## 3. Verification

The reconciliation is proven by the M109 integration suite (§136):

- **S1** manual greige appears in the greige warehouse view.
- **S2** manual greige is in greige summary totals (kg + roll count).
- **S3** on-hand greige total = live + manual (10 + 15 = 25 kg).
- **S4** dashboard KPI greige **== greige warehouse total** (the divergence is gone).

The M108 test that previously asserted the defect
(`production-inventory-recon.integration.test.js`) was flipped to assert the
fix: `warehouseView` now equals the manual weight and the old IN_STOCK-only
convention sees nothing.

**Result: F-11 — FIXED.**
