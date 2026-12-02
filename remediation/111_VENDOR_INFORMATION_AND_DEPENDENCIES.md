# 111 — Vendor Information & Dependencies (machine cloud integration)

**Date:** 2026-12-02 · **HEAD:** `93a56c2`. **VENDOR-DEPENDENT.** Lists exactly what is needed from machine vendors before any cloud adapter can be built. **No vendor API details are invented; no vendor call made.**

## What exists in the repo today `[VERIFIED]`
- **No machine-vendor cloud adapter or vendor API client** was found. The only live machine-data path is the **ESP32 / RS-485 HTTP collector** → `POST /api/live-data` (port 8090, `dcApiKeyGuard`), plus `data-collectors` registration and RFID. Firmware: `firmware/esp32-collector*`.
- `config/mqtt.js` exists but is **dead** (no consumer) — MQTT is not currently used (legacy; see audit 103). Not a vendor integration.
- No vendor names, endpoints, credentials or docs are present in the repository.

## Required vendor information (unresolved — must be supplied per vendor)
| # | Item | Why |
|---|---|---|
| 1 | Vendor name(s) & cloud platform | choose/parameterise the adapter |
| 2 | API base URL / environment (sandbox vs prod) | endpoint config (test only) |
| 3 | Authentication mechanism | secure credential handling (never hardcoded) |
| 4 | Device identifier scheme | map `machines.vendor_cloud_device_id` ↔ MES machine |
| 5 | Machine identifier scheme | mapping/validation |
| 6 | Telemetry payload schema | `toTelemetry` normalisation |
| 7 | Production-counter semantics | production metrics |
| 8 | Running / idle / stopped status vocabulary | status normalisation |
| 9 | Downtime data schema + reason codes | `toDowntime` + categories (report 107) |
| 10 | Machine-alert schema | alerts |
| 11 | Historical data availability + range | backfill/history |
| 12 | Polling frequency + rate limits | poller cadence |
| 13 | Webhook support (yes/no) | push vs poll |
| 14 | Timestamp format + time zone | freshness + tz normalisation to UTC |
| 15 | Credentials delivery (secure channel) | secret store, never in source/logs |

## Dependencies & risks
- **Credentials/secrets:** stored via the environment secret store; **never hardcoded or logged**; redacted in audit. No credential exists yet.
- **No real vendor API call** until authorized + approved creds (per brief).
- **Time-zone correctness** is critical for LIVE/STALE classification — require the vendor's tz.
- **Rate limits** unknown → poller must be conservative and backoff-aware until confirmed.
- **Data ownership:** MES stores only normalised telemetry/downtime; the vendor cloud remains the source; MES never writes back.

## Package note
The dead `config/mqtt.js` + the `mqtt` dependency are a **retirement candidate** (audit 103) and are **not** part of the vendor-cloud design (which is HTTP/pull-based). No package changed here.

## Status
- **VENDOR-DEPENDENT:** every concrete vendor adapter (blocked on items 1–15).
- **DESIGN-ready:** the adapter interface + common model (report 106) can be built mock-first once a vendor's schema is known.
- **EXISTS:** the ESP32/RS-485 HTTP path as the first telemetry source.

---
*Vendor info checklist + dependencies; no vendor API invented; no call made; secrets not hardcoded; nothing committed/pushed.*
