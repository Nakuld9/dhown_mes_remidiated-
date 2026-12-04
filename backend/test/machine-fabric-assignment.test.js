// Fabric-assignment lifecycle planner — pure unit tests. Milestone 105, Phase 3.

const fa = require('../src/lib/machine/fabric-assignment');

const ITEM = { item_id: 42, item_code: 'FG-001', item_name: 'Single Jersey 160gsm' };
const ITEM2 = { item_id: 43, item_code: 'FG-002', item_name: 'Rib 2x2' };
const NOW = '2026-12-02T10:00:00.000Z';

describe('planAssign — start (no current)', () => {
  test('opens a new RUNNING assignment linked by item_id', () => {
    const r = fa.planAssign(null, { machine_id: 'SJ03', item: ITEM, now: NOW });
    expect(r.ok).toBe(true);
    expect(r.ops.close).toBeNull();
    expect(r.ops.open.item_id).toBe(42);
    expect(r.ops.open.previous_assignment_id).toBeNull();
    expect(r.ops.setCurrent).toEqual({ machine_id: 'SJ03', fabric: 'Single Jersey 160gsm', fabric_item_id: 42 });
  });
  test('passes through operator + production_ref + expected_qty when supplied', () => {
    const r = fa.planAssign(null, {
      machine_id: 'SJ03', item: ITEM, now: NOW,
      operator: { operator_id: 5, operator_name: 'Asha' }, production_ref: 'JOB-9', expected_qty_kg: 120,
    });
    expect(r.ops.open.operator_id).toBe(5);
    expect(r.ops.open.production_ref).toBe('JOB-9');
    expect(r.ops.open.expected_qty_kg).toBe(120);
  });
  test('never invents a production quantity (absent → null)', () => {
    const r = fa.planAssign(null, { machine_id: 'SJ03', item: ITEM, now: NOW });
    expect(r.ops.open.expected_qty_kg).toBeNull();
  });
});

describe('planAssign — change (current running)', () => {
  const current = { assignment_id: 100, item_id: 42, status: 'RUNNING' };
  test('closes the current (CHANGED) and opens the new, linking previous', () => {
    const r = fa.planAssign(current, { machine_id: 'SJ03', item: ITEM2, now: NOW });
    expect(r.ops.close).toEqual({ assignment_id: 100, status: 'CHANGED', ended_at: NOW });
    expect(r.ops.open.item_id).toBe(43);
    expect(r.ops.open.previous_assignment_id).toBe(100);
  });
  test('assigning the SAME item again is an idempotent no-op', () => {
    const r = fa.planAssign(current, { machine_id: 'SJ03', item: ITEM, now: NOW });
    expect(r.ok).toBe(true);
    expect(r.noop).toBe(true);
    expect(r.ops).toBeNull();
  });
  test('force re-assign of same item is NOT a no-op', () => {
    const r = fa.planAssign(current, { machine_id: 'SJ03', item: ITEM, now: NOW, force: true });
    expect(r.noop).toBe(false);
    expect(r.ops.close.assignment_id).toBe(100);
  });
});

describe('planAssign — errors', () => {
  test('missing machine_id', () => {
    const r = fa.planAssign(null, { item: ITEM });
    expect(r.ok).toBe(false);
    expect(r.errors).toContain('MISSING_MACHINE_ID');
  });
  test('missing / unknown item', () => {
    const r = fa.planAssign(null, { machine_id: 'SJ03' });
    expect(r.ok).toBe(false);
    expect(r.errors).toContain('MISSING_OR_UNKNOWN_ITEM');
  });
  test('invalid expected qty rejected', () => {
    const r = fa.planAssign(null, { machine_id: 'SJ03', item: ITEM, expected_qty_kg: 'lots' });
    expect(r.ok).toBe(false);
    expect(r.errors).toContain('INVALID_EXPECTED_QTY');
  });
  test('non-integer operator_id rejected as 400 (not a DB 500)', () => {
    const r = fa.planAssign(null, { machine_id: 'SJ03', item: ITEM, operator: { operator_id: 'OP-101' } });
    expect(r.ok).toBe(false);
    expect(r.errors).toContain('INVALID_OPERATOR_ID');
  });
  test('integer operator_id accepted and passed through', () => {
    const r = fa.planAssign(null, { machine_id: 'SJ03', item: ITEM, operator: { operator_id: '22', operator_name: 'Asha' }, now: NOW });
    expect(r.ok).toBe(true);
    expect(r.ops.open.operator_id).toBe(22);
  });
  test('empty operator_id is simply omitted (optional field)', () => {
    const r = fa.planAssign(null, { machine_id: 'SJ03', item: ITEM, operator: { operator_id: '' }, now: NOW });
    expect(r.ok).toBe(true);
    expect(r.ops.open.operator_id).toBeNull();
  });
});

describe('planClose', () => {
  const current = { assignment_id: 100, item_id: 42, status: 'RUNNING' };
  test('stop → STOPPED', () => {
    const r = fa.planClose(current, { machine_id: 'SJ03', action: 'stop', now: NOW });
    expect(r.ok).toBe(true);
    expect(r.ops.close).toEqual({ assignment_id: 100, status: 'STOPPED', ended_at: NOW });
  });
  test('complete → COMPLETED', () => {
    const r = fa.planClose(current, { machine_id: 'SJ03', action: 'complete', now: NOW });
    expect(r.ops.close.status).toBe('COMPLETED');
  });
  test('no open assignment → error', () => {
    const r = fa.planClose(null, { machine_id: 'SJ03', action: 'stop' });
    expect(r.ok).toBe(false);
    expect(r.errors).toContain('NO_OPEN_ASSIGNMENT');
  });
  test('invalid action → error', () => {
    const r = fa.planClose(current, { machine_id: 'SJ03', action: 'spin' });
    expect(r.ok).toBe(false);
    expect(r.errors).toContain('INVALID_ACTION');
  });
});
