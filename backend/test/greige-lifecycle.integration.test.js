// M109 — greige stock lifecycle & reconciliation integration tests, against an
// ISOLATED scratch Postgres. Opt-in: runs only with MP_INTEGRATION=1 and the
// scratch DB env (DB_HOST=/tmp/pgpreview DB_PORT=55432 DB_NAME=dhown_scratch
// DB_USER=postgres). Never touches a production DB.
//
// These assert the UNIFIED greige lifecycle after the F-11/F-12 fix: manual
// production rolls are created in the canonical greige-available state
// (status='APPROVED', warehouse_status='GREIGE'), reconcile across every stock
// view, are selectable for dispatch & subcontracting, are correctly excluded
// from yarn-variance costing, and the historical backfill migration is safe.

const RUN = process.env.MP_INTEGRATION === '1';
const d = RUN ? describe : describe.skip;

d('M109 greige lifecycle (scratch DB)', () => {
  let pool; let mp; let greige; let dispatch; let costing; let dash;
  let machine; let item; let operator; let partnerId;
  const date = new Date().toISOString().slice(0, 10);
  const op = { username: 'm109_op', role: 'OPERATOR' };
  const sup = { username: 'm109_sup', role: 'SUPERVISOR' };

  // Insert a legacy LIVE (non-manual) approved greige roll directly, as the
  // live collector path produces them. Returns the roll_id.
  const insertLiveRoll = async (kg, fabric = 'LEGACY-FAB') => {
    const id = `LIVE-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    await pool.query(
      `INSERT INTO rolls (roll_id, machine_id, fabric_type, shift, actual_weight_kg,
                          status, warehouse_status, quarantine_status, source,
                          created_at, closed_at, approved_at)
       VALUES ($1,$2,$3,'D',$4,'APPROVED','GREIGE','NONE',NULL,
               $5::timestamp,$5::timestamp,$5::timestamp)`,
      [id, machine, fabric, kg, `${date} 09:00:00`]);
    return id;
  };

  // Insert a LEGACY MANUAL roll in the OLD divergent state (CLOSED/IN_STOCK),
  // to exercise the backfill migration. Returns the roll_id.
  const insertLegacyManualRoll = async (kg) => {
    const id = `OLDMAN-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    await pool.query(
      `INSERT INTO rolls (roll_id, machine_id, fabric_type, shift, actual_weight_kg,
                          status, warehouse_status, quarantine_status, source,
                          created_at, closed_at)
       VALUES ($1,$2,'OLD-FAB','D',$3,'CLOSED','IN_STOCK','NONE','MANUAL',
               $4::timestamp,$4::timestamp)`,
      [id, machine, kg, `${date} 08:00:00`]);
    return id;
  };

  const makeManualRoll = async (kg) => {
    const c = await mp.create({ machine_id: machine, shift: 'D', record_date: date, item_id: item, operator_id: operator, total_weight_kg: kg, roll_count: 1, submit: true }, op);
    const ap = await mp.approve(c.entry.id, sup);
    return ap.entry.posted_roll_ids[0];
  };

  const greigeAvailKg = async () => Number((await pool.query(
    `SELECT COALESCE(SUM(actual_weight_kg),0) kg FROM rolls
      WHERE status='APPROVED' AND (warehouse_status IS NULL OR warehouse_status='GREIGE')
        AND COALESCE(quarantine_status,'NONE')='NONE'`)).rows[0].kg);

  const cleanTest = async () => {
    await pool.query(`DELETE FROM manual_production_entry_audit`);
    await pool.query(`DELETE FROM manual_production_entries`);
    await pool.query(`DELETE FROM dispatch_items WHERE roll_id LIKE 'LIVE-%' OR roll_id LIKE 'OLDMAN-%' OR roll_id LIKE '%-M%'`);
    await pool.query(`DELETE FROM batch_rolls WHERE roll_id LIKE 'LIVE-%' OR roll_id LIKE 'OLDMAN-%' OR roll_id LIKE '%-M%'`);
    await pool.query(`DELETE FROM rolls WHERE source='MANUAL' OR roll_id LIKE 'LIVE-%' OR roll_id LIKE 'OLDMAN-%'`);
    await pool.query(`DELETE FROM batches WHERE batch_number LIKE 'M109-B%'`);
    await pool.query(`DELETE FROM production_records WHERE machine_id=$1 AND record_date=$2`, [machine, date]);
  };

  beforeAll(async () => {
    pool = require('../config/database');
    await require('../src/db/migrate').run({ by: 'm109' });
    mp = require('../src/lib/manual-production')(pool);
    greige = require('../src/repositories/greige.repository')(pool);
    dispatch = require('../src/repositories/dispatch.repository')(pool, { postToLedger: async () => {} });
    costing = require('../src/repositories/costing.repository')(pool);
    dash = require('../src/lib/dashboard-kpi')(pool);
    // The dispatch QC gate reads quality_inspections; ensure it exists on scratch
    // (part of the real schema) so the full dispatch code path runs. Empty table =
    // no inspection on a manual roll = passes the gate, the realistic case.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS quality_inspections (
        inspection_id SERIAL PRIMARY KEY,
        roll_id VARCHAR(50),
        passed BOOLEAN,
        grade VARCHAR(10),
        defect_type VARCHAR(50),
        defect_severity VARCHAR(20),
        inspection_date DATE
      )`);
    const fa = (await pool.query(`SELECT machine_id, item_id FROM machine_fabric_assignments WHERE status='RUNNING' LIMIT 1`)).rows[0];
    machine = fa.machine_id; item = fa.item_id;
    operator = (await pool.query(`SELECT operator_id FROM operators WHERE status='ACTIVE' LIMIT 1`)).rows[0].operator_id;
    // Ensure a partner exists for dispatch (mandatory partner identity).
    const p = await pool.query(`SELECT partner_id FROM partners WHERE is_active=true LIMIT 1`);
    if (p.rows.length) partnerId = p.rows[0].partner_id;
    else partnerId = (await pool.query(
      `INSERT INTO partners (partner_code, company_name, is_active) VALUES ('M109BUYER', 'M109 Test Buyer', true) RETURNING partner_id`)).rows[0].partner_id;
    await cleanTest();
  });
  afterAll(async () => { if (pool) await pool.end(); });

  // Helper: dispatch a single greige roll through the real repository path.
  const dispatchRoll = async (roll_id, kg) => dispatch.createDispatch({
    dispatch_number: `DN-${Date.now()}-${Math.floor(Math.random() * 1e5)}`,
    customer_name: 'M109 Test Buyer', dispatch_date: date, dispatch_type: 'GREIGE',
    items: [{ roll_id, weight_kg: kg }],
    priced: [{ rate: null, gst: null, taxable: null, gstAmt: null, total: null }],
    total_kg: Number(kg), hasPricing: false, totTaxable: 0, totGst: 0,
    username: sup.username, partner_id: partnerId,
  });

  // ── F-11: one consistent "greige on hand" across every view ──────────────

  test('S1 manual greige roll appears in the greige warehouse view', async () => {
    await cleanTest();
    await makeManualRoll(20);
    const list = (await greige.list()).rows;
    const manual = list.filter(r => r.source === 'MANUAL');
    expect(manual.length).toBe(1);
    expect(Number(manual[0].actual_weight_kg)).toBeCloseTo(20, 2);
  });

  test('S2 manual greige roll is counted in greige summary totals', async () => {
    await cleanTest();
    await makeManualRoll(18.5);
    const tot = (await greige.summaryTotals()).rows[0];
    expect(Number(tot.total_kg)).toBeCloseTo(18.5, 2);
    expect(Number(tot.roll_count)).toBe(1);
  });

  test('S3 manual greige is included in on-hand greige inventory total', async () => {
    await cleanTest();
    await insertLiveRoll(10);
    await makeManualRoll(15);
    expect(await greigeAvailKg()).toBeCloseTo(25, 2); // live 10 + manual 15
  });

  test('S4 dashboard KPI greige == greige warehouse total (no divergence)', async () => {
    await cleanTest();
    await insertLiveRoll(12);
    await makeManualRoll(8);
    const kpi = (await dash.operations()).inventory.greige_kg;
    const view = Number((await greige.summaryTotals()).rows[0].total_kg);
    expect(kpi).toBeCloseTo(view, 2);
    expect(kpi).toBeCloseTo(20, 2);
  });

  // ── F-12: eligible rolls selectable; ineligible excluded ──────────────────

  test('S5 legacy live APPROVED greige rolls remain selectable (preserved)', async () => {
    await cleanTest();
    const liveId = await insertLiveRoll(22);
    const ids = (await greige.list()).rows.map(r => r.roll_id);
    expect(ids).toContain(liveId);
  });

  test('S6 manual greige roll is selectable in the dispatch/subcontract picker', async () => {
    await cleanTest();
    const manId = await makeManualRoll(14);
    const ids = (await greige.list()).rows.map(r => r.roll_id);
    expect(ids).toContain(manId);
  });

  test('S7 cancelled rolls are excluded from the picker', async () => {
    await cleanTest();
    const c = await mp.create({ machine_id: machine, shift: 'D', record_date: date, item_id: item, operator_id: operator, total_weight_kg: 9, roll_count: 1, submit: true }, op);
    const ap = await mp.approve(c.entry.id, sup);
    const manId = ap.entry.posted_roll_ids[0];
    await mp.correct(c.entry.id, { reason: 'recount', total_weight_kg: 9, submit: false }, sup); // cancels the roll
    const ids = (await greige.list()).rows.map(r => r.roll_id);
    expect(ids).not.toContain(manId);
  });

  test('S8 a dispatched roll cannot be dispatched again (no double issue)', async () => {
    await cleanTest();
    const manId = await makeManualRoll(16);
    const first = await dispatchRoll(manId, 16);
    expect(first.row).toBeTruthy();
    expect((await pool.query(`SELECT warehouse_status FROM rolls WHERE roll_id=$1`, [manId])).rows[0].warehouse_status).toBe('DISPATCHED');
    const second = await dispatchRoll(manId, 16);
    expect(second.badRequest).toMatch(/already been dispatched/i);
    // exactly one dispatch_items line for this roll
    const n = Number((await pool.query(`SELECT COUNT(*)::int n FROM dispatch_items WHERE roll_id=$1`, [manId])).rows[0].n);
    expect(n).toBe(1);
  });

  test('S9 a roll already allocated to a batch cannot be double-allocated (reserved)', async () => {
    await cleanTest();
    const manId = await makeManualRoll(11);
    const tag = Date.now();
    const b1 = (await pool.query(`INSERT INTO batches (batch_number, fabric_type, status) VALUES ($1,'X','OPEN') RETURNING batch_id`, [`M109-B1-${tag}`])).rows[0].batch_id;
    const b2 = (await pool.query(`INSERT INTO batches (batch_number, fabric_type, status) VALUES ($1,'X','OPEN') RETURNING batch_id`, [`M109-B2-${tag}`])).rows[0].batch_id;
    // First allocation succeeds and reserves the roll (IN_BATCH).
    await pool.query(`INSERT INTO batch_rolls (batch_id, roll_id, added_by) VALUES ($1,$2,'t') ON CONFLICT (roll_id) DO NOTHING`, [b1, manId]);
    await pool.query(`UPDATE rolls SET warehouse_status='IN_BATCH' WHERE roll_id=$1`, [manId]);
    // Second batch tries to grab the same roll — the UNIQUE(roll_id) guard blocks it.
    await pool.query(`INSERT INTO batch_rolls (batch_id, roll_id, added_by) VALUES ($1,$2,'t') ON CONFLICT (roll_id) DO NOTHING`, [b2, manId]);
    const rows = (await pool.query(`SELECT batch_id FROM batch_rolls WHERE roll_id=$1`, [manId])).rows;
    expect(rows.length).toBe(1);        // allocated to exactly one batch
    expect(rows[0].batch_id).toBe(b1);  // the first one
    // Reserved roll is no longer offered as available greige.
    const ids = (await greige.list()).rows.map(r => r.roll_id);
    expect(ids).not.toContain(manId);
  });

  test('S10 subcontract issue removes the roll from greige; return restores it', async () => {
    await cleanTest();
    const manId = await makeManualRoll(13);
    // Issue (send out to vendor) — the real SENT_OUT transition.
    await pool.query(`UPDATE rolls SET warehouse_status='SENT_OUT' WHERE roll_id=$1`, [manId]);
    expect((await greige.list()).rows.map(r => r.roll_id)).not.toContain(manId);
    // Return — the real GREIGE restore transition.
    await pool.query(`UPDATE rolls SET warehouse_status='GREIGE' WHERE roll_id=$1`, [manId]);
    expect((await greige.list()).rows.map(r => r.roll_id)).toContain(manId);
    // weight/identity preserved through the round trip
    expect(Number((await pool.query(`SELECT actual_weight_kg FROM rolls WHERE roll_id=$1`, [manId])).rows[0].actual_weight_kg)).toBeCloseTo(13, 2);
  });

  // ── Costing: manual rolls neither omitted-incorrectly nor double-counted ──

  test('S11 manual rolls are excluded from yarn-variance costing; live rolls still counted', async () => {
    await cleanTest();
    const sumProduced = async () => (await costing.knittingProduced({ from: date, to: date })).rows
      .reduce((s, r) => s + Number(r.fabric_produced_kg), 0);
    await insertLiveRoll(40);            // a real (costable) live roll
    const before = await sumProduced();
    expect(before).toBeCloseTo(40, 2);
    await makeManualRoll(25);            // add manual greige — must NOT change costing
    const after = await sumProduced();
    expect(after).toBeCloseTo(before, 2); // identical: manual roll excluded, live roll still counted
    expect(after).toBeCloseTo(40, 2);
  });

  // ── Historical migration safety ───────────────────────────────────────────

  test('S12 backfill migration converts legacy manual rolls safely and is idempotent', async () => {
    await cleanTest();
    const oldId = await insertLegacyManualRoll(30);
    // Pre-state: invisible to canonical greige view.
    expect((await greige.list()).rows.map(r => r.roll_id)).not.toContain(oldId);
    // Run the backfill migration logic directly against this roll (same SQL as 0004).
    const mig = require('../migrations/0004-greige-stock-unification');
    const client = await pool.connect();
    try { await client.query('BEGIN'); await mig.up(client); await client.query('COMMIT'); }
    finally { client.release(); }
    const r = (await pool.query(`SELECT status, warehouse_status, approved_at FROM rolls WHERE roll_id=$1`, [oldId])).rows[0];
    expect(r.status).toBe('APPROVED');
    expect(r.warehouse_status).toBe('GREIGE');
    expect(r.approved_at).toBeTruthy();
    // Pre-image preserved for recovery.
    const bk = (await pool.query(`SELECT old_status, old_warehouse_status FROM rolls_greige_backfill_m109 WHERE roll_id=$1`, [oldId])).rows[0];
    expect(bk.old_status).toBe('CLOSED');
    expect(bk.old_warehouse_status).toBe('IN_STOCK');
    // Now visible in canonical greige view.
    expect((await greige.list()).rows.map(r2 => r2.roll_id)).toContain(oldId);
    // Idempotent: a second run touches nothing new (one backup row, still APPROVED).
    const c2 = await pool.connect();
    try { await c2.query('BEGIN'); await mig.up(c2); await c2.query('COMMIT'); } finally { c2.release(); }
    expect(Number((await pool.query(`SELECT COUNT(*)::int n FROM rolls_greige_backfill_m109 WHERE roll_id=$1`, [oldId])).rows[0].n)).toBe(1);
  });

  // ── Concurrency ─────────────────────────────────────────────────────────

  test('S13 concurrent dispatch of the same roll issues it exactly once', async () => {
    await cleanTest();
    const manId = await makeManualRoll(19);
    const [a, b] = await Promise.all([dispatchRoll(manId, 19), dispatchRoll(manId, 19)]);
    const ok = [a, b].filter(x => x.row).length;
    const bad = [a, b].filter(x => x.badRequest).length;
    expect(ok).toBe(1);
    expect(bad).toBe(1);
    const n = Number((await pool.query(`SELECT COUNT(*)::int n FROM dispatch_items WHERE roll_id=$1`, [manId])).rows[0].n);
    expect(n).toBe(1); // issued exactly once under concurrency
  });
});
