# 115 — Machine Implementation Test Results

**Date:** 2026-12-03 · **Base:** `4b95b37`. Honest, actually-executed results only.

## Backend unit/integration (jest) `[EXECUTED]`
`cd backend && npx jest --silent` → **35 suites / 426 tests PASS** (baseline was 30 suites / 347 tests; **+5 suites, +79 tests**, all prior tests still green → no regression).

New suites:
| Suite | Cases | Covers |
|---|---|---|
| `machine-telemetry.test.js` | 24 | freshness, status mapping, normalisation+rejection, reconciliation/precedence/conflicts, downtime dedup/overlap |
| `machine-validation.test.js` | 15 | create validation, dup id/serial, coercion, mass-assignment guard, update whitelist |
| `machine-fabric-assignment.test.js` | 17 | start/change/noop/force, stop/complete, errors |
| `machine-vendor-adapter.test.js` | 11 | adapter contract (read-only enforced), mock pull, auth-fail, retry, quarantine, downtime ext_ref |
| `machine-routes.test.js` | 15 | create 201/dup 409/invalid 400/race; update; deactivate; **dashboard stale≠live**; structural; collector/RFID/live-data regression |

## Isolated scratch-DB migration verification `[EXECUTED]`
Fresh PG18 cluster on **127.0.0.1:55432**, DB **`dhown_mes_scratch`** (never `dhown_mes`/`vdknits_mes`), trust auth, loopback only — created, baseline schema loaded (63 tables, 0 errors), then:
- Migration `0002` `up()` run **twice** → idempotent (no error on re-run).
- New `machines` columns ALL present; existing `serial_number/needles_count/rpm_target` intact.
- `machine_downtime.source` widened 20→40; richer columns present.
- `machine_fabric_assignments` created (16 cols); `uq_mfa_one_running` blocks a 2nd RUNNING (23505); `chk_mfa_status` rejects a bad status; `fk_machines_fabric_item` present.
- Real migration runner (`migrate.run`) applied `0001` then `0002` cleanly; pending empty; fingerprint 65 tables.

## Live route integration (real SQL on scratch PG18) `[EXECUTED]` — all PASS
create → duplicate-id 409 → duplicate-serial 409 → assign fabric → re-assign-same (noop) → change (→ exactly 1 RUNNING + 1 CHANGED, history preserved) → history (2 rows) → dashboard (freshness UNAVAILABLE, counts) → GET list (new LATERAL join) → GET details → stop → downtime create w/ category → downtime resolve → categories endpoint.

## Frontend `[EXECUTED]`
- `CI=true react-scripts test` → **5 tests PASS** (`Dispatch.partner.test.js`) — no regression.
- `CI=true react-scripts build` → **compiled successfully** (new `Machines.jsx` + `MachineDashboard.jsx` compile; main.js +4.36 kB). Only the pre-existing bundle-size advisory.

## Part-10 matrix — now executed vs still-plan
| # | Case | Result |
|---|---|---|
| 1 | Add a machine | **PASS** (POST, integration + jest) |
| 2 | Edit machine | **PASS** (PUT extended) |
| 3 | Prevent duplicate registration | **PASS** (id + serial, 409) |
| 4 | Assign fabric from Item Master | **PASS** |
| 5 | Change running fabric | **PASS** (prev closed CHANGED) |
| 6 | Complete/stop assignment | **PASS** |
| 7 | Record manual downtime | **PASS** (+category/technician) |
| 8 | Import mock vendor downtime | mock lib **PASS**; live ingest **VENDOR-DEPENDENT** |
| 9 | Prevent duplicate downtime | dedup lib **PASS** (unit); DB partial unique index verified |
| 10 | Handle stale telemetry | **PASS** (freshness; dashboard stale≠live) |
| 11 | Record needle changes | **EXISTS** (unchanged) + new trend/consumption reports |
| 12 | Machine-wise history | **PASS** (fabric history; rolls/downtime/needle by machine exist) |
| 13 | Operator association | **EXISTS/PASS** (assignment captures operator) |
| 14 | Dashboard totals | **PASS** (counts + per-machine) |
| 15 | ESP32 live-data ingestion | **PASS (regression)** — route mounted + validates |
| 16 | RFID | **PASS (regression)** — routes mounted + validates |
| 17 | Existing production/inventory | prior suites green (no regression) |

## Not executed (stated honestly)
- No production DB touched; no real vendor endpoint called; no BUSY activation; no deploy; nothing committed/pushed.
- Live vendor telemetry ingestion untested end-to-end (no vendor API) — exercised only via the mock adapter.
