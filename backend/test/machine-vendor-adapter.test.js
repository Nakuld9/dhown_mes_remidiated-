// Vendor-cloud adapter contract + mock pipeline — pure unit tests (no network,
// no credentials, synthetic data only). Milestone 105, Phase 9.

const telemetry = require('../src/lib/machine/telemetry');
const { assertVendorAdapter, DEFAULT_CAPABILITIES } = require('../src/lib/machine/vendor/adapter-interface');
const { createMockVendorAdapter } = require('../src/lib/machine/vendor/mock-vendor-adapter');
const { selectVendorAdapter, pullTelemetry } = require('../src/lib/machine/vendor');

describe('adapter contract', () => {
  test('mock adapter conforms and is read-only', () => {
    const a = createMockVendorAdapter();
    expect(assertVendorAdapter(a)).toBe(true);
    expect(a.capabilities().can_push).toBe(false);
  });
  test('a push-capable adapter is rejected (MES never writes to a vendor cloud)', () => {
    const bad = {
      vendor_key: 'X',
      capabilities: () => ({ ...DEFAULT_CAPABILITIES, can_push: true }),
      health() {}, listDevices() {}, fetchTelemetry() {}, fetchDowntime() {}, toTelemetry() {}, toDowntime() {},
    };
    expect(() => assertVendorAdapter(bad)).toThrow(/read-only/i);
  });
  test('selectVendorAdapter refuses an unregistered (real) vendor rather than guessing', () => {
    expect(() => selectVendorAdapter('acme_cloud')).toThrow(/No machine vendor adapter/i);
  });
  test('device mapping is by id, never by name; unmapped → null machine_id', () => {
    const a = createMockVendorAdapter({ deviceMap: { 'DEV-001': 'SJ03' } });
    expect(a.toTelemetry({ deviceId: 'DEV-001', state: 'RUN', speedRpm: 10, ts: '2026-12-02T10:00:00+05:30' }).machine_id).toBe('SJ03');
    expect(a.toTelemetry({ deviceId: 'DEV-999', state: 'RUN' }).machine_id).toBeNull();
  });
});

describe('pullTelemetry (mock → common model)', () => {
  const now = Date.parse('2026-12-02T05:00:00.000Z'); // ~ 10:00 IST sample → fresh-ish

  test('maps + normalises vendor rows into common samples', async () => {
    const a = createMockVendorAdapter({ deviceMap: { 'DEV-001': 'SJ03', 'DEV-002': 'SJ04', 'DEV-003': 'SJ05' } });
    const out = await pullTelemetry(a, telemetry, { now });
    expect(out.ok).toBe(true);
    expect(out.samples.length).toBe(3);
    expect(out.samples[0].source_label).toBe('VENDOR_CLOUD:MOCK_VENDOR');
  });
  test('an unmapped device is quarantined, not silently dropped or guessed', async () => {
    const a = createMockVendorAdapter({
      deviceMap: { 'DEV-001': 'SJ03' },
      telemetryRecords: [
        { deviceId: 'DEV-001', state: 'RUN', speedRpm: 10, ts: '2026-12-02T10:00:00+05:30' },
        { deviceId: 'DEV-404', state: 'RUN', speedRpm: 10, ts: '2026-12-02T10:00:00+05:30' },
      ],
    });
    const out = await pullTelemetry(a, telemetry, { now });
    expect(out.samples.length).toBe(1);
    expect(out.quarantined.length).toBe(1);
    expect(out.quarantined[0].errors).toContain('MISSING_MACHINE_ID');
  });
  test('auth failure reported, nothing ingested', async () => {
    const a = createMockVendorAdapter({ requireAuth: true, authenticated: false });
    const out = await pullTelemetry(a, telemetry, { now });
    expect(out.ok).toBe(false);
    expect(out.error_code).toBe('AUTH_FAILED');
  });
  test('transient timeout recovers within retries', async () => {
    const a = createMockVendorAdapter({ failTimes: 2, deviceMap: { 'DEV-001': 'SJ03' },
      telemetryRecords: [{ deviceId: 'DEV-001', state: 'RUN', speedRpm: 10, ts: '2026-12-02T10:00:00+05:30' }] });
    const out = await pullTelemetry(a, telemetry, { now, maxRetries: 3 });
    expect(out.ok).toBe(true);
    expect(out.samples.length).toBe(1);
  });
  test('timeout beyond retries reported', async () => {
    const a = createMockVendorAdapter({ failTimes: 99 });
    const out = await pullTelemetry(a, telemetry, { now, maxRetries: 1 });
    expect(out.ok).toBe(false);
    expect(out.error_code).toBe('TIMEOUT');
  });
  test('vendor downtime maps with a stable external_ref for dedup', () => {
    const a = createMockVendorAdapter({ deviceMap: { 'DEV-001': 'SJ03' } });
    const d = a.toDowntime({ eventId: 'VDT-0001', deviceId: 'DEV-001', from: '2026-12-02T09:00:00+05:30', to: '2026-12-02T09:20:00+05:30', reasonText: 'Yarn break' });
    expect(d.external_ref).toBe('VDT-0001');
    expect(d.source).toBe('VENDOR_CLOUD:MOCK_VENDOR');
    expect(telemetry.downtimeDedupKey(d)).toBe('VENDOR_CLOUD:MOCK_VENDOR::VDT-0001');
  });
});
