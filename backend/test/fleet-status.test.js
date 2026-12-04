// Canonical fleet-status calculation — the ONE machine-status source shared by
// the Main, Operations and TV dashboards. These lock in the classification rules
// and the active-machine denominator so the surfaces can never drift apart.

const fs = require('../src/lib/machine/fleet-status');
const t = require('../src/lib/machine/telemetry');

const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const ago = (sec) => new Date(NOW - sec * 1000).toISOString();

describe('fleet-status.classifyMachineStatus', () => {
  test('inactive machine → INACTIVE (regardless of telemetry)', () => {
    expect(fs.classifyMachineStatus({ active: false, dc_status: 'online', rpm: 50, last_data_at: ago(5) }, NOW)).toBe('INACTIVE');
  });

  test('open downtime → DOWNTIME (outranks live telemetry)', () => {
    expect(fs.classifyMachineStatus({ active: true, downtime_id: 7, dc_status: 'online', rpm: 50, last_data_at: ago(5) }, NOW)).toBe('DOWNTIME');
  });

  test('live + online + rpm>0 → RUNNING', () => {
    expect(fs.classifyMachineStatus({ active: true, dc_status: 'online', rpm: 42, last_data_at: ago(10) }, NOW)).toBe('RUNNING');
  });

  test('live + online + rpm==0 → IDLE', () => {
    expect(fs.classifyMachineStatus({ active: true, dc_status: 'online', rpm: 0, last_data_at: ago(10) }, NOW)).toBe('IDLE');
  });

  test('live + not online → OFFLINE', () => {
    expect(fs.classifyMachineStatus({ active: true, dc_status: 'offline', rpm: 0, last_data_at: ago(10) }, NOW)).toBe('OFFLINE');
  });

  test('stale telemetry → OFFLINE (never shown as live)', () => {
    expect(fs.classifyMachineStatus({ active: true, dc_status: 'online', rpm: 99, last_data_at: ago(3600) }, NOW)).toBe('OFFLINE');
  });

  test('configured MAINTENANCE with no live data → MAINTENANCE', () => {
    expect(fs.classifyMachineStatus({ active: true, machine_status: 'MAINTENANCE', last_data_at: null }, NOW)).toBe('MAINTENANCE');
  });

  test('no telemetry at all → OFFLINE', () => {
    expect(fs.classifyMachineStatus({ active: true, last_data_at: null }, NOW)).toBe('OFFLINE');
  });
});

describe('fleet-status.tally — active-machine denominator', () => {
  test('counts over active machines; inactive reported separately, never inflating tallies', () => {
    const machines = [
      { status: 'RUNNING' }, { status: 'RUNNING' },
      { status: 'IDLE' },
      { status: 'STOPPED' },
      { status: 'DOWNTIME' },
      { status: 'MAINTENANCE' },
      { status: 'OFFLINE' }, { status: 'OFFLINE' },
      { status: 'INACTIVE' }, { status: 'INACTIVE' },
    ];
    const c = fs.tally(machines);
    expect(c.RUNNING).toBe(2);
    expect(c.IDLE).toBe(1);
    expect(c.STOPPED).toBe(1);
    expect(c.DOWNTIME).toBe(1);
    expect(c.MAINTENANCE).toBe(1);
    expect(c.OFFLINE).toBe(2);
    expect(c.inactive).toBe(2);
    expect(c.active_total).toBe(8); // 10 total − 2 inactive
    expect(c.total).toBe(c.active_total);
    // Denominator excludes inactive by construction.
    const summed = c.RUNNING + c.IDLE + c.STOPPED + c.DOWNTIME + c.MAINTENANCE + c.OFFLINE;
    expect(summed).toBe(c.active_total);
  });
});

describe('fleet-status.displaySource — ESP32 is retired, never shown as live', () => {
  test('ESP32 collapses to manual-only (no live ESP32 feed implied)', () => {
    const d = fs.displaySource(t.SOURCES.ESP32_HTTP);
    expect(d.source).toBe(t.SOURCES.MANUAL);
    expect(d.state).toBe('MANUAL_ONLY');
    expect(d.configured).toBe(t.SOURCES.ESP32_HTTP); // master record preserved
  });

  test('MANUAL is the current active source', () => {
    const d = fs.displaySource(t.SOURCES.MANUAL);
    expect(d.source).toBe(t.SOURCES.MANUAL);
    expect(d.state).toBe('ACTIVE');
  });

  test('VENDOR_CLOUD is a future integration', () => {
    expect(fs.displaySource(t.SOURCES.VENDOR_CLOUD).state).toBe('FUTURE');
  });

  test('unknown/blank method → manual-only', () => {
    expect(fs.displaySource('').state).toBe('MANUAL_ONLY');
    expect(fs.displaySource('WHATEVER').state).toBe('MANUAL_ONLY');
  });
});
