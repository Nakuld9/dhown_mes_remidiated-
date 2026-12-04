// Common machine-telemetry layer — pure unit tests (no DB, no network).
// Milestone 105, Phases 4 & 8.

const t = require('../src/lib/machine/telemetry');

const NOW = Date.parse('2026-12-02T10:00:00.000Z');
const ago = (sec) => new Date(NOW - sec * 1000).toISOString();

describe('classifyFreshness', () => {
  test('within live window → LIVE', () => {
    expect(t.classifyFreshness(ago(30), NOW).freshness).toBe(t.FRESHNESS.LIVE);
  });
  test('past live, within delayed → DELAYED', () => {
    expect(t.classifyFreshness(ago(300), NOW).freshness).toBe(t.FRESHNESS.DELAYED);
  });
  test('past delayed → STALE (never LIVE)', () => {
    const r = t.classifyFreshness(ago(5000), NOW);
    expect(r.freshness).toBe(t.FRESHNESS.STALE);
    expect(r.ageSeconds).toBe(5000);
  });
  test('no timestamp → UNAVAILABLE with null age', () => {
    expect(t.classifyFreshness(null, NOW)).toEqual({ freshness: t.FRESHNESS.UNAVAILABLE, ageSeconds: null });
  });
  test('unparseable timestamp → UNAVAILABLE', () => {
    expect(t.classifyFreshness('not-a-date', NOW).freshness).toBe(t.FRESHNESS.UNAVAILABLE);
  });
  test('custom thresholds respected', () => {
    expect(t.classifyFreshness(ago(45), NOW, { liveSeconds: 30, delayedSeconds: 60 }).freshness).toBe(t.FRESHNESS.DELAYED);
  });
});

describe('normalizeStatus / statusFromRpm', () => {
  test('aliases map to canonical vocabulary', () => {
    expect(t.normalizeStatus('run')).toBe(t.STATUS.RUNNING);
    expect(t.normalizeStatus('STOP')).toBe(t.STATUS.STOPPED);
    expect(t.normalizeStatus('online')).toBe(t.STATUS.RUNNING);
    expect(t.normalizeStatus('service')).toBe(t.STATUS.MAINTENANCE);
  });
  test('unknown word → UNKNOWN (never silently RUNNING)', () => {
    expect(t.normalizeStatus('wibble')).toBe(t.STATUS.UNKNOWN);
    expect(t.normalizeStatus(null)).toBe(t.STATUS.UNKNOWN);
  });
  test('statusFromRpm: offline dc → OFFLINE; online+rpm → RUNNING; online+0 → IDLE', () => {
    expect(t.statusFromRpm('offline', 50)).toBe(t.STATUS.OFFLINE);
    expect(t.statusFromRpm('online', 50)).toBe(t.STATUS.RUNNING);
    expect(t.statusFromRpm('online', 0)).toBe(t.STATUS.IDLE);
  });
});

describe('normalizeTelemetry', () => {
  test('rejects missing machine_id', () => {
    const r = t.normalizeTelemetry({ rpm: 10 }, { source: t.SOURCES.ESP32_HTTP, now: NOW });
    expect(r.ok).toBe(false);
    expect(r.errors).toContain('MISSING_MACHINE_ID');
  });
  test('rejects invalid source', () => {
    const r = t.normalizeTelemetry({ machine_id: 'SJ03' }, { source: 'NOPE', now: NOW });
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toMatch(/INVALID_SOURCE/);
  });
  test('vendor cloud requires vendorKey', () => {
    const r = t.normalizeTelemetry({ machine_id: 'SJ03' }, { source: t.SOURCES.VENDOR_CLOUD, now: NOW });
    expect(r.ok).toBe(false);
    expect(r.errors).toContain('MISSING_VENDOR_KEY');
  });
  test('normalises a good ESP32 sample with freshness + label', () => {
    const r = t.normalizeTelemetry(
      { machine_id: 'SJ03', dc_status: 'online', rpm: 25, production_counter: 1200, timestamp: ago(20) },
      { source: t.SOURCES.ESP32_HTTP, now: NOW });
    expect(r.ok).toBe(true);
    expect(r.sample.source_label).toBe('ESP32_HTTP');
    expect(r.sample.status).toBe(t.STATUS.RUNNING);
    expect(r.sample.freshness).toBe(t.FRESHNESS.LIVE);
    expect(r.sample.production_counter).toBe(1200);
  });
  test('vendor sample gets VENDOR_CLOUD:<key> label', () => {
    const r = t.normalizeTelemetry(
      { machine_id: 'SJ03', status: 'RUNNING', observed_at: ago(10) },
      { source: t.SOURCES.VENDOR_CLOUD, vendorKey: 'ACME', now: NOW });
    expect(r.sample.source_label).toBe('VENDOR_CLOUD:ACME');
  });
});

describe('reconcile (multi-source, explicit precedence, no silent overwrite)', () => {
  const sample = (over) => ({
    machine_id: 'SJ03', source: t.SOURCES.ESP32_HTTP, source_label: 'ESP32_HTTP',
    status: t.STATUS.RUNNING, rpm: 20, production_counter: 100,
    freshness: t.FRESHNESS.LIVE, age_seconds: 10, ...over,
  });

  test('empty → OFFLINE/UNAVAILABLE', () => {
    const r = t.reconcile([]);
    expect(r.chosen).toBeNull();
    expect(r.status).toBe(t.STATUS.OFFLINE);
    expect(r.freshness).toBe(t.FRESHNESS.UNAVAILABLE);
  });
  test('ESP32 outranks VENDOR by default precedence', () => {
    const esp = sample({ source: t.SOURCES.ESP32_HTTP, source_label: 'ESP32_HTTP', status: t.STATUS.RUNNING });
    const ven = sample({ source: t.SOURCES.VENDOR_CLOUD, source_label: 'VENDOR_CLOUD:X', status: t.STATUS.STOPPED });
    const r = t.reconcile([ven, esp]);
    expect(r.chosen.source).toBe(t.SOURCES.ESP32_HTTP);
    expect(r.conflicts.some((c) => c.type === 'STATUS_DISAGREEMENT')).toBe(true);
  });
  test('configured primarySource wins over higher default precedence', () => {
    const esp = sample({ source: t.SOURCES.ESP32_HTTP, source_label: 'ESP32_HTTP' });
    const ven = sample({ source: t.SOURCES.VENDOR_CLOUD, source_label: 'VENDOR_CLOUD:X' });
    const r = t.reconcile([esp, ven], { primarySource: t.SOURCES.VENDOR_CLOUD });
    expect(r.chosen.source).toBe(t.SOURCES.VENDOR_CLOUD);
  });
  test('a chosen STALE sample is reported OFFLINE, never its stale live-status', () => {
    const stale = sample({ freshness: t.FRESHNESS.STALE, age_seconds: 9000, status: t.STATUS.RUNNING });
    const r = t.reconcile([stale]);
    expect(r.status).toBe(t.STATUS.OFFLINE);
    expect(r.freshness).toBe(t.FRESHNESS.STALE);
  });
  test('a fresher lower-precedence source is used when the higher one is stale', () => {
    const espStale = sample({ source: t.SOURCES.ESP32_HTTP, source_label: 'ESP32_HTTP', freshness: t.FRESHNESS.STALE, age_seconds: 9000 });
    const venLive = sample({ source: t.SOURCES.VENDOR_CLOUD, source_label: 'VENDOR_CLOUD:X', freshness: t.FRESHNESS.LIVE, age_seconds: 5 });
    const r = t.reconcile([espStale, venLive]);
    expect(r.chosen.source).toBe(t.SOURCES.VENDOR_CLOUD);
  });
  test('a small counter skew within the default tolerance is NOT flagged', () => {
    const a = sample({ source: t.SOURCES.ESP32_HTTP, source_label: 'ESP32_HTTP', production_counter: 100 });
    const b = sample({ source: t.SOURCES.VENDOR_CLOUD, source_label: 'VENDOR_CLOUD:X', production_counter: 103 });
    const r = t.reconcile([a, b]); // default tolerance (5) — 3 is within it
    expect(r.conflicts.some((c) => c.type === 'COUNTER_DISAGREEMENT')).toBe(false);
    expect(t.DEFAULT_COUNTER_TOLERANCE).toBe(5);
  });
  test('counter disagreement beyond tolerance is flagged, never summed', () => {
    const a = sample({ source: t.SOURCES.ESP32_HTTP, source_label: 'ESP32_HTTP', production_counter: 100 });
    const b = sample({ source: t.SOURCES.VENDOR_CLOUD, source_label: 'VENDOR_CLOUD:X', production_counter: 180 });
    const r = t.reconcile([a, b], { counterTolerance: 5 });
    const conflict = r.conflicts.find((c) => c.type === 'COUNTER_DISAGREEMENT');
    expect(conflict).toBeTruthy();
    expect(conflict.gap).toBe(80);
    // chosen keeps its OWN counter — not the sum
    expect(r.chosen.production_counter).toBe(100);
  });
});

describe('downtime de-duplication helpers', () => {
  test('dedupKey only for events with an external_ref', () => {
    expect(t.downtimeDedupKey({ source: 'VENDOR_CLOUD:X', external_ref: 'E1' })).toBe('VENDOR_CLOUD:X::E1');
    expect(t.downtimeDedupKey({ source: 'MANUAL' })).toBeNull();
  });
  test('intervalsOverlap detects overlap and open-ended events', () => {
    expect(t.intervalsOverlap('2026-12-02T09:00:00Z', '2026-12-02T09:30:00Z', '2026-12-02T09:15:00Z', '2026-12-02T10:00:00Z')).toBe(true);
    expect(t.intervalsOverlap('2026-12-02T09:00:00Z', null, '2026-12-02T11:00:00Z', null)).toBe(true); // both open
    expect(t.intervalsOverlap('2026-12-02T09:00:00Z', '2026-12-02T09:10:00Z', '2026-12-02T09:20:00Z', '2026-12-02T09:30:00Z')).toBe(false);
  });
  test('exact external_ref match is a hard duplicate', () => {
    const cand = { machine_id: 'SJ03', source: 'VENDOR_CLOUD:X', external_ref: 'E1', start_time: '2026-12-02T09:00:00Z' };
    const existing = [{ machine_id: 'SJ03', source: 'VENDOR_CLOUD:X', external_ref: 'E1', start_time: '2026-12-02T08:00:00Z' }];
    expect(t.findDowntimeDuplicate(cand, existing).kind).toBe('EXACT_REF');
  });
  test('time overlap on same machine is a soft duplicate (flag for review)', () => {
    const cand = { machine_id: 'SJ03', source: 'VENDOR_CLOUD:X', external_ref: 'E2', start_time: '2026-12-02T09:05:00Z', end_time: '2026-12-02T09:25:00Z' };
    const existing = [{ machine_id: 'SJ03', source: 'MANUAL', start_time: '2026-12-02T09:00:00Z', end_time: '2026-12-02T09:30:00Z', id: 7 }];
    const r = t.findDowntimeDuplicate(cand, existing);
    expect(r.duplicate).toBe(true);
    expect(r.kind).toBe('TIME_OVERLAP');
    expect(r.matchedId).toBe(7);
  });
  test('different machine, no ref match → not a duplicate', () => {
    const cand = { machine_id: 'SJ03', start_time: '2026-12-02T09:05:00Z', end_time: '2026-12-02T09:25:00Z' };
    const existing = [{ machine_id: 'RB01', start_time: '2026-12-02T09:00:00Z', end_time: '2026-12-02T09:30:00Z' }];
    expect(t.findDowntimeDuplicate(cand, existing).duplicate).toBe(false);
  });
});
