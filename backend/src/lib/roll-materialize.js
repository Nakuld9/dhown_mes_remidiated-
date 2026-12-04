// Shared greige-roll builder — the single implementation of the manual roll-id
// format and the greige-roll shape. Used by the legacy shift-entry path
// (lib/production-entry.js) and by M107 manual-production approval
// (lib/manual-production.js), so there is exactly ONE roll-id format and one
// inventory-row shape for manually-entered production.
//
// M109 (F-11/F-12 fix): manual greige rolls are now created in the CANONICAL
// greige-available state — status='APPROVED', warehouse_status='GREIGE',
// approved_at set — exactly like a live-collector approved roll. This is what
// every downstream consumer (greige warehouse views, inventory dashboard,
// dispatch/subcontract pickers, stock valuation) already treats as available
// greige, so manual production now reconciles across all of them and is
// selectable for dispatch/subcontracting. `source='MANUAL'` is retained so
// yarn-variance costing can still exclude rolls that have no yarn-issue basis
// (see costing.repository + remediation/134). Previously these rolls were
// created as CLOSED/IN_STOCK, which no greige/dispatch view recognised.
//
// Roll id: `${prefix}-${machine_id}${fabricPart}-${datePart}-${shift}-M${seq}`
// The 'M' marker + a day-scoped sequence guarantees manual ids never collide
// with live-produced ids.

'use strict';

// Resolve the roll-id prefix + the machine's fabric context. `db` may be a pool
// or an in-transaction client.
async function rollContext(db, machine_id) {
  const [pfx, mach] = await Promise.all([
    db.query(`SELECT value FROM app_settings WHERE key='roll_prefix'`),
    db.query(`SELECT fabric_code, fabric FROM machines WHERE machine_id=$1`, [machine_id]),
  ]);
  if (mach.rows.length === 0) return null;
  let fabric_item_id = null;
  const fabricCode = mach.rows[0].fabric_code || null;
  if (fabricCode) {
    const it = await db.query(`SELECT item_id FROM items WHERE item_code=$1 LIMIT 1`, [fabricCode]);
    if (it.rows.length) fabric_item_id = it.rows[0].item_id;
  }
  return {
    prefix: (pfx.rows[0]?.value || 'DHM-').replace(/[-\s]+$/, ''),
    fabricCode,
    defaultFabric: mach.rows[0].fabric || null,
    fabric_item_id,
  };
}

// Insert one CLOSED greige roll per weight, inside the caller's transaction.
// opts: { machine_id, shift, date, rolls:[{weight_kg}], ctx,
//         fabricType?, fabricItemId?, operatorRef? }
// Returns [{ roll_id, weight_kg }] in insertion order.
async function materializeRolls(client, opts, by) {
  const { machine_id, shift, date, rolls, ctx } = opts;
  const day = date || new Date().toISOString().slice(0, 10);
  const stamp = `${day} 12:00:00`;
  const datePart = day.replace(/-/g, '');
  const fabricType = opts.fabricType != null ? opts.fabricType : (ctx.defaultFabric || null);
  const fabricItemId = opts.fabricItemId != null ? opts.fabricItemId : ctx.fabric_item_id;
  const operatorRef = opts.operatorRef != null ? opts.operatorRef : (by || null);
  const fabricPart = ctx.fabricCode ? `-${ctx.fabricCode}` : '';

  // Day-scoped sequence so ids are stable and collision-free within a day.
  const base = Number((await client.query(
    `SELECT COUNT(*) n FROM rolls WHERE machine_id=$1 AND DATE(COALESCE(closed_at,created_at))=$2::date`,
    [machine_id, day])).rows[0].n);

  const created = [];
  let i = 0;
  for (const r of rolls) {
    i += 1;
    const seq = String(base + i).padStart(3, '0');
    const roll_id = `${ctx.prefix}-${machine_id}${fabricPart}-${datePart}-${shift}-M${seq}`;
    await client.query(
      `INSERT INTO rolls (roll_id, machine_id, fabric_type, shift, actual_weight_kg,
                          status, warehouse_status, quarantine_status, source,
                          created_at, closed_at, approved_at, operator_id, fabric_item_id)
       VALUES ($1,$2,$3,$4,$5,'APPROVED','GREIGE','NONE','MANUAL',$6::timestamp,$6::timestamp,$6::timestamp,$7,$8)`,
      [roll_id, machine_id, fabricType, shift, Number(r.weight_kg), stamp, operatorRef, fabricItemId]);
    created.push({ roll_id, weight_kg: Number(r.weight_kg) });
  }
  return created;
}

module.exports = { rollContext, materializeRolls };
