# 135 — Greige Historical Data Migration & Recovery

**Milestone:** 109 · **Date:** 2026-12-03 · **Status:** IMPLEMENTED & VERIFIED
**Migration:** `backend/migrations/0004-greige-stock-unification.js`
**Classification:** additive · controlled backfill · reversible · idempotent ·
**non-destructive**

## 1. What needs migrating

Manual rolls created *before* M109 exist in the live database in the legacy
`CLOSED`/`IN_STOCK` state. The roll-materializer fix only changes *new* rolls.
To make history reconcile under the canonical lifecycle (§131), the pre-existing
legacy manual rolls must be advanced to `APPROVED`/`GREIGE` too — but only the
ones that are genuinely available greige, and without rewriting anything else.

## 2. Affected-roll selection (eligibility)

A roll is backfilled **only** if **all** hold:

```sql
source = 'MANUAL'
AND status = 'CLOSED'
AND warehouse_status = 'IN_STOCK'
AND COALESCE(quarantine_status,'NONE') = 'NONE'
AND NOT EXISTS (SELECT 1 FROM dispatch_items di WHERE di.roll_id = r.roll_id)
AND NOT EXISTS (SELECT 1 FROM batch_rolls   br WHERE br.roll_id = r.roll_id)
```

- Only the exact legacy manual state is touched — not live rolls, not already-
  cancelled rolls, not already-approved rolls.
- The two `NOT EXISTS` clauses are defensive: a roll already referenced by a
  dispatch or a batch is **left alone** (we never rewrite a roll that has a
  downstream reference). In practice an `IN_STOCK` roll has no such reference,
  but the guard makes the migration safe even if one somehow exists.

## 3. What the migration does (and does not do)

Does:
1. `CREATE TABLE IF NOT EXISTS rolls_greige_backfill_m109` — a **pre-image
   backup** (roll_id, old_status, old_warehouse_status, old_approved_at,
   backfilled_at).
2. Insert the pre-image of every eligible roll (`ON CONFLICT (roll_id) DO
   NOTHING`).
3. `UPDATE` eligible rolls to `status='APPROVED', warehouse_status='GREIGE',
   approved_at = COALESCE(approved_at, closed_at, created_at, NOW())`.
4. Write one `audit_logs` row (`action='GREIGE_BACKFILL'`) with the count.

Does **not**:
- Create or delete any roll (zero risk of duplicate stock).
- Change any weight, fabric, machine, operator or any date earlier than the
  roll's own production timestamp.
- Write any `cost_entries` or `stock_ledger` row (costing/valuation history
  untouched — §134).
- Touch live rolls, cancelled rolls, or referenced rolls.

## 4. Idempotency

After the first run no roll matches `status='CLOSED' AND
warehouse_status='IN_STOCK' AND source='MANUAL'` any longer, so a second run
updates **zero** rows and inserts **zero** new backup rows. The migration runner
also records `0004` in `schema_migrations`, so it is applied once per database at
boot; the direct-call idempotency is an additional safety net. **Verified —
§136 S12** (second run leaves exactly one backup row, roll still `APPROVED`).

## 5. Backup & recovery plan

The pre-image table **is** the backup. To reverse the backfill for any reason
(before or without restoring a full DB snapshot):

```sql
-- Restore every backfilled roll to its exact prior state.
UPDATE rolls r
   SET status           = b.old_status,
       warehouse_status = b.old_warehouse_status,
       approved_at      = b.old_approved_at,
       updated_at       = NOW()
  FROM rolls_greige_backfill_m109 b
 WHERE r.roll_id = b.roll_id;
```

This is exact (per-roll old values), not a blanket guess. A roll that was
dispatched or batched *after* the backfill should be excluded from the restore
(join-filter on current `warehouse_status`), which is why recovery is a
**reviewed, controlled restore**, not an automated `down()`. Consistent with the
project's stated rollback policy (`src/db/migrate.js` header: destructive change
is rolled back by restoring a backup, which is tested — `docs/DISASTER_RECOVERY.md`),
`0004.down()` is intentionally a no-op.

The project's hourly SQL backups (`backups/dhown_mes_hourly_*.sql`) remain the
outer safety net; the pre-image table is the surgical one.

## 6. Production rollout note

The migration runs automatically at the next server boot (`migrate.run()` in
`src/db/migrate.js`) — **it has not been run against any production database by
this milestone** (no production DB access; verified only on the isolated scratch
PG, §136). Before production rollout: take the hourly backup as usual; the
migration is additive and safe to apply on boot.
