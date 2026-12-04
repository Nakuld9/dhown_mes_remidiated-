// Machine vendor-cloud adapter interface (contract) — Milestone 105, Phase 9.
//
// VENDOR-DEPENDENT. This file defines the SHAPE every future vendor adapter must
// implement and a validator that asserts a candidate adapter conforms. It invents
// NO vendor endpoints, payloads, auth, or device ids — those are supplied per
// vendor once documented (see remediation/111). An adapter is read-only (MES
// never writes back to a vendor system) and pull-based (polling) by default;
// webhooks only where a vendor confirms support.
//
// Contract (an adapter is a plain object):
//   vendor_key:            string, e.g. 'VENDOR_A'
//   capabilities():        { can_push: false (ALWAYS), can_read_telemetry, can_read_downtime,
//                            supports_webhooks, supports_history }
//   health():              { connected: boolean, kind: 'mock'|'live' }
//   listDevices():         [ { vendor_device_id, label? } ]      // for machine mapping
//   fetchTelemetry(since): [ raw ]  — vendor-native telemetry rows
//   fetchDowntime(since):  [ raw ]  — vendor-native downtime rows
//   toTelemetry(raw):      a shape accepted by telemetry.normalizeTelemetry (machine_id, status/rpm/..., observed_at)
//   toDowntime(raw):       { machine_id, start_time, end_time?, vendor_reason?, external_ref, source:'VENDOR_CLOUD:<key>' }
//
// The adapter maps vendor_device_id → MES machine_id via an injected mapping
// (machines.vendor_cloud_device_id); it NEVER matches machines by name.

'use strict';

const REQUIRED_METHODS = ['capabilities', 'health', 'listDevices', 'fetchTelemetry', 'fetchDowntime', 'toTelemetry', 'toDowntime'];

// assertVendorAdapter(candidate) — throws on a non-conforming adapter. The key
// safety assertion: an adapter must declare can_push === false. MES pulls from a
// vendor cloud and never pushes to it; a push-capable "adapter" is rejected.
function assertVendorAdapter(candidate) {
  if (!candidate || typeof candidate !== 'object') throw new Error('vendor adapter must be an object');
  if (!candidate.vendor_key || typeof candidate.vendor_key !== 'string') {
    throw new Error('vendor adapter must declare a string vendor_key');
  }
  for (const m of REQUIRED_METHODS) {
    if (typeof candidate[m] !== 'function') throw new Error(`vendor adapter missing method: ${m}`);
  }
  const caps = candidate.capabilities();
  if (!caps || typeof caps !== 'object') throw new Error('capabilities() must return an object');
  if (caps.can_push === true) {
    throw new Error('vendor adapter must be read-only (can_push must be false): MES never writes to a vendor cloud');
  }
  return true;
}

// A no-op/zero capabilities default a concrete adapter can spread over.
const DEFAULT_CAPABILITIES = Object.freeze({
  can_push: false,
  can_read_telemetry: true,
  can_read_downtime: true,
  supports_webhooks: false,
  supports_history: false,
});

module.exports = { REQUIRED_METHODS, assertVendorAdapter, DEFAULT_CAPABILITIES };
