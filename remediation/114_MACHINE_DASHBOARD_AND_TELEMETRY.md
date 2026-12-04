# 114 — Machine Dashboard & Common Telemetry Layer

**Date:** 2026-12-03 · **Base:** `4b95b37`. **Status: IMPLEMENTED & TESTED.** Covers Phase 4 (dashboard) and Phase 8 (vendor-neutral telemetry layer).

## Common telemetry layer — `backend/src/lib/machine/telemetry.js` (pure, unit-tested)
One normalisation + reconciliation model every source feeds into (existing ESP32/RS-485/Wi-Fi HTTP collectors, RFID, manual, and future vendor adapters). No DB, no network.

**Vocabulary.** `SOURCES {ESP32_HTTP, VENDOR_CLOUD, RFID, MANUAL}`; `STATUS {RUNNING, IDLE, STOPPED, OFFLINE, MAINTENANCE, UNKNOWN}`; `FRESHNESS {LIVE, DELAYED, STALE, UNAVAILABLE}`.

**Freshness (explicit, never assumed).** `classifyFreshness(observed_at, now)` → LIVE ≤120s, DELAYED ≤600s, STALE beyond, UNAVAILABLE when there is no/!parseable timestamp. Windows overridable. **A stale reading is never presented as live.**

**Normalisation.** `normalizeTelemetry(raw, {source, vendorKey})` → `{machine_id, source, source_label, status, rpm, production_counter, observed_at(UTC ISO), received_at, freshness, age_seconds}`. Missing `machine_id`, bad source, or vendor-without-key are **rejected with reasons**, never coerced. Unknown status words map to `UNKNOWN` (never silently RUNNING).

**Source precedence + reconciliation (no silent overwrite).** `SOURCE_PRECEDENCE` ESP32_HTTP(100) > VENDOR_CLOUD(80) > RFID(40) > MANUAL(10); a configured per-machine `primarySource` wins ties. `reconcile(samples, {primarySource})`:
- chooses ONE authoritative sample among *usable* (LIVE/DELAYED) ones by precedence, then freshest;
- if none usable, still picks the top sample but reports its **real** STALE/UNAVAILABLE freshness and asserts `OFFLINE` (never the stale live-status);
- returns a **`conflicts`** list for every status disagreement and every production-counter gap beyond tolerance. **Counters are never summed across sources** — each source keeps its own lineage.

**Downtime helpers.** `downtimeDedupKey` (source::external_ref), `intervalsOverlap`, `findDowntimeDuplicate` → EXACT_REF (hard) or TIME_OVERLAP (soft, flag for review, never auto-merge).

## Dashboard — `GET /api/machines/dashboard`
Per-machine: `status` (DOWNTIME > inactive/stale OFFLINE > live RUNNING/IDLE from dc_status+rpm), **explicit `freshness` + `age_seconds`**, `data_source`, running fabric (item-linked), operator, rpm, production_counter, `last_telemetry_at`, today's production kg, today's downtime minutes, open downtime reason. Plus **status counts** (RUNNING/IDLE/STOPPED/DOWNTIME/MAINTENANCE/OFFLINE/total).
- **Never fabricates** production or status: values come straight from `machine_live_data` / `production_records` / `machine_downtime`.
- A stale machine is shown OFFLINE with a STALE freshness dot — not as running.

## Frontend — `frontend/src/pages/MachineDashboard.jsx` (route `/machine-monitor`, Sidebar "Machine Monitor")
Status count tiles + per-machine cards with a coloured status strip, an explicit **freshness dot (LIVE/DELAYED/STALE/UNAVAILABLE)** with age + source, running fabric, operator, RPM (shown only when LIVE/DELAYED), today's kg and downtime, and the open downtime reason. Auto-refresh 15s.

## Tests `[VERIFIED]`
- `test/machine-telemetry.test.js` — freshness windows, status mapping, normalisation + rejections, reconciliation (precedence, primary override, stale→offline, fresher-lower-precedence fallback, counter-conflict-not-summed), dedup/overlap.
- `test/machine-routes.test.js` — dashboard classifies LIVE vs STALE and **asserts a stale machine is OFFLINE, not RUNNING**; counts correct.
- Live scratch integration: dashboard lists a seeded machine with `freshness=UNAVAILABLE` (no telemetry) and correct counts.

## Status
- **IMPLEMENTED:** common telemetry model + reconciliation + freshness + dashboard (API + UI).
- Concrete vendor adapters remain **VENDOR-DEPENDENT** (report 117); the layer is ready to receive them.
