// Machine Master validation — pure unit tests. Milestone 105, Phase 2.

const v = require('../src/lib/machine/machine-validation');

describe('validateMachineCreate', () => {
  const base = { machine_id: 'SJ20', machine_name: 'Santoni 20' };

  test('accepts a minimal valid machine', () => {
    const r = v.validateMachineCreate(base, { existingIds: [], existingSerials: [] });
    expect(r.ok).toBe(true);
    expect(r.machine_id).toBe('SJ20');
  });
  test('requires machine_id and machine_name', () => {
    const r = v.validateMachineCreate({}, {});
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual(expect.arrayContaining(['MISSING_MACHINE_ID', 'MISSING_MACHINE_NAME']));
  });
  test('rejects duplicate machine_id (PK)', () => {
    const r = v.validateMachineCreate(base, { existingIds: ['SJ20'] });
    expect(r.ok).toBe(false);
    expect(r.errors).toContain('DUPLICATE_MACHINE_ID');
  });
  test('rejects duplicate non-empty serial_number', () => {
    const r = v.validateMachineCreate({ ...base, serial_number: 'SN-1' }, { existingIds: [], existingSerials: ['SN-1'] });
    expect(r.ok).toBe(false);
    expect(r.errors).toContain('DUPLICATE_SERIAL_NUMBER');
  });
  test('empty serial does NOT collide with existing empty serials', () => {
    const r = v.validateMachineCreate({ ...base, serial_number: '' }, { existingIds: [], existingSerials: [''] });
    expect(r.ok).toBe(true);
  });
  test('rejects bad machine_id format', () => {
    const r = v.validateMachineCreate({ ...base, machine_id: 'SJ 20!' }, {});
    expect(r.ok).toBe(false);
    expect(r.errors).toContain('INVALID_MACHINE_ID_FORMAT');
  });
  test('coerces numeric + date fields, rejects malformed numbers', () => {
    const ok = v.validateMachineCreate({ ...base, gauge: '28', diameter: '34', commissioning_date: '2026-01-15' }, {});
    expect(ok.ok).toBe(true);
    expect(ok.value.gauge).toBe(28);
    expect(ok.value.commissioning_date).toBe('2026-01-15');
    const bad = v.validateMachineCreate({ ...base, gauge: 'abc' }, {});
    expect(bad.ok).toBe(false);
    expect(bad.errors).toContain('INVALID_GAUGE');
  });
  test('rejects negative numeric values', () => {
    const r = v.validateMachineCreate({ ...base, feeders: -4 }, {});
    expect(r.ok).toBe(false);
    expect(r.errors).toContain('NEGATIVE_FEEDERS');
  });
  test('validates data_collection_method against the allowed set', () => {
    expect(v.validateMachineCreate({ ...base, data_collection_method: 'ESP32_HTTP' }, {}).ok).toBe(true);
    const bad = v.validateMachineCreate({ ...base, data_collection_method: 'CARRIER_PIGEON' }, {});
    expect(bad.ok).toBe(false);
    expect(bad.errors).toContain('INVALID_DATA_COLLECTION_METHOD');
  });
  test('ignores unknown/non-whitelisted keys', () => {
    const r = v.validateMachineCreate({ ...base, drop_table: 'x', password: 'y' }, {});
    expect(r.ok).toBe(true);
    expect(r.value).not.toHaveProperty('drop_table');
    expect(r.value).not.toHaveProperty('password');
  });
  test('does not re-create the machine_id as a settable column', () => {
    const r = v.validateMachineCreate(base, {});
    expect(r.value).not.toHaveProperty('machine_id');
  });
});

describe('validateMachineUpdate', () => {
  test('whitelists only present fields', () => {
    const r = v.validateMachineUpdate({ machine_name: 'X', rpm_target: '400', bogus: 1 });
    expect(r.ok).toBe(true);
    expect(r.value).toEqual({ machine_name: 'X', rpm_target: 400 });
  });
  test('empty update rejected', () => {
    expect(v.validateMachineUpdate({}).ok).toBe(false);
    expect(v.validateMachineUpdate({ bogus: 1 }).ok).toBe(false);
  });
  test('machine_id is not updatable', () => {
    const r = v.validateMachineUpdate({ machine_id: 'NEW', machine_name: 'X' });
    expect(r.value).not.toHaveProperty('machine_id');
  });
  test('propagates coercion errors', () => {
    const r = v.validateMachineUpdate({ gauge: 'nope' });
    expect(r.ok).toBe(false);
    expect(r.errors).toContain('INVALID_GAUGE');
  });
});
