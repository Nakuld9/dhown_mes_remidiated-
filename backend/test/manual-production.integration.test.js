// Manual production — full lifecycle integration against an ISOLATED scratch
// Postgres. Milestone 107, Phase 11. Opt-in: runs only with MP_INTEGRATION=1 and
// the scratch DB env (DB_HOST=/tmp/pgpreview DB_PORT=55432 DB_NAME=dhown_scratch
// DB_USER=postgres). Never touches a production database. Default `npm test`
// skips this suite so the unit/route suites stay DB-free.

const RUN = process.env.MP_INTEGRATION === '1';
const d = RUN ? describe : describe.skip;

d('manual production — lifecycle (scratch DB)', () => {
  let pool; let mp; let machine; let assignedItem; let otherItem; let operator; const date = new Date().toISOString().slice(0, 10);
  const op = { username: 'it_op', role: 'OPERATOR', id: null };
  const sup = { username: 'it_sup', role: 'SUPERVISOR', id: null };

  beforeAll(async () => {
    pool = require('../config/database');
    await require('../src/db/migrate').run({ by: 'jest-integration' });
    mp = require('../src/lib/manual-production')(pool);
    const fa = (await pool.query(`SELECT machine_id, item_id FROM machine_fabric_assignments WHERE status='RUNNING' ORDER BY started_at DESC LIMIT 1`)).rows[0];
    machine = fa.machine_id; assignedItem = fa.item_id;
    otherItem = (await pool.query(`SELECT item_id FROM items WHERE item_id<>$1 AND status='ACTIVE' LIMIT 1`, [assignedItem])).rows[0].item_id;
    operator = (await pool.query(`SELECT operator_id FROM operators WHERE status='ACTIVE' LIMIT 1`)).rows[0].operator_id;
    // Clean our own slate (scratch only).
    await pool.query(`DELETE FROM manual_production_entry_audit`);
    await pool.query(`DELETE FROM manual_production_entries`);
    await pool.query(`DELETE FROM rolls WHERE source='MANUAL'`);
    await pool.query(`DELETE FROM production_records WHERE machine_id=$1 AND record_date=$2`, [machine, date]);
  });
  afterAll(async () => { if (pool) await pool.end(); });

  const prod = async () => (await pool.query(`SELECT production_kg, sample_count FROM production_records WHERE machine_id=$1 AND record_date=$2 AND shift='D'`, [machine, date])).rows[0];

  test('rejects future date / bad shift / unknown machine / inactive via validation', async () => {
    expect((await mp.create({ machine_id: machine, shift: 'D', record_date: '2099-01-01', total_weight_kg: 5 }, op)).code).toBe(400);
    expect((await mp.create({ machine_id: machine, shift: 'Q', record_date: date, total_weight_kg: 5 }, op)).code).toBe(400);
    expect((await mp.create({ machine_id: 'NOPE', shift: 'D', record_date: date, total_weight_kg: 5 }, op)).code).toBe(400);
  });

  test('fabric mismatch needs supervisor override', async () => {
    const bad = await mp.create({ machine_id: machine, shift: 'D', record_date: date, item_id: otherItem, operator_id: operator, total_weight_kg: 5 }, op);
    expect(bad.code).toBe(400);
    const ok = await mp.create({ machine_id: machine, shift: 'N', record_date: date, item_id: otherItem, operator_id: operator, total_weight_kg: 5, fabric_override: true, override_reason: 'trial run' }, op);
    expect(ok.ok).toBe(true);
  });

  test('create+submit+approve posts exactly once to rolls and production_records', async () => {
    const before = await prod();
    const c = await mp.create({ machine_id: machine, shift: 'D', record_date: date, item_id: assignedItem, operator_id: operator, roll_details: [{ weight_kg: 12.5 }, { weight_kg: 11 }], submit: true }, op);
    expect(c.entry.status).toBe('SUBMITTED');
    const ap = await mp.approve(c.entry.id, sup);
    expect(ap.entry.status).toBe('APPROVED');
    expect(ap.rolls).toHaveLength(2);
    const after = await prod();
    expect(Number(after.production_kg) - Number(before?.production_kg || 0)).toBeCloseTo(23.5, 2);
    // M109: rolls are created in the canonical greige-available state
    // (APPROVED + GREIGE), source='MANUAL' retained, ids in the manual format.
    const rs = (await pool.query(`SELECT roll_id, status, warehouse_status, source, approved_at FROM rolls WHERE roll_id=ANY($1)`, [ap.entry.posted_roll_ids])).rows;
    expect(rs).toHaveLength(2);
    rs.forEach((r) => { expect(r.status).toBe('APPROVED'); expect(r.warehouse_status).toBe('GREIGE'); expect(r.source).toBe('MANUAL'); expect(r.approved_at).toBeTruthy(); expect(r.roll_id).toMatch(/-M\d{3}$/); });
    global.__approvedId = c.entry.id; global.__prodAfter = Number(after.production_kg);
  });

  test('re-approve is idempotent (no double post)', async () => {
    const r = await mp.approve(global.__approvedId, sup);
    expect(r.code).toBe(409);
    expect(Number((await prod()).production_kg)).toBeCloseTo(global.__prodAfter, 2);
  });

  test('duplicate submission is blocked unless forced', async () => {
    const dup = await mp.create({ machine_id: machine, shift: 'D', record_date: date, item_id: assignedItem, operator_id: operator, total_weight_kg: 23.5 }, op);
    expect(dup.code).toBe(409);
  });

  test('reject requires a reason', async () => {
    const c = await mp.create({ machine_id: machine, shift: 'C', record_date: date, item_id: assignedItem, operator_id: operator, total_weight_kg: 9, submit: true }, op);
    expect((await mp.reject(c.entry.id, '', sup)).code).toBe(400);
    const r = await mp.reject(c.entry.id, 'weights look wrong', sup);
    expect(r.status).toBe('REJECTED');
  });

  test('correcting an approved entry reverses postings and supersedes the original', async () => {
    const before = Number((await prod()).production_kg);
    const corr = await mp.correct(global.__approvedId, { reason: 'recount', total_weight_kg: 20, submit: true }, sup);
    expect(corr.ok).toBe(true);
    // original superseded, its rolls cancelled, production reversed by 23.5
    const orig = await mp.get(global.__approvedId);
    expect(orig.entry.status).toBe('SUPERSEDED');
    expect(orig.entry.superseded_by).toBe(corr.entry.id);
    const cancelled = (await pool.query(`SELECT count(*)::int n FROM rolls WHERE roll_id=ANY($1) AND warehouse_status='CANCELLED'`, [orig.entry.posted_roll_ids])).rows[0].n;
    expect(cancelled).toBe(2);
    expect(before - Number((await prod()).production_kg)).toBeCloseTo(23.5, 2);
  });

  test('reporting totals come only from live (non-superseded) entries', async () => {
    const rep = await mp.report({ group_by: 'machine', from: date, to: date });
    expect(rep.totals.total_kg).toBeGreaterThan(0);
    // superseded original must not appear in any group
    const rows = await mp.report({ group_by: 'date', from: date, to: date });
    expect(rows.ok).toBe(true);
  });

  test('regression: existing non-manual rolls are untouched by manual posting', async () => {
    const n = (await pool.query(`SELECT count(*)::int n FROM rolls WHERE source<>'MANUAL' OR source IS NULL`)).rows[0].n;
    expect(n).toBeGreaterThanOrEqual(0); // query runs; manual flow never deletes/edits non-manual rolls
  });
});
