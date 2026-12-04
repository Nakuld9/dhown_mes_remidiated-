// Manual production — pure validation + lifecycle-transition unit tests (no DB).
// Milestone 107, Phase 11. These exercise the exported pure helpers directly.

const mp = require('../src/lib/manual-production');
const { validateShape, deriveTotals, canTransition, nextStatus } = mp;

const base = () => ({ machine_id: 'SJ01', shift: 'D', record_date: '2026-01-01', total_weight_kg: 10 });

describe('validateShape — required fields', () => {
  test('a valid total-only body passes', () => {
    expect(validateShape(base())).toEqual([]);
  });
  test('missing machine_id is rejected', () => {
    const e = validateShape({ ...base(), machine_id: '' });
    expect(e).toContain('machine_id is required');
  });
  test('shift must be D/N/C', () => {
    expect(validateShape({ ...base(), shift: 'A' })).toContain('shift must be one of D, N, C');
    expect(validateShape({ ...base(), shift: 'X' }).length).toBeGreaterThan(0);
    ['D', 'N', 'C'].forEach((s) => expect(validateShape({ ...base(), shift: s })).toEqual([]));
  });
  test('record_date must be present and well-formed', () => {
    expect(validateShape({ ...base(), record_date: undefined })).toContain('record_date (YYYY-MM-DD) is required');
    expect(validateShape({ ...base(), record_date: '01-01-2026' }).length).toBeGreaterThan(0);
  });
  test('future record_date is rejected', () => {
    const future = new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10);
    expect(validateShape({ ...base(), record_date: future })).toContain('record_date cannot be in the future');
  });
});

describe('validateShape — quantities', () => {
  test('non-positive total is rejected', () => {
    expect(validateShape({ ...base(), total_weight_kg: 0 })).toContain('total_weight_kg must be greater than 0');
    expect(validateShape({ ...base(), total_weight_kg: -5 })).toContain('total_weight_kg must be greater than 0');
  });
  test('negative / non-integer roll_count is rejected', () => {
    expect(validateShape({ ...base(), roll_count: -1 })).toContain('roll_count must be a non-negative integer');
    expect(validateShape({ ...base(), roll_count: 2.5 })).toContain('roll_count must be a non-negative integer');
  });
  test('per-roll weights must each be positive', () => {
    const e = validateShape({ machine_id: 'SJ01', shift: 'D', record_date: '2026-01-01', roll_details: [{ weight_kg: 10 }, { weight_kg: 0 }] });
    expect(e).toContain('each roll weight must be greater than 0');
  });
  test('roll_count must match number of roll_details when both supplied', () => {
    const e = validateShape({ machine_id: 'SJ01', shift: 'D', record_date: '2026-01-01', roll_count: 5, roll_details: [{ weight_kg: 10 }, { weight_kg: 11 }] });
    expect(e).toContain('roll_count must match the number of roll_details');
  });
  test('end_time must be after start_time', () => {
    const e = validateShape({ ...base(), start_time: '2026-01-01T10:00', end_time: '2026-01-01T09:00' });
    expect(e).toContain('end_time must be after start_time');
  });
});

describe('deriveTotals — per-roll weights are authoritative', () => {
  test('sum + count derived from roll_details', () => {
    const d = deriveTotals({ roll_details: [{ weight_kg: 12.5 }, { weight_kg: 11 }] });
    expect(d.rollCount).toBe(2);
    expect(d.totalWeight).toBe(23.5);
    expect(d.fromDetails).toBe(true);
  });
  test('falls back to provided total when no details', () => {
    const d = deriveTotals({ total_weight_kg: 40, roll_count: 3 });
    expect(d.totalWeight).toBe(40);
    expect(d.rollCount).toBe(3);
    expect(d.rollDetails).toBeNull();
  });
});

describe('lifecycle transitions', () => {
  test('DRAFT can submit/update, cannot approve', () => {
    expect(canTransition('DRAFT', 'submit')).toBe(true);
    expect(canTransition('DRAFT', 'update')).toBe(true);
    expect(canTransition('DRAFT', 'approve')).toBe(false);
    expect(nextStatus('DRAFT', 'submit')).toBe('SUBMITTED');
  });
  test('SUBMITTED can approve/reject/request_correction, not update', () => {
    expect(canTransition('SUBMITTED', 'approve')).toBe(true);
    expect(canTransition('SUBMITTED', 'reject')).toBe(true);
    expect(canTransition('SUBMITTED', 'request_correction')).toBe(true);
    expect(canTransition('SUBMITTED', 'update')).toBe(false);
    expect(nextStatus('SUBMITTED', 'approve')).toBe('APPROVED');
  });
  test('APPROVED is locked except correct', () => {
    expect(canTransition('APPROVED', 'update')).toBe(false);
    expect(canTransition('APPROVED', 'approve')).toBe(false);
    expect(canTransition('APPROVED', 'correct')).toBe(true);
    expect(nextStatus('APPROVED', 'correct')).toBe('SUPERSEDED');
  });
  test('REJECTED and SUPERSEDED are terminal', () => {
    ['approve', 'submit', 'update', 'correct', 'reject'].forEach((a) => {
      expect(canTransition('REJECTED', a)).toBe(false);
      expect(canTransition('SUPERSEDED', a)).toBe(false);
    });
  });
  test('CORRECTION_REQUESTED is editable and re-submittable', () => {
    expect(canTransition('CORRECTION_REQUESTED', 'update')).toBe(true);
    expect(canTransition('CORRECTION_REQUESTED', 'submit')).toBe(true);
  });
});
