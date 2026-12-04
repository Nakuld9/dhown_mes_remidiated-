// Manual shift-production entry — record what a machine knitted in a shift when no
// data collector is wired. Each entered roll becomes a CLOSED greige roll, exactly
// like a live-produced one, so it flows straight into the production summary, the
// dashboard, greige stock and the inspection worklist. Purpose-built for manual
// entry (a chosen date, many rolls at once) rather than the live open→close cycle.

const { rollContext, materializeRolls } = require('./roll-materialize');

module.exports = (pool) => {
  // body: { machine_id, shift, date?, fabric_type?, rolls:[{weight_kg}] }
  async function create({ machine_id, shift, date, fabric_type, rolls }, by) {
    if (!machine_id) return { code: 400, error: 'machine_id is required' };
    if (!shift) return { code: 400, error: 'shift is required' };
    const list = (Array.isArray(rolls) ? rolls : []).filter(r => Number(r.weight_kg) > 0);
    if (!list.length) return { code: 400, error: 'at least one roll with a weight is required' };

    const ctx = await rollContext(pool, machine_id);
    if (!ctx) return { code: 404, error: `unknown machine: ${machine_id}` };

    const day = date || new Date().toISOString().slice(0, 10);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Shared builder guarantees the same roll-id format + greige-roll shape.
      const created = await materializeRolls(
        client,
        { machine_id, shift, date: day, rolls: list, ctx, fabricType: fabric_type || ctx.defaultFabric || null },
        by);
      await client.query('COMMIT');
      const total = Math.round(created.reduce((s, r) => s + r.weight_kg, 0) * 100) / 100;
      return { ok: true, machine_id, shift, date: day, rolls: created.length, total_kg: total, created };
    } catch (e) {
      await client.query('ROLLBACK');
      return { code: 500, error: e.message };
    } finally {
      client.release();
    }
  }

  // Recent manual entries, newest first.
  async function recent({ limit = 100 } = {}) {
    return (await pool.query(
      `SELECT roll_id, machine_id, fabric_type, shift, actual_weight_kg AS weight_kg, closed_at
         FROM rolls WHERE source='MANUAL'
        ORDER BY closed_at DESC NULLS LAST LIMIT $1`, [limit])).rows;
  }

  return { create, recent };
};
