// 0004-greige-stock-unification.js
//
// Milestone 109 — unify the greige stock lifecycle (fixes F-11 / F-12 from the
// M108 audit).
//
// Manual-production rolls were historically written as status='CLOSED',
// warehouse_status='IN_STOCK', while every greige/warehouse/dispatch/costing
// consumer recognises greige-available stock as status='APPROVED' AND
// warehouse_status IN (NULL,'GREIGE'). As a result manual greige was invisible
// to the warehouse/greige/inventory views and could not be dispatched. From
// M109 the roll builder creates manual rolls in the canonical APPROVED/GREIGE
// state; this migration BACKFILLS the pre-existing manual rolls to the same
// state so history reconciles too.
//
// SAFETY (M109 Phase 6):
//   * ADDITIVE + CONTROLLED. It creates a pre-image backup table and updates
//     ONLY rolls still in the exact legacy manual state
//     (source='MANUAL' AND status='CLOSED' AND warehouse_status='IN_STOCK').
//   * It creates NO new rolls — zero risk of duplicate stock.
//   * It SKIPS any roll already referenced by a dispatch or a batch (defensive;
//     such rolls should not exist in the legacy state, but we never rewrite a
//     roll that has a downstream reference).
//   * It is IDEMPOTENT: after the first run the WHERE clause matches nothing.
//   * It preserves audit history (writes an audit_logs row) and is REVERSIBLE
//     from the backup table (see remediation/135 for the recovery procedure).
//   * It is NON-DESTRUCTIVE: no column/row is dropped; only status/
//     warehouse_status/approved_at are advanced to the correct lifecycle state.

module.exports = {
  async up(client) {
    // 1. Pre-image backup table (additive, idempotent).
    await client.query(`
      CREATE TABLE IF NOT EXISTS rolls_greige_backfill_m109 (
        roll_id              VARCHAR(50) PRIMARY KEY,
        old_status           VARCHAR(20),
        old_warehouse_status VARCHAR(30),
        old_approved_at      TIMESTAMP,
        backfilled_at        TIMESTAMP NOT NULL DEFAULT NOW()
      )`);

    // Self-contained: the real boot runs the ensure*() schema steps (which add
    // rolls.quarantine_status) before migrations, but this migration does not
    // assume that order. If the column is absent (e.g. a bare baseline install),
    // the quarantine filter is simply omitted — a manual CLOSED/IN_STOCK roll in
    // a schema without quarantine tracking is unquarantined by definition. Where
    // the column exists (every real install), behaviour is unchanged.
    const hasQ = (await client.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name='rolls' AND column_name='quarantine_status'`)).rowCount > 0;
    const qCond = hasQ ? `AND COALESCE(r.quarantine_status,'NONE') = 'NONE'` : '';

    // The ONE eligibility predicate, reused by all three statements below: still
    // in the exact legacy manual state, quarantine clear, and NOT referenced by
    // any dispatch item or batch.
    const WHERE = `
       WHERE r.source = 'MANUAL'
         AND r.status = 'CLOSED'
         AND r.warehouse_status = 'IN_STOCK'
         ${qCond}
         AND NOT EXISTS (SELECT 1 FROM dispatch_items di WHERE di.roll_id::text = r.roll_id)
         AND NOT EXISTS (SELECT 1 FROM batch_rolls br WHERE br.roll_id::text = r.roll_id)`;

    // 2. Eligible rolls.
    const rows = (await client.query(
      `SELECT r.roll_id FROM rolls r ${WHERE}`)).rows;
    if (rows.length === 0) return; // nothing to do (fresh install or already run)

    // 3. Save pre-image (only for rolls not already backed up).
    await client.query(`
      INSERT INTO rolls_greige_backfill_m109 (roll_id, old_status, old_warehouse_status, old_approved_at)
      SELECT r.roll_id, r.status, r.warehouse_status, r.approved_at
        FROM rolls r ${WHERE}
      ON CONFLICT (roll_id) DO NOTHING`);

    // 4. Backfill to the canonical greige-available state.
    const upd = await client.query(`
      UPDATE rolls r SET
        status = 'APPROVED',
        warehouse_status = 'GREIGE',
        approved_at = COALESCE(r.approved_at, r.closed_at, r.created_at, NOW()),
        updated_at = NOW()
      ${WHERE}
      RETURNING r.roll_id`);

    // 5. Audit trail.
    await client.query(
      `INSERT INTO audit_logs (username, action, module, new_value)
       VALUES ('migration:0004', 'GREIGE_BACKFILL', 'INVENTORY', $1)`,
      [JSON.stringify({ migration: '0004-greige-stock-unification', rolls_backfilled: upd.rowCount, note: 'manual CLOSED/IN_STOCK greige → APPROVED/GREIGE; pre-image in rolls_greige_backfill_m109' })]);
  },

  // No automated down(). Recovery is a controlled restore from
  // rolls_greige_backfill_m109 (remediation/135), not an untested rollback.
  async down() {},
};
