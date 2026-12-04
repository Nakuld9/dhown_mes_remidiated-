// Operations dashboard — one cross-domain KPI snapshot of the mill, pulling from
// the same sources the AI agents use so the numbers always agree. Read-only.

const fleetStatus = require('./machine/fleet-status');

const SO_CLOSED = `('DISPATCHED','COMPLETED','CLOSED','CANCELLED','DELIVERED','FULLY DISPATCHED')`;
const PO_CLOSED = `('CLOSED','COMPLETED','CANCELLED','RECEIVED','FULLY RECEIVED')`;

module.exports = (pool) => {
  const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;

  async function operations() {
    // Production today (rolls closed today) + machines live.
    const prod = (await pool.query(
      `SELECT COUNT(*) AS rolls, COALESCE(SUM(actual_weight_kg),0) AS kg
         FROM rolls WHERE closed_at::date = CURRENT_DATE AND COALESCE(warehouse_status,'') <> 'CANCELLED'`)).rows[0];
    // Machine status comes from the ONE canonical calculation (fleet-status) so
    // the Operations Dashboard, Main Dashboard and TV Dashboard always agree on
    // counts and classifications. `total` is the active-machine denominator.
    const fleet = await fleetStatus.computeFleetStatus(pool);
    const c = fleet.counts;
    const machines = {
      total: c.active_total, running: c.RUNNING, idle: c.IDLE, stopped: c.STOPPED,
      downtime: c.DOWNTIME, maintenance: c.MAINTENANCE, offline: c.OFFLINE, inactive: c.inactive,
    };
    // Compact board for the Operations "Live machines" strip — same statuses.
    const machine_board = fleet.machines.map((m) => ({
      machine_id: m.machine_id, machine_name: m.machine_name, status: m.status,
    }));

    // Quality — reject rate over the last 30 days (from the 4-point report).
    const q = await require('./fabric-inspection')(pool).report({ from: new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10) });
    const qTotal = q.grades.reduce((s, g) => s + Number(g.rolls), 0);
    const qReject = q.grades.filter(g => g.grade === 'REJECT').reduce((s, g) => s + Number(g.rolls), 0);
    const quality = { inspected: qTotal, reject_pct: qTotal > 0 ? Math.round((qReject / qTotal) * 1000) / 10 : 0 };

    // Inventory: yarn / greige / finished on hand, low-stock, and at-vendor.
    const yarn = (await pool.query(`SELECT COALESCE(SUM(current_stock_kg),0) kg FROM yarn_lots WHERE COALESCE(current_stock_kg,0)>0`)).rows[0];
    // M109: canonical greige-available definition (status APPROVED + warehouse
    // GREIGE), matching the greige warehouse views, dispatch picker and costing.
    // Previously this used warehouse_status='IN_STOCK', which saw only manual
    // rolls and never the live-approved GREIGE rolls — the F-11 divergence.
    const greige = (await pool.query(`SELECT COALESCE(SUM(actual_weight_kg),0) kg FROM rolls WHERE status='APPROVED' AND (warehouse_status IS NULL OR warehouse_status='GREIGE') AND COALESCE(quarantine_status,'NONE')='NONE'`)).rows[0];
    const finished = (await pool.query(`SELECT COALESCE(SUM(weight_kg),0) kg FROM finished_goods WHERE COALESCE(weight_kg,0)>0`)).rows[0];
    const low = (await pool.query(`SELECT COUNT(*) n FROM yarn_lots WHERE COALESCE(current_stock_kg,0)>0 AND current_stock_kg <= COALESCE(NULLIF(low_stock_threshold_kg,0),100)`)).rows[0];
    const atVendor = (await pool.query(`SELECT COALESCE(SUM(sent_weight_kg),0) kg, COUNT(*) FILTER (WHERE expected_return_date < CURRENT_DATE) overdue FROM subcontract_challans WHERE COALESCE(status,'')='SENT'`)).rows[0];

    // Orders / purchase.
    const so = (await pool.query(`SELECT COUNT(*) open, COUNT(*) FILTER (WHERE delivery_date < CURRENT_DATE) overdue FROM sales_orders WHERE COALESCE(UPPER(status),'') NOT IN ${SO_CLOSED}`)).rows[0];
    const po = (await pool.query(`SELECT COUNT(*) open, COUNT(*) FILTER (WHERE expected_date < CURRENT_DATE) overdue FROM purchase_orders WHERE COALESCE(UPPER(status),'') NOT IN ${PO_CLOSED}`)).rows[0];

    // Yarn shortfall from MRP.
    const mrp = await require('./mrp')(pool).yarnRequirement();

    return {
      generated_at: new Date().toISOString(),
      production: { rolls_today: Number(prod.rolls), kg_today: r2(prod.kg) },
      machines,
      machine_board,
      quality,
      inventory: {
        yarn_kg: r2(yarn.kg), greige_kg: r2(greige.kg), finished_kg: r2(finished.kg),
        low_stock_yarns: Number(low.n),
        at_vendor_kg: r2(atVendor.kg), at_vendor_overdue: Number(atVendor.overdue),
      },
      orders: { open: Number(so.open), overdue: Number(so.overdue) },
      purchase: { open: Number(po.open), overdue: Number(po.overdue) },
      mrp: { short_items: mrp.short_items || 0, shortfall_kg: mrp.total_shortfall_kg || 0 },
    };
  }

  return { operations };
};
