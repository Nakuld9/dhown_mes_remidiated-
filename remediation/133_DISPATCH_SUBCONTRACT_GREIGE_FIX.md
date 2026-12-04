# 133 — Dispatch & Subcontract Greige Fix (F-12)

**Milestone:** 109 · **Date:** 2026-12-03 · **Status:** FIXED & VERIFIED

## 1. Root cause of F-12

The greige dispatch/subcontract picker is `GET /api/greige` →
`greige.repository.list()`, which filters `status='APPROVED' AND
(warehouse_status IS NULL OR warehouse_status='GREIGE')`. Manual rolls sat in
`CLOSED`/`IN_STOCK`, so they never appeared in the picker and could be neither
dispatched to a customer nor allocated to a dyeing/finishing batch for
subcontracting. Real, physically-present stock was un-shippable.

## 2. The fix

F-12 is a **direct consequence** of F-11: once manual rolls are created (and
backfilled) into the canonical `APPROVED`/`GREIGE` state (§131, §132), they
appear in `greige.repository.list()` automatically. **No change to the picker,
the dispatch repository or the subcontract routes was required** — the roll
state was the only thing keeping them out. This is the safest possible fix: the
selection, locking and guard logic that already protects live rolls now protects
manual rolls identically.

## 3. Selection eligibility (what is / isn't offered)

Offered in the picker (`greige.repository.list`):

- ✅ Live approved greige (`APPROVED`/`GREIGE`/NULL) — **preserved, unchanged**.
- ✅ Manual approved greige (now `APPROVED`/`GREIGE`).

Excluded (correctly):

- ❌ `CANCELLED` rolls (e.g. voided by a manual correction).
- ❌ `IN_BATCH` (reserved to a batch), `SENT_OUT`/`DYED`/`FINISHED` (at vendor),
  `DISPATCHED` (already shipped) — none match the `GREIGE`/NULL predicate.
- ❌ Quarantined rolls.

## 4. Issue / reservation / return integrity (existing guards, now covering manual rolls)

| Operation | Mechanism | Guarantee |
|-----------|-----------|-----------|
| **Dispatch** (`dispatch.repository.createDispatch`, GREIGE) | `SELECT … FOR UPDATE OF r` + `if warehouse_status='DISPATCHED' → rollback/badRequest`, then set `DISPATCHED` | A roll is issued **at most once**; a second attempt is refused. QC gate blocks a failed-inspection roll unless an audited override reason is given. |
| **Reserve to batch** (`batches.routes`) | `INSERT INTO batch_rolls … ON CONFLICT (roll_id) DO NOTHING` (UNIQUE on `roll_id`), then set `IN_BATCH` | A roll belongs to **at most one** batch — no double allocation. Reserved roll leaves the available picker. |
| **Subcontract issue** (`subcontract.routes`) | batch's rolls → `warehouse_status='SENT_OUT'` | Issued rolls leave greige availability. |
| **Subcontract return** | rolls → `warehouse_status='GREIGE'` | Roll re-enters availability with weight/identity intact. |
| **Dispatch delete** (`removeDispatch`) | roll → `warehouse_status='GREIGE'` | Reverses a mistaken dispatch; roll becomes available again. |

Roll **identity and weight are preserved** across every transition — no roll is
cloned or re-created; only `warehouse_status` advances.

## 5. Verification (§136)

- **S5** legacy live approved rolls remain selectable (no regression).
- **S6** manual greige roll is selectable in the picker.
- **S7** cancelled roll excluded from the picker.
- **S8** a dispatched roll cannot be dispatched again (exactly one dispatch line).
- **S9** a roll already in a batch cannot be double-allocated (stays in batch #1).
- **S10** subcontract issue removes the roll from greige; return restores it, weight preserved.
- **S13** concurrent dispatch of the same roll issues it **exactly once** (FOR UPDATE).

**Result: F-12 — FIXED.** Manual greige is now dispatchable and
subcontractable through the same guarded paths as live greige.
