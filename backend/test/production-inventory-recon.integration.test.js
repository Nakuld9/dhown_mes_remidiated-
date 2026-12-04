// M108 — production ↔ roll ↔ inventory reconciliation + transaction-safety
// integration tests, against an ISOLATED scratch Postgres. Opt-in: runs only
// with MP_INTEGRATION=1 and the scratch DB env. Never touches a production DB.
// These assert the *current, verified* behaviour — including the known greige
// view divergence, which is encoded so the suite fails loudly if it changes.

const RUN = process.env.MP_INTEGRATION === '1';
const d = RUN ? describe : describe.skip;

d('M108 reconciliation (scratch DB)', () => {
  let pool; let mp; let machine; let item; let operator; const date = new Date().toISOString().slice(0, 10);
  const op = { username: 'm108_op', role: 'OPERATOR' };
  const sup = { username: 'm108_sup', role: 'SUPERVISOR' };

  const prodKg = async () => Number((await pool.query(
    `SELECT COALESCE(SUM(production_kg),0) kg FROM production_records WHERE machine_id=$1 AND record_date=$2`, [machine, date])).rows[0].kg);
  const cleanManual = async () => {
    await pool.query(`DELETE FROM manual_production_entry_audit`);
    await pool.query(`DELETE FROM manual_production_entries`);
    await pool.query(`DELETE FROM rolls WHERE source='MANUAL'`);
    await pool.query(`DELETE FROM production_records WHERE machine_id=$1 AND record_date=$2`, [machine, date]);
  };

  beforeAll(async () => {
    pool = require('../config/database');
    await require('../src/db/migrate').run({ by: 'm108' });
    mp = require('../src/lib/manual-production')(pool);
    const fa = (await pool.query(`SELECT machine_id, item_id FROM machine_fabric_assignments WHERE status='RUNNING' LIMIT 1`)).rows[0];
    machine = fa.machine_id; item = fa.item_id;
    operator = (await pool.query(`SELECT operator_id FROM operators WHERE status='ACTIVE' LIMIT 1`)).rows[0].operator_id;
    await cleanManual();
  });
  afterAll(async () => { if (pool) await pool.end(); });

  test('P2 only approved entries post; draft/submitted do not', async () => {
    await cleanManual();
    await mp.create({ machine_id: machine, shift: 'D', record_date: date, item_id: item, operator_id: operator, total_weight_kg: 50 }, op); // DRAFT
    const s = await mp.create({ machine_id: machine, shift: 'N', record_date: date, item_id: item, operator_id: operator, total_weight_kg: 60, submit: true }, op); // SUBMITTED
    expect(await prodKg()).toBe(0); // nothing posted yet
    await mp.approve(s.entry.id, sup);
    expect(await prodKg()).toBeCloseTo(60, 2); // only the approved one
  });

  test('P2/P3 production_records == Σ approved entries == Σ posted manual-roll weight', async () => {
    await cleanManual();
    const a = await mp.create({ machine_id: machine, shift: 'D', record_date: date, item_id: item, operator_id: operator, roll_details: [{ weight_kg: 12.5 }, { weight_kg: 11 }], submit: true }, op);
    await mp.approve(a.entry.id, sup);
    const b = await mp.create({ machine_id: machine, shift: 'N', record_date: date, item_id: item, operator_id: operator, total_weight_kg: 15, roll_count: 1, submit: true }, op);
    await mp.approve(b.entry.id, sup);
    const approved = Number((await pool.query(`SELECT COALESCE(SUM(total_weight_kg),0) kg FROM manual_production_entries WHERE status='APPROVED' AND machine_id=$1 AND record_date=$2`, [machine, date])).rows[0].kg);
    const rolls = Number((await pool.query(`SELECT COALESCE(SUM(actual_weight_kg),0) kg FROM rolls WHERE source='MANUAL' AND status='APPROVED'`)).rows[0].kg);
    expect(approved).toBeCloseTo(38.5, 2);
    expect(await prodKg()).toBeCloseTo(38.5, 2);
    expect(rolls).toBeCloseTo(38.5, 2);
  });

  test('P3 total-only entry creates ONE lot roll of the exact total (no invented sub-weights)', async () => {
    await cleanManual();
    const b = await mp.create({ machine_id: machine, shift: 'D', record_date: date, item_id: item, operator_id: operator, total_weight_kg: 17.25, roll_count: 3, submit: true }, op);
    const ap = await mp.approve(b.entry.id, sup);
    expect(ap.rolls).toHaveLength(1);
    expect(Number(ap.rolls[0].weight_kg)).toBeCloseTo(17.25, 2);
  });

  test('P2/P7 concurrent approval cannot double-post (FOR UPDATE guard)', async () => {
    await cleanManual();
    const c = await mp.create({ machine_id: machine, shift: 'D', record_date: date, item_id: item, operator_id: operator, total_weight_kg: 30, roll_count: 1, submit: true }, op);
    const [r1, r2] = await Promise.all([mp.approve(c.entry.id, sup), mp.approve(c.entry.id, sup)]);
    const oks = [r1, r2].filter((r) => r.ok).length;
    const conflicts = [r1, r2].filter((r) => r.code === 409).length;
    expect(oks).toBe(1);
    expect(conflicts).toBe(1);
    expect(await prodKg()).toBeCloseTo(30, 2); // posted exactly once
    const rolls = Number((await pool.query(`SELECT COUNT(*)::int n FROM rolls WHERE source='MANUAL'`)).rows[0].n);
    expect(rolls).toBe(1); // exactly one roll, not two
  });

  test('P7 a mid-transaction DB error rolls back the whole posting (atomicity)', async () => {
    await cleanManual();
    const c = await mp.create({ machine_id: machine, shift: 'N', record_date: date, item_id: item, operator_id: operator, total_weight_kg: 21, roll_count: 1, submit: true }, op);
    // Force a REAL failure inside the approve transaction: 'DD' fits the entry's
    // shift varchar(2) but violates rolls.shift char(1), so the roll INSERT
    // throws and the entire transaction (rolls + production_records + status
    // flip) must roll back together.
    await pool.query(`UPDATE manual_production_entries SET shift='DD' WHERE id=$1`, [c.entry.id]);
    const res = await mp.approve(c.entry.id, sup);
    expect(res.ok).toBeFalsy(); // approve failed
    const row = (await pool.query(`SELECT status, rolls_posted FROM manual_production_entries WHERE id=$1`, [c.entry.id])).rows[0];
    expect(row.status).toBe('SUBMITTED'); // not flipped to APPROVED
    expect(row.rolls_posted).toBe(false);
    expect(Number((await pool.query(`SELECT COUNT(*)::int n FROM rolls WHERE source='MANUAL'`)).rows[0].n)).toBe(0); // no roll persisted
    expect(await prodKg()).toBe(0); // no production posted
    await pool.query(`UPDATE manual_production_entries SET shift='N' WHERE id=$1`, [c.entry.id]);
  });

  test('P3 correction cancels the original rolls and reverses production (no orphans)', async () => {
    await cleanManual();
    const a = await mp.create({ machine_id: machine, shift: 'D', record_date: date, item_id: item, operator_id: operator, roll_details: [{ weight_kg: 10 }, { weight_kg: 10 }], submit: true }, op);
    const ap = await mp.approve(a.entry.id, sup);
    const before = await prodKg();
    const corr = await mp.correct(a.entry.id, { reason: 'recount', total_weight_kg: 18, submit: true }, sup);
    expect(corr.ok).toBe(true);
    const cancelled = Number((await pool.query(`SELECT COUNT(*)::int n FROM rolls WHERE roll_id=ANY($1) AND warehouse_status='CANCELLED' AND status='CANCELLED'`, [ap.entry.posted_roll_ids])).rows[0].n);
    expect(cancelled).toBe(2); // both original rolls cancelled — no orphan live rolls
    expect(before - (await prodKg())).toBeCloseTo(20, 2); // production reversed by the original 20
    const orig = await mp.get(a.entry.id);
    expect(orig.entry.status).toBe('SUPERSEDED');
  });

  test('P3/P4 cancelled rolls are excluded from every greige/stock definition', async () => {
    await cleanManual();
    const a = await mp.create({ machine_id: machine, shift: 'D', record_date: date, item_id: item, operator_id: operator, total_weight_kg: 12, roll_count: 1, submit: true }, op);
    const ap = await mp.approve(a.entry.id, sup);
    await mp.correct(a.entry.id, { reason: 'x', total_weight_kg: 12, submit: false }, sup); // cancels the roll
    const id = ap.entry.posted_roll_ids[0];
    // M109 canonical greige-available definition (APPROVED + GREIGE/NULL).
    const greigeAvail = Number((await pool.query(`SELECT COUNT(*)::int n FROM rolls WHERE roll_id=$1 AND status='APPROVED' AND (warehouse_status IS NULL OR warehouse_status='GREIGE')`, [id])).rows[0].n);
    const valued = Number((await pool.query(`SELECT COUNT(*)::int n FROM rolls WHERE roll_id=$1 AND warehouse_status NOT IN ('DISPATCHED') AND status NOT IN ('CANCELLED')`, [id])).rows[0].n);
    expect(greigeAvail).toBe(0); // cancelled roll excluded from greige availability
    expect(valued).toBe(0);      // and from stock valuation
  });

  test('M109 F-11 FIX: manual greige is now visible to the canonical APPROVED/GREIGE views', async () => {
    await cleanManual();
    const a = await mp.create({ machine_id: machine, shift: 'D', record_date: date, item_id: item, operator_id: operator, total_weight_kg: 25, roll_count: 1, submit: true }, op);
    await mp.approve(a.entry.id, sup);
    // greige.repository / warehouseOverview convention (APPROVED & GREIGE/NULL)
    const warehouseView = Number((await pool.query(`SELECT COALESCE(SUM(actual_weight_kg),0) kg FROM rolls WHERE status='APPROVED' AND (warehouse_status IS NULL OR warehouse_status='GREIGE') AND source='MANUAL'`)).rows[0].kg);
    // the OLD IN_STOCK-only convention must now see nothing (lifecycle unified)
    const legacyInStock = Number((await pool.query(`SELECT COALESCE(SUM(actual_weight_kg),0) kg FROM rolls WHERE COALESCE(warehouse_status,'')='IN_STOCK' AND source='MANUAL'`)).rows[0].kg);
    expect(warehouseView).toBeCloseTo(25, 2); // F-11 FIXED: manual greige now in warehouse/greige views
    expect(legacyInStock).toBe(0);            // no manual roll left in the divergent IN_STOCK state
  });

  test('P5 regression: manual production writes no cost_entries and no stock_ledger rows', async () => {
    await cleanManual();
    const a = await mp.create({ machine_id: machine, shift: 'D', record_date: date, item_id: item, operator_id: operator, total_weight_kg: 10, roll_count: 1, submit: true }, op);
    const ap = await mp.approve(a.entry.id, sup);
    const costN = Number((await pool.query(`SELECT COUNT(*)::int n FROM cost_entries WHERE reference_type='ROLL' AND reference_id=ANY($1)`, [ap.entry.posted_roll_ids])).rows[0].n);
    const ledgN = Number((await pool.query(`SELECT COUNT(*)::int n FROM stock_ledger WHERE doc_id=ANY($1)`, [ap.entry.posted_roll_ids])).rows[0].n);
    expect(costN).toBe(0); // M109: manual rolls are APPROVED but excluded from costing by the source<>'MANUAL' guard
    expect(ledgN).toBe(0); // consistent: manual rolls do not post to the movement ledger
  });
});
