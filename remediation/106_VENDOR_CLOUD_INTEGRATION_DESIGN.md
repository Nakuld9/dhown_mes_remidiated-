# 106 — Vendor Cloud Integration Design (multi-vendor adapter)

**Date:** 2026-12-02 · **HEAD:** `93a56c2`. Design only. **VENDOR-DEPENDENT.** No vendor API details invented; no real vendor call made; no credentials assumed.

## Problem
The factory needs machine info + downtime/telemetry from machine **vendors' cloud platforms**. Vendor APIs, auth, device ids, formats, polling/rate limits, webhooks and time zones are **unknown** from the repository (no existing vendor-cloud adapter was found — only the ESP32/RS-485 HTTP collector path exists). **Do not invent these.**

## Architecture (per the brief)
```
VENDOR CLOUD ─▶ VENDOR-SPECIFIC ADAPTER ─▶ DATA VALIDATION ─▶ COMMON MACHINE TELEMETRY MODEL
                                                                        ▼
                                           DHOWN MES MACHINE MONITORING ─▶ DOWNTIME / PRODUCTION REPORTS
```
Multiple vendors → **separate adapters** → one common model (report 104 §5).

## Adapter interface (contract to implement per vendor — DESIGN)
```
interface MachineCloudAdapter {
  vendor_key: string                       // e.g. 'VENDOR_A'
  health(): { connected, kind }
  listDevices(): Device[]                  // vendor device id ↔ MES machine mapping
  // pull-based (polling) — the safe default until webhooks are confirmed:
  fetchTelemetry(since): RawTelemetry[]    // vendor-native shape
  fetchDowntime(since): RawDowntime[]
  // normalisation to the COMMON model:
  toTelemetry(raw): { machine_id, source:'VENDOR_CLOUD:'+vendor_key, status, production_count?, observed_at(tz), received_at }
  toDowntime(raw): { machine_id, start_time, end_time?, vendor_reason?, source:'VENDOR_CLOUD:'+vendor_key, external_ref }
}
```
- **Injected HTTP client** (mock-only until approved creds) — mirrors the DocBridge pattern (`adapters/*` + mock http). No real client shipped.
- **Device ↔ machine mapping** via `machines.vendor_cloud_device_id` (report 105) — never match by name.
- **Validation** rejects malformed/mis-mapped telemetry → quarantine/`REQUIRES_REVIEW`, never silently dropped.
- **Idempotency / dedup** via a stable `external_ref` (vendor record id) so re-polls don't duplicate downtime (report 107).
- **Freshness**: stamp `observed_at` (vendor tz, normalised to UTC) + `received_at`; drives LIVE/DELAYED/STALE (report 104 §4).

## Safety constraints `[enforced by design]`
- **No real vendor API call** without authorization + approved credentials.
- **Secrets** via the secret store / env, **never hardcoded or logged** (report 111).
- Polling as the default; webhooks only if a vendor confirms support.
- MES never writes to a vendor internal system; adapters are read-only pulls.

## Required vendor information (unresolved — see report 111)
Vendor name(s), cloud base URL, auth mechanism, device-id scheme, telemetry/downtime payload schema, status vocabulary, production-counter semantics, historical availability, poll frequency, rate limits, webhook support, timestamp format + time zone.

## Status
- **DESIGN (not built):** the adapter interface + common model + mock harness pattern.
- **VENDOR-DEPENDENT:** every concrete adapter (needs vendor docs/creds).
- **EXISTS today:** the ESP32/RS-485 **HTTP** collector path (`/api/live-data`, port 8090) — one working "adapter" of the pull/push model, to be represented as `source='ESP32_HTTP'` in the common model.

---
*Design; multi-vendor adapter interface + common model; no vendor API details invented; no real call; secrets not hardcoded; nothing committed/pushed.*
