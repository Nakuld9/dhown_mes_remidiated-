# 117 — Vendor Cloud Integration Readiness

**Date:** 2026-12-03 · **Base:** `4b95b37`. Phase 9. **VENDOR-DEPENDENT.** No vendor endpoint, payload, auth, or credential invented or called. Builds on reports 106/111.

## What is built now (mock-first, no network, no secrets) `[IMPLEMENTED]`
- **Adapter contract** `src/lib/machine/vendor/adapter-interface.js` — `assertVendorAdapter()` enforces the shape and the key safety rule: an adapter MUST declare `can_push === false` (MES pulls from a vendor cloud and **never writes to it**); a push-capable adapter is rejected.
- **Mock adapter** `src/lib/machine/vendor/mock-vendor-adapter.js` — synthetic, generic placeholder payloads explicitly **not** any real vendor's schema; injectable auth/timeout/retry simulation; device→machine mapping by `vendor_cloud_device_id` only (never by name); unmapped device → null `machine_id`.
- **Registry/pull** `src/lib/machine/vendor/index.js` — `selectVendorAdapter(name)` refuses an unregistered (real) vendor rather than guessing; `pullTelemetry()` maps + normalises through the common layer with bounded retry, returning `{samples, quarantined}` (malformed/unmapped quarantined, never silently dropped).
- Downtime from a vendor carries a stable `external_ref` for idempotent dedup (telemetry layer `findDowntimeDuplicate`).

Tests: `test/machine-vendor-adapter.test.js` — contract, read-only enforcement, unregistered-vendor refusal, mock pull, auth-fail, retry-recovery, timeout, unmapped-device quarantine, downtime ext_ref. All green.

## Still outstanding per vendor (BLOCKS any live adapter) — unchanged from report 111
Vendor name(s) & cloud platform · API base URL + sandbox/prod · **authentication mechanism** · device-identifier scheme · machine-identifier scheme · telemetry payload schema · production-counter semantics · running/idle/stopped vocabulary · downtime schema + reason codes · machine-alert schema · historical availability + range · polling frequency + rate limits · webhook support (yes/no) · timestamp format + **time zone** · credentials delivery (secure channel) · pricing/access & support/test-environment details.

## Pre-live checklist (when a vendor is onboarded)
1. Obtain the items above in writing; do **not** assume field names or structures.
2. Implement a concrete adapter mapping that vendor's real fields in `toTelemetry`/`toDowntime`; register it in `vendor/index.js`.
3. Store credentials in the environment secret store — **never in source or logs**.
4. Map each `vendor_device_id → machines.vendor_cloud_device_id`.
5. Run the adapter **mock-first**, then against the vendor **sandbox**, before any production pull.
6. Default to **polling** (conservative, backoff-aware) until the vendor confirms webhooks and rate limits.
7. Confirm vendor **time zone** so LIVE/DELAYED/STALE is correct.
8. Keep ingestion **read-only pulls**; MES never writes to the vendor system.

## Dependencies & risks
Credentials/secrets via secret store only · no real call until authorized + approved creds · time-zone correctness critical for freshness · rate limits unknown → conservative poller · data ownership: vendor cloud is source, MES stores only normalised telemetry/downtime, never writes back · two sources never silently overwrite (reconciliation/conflicts per report 114).

## Status
- **IMPLEMENTED:** adapter interface + common model + mock harness + pull pipeline (unit-tested).
- **VENDOR-DEPENDENT:** every concrete adapter — blocked on the vendor information above. Machine Master & fabric assignment do **not** depend on any vendor and are fully usable now.
