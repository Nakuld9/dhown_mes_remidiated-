# 116 — ESP32 / Collector Preservation & Retirement Policy

**Date:** 2026-12-03 · **Base:** `4b95b37`. Phases 7 & 10.

## Preservation — NOTHING removed or disabled `[VERIFIED]`
The existing on-site data path remains the authoritative, supported telemetry source. Not touched by this milestone:
- **Firmware:** `firmware/esp32-collector/`, `firmware/esp32-collector-wifi/`.
- **Ingest:** `src/routes/live-data.routes.js` → `POST /api/live-data` (port 8090, `dcApiKeyGuard`, fail-closed) + `GET` snapshot. Full logic intact: counter-delta/reset protection, status log, auto-downtime, OEE, production_records/history, auto-roll doff.
- **Collectors:** `src/routes/data-collectors.routes.js` → register/list/update/delete.
- **RFID:** `src/routes/rfid.routes.js` → `/rfid/:tag`, `/rfid-events`, `/rfid-scan` (attendance + assignment).
- **Tables:** `machine_live_data`, `machine_status_log`, `data_collectors`, `rfid_events`, `production_records`, `production_history` — unchanged.

**Regression tests added** (`test/machine-routes.test.js`) assert these routers still mount with their expected routes and still validate input (data-collectors POST → 400 without ids; live-data POST → 400 without machine_id; rfid-scan → 400 without tag). Backend suite 426/426 green confirms no behavioural change.

The ESP32 path is represented in the common telemetry model as `source='ESP32_HTTP'` (highest precedence). Vendor-cloud integration is **additive**, not a replacement — it does not remove ESP32, firmware, or the `mqtt` dependency (the dead `config/mqtt.js` remains a separate audit-103 retirement candidate, untouched here).

## Retirement policy — ESP32 is NOT retired in this milestone
Retirement is a **separate future decision** with measurable acceptance criteria. Until **every** criterion below is met and management explicitly approves, ESP32 remains operational.

### Acceptance criteria (ALL required)
1. **Coverage** — every required machine is covered by an approved replacement source (vendor cloud or equivalent), mapped via `machines.vendor_cloud_device_id`, for a sustained trial.
2. **Production reconciliation** — replacement production counts reconcile with actual factory output within an agreed tolerance over the trial (per-machine, per-shift), evidenced by the reconciliation/conflict report from the common telemetry layer.
3. **Downtime fidelity** — downtime events are captured reliably by the replacement (manual entry must remain available regardless).
4. **Historical data preserved** — all ESP32-era `machine_live_data`/`production_records`/`production_history`/OEE retained and queryable; no history lost at cutover.
5. **Failure handling proven** — network outage and vendor-cloud outage handled gracefully (stale detection fires; manual entry works; no fabricated data).
6. **Freshness/timezone correctness** — replacement timestamps normalise correctly to the dashboard LIVE/DELAYED/STALE model (vendor tz confirmed).
7. **Factory acceptance testing completed** — signed off on the floor.
8. **Explicit management approval** recorded.

### Measurable gates (suggested, to be confirmed with the factory)
- ≥ 30 consecutive days of replacement data at ≥ the ESP32 sample cadence for each machine.
- Production variance within an agreed % per machine-shift across the trial.
- Zero unexplained data-loss incidents during the trial; every outage shown as STALE/UNAVAILABLE, never as fabricated production.

### Process
Retirement is staged and reversible: run **both** sources in parallel (reconciliation view surfaces disagreements, never silently merges), decommission ESP32 **per machine** only after that machine passes all criteria, and keep firmware + ingest in the tree until the whole fleet has passed and approval is recorded.

## Status
- **PRESERVED & REGRESSION-TESTED:** ESP32/RS-485/Wi-Fi/live-data/data-collectors/RFID.
- **RETIREMENT:** not performed; criteria defined above; blocked on a proven vendor replacement + factory + management sign-off.
