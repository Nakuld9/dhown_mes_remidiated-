// Machines routes — Machine Master (list/create/update/deactivate/details),
// item-linked fabric assignment, and the monitoring dashboard.
//
// Milestone 105. The original GET list, PUT :id and GET :id/details behaviours
// are preserved; create/deactivate/fabric/dashboard are added. Pure logic lives
// in src/lib/machine/* (telemetry, validation, fabric-assignment) and is unit-
// tested DB-free; the handlers here only do I/O. Parameterized queries only;
// every mutation writes an audit_logs row, matching the house convention.
const express = require('express');
const telemetry = require('../lib/machine/telemetry');
const fleetStatus = require('../lib/machine/fleet-status');
const { validateMachineCreate, validateMachineUpdate } = require('../lib/machine/machine-validation');
const fabric = require('../lib/machine/fabric-assignment');

module.exports = ({ pool, verifyToken, requireRole, getShiftSettings, detectCurrentShift }) => {
  const router = express.Router();

  // Every route below requires a valid session. Applied at router level so a
  // route added later is guarded by default; individual routes add requireRole
  // on top where a specific role is needed.
  router.use(verifyToken);

  async function audit(username, action, detail) {
    try {
      await pool.query(
        `INSERT INTO audit_logs (username, action, module, new_value) VALUES ($1, $2, 'MACHINES', $3)`,
        [username || 'system', action, detail]
      );
    } catch (e) { console.error('[machines audit]', e.message); }
  }

  router.get('/', async (req, res) => {

    try {

      const shiftCfg    = await getShiftSettings();
      const currentShift = detectCurrentShift(shiftCfg);

      const result = await pool.query(`
        SELECT
          m.*,
          ft.name AS fabric_name,
          COALESCE(ld.rpm, 0) AS rpm,
          COALESCE(ld.production_counter, 0) AS production_counter,
          (COALESCE(ld.production_counter, 0) * COALESCE(m.kg_per_counter, 0)) AS production_kg,
          COALESCE(ld.session_production_kg, 0) AS session_production_kg,
          COALESCE(ld.operator_name, 'N/A') AS operator_name,
          COALESCE(ld.operator_id, '') AS live_operator_id,
          COALESCE(ld.dc_status, 'offline') AS dc_status,
          COALESCE(ld.shift, '') AS live_shift,
          ld.timestamp AS last_data_at,
          dc.ip_address AS dc_ip,
          COALESCE(dc.status, 'UNREGISTERED') AS dc_network_status,
          dc.last_seen AS dc_last_seen,
          dt.id AS downtime_id,
          dt.reason AS downtime_reason,
          dt.start_time AS downtime_start_time,
          ROUND(EXTRACT(EPOCH FROM(NOW()-dt.start_time))/60, 1) AS downtime_duration_minutes,
          COALESCE(pr_today.today_kg, 0) AS today_production_kg,
          COALESCE(pr_shift.shift_kg, 0) AS shift_production_kg,
          oa.operator_name AS assigned_operator,
          oa.operator_id AS assigned_operator_id,
          oa.assigned_at,
          fa.item_id      AS running_item_id,
          fa.item_code    AS running_item_code,
          fa.item_name    AS running_item_name,
          fa.started_at   AS fabric_assigned_at,
          CASE
            WHEN dt.id IS NOT NULL THEN 'DOWNTIME'
            WHEN ld.machine_id IS NULL AND oa.assignment_id IS NOT NULL THEN 'RUNNING'
            WHEN ld.machine_id IS NULL AND m.dc_id IS NOT NULL THEN 'OFFLINE'
            WHEN ld.machine_id IS NULL THEN 'NO_DATA'
            WHEN LOWER(COALESCE(ld.dc_status, 'offline')) <> 'online' AND oa.assignment_id IS NOT NULL THEN 'RUNNING'
            WHEN LOWER(COALESCE(ld.dc_status, 'offline')) <> 'online' THEN 'OFFLINE'
            WHEN COALESCE(ld.rpm, 0) > 0 THEN 'RUNNING'
            ELSE 'STOPPED'
          END AS live_status
        FROM machines m
        LEFT JOIN machine_live_data ld ON m.machine_id = ld.machine_id
        LEFT JOIN data_collectors dc ON m.dc_id = dc.dc_id
        LEFT JOIN fabric_types ft ON m.fabric_code = ft.code
        LEFT JOIN LATERAL (
          SELECT assignment_id, operator_id, operator_name, assigned_at
          FROM operator_assignments
          WHERE machine_id = m.machine_id AND status = 'ACTIVE'
          ORDER BY assigned_at DESC LIMIT 1
        ) oa ON true
        LEFT JOIN LATERAL (
          SELECT item_id, item_code, item_name, started_at
          FROM machine_fabric_assignments
          WHERE machine_id = m.machine_id AND status = 'RUNNING'
          ORDER BY started_at DESC LIMIT 1
        ) fa ON true
        LEFT JOIN LATERAL (
          SELECT id, reason, start_time
          FROM machine_downtime
          WHERE machine_id = m.machine_id AND status = 'OPEN'
          ORDER BY start_time DESC
          LIMIT 1
        ) dt ON true
        LEFT JOIN (
          SELECT machine_id, ROUND(SUM(production_kg)::NUMERIC, 3) AS today_kg
          FROM production_records
          WHERE record_date = CURRENT_DATE
          GROUP BY machine_id
        ) pr_today ON pr_today.machine_id = m.machine_id
        LEFT JOIN (
          SELECT machine_id, ROUND(SUM(production_kg)::NUMERIC, 3) AS shift_kg
          FROM production_records
          WHERE record_date = CURRENT_DATE AND shift = $1
          GROUP BY machine_id
        ) pr_shift ON pr_shift.machine_id = m.machine_id
        ORDER BY CASE SUBSTRING(m.machine_id, 1, 2) WHEN 'SJ' THEN 1 WHEN 'RB' THEN 2 WHEN 'IL' THEN 3 ELSE 4 END, m.machine_id
      `, [currentShift]);

      res.json(result.rows);

    } catch (err) {

      console.error(err);
      res.status(500).json({ error: err.message });

    }

  });

  // ── CREATE (＋ Add Machine) ────────────────────────────────────────────────
  // SUPERVISOR+. Server-side validation + duplicate prevention (machine_id PK and
  // non-empty serial_number) via src/lib/machine/machine-validation. All columns
  // written through a whitelist, parameterized.
  router.post('/', requireRole('SUPERVISOR'), async (req, res) => {
    try {
      const idRows = await pool.query(`SELECT machine_id, serial_number FROM machines`);
      const existingIds = new Set(idRows.rows.map((r) => String(r.machine_id)));
      const existingSerials = new Set(idRows.rows.map((r) => (r.serial_number || '').trim()).filter(Boolean));

      const v = validateMachineCreate(req.body, { existingIds, existingSerials });
      if (!v.ok) {
        const code = v.errors.some((e) => e.startsWith('DUPLICATE')) ? 409 : 400;
        return res.status(code).json({ error: 'Machine validation failed', reasons: v.errors });
      }

      const cols = ['machine_id', ...Object.keys(v.value)];
      const params = [v.machine_id, ...Object.keys(v.value).map((k) => v.value[k])];
      const placeholders = cols.map((_, i) => `$${i + 1}`);
      const inserted = await pool.query(
        `INSERT INTO machines (${cols.join(',')}) VALUES (${placeholders.join(',')}) RETURNING *`,
        params
      );
      await audit(req.user?.username, 'CREATE_MACHINE', `machine_id=${v.machine_id}`);
      res.status(201).json(inserted.rows[0]);
    } catch (err) {
      // A race against the PK still surfaces here as a clean 409.
      if (err.code === '23505') return res.status(409).json({ error: 'Machine already exists' });
      console.error('CREATE MACHINE ERROR:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // ── UPDATE (edit configuration) ───────────────────────────────────────────
  // Preserves the original edit capability (machine_name/type/diameter/gauge/
  // feeders/fabric/dc_id/rpm_target/kg_per_counter/machine_status/active) and
  // additionally accepts the extended Machine-Master columns. Only fields PRESENT
  // in the body are updated (whitelisted), so an existing caller sees the same
  // columns change and nothing it omits is clobbered.
  router.put('/:id', verifyToken, requireRole('SUPERVISOR'), async (req, res) => {
    const { id } = req.params;
    try {
      const v = validateMachineUpdate(req.body);
      if (!v.ok) return res.status(400).json({ error: 'Machine update failed', reasons: v.errors });

      const keys = Object.keys(v.value);
      const setClause = keys.map((k, i) => `${k} = $${i + 1}`).join(', ');
      const params = keys.map((k) => v.value[k]);
      params.push(id);
      const r = await pool.query(
        `UPDATE machines SET ${setClause} WHERE machine_id = $${params.length} RETURNING machine_id`,
        params
      );
      if (r.rows.length === 0) return res.status(404).json({ error: 'Machine not found' });
      await audit(req.user?.username, 'UPDATE_MACHINE', `machine_id=${id} fields=${keys.join(',')}`);
      res.json({ success: true, message: 'Machine Updated' });
    } catch (err) {
      console.error('UPDATE ERROR:', err);
      res.status(500).json({ error: 'Update Failed' });
    }
  });

  // ── DEACTIVATE / ACTIVATE (never delete) ───────────────────────────────────
  router.post('/:id/deactivate', requireRole('SUPERVISOR'), async (req, res) => {
    try {
      const r = await pool.query(
        `UPDATE machines SET active = false WHERE machine_id = $1 RETURNING machine_id, active`, [req.params.id]);
      if (r.rows.length === 0) return res.status(404).json({ error: 'Machine not found' });
      await audit(req.user?.username, 'DEACTIVATE_MACHINE', `machine_id=${req.params.id}`);
      res.json({ success: true, machine: r.rows[0] });
    } catch (err) { console.error(err); res.status(500).json({ error: err.message }); }
  });

  router.post('/:id/activate', requireRole('SUPERVISOR'), async (req, res) => {
    try {
      const r = await pool.query(
        `UPDATE machines SET active = true WHERE machine_id = $1 RETURNING machine_id, active`, [req.params.id]);
      if (r.rows.length === 0) return res.status(404).json({ error: 'Machine not found' });
      await audit(req.user?.username, 'ACTIVATE_MACHINE', `machine_id=${req.params.id}`);
      res.json({ success: true, machine: r.rows[0] });
    } catch (err) { console.error(err); res.status(500).json({ error: err.message }); }
  });

  // ── CANONICAL FLEET STATUS ─────────────────────────────────────────────────
  // ONE machine-status calculation (src/lib/machine/fleet-status) shared by the
  // Main Dashboard, Operations Dashboard and TV Dashboard — so every surface
  // reports identical counts and classifications for the same dataset. Status
  // carries EXPLICIT telemetry freshness (a stale reading is never shown as
  // live); counts use the ACTIVE-machine denominator; no production figure is
  // fabricated (values come from machine_live_data / production_records).
  // `/dashboard` is kept as a backward-compatible alias of `/fleet-status`.
  const fleetStatusHandler = async (req, res) => {
    try {
      const snapshot = await fleetStatus.computeFleetStatus(pool, {
        getShiftSettings, detectCurrentShift,
      });
      res.json(snapshot);
    } catch (err) {
      console.error('FLEET-STATUS ERROR:', err);
      res.status(500).json({ error: err.message });
    }
  };
  router.get('/fleet-status', fleetStatusHandler);
  router.get('/dashboard', fleetStatusHandler); // alias (Machine Monitor retired)

  // ── FABRIC ASSIGNMENT (item-linked) ─────────────────────────────────────────
  router.get('/:id/fabric/current', async (req, res) => {
    try {
      const r = await pool.query(
        `SELECT * FROM machine_fabric_assignments WHERE machine_id=$1 AND status='RUNNING' ORDER BY started_at DESC LIMIT 1`,
        [req.params.id]);
      res.json(r.rows[0] || null);
    } catch (err) { console.error(err); res.status(500).json({ error: err.message }); }
  });

  router.get('/:id/fabric/history', async (req, res) => {
    try {
      const r = await pool.query(
        `SELECT a.*, i.item_code AS current_item_code
         FROM machine_fabric_assignments a
         LEFT JOIN items i ON i.item_id = a.item_id
         WHERE a.machine_id=$1 ORDER BY a.started_at DESC, a.assignment_id DESC`,
        [req.params.id]);
      res.json(r.rows);
    } catch (err) { console.error(err); res.status(500).json({ error: err.message }); }
  });

  // Assign (or change) the running fabric from an EXISTING Item Master item.
  router.post('/:id/fabric', requireRole('OPERATOR'), async (req, res) => {
    const machineId = req.params.id;
    const client = await pool.connect();
    try {
      const itemId = req.body.item_id;
      if (itemId == null || !Number.isFinite(Number(itemId))) {
        return res.status(400).json({ error: 'A valid item_id (MES Item Master) is required' });
      }
      await client.query('BEGIN');

      // machine must exist
      const mach = await client.query(`SELECT machine_id FROM machines WHERE machine_id=$1`, [machineId]);
      if (mach.rows.length === 0) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Machine not found' }); }

      // item must exist and be active — identity is item_id, never a name
      const itemR = await client.query(
        `SELECT item_id, item_code, item_name, is_active, status FROM items WHERE item_id=$1`, [Number(itemId)]);
      if (itemR.rows.length === 0) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'Unknown item_id', reasons: ['UNKNOWN_ITEM'] }); }
      const item = itemR.rows[0];
      if (item.is_active === false || item.status === 'INACTIVE') {
        await client.query('ROLLBACK'); return res.status(400).json({ error: 'Item is inactive', reasons: ['INACTIVE_ITEM'] });
      }

      // Resolve the operator when an id is supplied: confirm it exists and pull
      // the canonical operator_name from the master, so the assignment records a
      // real name (not free text) and a bad id is a 400 here, never a FK 500.
      let operatorName = req.body.operator_name || null;
      const opIdRaw = req.body.operator_id;
      if (opIdRaw != null && opIdRaw !== '') {
        if (!Number.isInteger(Number(opIdRaw))) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Invalid operator_id (must reference an operator)', reasons: ['INVALID_OPERATOR_ID'] });
        }
        const opR = await client.query(`SELECT operator_id, operator_name FROM operators WHERE operator_id=$1`, [Number(opIdRaw)]);
        if (opR.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Unknown operator_id', reasons: ['UNKNOWN_OPERATOR'] });
        }
        if (!operatorName) operatorName = opR.rows[0].operator_name;
      }

      const curR = await client.query(
        `SELECT assignment_id, item_id, status FROM machine_fabric_assignments WHERE machine_id=$1 AND status='RUNNING' ORDER BY started_at DESC LIMIT 1`,
        [machineId]);
      const current = curR.rows[0] || null;

      const plan = fabric.planAssign(current, {
        machine_id: machineId,
        item,
        operator: { operator_id: opIdRaw || null, operator_name: operatorName },
        production_ref: req.body.production_ref,
        expected_qty_kg: req.body.expected_qty_kg,
        now: new Date().toISOString(),
      });
      if (!plan.ok) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'Assignment rejected', reasons: plan.errors }); }
      if (plan.noop) { await client.query('ROLLBACK'); return res.json({ success: true, noop: true, reason: plan.reason }); }

      if (plan.ops.close) {
        await client.query(
          `UPDATE machine_fabric_assignments SET status=$1, ended_at=$2 WHERE assignment_id=$3`,
          [plan.ops.close.status, plan.ops.close.ended_at, plan.ops.close.assignment_id]);
      }
      const ins = await client.query(
        `INSERT INTO machine_fabric_assignments
           (machine_id, item_id, item_code, item_name, operator_id, operator_name, assigned_by,
            production_ref, expected_qty_kg, status, started_at, previous_assignment_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'RUNNING',$10,$11) RETURNING *`,
        [plan.ops.open.machine_id, plan.ops.open.item_id, plan.ops.open.item_code, plan.ops.open.item_name,
         plan.ops.open.operator_id, plan.ops.open.operator_name, req.user?.username || 'system',
         plan.ops.open.production_ref, plan.ops.open.expected_qty_kg, plan.ops.open.started_at,
         plan.ops.open.previous_assignment_id]);
      await client.query(
        `UPDATE machines SET fabric=$1, fabric_item_id=$2 WHERE machine_id=$3`,
        [plan.ops.setCurrent.fabric, plan.ops.setCurrent.fabric_item_id, machineId]);

      await client.query(
        `INSERT INTO audit_logs (username, action, module, new_value)
         VALUES ($1,'ASSIGN_FABRIC','MACHINES',$2)`,
        [req.user?.username || 'system', `machine=${machineId} item_id=${plan.ops.open.item_id}`]);

      await client.query('COMMIT');
      res.status(201).json(ins.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (err.code === '23505') return res.status(409).json({ error: 'A running fabric assignment already exists for this machine' });
      console.error('ASSIGN FABRIC ERROR:', err);
      res.status(500).json({ error: err.message });
    } finally { client.release(); }
  });

  // Stop / complete the current running assignment.
  async function closeAssignment(req, res, action) {
    const machineId = req.params.id;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const curR = await client.query(
        `SELECT assignment_id, status FROM machine_fabric_assignments WHERE machine_id=$1 AND status='RUNNING' ORDER BY started_at DESC LIMIT 1`,
        [machineId]);
      const plan = fabric.planClose(curR.rows[0] || null, { machine_id: machineId, action, now: new Date().toISOString() });
      if (!plan.ok) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'Not possible', reasons: plan.errors }); }
      await client.query(
        `UPDATE machine_fabric_assignments SET status=$1, ended_at=$2 WHERE assignment_id=$3`,
        [plan.ops.close.status, plan.ops.close.ended_at, plan.ops.close.assignment_id]);
      // clear the denormalised current-fabric link (history keeps the record)
      await client.query(`UPDATE machines SET fabric_item_id=NULL WHERE machine_id=$1`, [machineId]);
      await client.query(
        `INSERT INTO audit_logs (username, action, module, new_value)
         VALUES ($1,$2,'MACHINES',$3)`,
        [req.user?.username || 'system', `${action.toUpperCase()}_FABRIC`, `machine=${machineId}`]);
      await client.query('COMMIT');
      res.json({ success: true, status: plan.ops.close.status });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      console.error('CLOSE FABRIC ERROR:', err);
      res.status(500).json({ error: err.message });
    } finally { client.release(); }
  }
  router.post('/:id/fabric/stop', requireRole('OPERATOR'), (req, res) => closeAssignment(req, res, 'stop'));
  router.post('/:id/fabric/complete', requireRole('OPERATOR'), (req, res) => closeAssignment(req, res, 'complete'));

  router.get('/:machineId/details', async (req, res) => {

    try {

      const { machineId } = req.params;

      const result = await pool.query(
        `
        SELECT
          m.*,
          ft.name AS fabric_name,
          COALESCE(ld.rpm, 0) AS rpm,
          COALESCE(ld.production_counter, 0) AS production_counter,
          COALESCE(ld.operator_name, 'N/A') AS operator_name,
          COALESCE(ld.dc_status, 'offline') AS dc_status,
          ld.shift,
          ld.timestamp AS last_data_at,
          dc.ip_address AS dc_ip,
          COALESCE(dc.status, 'UNREGISTERED') AS dc_network_status,
          dc.last_seen AS dc_last_seen,
          dt.reason AS downtime_reason,
          dt.start_time AS downtime_start_time,
          ROUND(EXTRACT(EPOCH FROM(NOW()-dt.start_time))/60, 1) AS downtime_duration_minutes,
          oa.operator_name AS assigned_operator,
          oa.operator_id AS assigned_operator_id,
          oa.assigned_at,
          fa.item_id    AS running_item_id,
          fa.item_code  AS running_item_code,
          fa.item_name  AS running_item_name,
          fa.started_at AS fabric_assigned_at,
          CASE
            WHEN dt.id IS NOT NULL THEN 'DOWNTIME'
            WHEN ld.machine_id IS NULL AND oa.assignment_id IS NOT NULL THEN 'RUNNING'
            WHEN ld.machine_id IS NULL AND m.dc_id IS NOT NULL THEN 'OFFLINE'
            WHEN ld.machine_id IS NULL THEN 'NO_DATA'
            WHEN LOWER(COALESCE(ld.dc_status, 'offline')) <> 'online' AND oa.assignment_id IS NOT NULL THEN 'RUNNING'
            WHEN LOWER(COALESCE(ld.dc_status, 'offline')) <> 'online' THEN 'OFFLINE'
            WHEN COALESCE(ld.rpm, 0) > 0 THEN 'RUNNING'
            ELSE 'STOPPED'
          END AS live_status,
          r.roll_id,
          r.roll_weight_kg,
          r.status AS roll_status
        FROM machines m
        LEFT JOIN machine_live_data ld ON m.machine_id = ld.machine_id
        LEFT JOIN data_collectors dc ON m.dc_id = dc.dc_id
        LEFT JOIN fabric_types ft ON m.fabric_code = ft.code
        LEFT JOIN rolls r ON m.machine_id = r.machine_id AND r.status IN ('OPEN', 'PENDING')
        LEFT JOIN LATERAL (
          SELECT assignment_id, operator_id, operator_name, assigned_at
          FROM operator_assignments
          WHERE machine_id = m.machine_id AND status = 'ACTIVE'
          ORDER BY assigned_at DESC LIMIT 1
        ) oa ON true
        LEFT JOIN LATERAL (
          SELECT item_id, item_code, item_name, started_at
          FROM machine_fabric_assignments
          WHERE machine_id = m.machine_id AND status = 'RUNNING'
          ORDER BY started_at DESC LIMIT 1
        ) fa ON true
        LEFT JOIN LATERAL (
          SELECT id, reason, start_time
          FROM machine_downtime
          WHERE machine_id = m.machine_id AND status = 'OPEN'
          ORDER BY start_time DESC LIMIT 1
        ) dt ON true
        WHERE m.machine_id = $1
        LIMIT 1
        `,
        [machineId]
      );

      res.json(result.rows[0]);

    } catch (err) {

      console.error(err);

      res.status(500).json({
        error: err.message
      });

    }

  });

  return router;
};
