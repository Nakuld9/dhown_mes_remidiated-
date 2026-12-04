# 128 — Production Costing Reconciliation (Milestone 108, Phase 5)

**Date:** 2026-12-03 · Source review + scratch DB.

## How costing consumes production

`src/repositories/costing.repository.js` drives knitting-variance, BOM-variance, roll/
batch cost and the summary. Two inputs:
- **Fabric produced (kg):** `SUM(rolls.actual_weight_kg)` where **`status='APPROVED'`**,
  keyed on `approved_at`.
- **Cost amounts (₹):** `cost_entries` (`reference_type IN ('ROLL','BATCH','CHALLAN')`),
  written by the live roll-approval path and the subcontract/GRN flows.

Yarn rate comes from `cost_rates`; loss = yarn issued − fabric produced.

## Findings

| Check | Result | Notes |
|---|---|---|
| Production qty/weights feed the intended costing logic | **PASS** | live approved rolls (APPROVED + `approved_at` + `cost_entries`) feed knitting/BOM variance |
| Roll weights consistent with costing inputs | **PASS** | costing reads `actual_weight_kg`, the same column rolls store |
| Reversals don't leave incorrect costs | **PASS** | manual corrections cancel rolls + reverse `production_records`; they created no `cost_entries`, so nothing to mis-reverse |
| Yarn & fabric costing intact | **PASS** | live approval still posts `cost_entries` + ledger; untouched by M107/M108 |
| Dispatch & subcontract costing unaffected | **PASS** | separate `reference_type` BATCH/CHALLAN paths, untouched |
| No new costing rules / no new accounting entries | **PASS** | M108 adds none; BUSY out of scope |

## Manual production is cleanly OUT of costing scope (PASS, documented)

All costing roll queries filter `status='APPROVED'` and use `approved_at`. Manual rolls
are `status='CLOSED'` with `approved_at = NULL`, so they are **entirely excluded** from
knitting-variance, BOM-variance and the loss calculation, and they carry **no**
`cost_entries`. This is *internally consistent*: manual production contributes neither
kilograms nor cost to any costing figure, so there is **no divide-by mismatch, no
understated cost-per-kg, and no double count**. Verified on scratch: an approved manual
entry produced 0 `cost_entries`.

The trade-off is coverage, not correctness: manual production does not appear in
knitting-loss / BOM-variance analysis because it has no linked yarn issue and no cost
entries. That is expected for a manual business transaction without a yarn-consumption
record, and matches M107 doc 122 ("ledger/costing untouched this milestone").

## Dependency (for the doc 126 fix)

If the greige-convention fix (doc 126) re-tags manual rolls to
`status='APPROVED'`, they would **automatically enter the costing queries** (kg counted)
while still having **no `cost_entries`** — which *would* then distort cost-per-kg and
loss figures. Therefore that fix must, in the same milestone, either (a) post
appropriate `cost_entries` for manual production, or (b) exclude `source='MANUAL'` rolls
from the costing queries. This dependency is recorded so the greige fix is not shipped
without addressing costing. **No change applied now.**
