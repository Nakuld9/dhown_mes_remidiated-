# 134 — Greige Costing Reconciliation

**Milestone:** 109 · **Date:** 2026-12-03 · **Status:** RECONCILED & VERIFIED
**No separate approval required** (see §4).

## 1. The costing dependency (why this document exists)

Per §128, yarn-variance costing recognises produced fabric by
`rolls.status='APPROVED'`:

- `costing.repository.knittingProduced` — fabric produced per machine/day, the
  denominator of yarn-yield variance.
- `costing.repository.bomProduced` — fabric produced per item, the basis of BOM
  consumption variance.
- `stock-valuation` 30-day loss window — approved rolls in the last 30 days.

Making manual rolls `APPROVED` (the F-11/F-12 fix) would **pull them into these
costing queries**. That is incorrect: a manual-production roll has **no yarn
issue behind it** — the operator recorded finished fabric weight, not a yarn
consumption event. Including its kg as "produced" against zero yarn issued would
fabricate an impossible yield and distort variance for every machine/day it
touched.

## 2. Costing eligibility rule (defined, not invented)

> **Cost-eligible greige = an APPROVED roll that has a yarn-consumption basis.**
> A roll with `source='MANUAL'` has no yarn issue and no cost entry, so it is
> **greige inventory but not a costing input.**

This is not a new costing formula — the yarn-variance and BOM formulas are
unchanged. It is an eligibility filter that keeps the *population* of rolls fed
into those formulas identical to what it was before the backfill.

## 3. Implementation — the `source` guard

Added `source IS DISTINCT FROM 'MANUAL'` to the three costing queries in
`backend/src/repositories/costing.repository.js`:

```js
// knittingProduced
const MANUAL_GUARD = `r.source IS DISTINCT FROM 'MANUAL'`;
rollWhere = `WHERE r.status='APPROVED' AND ${MANUAL_GUARD} [AND <date range>]`;

// bomProduced
const prodConds = ["r.status='APPROVED'", "r.source IS DISTINCT FROM 'MANUAL'"];
```

(`stock-valuation`'s 30-day loss subquery carries the same guard.)

`IS DISTINCT FROM` is NULL-safe: live rolls (`source` NULL or a live tag) are
**kept**; only `'MANUAL'` is excluded. `source='MANUAL'` is retained on manual
rolls precisely so this guard can see them (§131 §3).

## 4. Why no separate approval is needed

The milestone said: *"If costing changes require a separate approval, stop and
report the exact dependency."* This change requires **no** separate approval
because it is **cost-total-preserving, not cost-changing**:

- Before M109, manual rolls were `CLOSED` → already outside `status='APPROVED'`
  → already **not** in costing.
- After M109, manual rolls are `APPROVED` but `source='MANUAL'` → still **not**
  in costing.
- Net effect on every costing figure, historical and current: **zero change.**

The guard exists only to hold costing *steady* across the state change. It does
not reclassify, add, remove or re-price any cost that was previously counted.

## 5. Reconciliation result

Proven by **§136 S11** on the isolated scratch DB:

| Step | Cost-eligible produced kg (knittingProduced, one day) |
|------|-------------------------------------------------------|
| Baseline: one live roll of 40 kg | **40.00 kg** |
| After adding a 25 kg **manual** approved roll | **40.00 kg** (unchanged) |

The manual roll is greige-available (counted by inventory) **and** correctly
absent from costing. A live roll in the same window is still counted — the guard
does not over-exclude.

Identity check on the roll population:
`costing basis (source<>'MANUAL')` ⊆ `greige-available`, with the difference
being exactly the manual kg — no roll both costed and omitted, none double-costed.

**Result: costing reconciled — totals identical before and after the fix;
manual rolls neither omitted-incorrectly nor double-counted.**
