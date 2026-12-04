# 136 — Milestone 109 Test Results

**Milestone:** 109 · **Date:** 2026-12-03 · **Status:** ALL PASS
**Environment:** isolated scratch PostgreSQL 18 (`/tmp/pgpreview:55432 /
dhown_scratch`). No production database was touched. No BUSY activation, no
vendor API calls.

## 1. Summary

| Suite | Result |
|-------|--------|
| Backend full unit/route suite (DB-free) | **476 passed**, 31 skipped (integration, gated), 38 of 41 suites |
| M109 greige-lifecycle integration (`greige-lifecycle.integration.test.js`) | **13 passed / 13** |
| M107 manual-production integration (updated to canonical) | **passed** |
| M108 reconciliation integration (flipped to assert the fix) | **passed** |
| M107 + M108 integration combined | **18 passed / 18** |
| Frontend production build (`CRA build`) | **compiled successfully** |
| Migration `0004-greige-stock-unification` | applied cleanly; recorded in `schema_migrations` |

Backend integration runs opt-in with `MP_INTEGRATION=1` + scratch DB env; the
default `npm test` stays DB-free (the 31 skipped tests).

## 2. The 13 required scenarios (M109 Phase 7)

| # | Scenario | Test | Result |
|---|----------|------|--------|
| 1 | Manual greige roll in warehouse/greige view | S1 | ✅ PASS |
| 2 | Manual greige in greige summary totals | S2 | ✅ PASS |
| 3 | Manual greige in on-hand inventory total (live + manual) | S3 | ✅ PASS |
| 4 | Dashboard KPI greige **== warehouse greige total** | S4 | ✅ PASS |
| 5 | Legacy live APPROVED rolls still selectable (no regression) | S5 | ✅ PASS |
| 6 | Manual roll selectable in dispatch/subcontract picker | S6 | ✅ PASS |
| 7 | Cancelled rolls excluded from picker | S7 | ✅ PASS |
| 8 | Dispatched roll not issued twice (exactly one dispatch line) | S8 | ✅ PASS |
| 9 | Roll in a batch not double-allocated (reserved) | S9 | ✅ PASS |
| 10 | Subcontract issue removes from greige; return restores it | S10 | ✅ PASS |
| 11 | Costing excludes manual; still counts live (totals identical) | S11 | ✅ PASS |
| 12 | Historical backfill safe + idempotent + pre-image kept | S12 | ✅ PASS |
| 13 | Concurrent dispatch issues the roll exactly once | S13 | ✅ PASS |

All 13 use realistic scratch data (real machine/item/operator from a RUNNING
fabric assignment, real manual-production approval flow, the real
`dispatch.repository.createDispatch` path including the QC gate, the real
`batch_rolls` UNIQUE guard, and the real `costing.repository` queries). No
figures were fabricated.

## 3. Key reconciliation figures (from the passing tests)

- **F-11:** live 10 kg + manual 15 kg → greige-available **25 kg** across
  warehouse view, summary totals, on-hand total and dashboard KPI — one number,
  every view (S3/S4).
- **Costing:** baseline one live 40 kg roll → produced basis **40 kg**; after
  adding a 25 kg manual approved roll → produced basis **still 40 kg** (S11) —
  manual excluded, live counted, total unchanged.
- **Migration:** a legacy `CLOSED`/`IN_STOCK` manual roll → `APPROVED`/`GREIGE`
  with `approved_at` set; pre-image (`CLOSED`/`IN_STOCK`) preserved in
  `rolls_greige_backfill_m109`; second run = one backup row, no change (S12).

## 4. Regression tests updated to the canonical reality

- `manual-production.integration.test.js` — now asserts rolls are created
  `APPROVED`/`GREIGE` with `approved_at` set (was `CLOSED`/`IN_STOCK`).
- `production-inventory-recon.integration.test.js`:
  - the Σ-manual-rolls query asserts `status='APPROVED'` (was `CLOSED`);
  - the M108 "DOCUMENTED DEFECT" test was **flipped** to assert the **fix** —
    `warehouseView == manual weight`, old IN_STOCK-only convention sees nothing;
  - the cancelled-exclusion test now checks the canonical greige-available
    predicate;
  - the P5 cost/ledger regression still passes (manual rolls are `APPROVED` but
    excluded from costing by the `source` guard; still write no cost/ledger rows).

## 5. How to reproduce

```bash
cd backend
export MP_INTEGRATION=1 DB_HOST=/tmp/pgpreview DB_PORT=55432 \
       DB_NAME=dhown_scratch DB_USER=postgres DB_PASSWORD= PORT=4999
npx jest test/greige-lifecycle.integration.test.js \
         test/manual-production.integration.test.js \
         test/production-inventory-recon.integration.test.js --runInBand
# full DB-free suite:
npx jest --runInBand
# frontend:
cd ../frontend && CI=false npm run build
```

## 6. Remaining defects / not verified

- No production-DB verification (by constraint — no production access). The
  backfill migration is proven safe only on scratch; §135 §6 states the rollout
  precaution.
- Subcontract issue/return (S10) exercises the real `SENT_OUT`→`GREIGE` state
  transitions directly rather than through the full HTTP route handler (which
  needs auth/req/res); the state-machine effect on greige availability is what
  M109 is about and is verified. The route wrappers themselves are unchanged by
  M109.
- No new defects found. F-11 and F-12 are both resolved.
