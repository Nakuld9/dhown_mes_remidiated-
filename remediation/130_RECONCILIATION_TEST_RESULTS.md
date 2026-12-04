# 130 — Reconciliation Test Results (Milestone 108, Phase 8)

**Date:** 2026-12-03 · **Branch:** `claude/mes-busy-remediation` · All runs on the
**isolated scratch Postgres** (`/tmp/pgpreview:55432 / dhown_scratch`). Actual results,
not estimates. No production DB was touched.

## 1. Full backend unit + route suite (DB-free) — `npx jest`

```
Test Suites: 2 skipped, 38 passed, 38 of 40 total
Tests:       18 skipped, 476 passed, 494 total
```

- 476 passing, 0 failing. The 2 skipped suites (18 tests) are the opt-in DB integration
  suites below; they are excluded from the default run so `npm test` stays DB-free.

## 2. DB integration suites (scratch DB) — `MP_INTEGRATION=1 … npx jest …integration`

```
Test Suites: 2 passed, 2 total
Tests:       18 passed, 18 total
```

### New M108 suite — `test/production-inventory-recon.integration.test.js` (9 tests)

| Test | Area | Result |
|---|---|---|
| only approved entries post; draft/submitted do not | P2 | ✅ |
| production_records == Σ approved == Σ posted-roll weight | P2/P3 | ✅ |
| total-only entry → one lot roll of the exact total | P3 | ✅ |
| concurrent approval cannot double-post (FOR UPDATE) | P2/P7 | ✅ (1 ok / 1×409 / 1 roll) |
| mid-transaction DB error rolls back the whole posting | P7 | ✅ (status SUBMITTED, 0 rolls, 0 production) |
| correction cancels original rolls & reverses production | P3 | ✅ (2 cancelled, −20 kg) |
| cancelled rolls excluded from every stock definition | P3/P4 | ✅ |
| **manual greige invisible to APPROVED/GREIGE views** | P4 | ✅ (encodes FAIL F-11: 0 kg vs 25 kg) |
| manual production writes no cost_entries / no ledger | P5 | ✅ (0 / 0) |

The F-11 test asserts the **current divergent reality** (warehouse view 0 kg,
dashboard/valuation 25 kg) so the suite fails loudly if the behaviour silently changes
before the doc 126 fix lands.

### M107 suite — `test/manual-production.integration.test.js` (9 tests)

All 9 pass (lifecycle, idempotency, duplicate guard, fabric override, reject-reason,
correction reversal, reporting, regression) — re-verified under M108.

## 3. Frontend

- **Production build** — `CI=false npx react-scripts build`: **Compiled successfully**,
  `main.9f3db8e9.js 718.74 kB` (identical to M107 — no frontend changes in M108).
- **Frontend test** — `CI=true npx react-scripts test --watchAll=false`:
  `Test Suites: 1 passed`, `Tests: 5 passed` (`Dispatch.partner.test.js`).

## 4. Reconciliation data run (scratch)

Two approved manual entries (per-roll [12.5, 11] + total-only 15) + one DRAFT(99) + one
SUBMITTED(77):

```
manual_approved_kg ............ 38.500 kg (2 entries)
production_records_kg ......... 38.5   kg (2 samples)
manual_rolls_posted_kg ........ 38.50  kg (3 rolls)
draft+submitted (not posted) .. 176.000 kg  ✅ correctly excluded
FOUR greige definitions on the same data:
  A greige.repository ...... 0 kg     ❌ (FAIL F-11)
  B inventoryDashboard ..... 0 kg     ❌ (FAIL F-11)
  C dashboard-kpi .......... 38.50 kg
  D stock-valuation ........ 38.50 kg
```

## 5. Regression

The full pre-existing suite (machines, fabric assignment, telemetry, downtime, needle,
items, dispatch/subcontracting, GST, payroll, WA, sales, fleet-status, dashboards,
M107 manual-production) remains green within the 476. No test regressed. No production
or inventory **data** was modified by M108 (audit-only; the scratch rows created are
test fixtures).

## 6. What tests do and do NOT prove

Passing tests prove production/roll posting is single, idempotent, concurrency-safe,
atomic and audited (PASS). They **also encode** the greige divergence (F-11) as a known
FAIL. Green tests therefore do **not** imply production-readiness: greige inventory
reconciliation (F-11/F-12) must be fixed under a migration milestone (doc 126) before
external ERP integration.
