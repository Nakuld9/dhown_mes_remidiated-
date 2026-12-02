# 110 — Machine Monitoring Test Results

**Date:** 2026-12-02 · **HEAD:** `93a56c2`. Honest status: **no machine-module code was implemented this turn** (audit + design only, to protect the working modules), so the Part-10 cases are a **test plan**, not executed results, except the existing regression.

## Executed this turn `[VERIFIED]`
- **Backend regression:** `npx jest` → **30 suites / 347 tests pass** (unchanged — only report files were added; no code modified). Confirms the protected machine/downtime/operator/roll/RFID/live-data code is untouched and the suite is green.
- **Not executed:** frontend regression + production build were not re-run this turn (no frontend code changed since the last green run: 5 tests + build OK, reports 71/72). Reported as **not re-executed**, not claimed.

## Coverage gap `[VERIFIED]`
There are **no dedicated automated tests** for machines, downtime, needle changes, rolls, RFID or live-data ingestion (searched `test/` + `tests/`). These modules are currently exercised only manually / via the running app. Adding tests is part of each gap's build.

## Part-10 matrix — status (PLAN until the gaps are built)
| # | Case | Status |
|---|---|---|
| 1 | Add a machine | **PLAN** — needs `POST /api/machines` (report 105) |
| 2 | Edit machine details | existing `PUT :id` — **EXISTS**, untested |
| 3 | Prevent duplicate registration | **PLAN** — duplicate check (report 105) |
| 4 | Assign fabric from Item Masters | **PLAN** — `machine_fabric_assignments` (report 109) |
| 5 | Change running fabric | **PLAN** |
| 6 | Complete production assignment | **PLAN** |
| 7 | Record manual downtime | existing `POST /api/downtime` — **EXISTS**, untested |
| 8 | Import mock vendor downtime | **PLAN/VENDOR-DEPENDENT** (report 106) |
| 9 | Prevent duplicate downtime | **PLAN** — dedup index (report 107) |
| 10 | Handle stale vendor telemetry | **PLAN** — freshness model (report 104 §4) |
| 11 | Record needle changes | existing `POST /needle-changes` — **EXISTS**, untested |
| 12 | Machine-wise history | partial (rolls/downtime/needle by machine) — **EXISTS data**, view **PLAN** |
| 13 | Operator association | existing (operators + downtime/needle operator fields) |
| 14 | Dashboard totals | **PLAN** — dashboard (report 104 §4) |
| 15 | ESP32 live-data ingestion | **EXISTS** (`/api/live-data` port 8090) — not re-run this turn |
| 16 | RFID | **EXISTS** (`/api` rfid) — not re-run |
| 17 | Existing production/inventory | **EXISTS** — covered by prior operational e2e (allocation/logistics green, reports 71/72) |

## Recommendation
When the gaps (reports 105–109) are built under approval, add DB-free + scratch-DB tests per feature (machine create/duplicate, fabric assignment lifecycle, downtime dedup, needle trends, dashboard freshness, mock vendor adapter) and run the full regression + build. **Do not claim any of these tested until then.**

---
*Only existing regression run (347 green, no code changed); machine modules lack automated tests; Part-10 cases are a plan; nothing implemented/committed/pushed this turn.*
