# 104 — Machine Management & Production Monitoring Architecture

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `93a56c2`.
**Audit + design. No code change, no production/vendor/device access, no commit/push.** Machine/downtime/operator/roll/RFID/ESP32 functionality is **preserved** (nothing removed). Status legend: **EXISTS (authoritative) · GAP (to build) · DESIGN · VENDOR-DEPENDENT**.

## 1. Authoritative implementations (Part 1 — verified wired) `[VERIFIED]`
| Capability | Authoritative (wired) | Superseded (unwired — do NOT delete yet) |
|---|---|---|
| Machines | `src/routes/machines.routes.js` → `/api/machines` (GET list, PUT :id, GET :id/details) | `backend/routes/machines.js` |
| Downtime | `src/routes/downtime.routes.js` → `/api/downtime` (list, POST create, PUT close, open, stats, reason) | `backend/routes/downtime.js` |
| Operators | `src/routes/operators.routes.js` | `backend/routes/operators.js` |
| Rolls | `src/routes/rolls.routes.js` | `backend/routes/rolls.js` |
| Needle changes | `src/routes/needle-changes.routes.js` (GET, GET :id, **POST**, /cycles, /standard) + `needle-capacity.routes.js` | — |
| Live data ingest | `src/routes/live-data.routes.js` → `/api/live-data` (port 8090, `dcApiKeyGuard`) | — |
| Data collectors | `src/routes/data-collectors.routes.js` → `/api/data-collectors` | — |
| RFID | `src/routes/rfid.routes.js` → `/api` | — |
| Frontend | `Machines.jsx, MachineDetails.jsx, Downtime.jsx, NeedleChanges.jsx, NeedleCapacity.jsx, Maintenance.jsx, MaintenanceSchedule.jsx` | — |
| Firmware | `firmware/esp32-collector/`, `firmware/esp32-collector-wifi/` (device-side) | — |
| Tables | `machines`, `machine_downtime`, `machine_status_log`, `rfid_events`, needle tables | — |

> **The old `backend/routes/*` are superseded but retained until replacements are verified** (Part 1 rule).

## 2. What exists vs gaps (summary)
- **EXISTS:** machine list/view/update; downtime full lifecycle (with `source` MANUAL default); needle-change record + history/cycles; maintenance; live-data/RFID/collector ingestion.
- **GAP:** machine **create** (`POST /api/machines` missing — report 105) + **"＋ Add Machine" UI** (absent in `Machines.jsx`); extended machine-master fields; **item-linked fabric assignment** with history (currently free-text `machines.fabric` — report 109); machine **dashboard** live/stale view (report 104 §5); downtime **category/technician** + source distinction + duplicate-prevention (report 107); needle **alerts/trends** (report 108).
- **DESIGN / VENDOR-DEPENDENT:** multi-vendor cloud adapter interface (report 106/111) — **no vendor API details invented**.

## 3. Target module architecture
```
Machine Master (machines + extended fields)
   ├─ Running-fabric assignment (machine_id ↔ items.item_id, history)        [GAP]
   ├─ Telemetry (live-data/collectors + ESP32 + RFID, machine_status_log)    [EXISTS]
   ├─ Vendor cloud ── adapter(s) ── validation ── common telemetry model     [VENDOR-DEPENDENT]
   ├─ Downtime (vendor / operator / inferred, dedup)                         [EXISTS+GAP]
   ├─ Needle changes (record + history + trends)                             [EXISTS+GAP]
   └─ Maintenance                                                            [EXISTS]
         ▼
   Machine Dashboard (running/idle/stopped/maintenance/offline; live/stale)  [GAP]
         ▼
   Machine Production History (reuse rolls/production/downtime/needle)       [EXISTS data]
```

## 4. Data-freshness model (dashboard) `[DESIGN]`
Telemetry freshness must be explicit: **LIVE** (collector/vendor push within N min), **DELAYED** (N–M min), **STALE** (> M min), **UNAVAILABLE** (no data / offline). Source: `machine_status_log` timestamps + `machines.dc_status`; a `machines.last_telemetry_at` column is proposed (report 105) since no explicit last-seen column exists today. **Never render stale telemetry as live.**

## 5. Common machine-telemetry model (vendor-agnostic) `[DESIGN]`
`{ machine_id, source ∈ (ESP32_HTTP, VENDOR_CLOUD:<vendor>, MANUAL), status ∈ (RUNNING, IDLE, STOPPED, OFFLINE, MAINTENANCE), production_count?, rpm?, efficiency?, observed_at (tz-aware), received_at }` → one model all adapters normalize to, before downtime/dashboard/report consumption.

## 6. Preservation & safety
No machine/downtime/operator/roll/RFID/ESP32 code removed; old routes retained; no physical/vendor/production connection; no destructive migration; existing live-data ingestion and RFID untouched. Implementation of the GAP items is specified in reports 105–109 and is an **approved per-part build** (not performed this turn, to protect the working modules).

---
*Audit + architecture; authoritative implementations identified; existing machine/downtime/needle functionality preserved; vendor cloud vendor-dependent (no API invented); no code change; nothing committed/pushed.*
