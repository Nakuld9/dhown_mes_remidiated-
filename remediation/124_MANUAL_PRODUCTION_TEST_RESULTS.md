# 124 — Manual Production: Test Results (M107, Phase 11)

**Date:** 2026-12-03 · **Branch:** `claude/mes-busy-remediation` · All runs on an
**isolated scratch Postgres** (`/tmp/pgpreview:55432`, db `dhown_scratch`). No
production database was touched. These are actual results.

## 1. Backend unit + route suite (DB-free) — `npx jest`

```
Test Suites: 1 skipped, 38 passed, 38 of 39 total
Tests:       9 skipped, 476 passed, 485 total
```

- Baseline before M107 was **451** passing; M107 adds **+25** tests → **476**.
- The 1 skipped suite / 9 skipped tests is the opt-in DB integration suite
  (runs only under `MP_INTEGRATION=1`, see §3) — kept out of the default run so
  `npm test` stays DB-free and green everywhere.
- New DB-free suites:
  - `test/manual-production-validate.test.js` — pure validation + lifecycle
    transitions (required fields, shift D/N/C, future-date, positive weight,
    roll_count integer/≥0, per-roll positivity, count-vs-details match,
    start/end ordering, deriveTotals precedence, all transition legality).
  - `test/manual-production-routes.test.js` — route wiring, **real** `requireRole`
    gating (OPERATOR allowed to create; OPERATOR & VIEWER blocked from approve
    with 403; SUPERVISOR passes the gate), validation passthrough (invalid body
    → 400 with no DB query; valid → 201), reject-requires-reason (400), list.

## 2. Frontend production build — `CI=false npx react-scripts build`

```
Compiled successfully.
main.<hash>.js  718.74 kB (+5.61 kB)   ← extended Production page
```

No compile or ESLint errors. The extended `Production.jsx` (manual-entry form +
records/approval table + audit drawer) builds cleanly.

## 3. Isolated DB integration suite — `MP_INTEGRATION=1 … npx jest manual-production.integration`

```
Test Suites: 1 passed, 1 total
Tests:       9 passed, 9 total
```

Covered, with assertions against the scratch DB:
1. Validation rejects future date / bad shift / unknown machine.
2. Fabric mismatch blocked without override; allowed with supervisor override.
3. **create + submit + approve posts exactly once** — `production_records`
   +23.5 kg, 2 rolls `CLOSED`/`IN_STOCK`/`MANUAL` with the `…-Mnnn` id format.
4. **Re-approve is idempotent** — returns 409, production unchanged.
5. Duplicate submission blocked (409).
6. Reject requires a reason (400 without; REJECTED with).
7. **Correction** reverses postings (2 rolls CANCELLED, production −23.5),
   supersedes the original, creates the linked replacement.
8. Reporting totals come only from live (non-superseded) entries.
9. Regression probe: non-manual rolls are never touched by the manual flow.

## 4. Live HTTP smoke (real Express server on scratch DB)

Booted `server.js` against the scratch DB; migration `0003` applied at boot.
Authenticated as the scratch admin and exercised the real endpoints:

| Call | Result |
|---|---|
| `POST /api/auth/login` | token issued |
| `GET /api/production-entry/entries` | `200` `{ok:true, entries:[…]}` |
| `GET /api/production-entry/report?group_by=machine` | `200` with per-machine totals + approved/pending split |
| `POST /api/production-entry/entries` (submit) | `201` `MPE-…` SUBMITTED |
| `POST …/:id/approve` | `200` APPROVED, roll posted |
| `POST /entries` with invalid body | `400` |

## 5. Regression

Full pre-existing suite (machines, fabric assignment, telemetry, downtime,
needle changes, item masters, dispatch/subcontracting, GST, payroll, WA, sales,
fleet-status, dashboards) remained green — 451 prior tests still pass within the
476 total. The legacy `lib/production-entry.js` was refactored to delegate to the
shared `roll-materialize.js` with **identical** roll-id output and roll shape;
its behaviour is unchanged.

## Known limitations (carried as documented dependencies, not defects)

- Manual approval does **not** post to the financial ledger / BUSY (doc 122).
- The pre-existing greige-definition inconsistency is left as-is (doc 122).
- When only a total (no per-roll weights) is entered, approval creates a single
  lot roll rather than inventing per-roll sub-weights (doc 122).
