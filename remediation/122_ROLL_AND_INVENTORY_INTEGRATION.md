# 122 — Roll & Inventory Integration (M107, Phases 4 & 8)

**Date:** 2026-12-03 · **Branch:** `claude/mes-busy-remediation`

## Posting happens once, on APPROVE only

`approve()` runs a single transaction that:

1. **Materialises greige rolls** via the shared `src/lib/roll-materialize.js`
   (the single implementation of the manual roll-id format + greige-roll shape,
   also used by the legacy shift-entry path). Rolls are inserted as
   `status='CLOSED'`, `warehouse_status='IN_STOCK'`, `quarantine_status='NONE'`,
   `source='MANUAL'`, `fabric_item_id` = the entry's item, with roll ids
   `${prefix}-${machine_id}[-${fabricCode}]-${YYYYMMDD}-${shift}-M${seq}` (the
   `M` marker + day-scoped sequence guarantees no collision with live ids).
   - If the operator captured **per-roll weights** (`roll_details`), one roll is
     created per weight.
   - If only a total was entered, **one lot roll** of the full `total_weight_kg`
     is created. Per-roll sub-weights are **never invented** (data-integrity
     rule). The business roll count stays on the header.
2. **Increments `production_records` once** by `total_weight_kg`, using the
   *canonical* statement already used by live roll approval:
   `INSERT … ON CONFLICT (machine_id, record_date, shift) DO UPDATE SET
   production_kg = production_kg + $, sample_count = sample_count + 1`.
   `production_posted_kg` stores the exact amount for precise reversal.
3. Sets `rolls_posted=TRUE`, `posted_at`, `posted_roll_ids`.

**Idempotency / no double post.** Approval is only legal from `SUBMITTED`, and if
`rolls_posted` is already true the call returns `409` and posts nothing. A second
approve therefore cannot create duplicate rolls or double-count production
(verified: production stayed 23.5 kg on re-approve).

**No double counting across stores.** `production_records` feeds
`/api/production/daily` + `/shift` + the dashboard shift/daily KPIs; `rolls`
feeds the roll table + the greige-stock KPI. No single metric sums both — the
exact relationship live roll approval already maintains.

## Reversal (correcting an approved entry)

`correct()` reverses the original's postings before creating the replacement:
- posted rolls → `status='CANCELLED'`, `warehouse_status='CANCELLED'`;
- `production_records.production_kg` decremented by `production_posted_kg`
  (floored at 0 via `GREATEST`), `sample_count` likewise;
- original → `SUPERSEDED`, `rolls_posted=FALSE`.
All audited (doc 121). Verified: after correction, 2 rolls CANCELLED and
production returned to its prior value.

## What this milestone deliberately does NOT touch (documented dependencies)

- **Ledger / costing / BUSY.** The legacy manual path posts greige rolls
  `IN_STOCK` **without** a financial-ledger entry (only live roll approval calls
  `postToLedger`/`addCostEntry`). M107 keeps that behaviour — it does not post to
  the ledger, create vouchers, or activate BUSY. If manual greige should post to
  the financial ledger, that is a follow-up requiring accounting sign-off.
- **Greige-definition inconsistency.** Two greige definitions coexist in the
  codebase (dashboard KPI: `warehouse_status='IN_STOCK'`; `greige.repository`:
  `status='APPROVED' AND warehouse_status IN (NULL,'GREIGE')`). Manual rolls land
  `IN_STOCK` (so they appear in the dashboard greige KPI, exactly like the legacy
  manual path). Reconciling the two definitions is pre-existing and out of scope.
- **Finished-goods movement.** Manual approval never auto-moves rolls to finished
  goods; the existing dispatch/QC workflow remains the only path for that.
