# 118 — Dashboard Consolidation & Canonical Machine Status (Option A)

**Date:** 2026-12-03
**Branch:** `claude/mes-busy-remediation` (base `4b95b37`)
**Scope:** Consolidate duplicate machine-monitoring UIs, introduce ONE canonical
machine-status calculation shared by every dashboard, apply 7 frontend QA fixes
(D1–D7), and make the optional AI key non-fatal at backend boot.
**Safety honored:** scratch/dev database only (`dhown_scratch`, never `dhown_mes`);
no production access; no real vendor API calls; **no commit / push / deploy**;
no reset/clean/stash; GET-only probing against the live app, mutations only on
scratch; historical records untouched; no invented telemetry/production figures.

---

## 1. Operational decisions encoded (per your brief)

- **MANUAL** is the current production-data source.
- **VENDOR_CLOUD** is a future optional integration (shown as state `FUTURE`).
- **ESP32 is NOT used.** Its configured source collapses to `MANUAL_ONLY` in the
  canonical layer, so **it is never presented as a live source** anywhere. The
  historical master value is preserved (`configured_source`), never displayed as live.
- **Stale/unavailable telemetry is never shown as live** — live numeric fields
  (rpm, counter) blank to `--` unless freshness is LIVE/DELAYED.
- Fleet counts use the **active-machine denominator**; inactive machines are
  reported separately and never inflate running/offline tallies.

---

## 2. The ONE canonical status calculation

`backend/src/lib/machine/fleet-status.js` is the single source of truth. No route
or component re-derives machine status anymore.

- `classifyMachineStatus(row, now)` — ordered rules:
  1. `active === false` → **INACTIVE**
  2. open downtime (`downtime_id`) → **DOWNTIME**
  3. telemetry LIVE/DELAYED → `statusFromRpm` → **RUNNING** / **IDLE** / **OFFLINE**
  4. configured MAINTENANCE, no live data → **MAINTENANCE**
  5. otherwise (stale / unavailable / none) → **OFFLINE** (never "live")
- `tally(machines)` — counts over ACTIVE machines; returns `active_total`
  (the denominator) and `inactive` separately.
- `displaySource(method)` — ESP32 → `MANUAL_ONLY`; MANUAL → `ACTIVE`;
  VENDOR_CLOUD → `FUTURE`; RFID → `PRESENCE`.
- `computeFleetStatus(pool, opts)` — the shared snapshot `{ as_of, shift,
  counts, denominator, machines[] }`.

### Surfaces wired to it
| Surface | Endpoint | Uses |
|---|---|---|
| Main Dashboard | `GET /api/machines/fleet-status` | counts → KPI row + FLEET STATUS tiles; per-machine freshness/source merged into the live grid |
| Operations Dashboard | `GET /api/dashboard/operations` | `machines` counts + `machine_board` chips (no second machines fetch, no local status re-derivation) |
| TV Dashboard | `GET /api/dashboard/live` | `/live` now classifies via `classifyMachineStatus` + `tally`; color maps extended for IDLE/MAINTENANCE |
| Machine Monitor (alias) | `GET /api/machines/dashboard` | kept as an alias of fleet-status for backward compatibility |

**Verified identical across all three surfaces** for the same scratch dataset:
```
fleet-status   : total 8, running 0, idle 0, stopped 0, downtime 2, maintenance 0, offline 6, inactive 1
dashboard/live : total 8, running 0, idle 0, stopped 0, downtime 2, maintenance 0, offline 6, inactive 1
operations     : total 8, running 0, idle 0, stopped 0, downtime 2, maintenance 0, offline 6, inactive 1
ALL THREE IDENTICAL: True
machine_board vs fleet per-machine status mismatches: 0
```

---

## 3. Machine Monitor retired (requirement 1 & 2)

- **Nav entry removed** — `frontend/src/components/Sidebar.jsx` ("Machine Monitor" gone).
- **Route retired** — `frontend/src/App.js`: `/machine-monitor` now
  `<Navigate to="/" replace />` (old links/bookmarks still work), and the
  `MachineDashboard` import is removed.
- **Orphan page deleted** — `frontend/src/pages/MachineDashboard.jsx` removed.
- **Features merged into the Main Dashboard** (`frontend/src/pages/Dashboard.jsx`):
  - **Fleet status-count tiles** (`FleetStatusTiles`) — RUNNING/IDLE/STOPPED/
    DOWNTIME/MAINTENANCE/OFFLINE + active total, with "AS OF … · N INACTIVE".
  - **Per-machine telemetry freshness** + **data-source indicator** added to each
    grid card (`MachineCardV2.jsx`) — e.g. `UNAVAILABLE · MANUAL`.
  - KPI row now reads canonical counts; utilization shows `--` (not a false 0%)
    when there is no live telemetry.
- The Machine Master "Monitor" button now points to the dashboard ("Fleet Status").

---

## 4. Frontend QA fixes (D1–D7)

| ID | Fix | File(s) |
|----|-----|---------|
| D1 | Mobile layout — added `≤768px` overrides for the 8-KPI row, 7-tile fleet grid, 4-up and literal 3-col rows; fixed CSS-grid "blowout" (`min-width:0` on grid children) and clamped the page so phones never scroll horizontally (verified 831px→375px, no overflow). | `App.css` |
| D2 | Fabric picker now filters to **actual Fabric Item Masters** (category code/name contains FABRIC); yarn/spares/finished-goods excluded. | `Machines.jsx` |
| D3 | Assign-Fabric modal gained an **Operator** dropdown (from `/api/operators`) and an **Expected qty (kg)** field; backend resolves `operator_name` from the operators master when an id is supplied. | `Machines.jsx`, `machines.routes.js` |
| D4 | **Escape key closes** Add / Edit / Assign-Fabric modals. | `Machines.jsx` |
| D5 | `operator_id` / `expected_qty_kg` validated → **HTTP 400** (not a 500). A non-integer `operator_id` (e.g. `OP-101`) is rejected before the DB; verified 400 + clean rollback (0 rows written). | `fabric-assignment.js`, `machines.routes.js` |
| D6 | Dashboard quick-action FAB stacked **above** the global Ask-AI FAB (right:24/bottom:88 vs right:90/bottom:24) — no overlap and clear of the sidebar. | `Dashboard.jsx` |
| D7 | Live Alerts shows honest **loading / error** states instead of a false "✓ No active alerts" on a failed refresh. | `AlertsBar.jsx` |

---

## 5. Optional AI key no longer crashes boot

`backend/src/ai/glm.js` constructed the OpenAI client at module load; with no
`NVIDIA_API_KEY` (it also falls back to `OPENAI_API_KEY`) the SDK threw and the
**entire MES backend failed to start**. The client is now built lazily on first
use; `askGLM()` throws a clear, catchable `AI_NOT_CONFIGURED` error only when
actually called, and `callOllama()` already try/catches it and falls back to Groq.
**Verified:** the backend now boots cleanly with **no AI key set at all**.

---

## 6. Test results

- **Backend (jest):** **451 passed / 451** (35 pre-existing suites + 1 new).
  - New: `backend/test/fleet-status.test.js` — classifier rules, active-machine
    denominator, ESP32→manual-only source policy.
  - Extended: `machine-fabric-assignment.test.js` — `INVALID_OPERATOR_ID` (400),
    integer operator_id accepted, empty omitted.
- **Frontend production build:** `Compiled successfully.` (no errors).
- **Live integration (scratch DB):**
  - All three dashboard endpoints report identical fleet counts (above).
  - D5 bad-`operator_id` POST → HTTP 400, 0 rows written (rollback confirmed).
  - Headless UI checks: fleet tiles present, 10 per-machine freshness badges,
    `/machine-monitor` → `/`, sidebar entry gone, fabric modal has operator +
    expected-qty fields, Esc closes modal, **0 console / 0 page / 0 non-401 HTTP errors**.
  - Mobile: dashboard horizontal overflow eliminated (831px → 375px at 375px width).

---

## 7. Files changed

**Backend (modified):**
- `src/lib/machine/fleet-status.js` *(canonical calc — created in task 14)*
- `src/routes/machines.routes.js` — `/fleet-status` (+`/dashboard` alias); operator resolve/validate on fabric assign
- `src/routes/dashboard.routes.js` — `/live` uses canonical classify + tally
- `src/lib/dashboard-kpi.js` — operations() machines + `machine_board` from canonical
- `src/lib/machine/fabric-assignment.js` — `INVALID_OPERATOR_ID` validation
- `src/ai/glm.js` — lazy, guarded AI client

**Backend (new tests):** `test/fleet-status.test.js`, additions to `test/machine-fabric-assignment.test.js`

**Frontend (modified):**
- `src/pages/Dashboard.jsx` — fleet tiles, canonical KPI counts, freshness/source merge, FAB reposition
- `src/components/MachineCardV2.jsx` — canonical status vocabulary + freshness/source line
- `src/pages/OperationsDashboard.jsx` — canonical `machines` + `machine_board`
- `src/pages/TVDashboard.jsx` — IDLE/MAINTENANCE color maps
- `src/pages/Machines.jsx` — fabric-only picker, operator + qty fields, Esc close
- `src/components/AlertsBar.jsx` — loading/error states
- `src/App.js` — `/machine-monitor` → redirect, import removed
- `src/components/Sidebar.jsx` — Machine Monitor nav entry removed
- `src/App.css` — mobile reflow + overflow fixes

**Frontend (deleted):** `src/pages/MachineDashboard.jsx` (retired Machine Monitor)

---

## 8. Removed / changed routes

- **Frontend route removed:** `/machine-monitor` page → now redirects to `/`.
- **Sidebar nav removed:** "Machine Monitor".
- **Backend:** no routes removed. `GET /api/machines/dashboard` retained as an
  alias of `/api/machines/fleet-status` for backward compatibility.

---

## 9. Git status (no commit/push performed)

Branch `claude/mes-busy-remediation` @ `4b95b37`, working tree dirty:
14 tracked files modified, machine-master library/tests/migration + remediation
docs untracked, `MachineDashboard.jsx` deleted (was untracked). Nothing committed,
pushed, or deployed, per your safety constraints.
