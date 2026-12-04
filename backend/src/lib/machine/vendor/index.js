// Machine vendor-cloud adapter registry/selector — Milestone 105, Phase 9.
//
// VENDOR-DEPENDENT. Only the mock adapter is registered today. A concrete vendor
// adapter is added here once its API is documented and approved credentials are
// provided through the environment secret store (never hardcoded). Selecting an
// unknown/real vendor without an implementation is refused rather than guessed.

'use strict';

const { assertVendorAdapter } = require('./adapter-interface');
const { createMockVendorAdapter } = require('./mock-vendor-adapter');

// name → factory. Extend with real vendors (e.g. VENDOR_A) when documented.
const REGISTRY = {
  mock: createMockVendorAdapter,
};

function selectVendorAdapter(name, opts = {}) {
  const factory = REGISTRY[name];
  if (!factory) {
    throw new Error(`No machine vendor adapter registered for '${name}'. ` +
      `Vendor integration is blocked on vendor API documentation + approved credentials (see remediation/111).`);
  }
  const adapter = factory(opts);
  assertVendorAdapter(adapter); // read-only (can_push=false) is enforced here
  return adapter;
}

// Pull from a vendor adapter with bounded retries on transient failures, then
// normalise through the common telemetry layer. Returns a result object; never
// throws for an expected error (auth/timeout) — reports it so a poller can react.
async function pullTelemetry(adapter, telemetryLib, { maxRetries = 2, now, thresholds } = {}) {
  assertVendorAdapter(adapter);
  let attempt = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      const raw = adapter.fetchTelemetry();
      const samples = [];
      const quarantined = [];
      for (const r of raw) {
        const mapped = adapter.toTelemetry(r);
        const norm = telemetryLib.normalizeTelemetry(mapped, {
          source: telemetryLib.SOURCES.VENDOR_CLOUD, vendorKey: adapter.vendor_key, now, thresholds,
        });
        if (norm.ok) samples.push(norm.sample);
        else quarantined.push({ raw: r, errors: norm.errors });
      }
      return { ok: true, samples, quarantined };
    } catch (e) {
      if (e.code === 'AUTH_FAILED') return { ok: false, error_code: 'AUTH_FAILED', samples: [] };
      if (e.code === 'TIMEOUT' && attempt < maxRetries) { attempt += 1; continue; }
      return { ok: false, error_code: e.code || 'ERROR', message: e.message, samples: [] };
    }
  }
}

module.exports = { REGISTRY, selectVendorAdapter, pullTelemetry };
