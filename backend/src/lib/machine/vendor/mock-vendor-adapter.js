// Mock machine vendor-cloud adapter — Milestone 105, Phase 9.
//
// SYNTHETIC ONLY. This proves the adapter contract and the common-telemetry
// pipeline end to end WITHOUT any real vendor: no network, no credentials, no
// invented real endpoints. It is the stand-in a concrete adapter will later
// replace once a vendor's API is documented (remediation/111). The payload
// SHAPES here are deliberately generic placeholders, explicitly NOT any real
// vendor's schema — a real adapter maps that vendor's real fields in toTelemetry
// / toDowntime.
//
// An injectable fake "http"/clock is accepted so error paths (auth failure,
// timeout, retry) can be exercised deterministically — mirroring the DocBridge
// mock-http pattern. No real HTTP client is ever constructed.

'use strict';

const { DEFAULT_CAPABILITIES } = require('./adapter-interface');

// A synthetic vendor-native telemetry row (placeholder shape, NOT a real vendor's).
function synthTelemetry(n, over = {}) {
  return {
    deviceId: `DEV-${String(n).padStart(3, '0')}`,
    state: n % 3 === 0 ? 'STOP' : 'RUN',
    speedRpm: n % 3 === 0 ? 0 : 20 + n,
    pieceCounter: 1000 + n * 10,
    ts: '2026-12-02T10:00:00+05:30',   // vendor sends a tz-qualified instant
    ...over,
  };
}

function synthDowntime(n, over = {}) {
  return {
    eventId: `VDT-${String(n).padStart(4, '0')}`,
    deviceId: `DEV-${String(n).padStart(3, '0')}`,
    from: '2026-12-02T09:00:00+05:30',
    to: '2026-12-02T09:20:00+05:30',
    reasonText: 'Yarn break',
    ...over,
  };
}

// createMockVendorAdapter(opts)
//   opts.vendorKey        : string (default 'MOCK_VENDOR')
//   opts.deviceMap        : { vendor_device_id → mes_machine_id } for mapping
//   opts.telemetryRecords : synthetic telemetry rows (default a small set)
//   opts.downtimeRecords  : synthetic downtime rows
//   opts.requireAuth / opts.authenticated : simulate auth
//   opts.failTimes        : simulate N transient timeouts before success
function createMockVendorAdapter(opts = {}) {
  const vendorKey = opts.vendorKey || 'MOCK_VENDOR';
  const deviceMap = opts.deviceMap || { 'DEV-001': 'SJ03', 'DEV-002': 'SJ04' };
  const telemetryRecords = opts.telemetryRecords || [synthTelemetry(1), synthTelemetry(2), synthTelemetry(3)];
  const downtimeRecords = opts.downtimeRecords || [synthDowntime(1)];
  const requireAuth = !!opts.requireAuth;
  const authenticated = opts.authenticated !== false;
  let remainingFails = opts.failTimes || 0;

  function simulateCall() {
    if (requireAuth && !authenticated) {
      const e = new Error('AUTH_FAILED'); e.code = 'AUTH_FAILED'; throw e;
    }
    if (remainingFails > 0) {
      remainingFails -= 1;
      const e = new Error('TIMEOUT'); e.code = 'TIMEOUT'; throw e;
    }
  }

  const mapDevice = (vendorDeviceId) => deviceMap[vendorDeviceId] || null;

  return {
    vendor_key: vendorKey,
    capabilities() {
      return { ...DEFAULT_CAPABILITIES, can_push: false, supports_history: true };
    },
    health() {
      return { connected: !(requireAuth && !authenticated), kind: 'mock' };
    },
    listDevices() {
      return Object.keys(deviceMap).map((vendor_device_id) => ({ vendor_device_id, mes_machine_id: deviceMap[vendor_device_id] }));
    },
    fetchTelemetry(/* since */) { simulateCall(); return telemetryRecords.slice(); },
    fetchDowntime(/* since */) { simulateCall(); return downtimeRecords.slice(); },
    // Map a vendor-native row to the shape telemetry.normalizeTelemetry accepts.
    // Unmapped device → machine_id null, which normalizeTelemetry rejects (the
    // caller quarantines it) rather than guessing.
    toTelemetry(raw) {
      return {
        machine_id: mapDevice(raw.deviceId),
        status: raw.state === 'RUN' ? 'RUNNING' : (raw.state === 'STOP' ? 'STOPPED' : raw.state),
        rpm: raw.speedRpm,
        production_counter: raw.pieceCounter,
        observed_at: raw.ts,
      };
    },
    toDowntime(raw) {
      return {
        machine_id: mapDevice(raw.deviceId),
        start_time: raw.from,
        end_time: raw.to || null,
        vendor_reason: raw.reasonText || null,
        external_ref: raw.eventId,
        source: `VENDOR_CLOUD:${vendorKey}`,
      };
    },
  };
}

module.exports = { createMockVendorAdapter, synthTelemetry, synthDowntime };
