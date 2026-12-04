// Manual Production Management (Milestone 107).
//
// A manual production entry is a BUSINESS TRANSACTION with an approval lifecycle
// (DRAFT → SUBMITTED → APPROVED/REJECTED/CORRECTION_REQUESTED), distinct from the
// production_records aggregate and the per-roll `rolls` inventory unit. On
// APPROVE it posts to rolls + production_records EXACTLY ONCE (idempotent), using
// the canonical posting statement + the shared roll builder — never a second
// convention. Approved entries are immutable; a change goes through `correct`,
// which preserves the original (SUPERSEDED), reverses its postings, and records a
// new linked entry. Every transition is audited.
//
// Pure helpers (validateShape / deriveTotals / canTransition / constants) are
// attached to module.exports so they are unit-testable without a database.

'use strict';

const { rollContext, materializeRolls } = require('./roll-materialize');

const SHIFTS = ['D', 'N', 'C'];
const STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CORRECTION_REQUESTED', 'SUPERSEDED'];

// Allowed transitions: from-status → set of actions.
const TRANSITIONS = {
  DRAFT:                { update: true, submit: 'SUBMITTED', delete: true },
  CORRECTION_REQUESTED: { update: true, submit: 'SUBMITTED' },
  SUBMITTED:            { approve: 'APPROVED', reject: 'REJECTED', request_correction: 'CORRECTION_REQUESTED', unsubmit: 'DRAFT' },
  APPROVED:             { correct: 'SUPERSEDED' },
  REJECTED:             {},
  SUPERSEDED:           {},
};

function canTransition(from, action) {
  const t = TRANSITIONS[from];
  return !!(t && t[action]);
}
function nextStatus(from, action) {
  const t = TRANSITIONS[from] || {};
  return typeof t[action] === 'string' ? t[action] : from;
}

function round3(n) { return Math.round(Number(n) * 1000) / 1000; }

// Derive the authoritative totals. When per-roll weights are supplied they are
// authoritative; otherwise the provided total_weight_kg / roll_count are used.
function deriveTotals(body) {
  const details = Array.isArray(body.roll_details)
    ? body.roll_details.map((r) => ({ weight_kg: Number(r.weight_kg) })).filter((r) => !Number.isNaN(r.weight_kg))
    : null;
  if (details && details.length) {
    const total = round3(details.reduce((s, r) => s + r.weight_kg, 0));
    return { rollDetails: details, rollCount: details.length, totalWeight: total, fromDetails: true };
  }
  const total = body.total_weight_kg != null ? round3(body.total_weight_kg) : NaN;
  const rc = body.roll_count != null ? Number(body.roll_count) : 0;
  return { rollDetails: null, rollCount: rc, totalWeight: total, fromDetails: false };
}

// Pure shape validation (no DB). Returns an array of human-readable errors.
function validateShape(body) {
  const errors = [];
  if (!body || typeof body !== 'object') return ['request body is required'];

  if (!body.machine_id) errors.push('machine_id is required');
  if (!body.shift || !SHIFTS.includes(body.shift)) errors.push(`shift must be one of ${SHIFTS.join(', ')}`);

  const date = body.record_date || body.date;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    errors.push('record_date (YYYY-MM-DD) is required');
  } else {
    const d = new Date(`${date}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) errors.push('record_date is not a valid date');
    else if (date > new Date().toISOString().slice(0, 10)) errors.push('record_date cannot be in the future');
  }

  const { rollDetails, rollCount, totalWeight, fromDetails } = deriveTotals(body);
  if (!(totalWeight > 0)) errors.push('total_weight_kg must be greater than 0');
  if (!Number.isInteger(rollCount) || rollCount < 0) errors.push('roll_count must be a non-negative integer');

  if (rollDetails) {
    if (rollDetails.some((r) => !(r.weight_kg > 0))) errors.push('each roll weight must be greater than 0');
    if (body.roll_count != null && Number(body.roll_count) !== rollDetails.length) {
      errors.push('roll_count must match the number of roll_details');
    }
  } else if (!fromDetails && body.total_weight_kg == null) {
    errors.push('total_weight_kg (or roll_details) is required');
  }

  if (body.start_time && body.end_time) {
    const s = new Date(body.start_time); const e = new Date(body.end_time);
    if (Number.isNaN(s.getTime())) errors.push('start_time is not a valid timestamp');
    else if (Number.isNaN(e.getTime())) errors.push('end_time is not a valid timestamp');
    else if (e <= s) errors.push('end_time must be after start_time');
  }
  if (body.duration_minutes != null && !(Number(body.duration_minutes) >= 0)) {
    errors.push('duration_minutes must be zero or positive');
  }
  return errors;
}

module.exports = (pool) => {
  const MODULE = 'MANUAL_PRODUCTION';

  async function audit(client, row) {
    await client.query(
      `INSERT INTO manual_production_entry_audit
         (entry_id, action, from_status, to_status, actor, actor_role, reason, before, after)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [row.entry_id, row.action, row.from_status || null, row.to_status || null,
       row.actor || null, row.actor_role || null, row.reason || null,
       row.before ? JSON.stringify(row.before) : null,
       row.after ? JSON.stringify(row.after) : null]);
  }
  async function globalAudit(client, user, action, oldV, newV) {
    // user_id is left NULL to avoid coupling this best-effort cross-module audit
    // to the users FK; `username` carries the actor, and the per-entry
    // manual_production_entry_audit trail records actor + role in full.
    await client.query(
      `INSERT INTO audit_logs (user_id, username, action, module, old_value, new_value)
       VALUES (NULL,$1,$2,$3,$4,$5)`,
      [user?.username || null, action, MODULE,
       oldV ? JSON.stringify(oldV) : null, newV ? JSON.stringify(newV) : null]);
  }

  // DB-backed reference checks. Returns { errors, machine, item, operator, assignedItemId }.
  async function refChecks(db, body) {
    const errors = [];
    let machine = null; let item = null; let operator = null; let assignedItemId = null;

    if (body.machine_id) {
      const m = await db.query(`SELECT machine_id, active, fabric, fabric_code FROM machines WHERE machine_id=$1`, [body.machine_id]);
      if (!m.rows.length) errors.push(`unknown machine: ${body.machine_id}`);
      else {
        machine = m.rows[0];
        if (machine.active === false) errors.push(`machine ${body.machine_id} is inactive`);
        const fa = await db.query(
          `SELECT item_id FROM machine_fabric_assignments WHERE machine_id=$1 AND status='RUNNING' ORDER BY started_at DESC LIMIT 1`,
          [body.machine_id]);
        if (fa.rows.length) assignedItemId = fa.rows[0].item_id;
      }
    }

    if (body.item_id != null) {
      const it = await db.query(`SELECT item_id, item_code, item_name, status, is_active FROM items WHERE item_id=$1`, [body.item_id]);
      if (!it.rows.length) errors.push(`unknown item: ${body.item_id}`);
      else {
        item = it.rows[0];
        if (item.status !== 'ACTIVE' || item.is_active === false) errors.push(`item ${body.item_id} is not active`);
      }
    }

    if (body.operator_id != null) {
      const op = await db.query(`SELECT operator_id, operator_code, operator_name, status FROM operators WHERE operator_id=$1`, [body.operator_id]);
      if (!op.rows.length) errors.push(`unknown operator: ${body.operator_id}`);
      else {
        operator = op.rows[0];
        if (operator.status === 'INACTIVE') errors.push(`operator ${body.operator_id} is inactive`);
      }
    }

    // Fabric-vs-assignment: a differing item needs an explicit supervisor override.
    if (assignedItemId != null && body.item_id != null && Number(body.item_id) !== Number(assignedItemId)) {
      if (!body.fabric_override) {
        errors.push(`item ${body.item_id} does not match machine ${body.machine_id}'s assigned fabric (item ${assignedItemId}); set fabric_override with a reason to override`);
      } else if (!body.override_reason) {
        errors.push('override_reason is required when fabric_override is set');
      }
    }
    return { errors, machine, item, operator, assignedItemId };
  }

  function shapeRow(r) {
    return r ? { ...r } : r;
  }

  async function create(body, user) {
    const shapeErrors = validateShape(body);
    if (shapeErrors.length) return { code: 400, error: shapeErrors.join('; '), errors: shapeErrors };

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const ref = await refChecks(client, body);
      if (ref.errors.length) { await client.query('ROLLBACK'); return { code: 400, error: ref.errors.join('; '), errors: ref.errors }; }

      const date = body.record_date || body.date;
      const { rollDetails, rollCount, totalWeight } = deriveTotals(body);
      const itemId = body.item_id != null ? body.item_id : ref.assignedItemId; // default to assigned fabric
      const wantSubmit = body.submit === true || body.status === 'SUBMITTED';

      // Duplicate guard: same machine/date/shift/operator/total still live.
      const dup = await client.query(
        `SELECT id, entry_no FROM manual_production_entries
          WHERE machine_id=$1 AND record_date=$2 AND shift=$3
            AND COALESCE(operator_id,-1)=COALESCE($4,-1)
            AND ROUND(total_weight_kg,3)=ROUND($5,3)
            AND status NOT IN ('REJECTED','SUPERSEDED')`,
        [body.machine_id, date, body.shift, body.operator_id ?? null, totalWeight]);
      if (dup.rows.length && !body.allow_duplicate) {
        await client.query('ROLLBACK');
        return { code: 409, error: `duplicate of entry ${dup.rows[0].entry_no || dup.rows[0].id} (same machine/date/shift/operator/weight); set allow_duplicate to force` };
      }

      const ins = await client.query(
        `INSERT INTO manual_production_entries
           (machine_id, record_date, shift, item_id, operator_id, roll_count, total_weight_kg,
            roll_details, start_time, end_time, duration_minutes, remarks, status,
            fabric_override, override_reason, correction_of,
            submitted_by, submitted_at, created_by, modified_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$19)
         RETURNING *`,
        [body.machine_id, date, body.shift, itemId, body.operator_id ?? null, rollCount, totalWeight,
         rollDetails ? JSON.stringify(rollDetails) : null,
         body.start_time || null, body.end_time || null, body.duration_minutes ?? null,
         body.remarks || null, wantSubmit ? 'SUBMITTED' : 'DRAFT',
         !!body.fabric_override, body.override_reason || null, body.correction_of || null,
         wantSubmit ? (user?.username || null) : null, wantSubmit ? new Date() : null,
         user?.username || null]);
      const row = ins.rows[0];

      // Human-readable entry number keyed on the guaranteed-unique id.
      const entryNo = `MPE-${String(date).replace(/-/g, '')}-${String(row.id).padStart(5, '0')}`;
      await client.query(`UPDATE manual_production_entries SET entry_no=$1 WHERE id=$2`, [entryNo, row.id]);
      row.entry_no = entryNo;

      await audit(client, { entry_id: row.id, action: 'CREATE', to_status: 'DRAFT', actor: user?.username, actor_role: user?.role, after: shapeRow(row) });
      if (wantSubmit) await audit(client, { entry_id: row.id, action: 'SUBMIT', from_status: 'DRAFT', to_status: 'SUBMITTED', actor: user?.username, actor_role: user?.role });
      await globalAudit(client, user, 'CREATE', null, { id: row.id, entry_no: entryNo });
      await client.query('COMMIT');
      return { ok: true, code: 201, entry: row };
    } catch (e) {
      await client.query('ROLLBACK');
      return { code: 500, error: e.message };
    } finally {
      client.release();
    }
  }

  async function get(id) {
    const r = await pool.query(
      `SELECT e.*, m.machine_name, m.fabric AS machine_fabric,
              i.item_code, i.item_name, o.operator_code, o.operator_name
         FROM manual_production_entries e
         LEFT JOIN machines m ON e.machine_id=m.machine_id
         LEFT JOIN items i ON e.item_id=i.item_id
         LEFT JOIN operators o ON e.operator_id=o.operator_id
        WHERE e.id=$1`, [id]);
    if (!r.rows.length) return { code: 404, error: 'entry not found' };
    const history = await pool.query(
      `SELECT action, from_status, to_status, actor, actor_role, reason, created_at
         FROM manual_production_entry_audit WHERE entry_id=$1 ORDER BY id ASC`, [id]);
    let rolls = [];
    if (Array.isArray(r.rows[0].posted_roll_ids) && r.rows[0].posted_roll_ids.length) {
      rolls = (await pool.query(
        `SELECT roll_id, actual_weight_kg AS weight_kg, status, warehouse_status FROM rolls WHERE roll_id = ANY($1)`,
        [r.rows[0].posted_roll_ids])).rows;
    }
    return { ok: true, entry: r.rows[0], history: history.rows, rolls };
  }

  async function list(f = {}) {
    const cond = []; const params = []; let i = 1;
    if (f.from)        { cond.push(`e.record_date >= $${i++}`); params.push(f.from); }
    if (f.to)          { cond.push(`e.record_date <= $${i++}`); params.push(f.to); }
    if (f.machine_id)  { cond.push(`e.machine_id = $${i++}`); params.push(f.machine_id); }
    if (f.shift)       { cond.push(`e.shift = $${i++}`); params.push(f.shift); }
    if (f.operator_id) { cond.push(`e.operator_id = $${i++}`); params.push(f.operator_id); }
    if (f.item_id)     { cond.push(`e.item_id = $${i++}`); params.push(f.item_id); }
    if (f.status)      { cond.push(`e.status = $${i++}`); params.push(f.status); }
    const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
    const limit = Math.min(Math.max(parseInt(f.limit) || 200, 1), 1000);
    const r = await pool.query(
      `SELECT e.id, e.entry_no, e.machine_id, m.machine_name, e.record_date, e.shift,
              e.item_id, i.item_code, i.item_name, e.operator_id, o.operator_name,
              e.roll_count, e.total_weight_kg, e.status, e.fabric_override,
              e.correction_of, e.superseded_by, e.rolls_posted,
              e.created_by, e.created_at, e.approved_by, e.approved_at
         FROM manual_production_entries e
         LEFT JOIN machines m ON e.machine_id=m.machine_id
         LEFT JOIN items i ON e.item_id=i.item_id
         LEFT JOIN operators o ON e.operator_id=o.operator_id
         ${where}
         ORDER BY e.record_date DESC, e.id DESC
         LIMIT ${limit}`, params);
    return { ok: true, entries: r.rows };
  }

  async function update(id, body, user) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const cur = (await client.query(`SELECT * FROM manual_production_entries WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (!cur) { await client.query('ROLLBACK'); return { code: 404, error: 'entry not found' }; }
      if (!canTransition(cur.status, 'update')) {
        await client.query('ROLLBACK');
        return { code: 409, error: `cannot edit an entry in status ${cur.status} (only DRAFT or CORRECTION_REQUESTED are editable)` };
      }
      const merged = {
        machine_id: body.machine_id ?? cur.machine_id,
        shift: body.shift ?? cur.shift,
        record_date: body.record_date ?? body.date ?? (cur.record_date instanceof Date ? cur.record_date.toISOString().slice(0, 10) : cur.record_date),
        item_id: body.item_id ?? cur.item_id,
        operator_id: body.operator_id ?? cur.operator_id,
        roll_details: body.roll_details,
        total_weight_kg: body.total_weight_kg,
        roll_count: body.roll_count,
        start_time: body.start_time, end_time: body.end_time, duration_minutes: body.duration_minutes,
        fabric_override: body.fabric_override ?? cur.fabric_override,
        override_reason: body.override_reason ?? cur.override_reason,
      };
      const shapeErrors = validateShape(merged);
      if (shapeErrors.length) { await client.query('ROLLBACK'); return { code: 400, error: shapeErrors.join('; '), errors: shapeErrors }; }
      const ref = await refChecks(client, merged);
      if (ref.errors.length) { await client.query('ROLLBACK'); return { code: 400, error: ref.errors.join('; '), errors: ref.errors }; }

      const { rollDetails, rollCount, totalWeight } = deriveTotals(merged);
      const wantSubmit = body.submit === true;
      const toStatus = wantSubmit ? 'SUBMITTED' : cur.status;
      const upd = await client.query(
        `UPDATE manual_production_entries SET
            machine_id=$1, record_date=$2, shift=$3, item_id=$4, operator_id=$5,
            roll_count=$6, total_weight_kg=$7, roll_details=$8,
            start_time=$9, end_time=$10, duration_minutes=$11, remarks=$12,
            fabric_override=$13, override_reason=$14, status=$15,
            submitted_by=CASE WHEN $16 THEN $17 ELSE submitted_by END,
            submitted_at=CASE WHEN $16 THEN NOW() ELSE submitted_at END,
            modified_by=$17, updated_at=NOW()
          WHERE id=$18 RETURNING *`,
        [merged.machine_id, merged.record_date, merged.shift, merged.item_id, merged.operator_id,
         rollCount, totalWeight, rollDetails ? JSON.stringify(rollDetails) : null,
         merged.start_time || cur.start_time, merged.end_time || cur.end_time,
         merged.duration_minutes ?? cur.duration_minutes,
         body.remarks ?? cur.remarks, !!merged.fabric_override, merged.override_reason || null,
         toStatus, wantSubmit, user?.username || null, id]);
      await audit(client, { entry_id: id, action: wantSubmit ? 'UPDATE_SUBMIT' : 'UPDATE', from_status: cur.status, to_status: toStatus, actor: user?.username, actor_role: user?.role, before: shapeRow(cur), after: shapeRow(upd.rows[0]) });
      await client.query('COMMIT');
      return { ok: true, entry: upd.rows[0] };
    } catch (e) {
      await client.query('ROLLBACK');
      return { code: 500, error: e.message };
    } finally {
      client.release();
    }
  }

  async function transition(id, action, user, opts = {}) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const cur = (await client.query(`SELECT * FROM manual_production_entries WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (!cur) { await client.query('ROLLBACK'); return { code: 404, error: 'entry not found' }; }
      if (!canTransition(cur.status, action)) {
        await client.query('ROLLBACK');
        return { code: 409, error: `cannot ${action} an entry in status ${cur.status}` };
      }
      if ((action === 'reject' || action === 'request_correction') && !opts.reason) {
        await client.query('ROLLBACK');
        return { code: 400, error: `a reason is required to ${action === 'reject' ? 'reject' : 'request a correction'}` };
      }
      const to = nextStatus(cur.status, action);
      const sets = [`status=$2`, `updated_at=NOW()`, `modified_by=$3`];
      const params = [id, to, user?.username || null];
      let p = 4;
      if (action === 'submit') { sets.push(`submitted_by=$${p}`, `submitted_at=NOW()`); params.push(user?.username || null); p++; }
      if (action === 'reject') { sets.push(`rejected_by=$${p}`, `rejected_at=NOW()`, `reject_reason=$${p + 1}`); params.push(user?.username || null, opts.reason); p += 2; }

      await client.query(`UPDATE manual_production_entries SET ${sets.join(', ')} WHERE id=$1`, params);
      await audit(client, { entry_id: id, action: action.toUpperCase(), from_status: cur.status, to_status: to, actor: user?.username, actor_role: user?.role, reason: opts.reason || null });
      await globalAudit(client, user, action.toUpperCase(), { id, status: cur.status }, { id, status: to });
      await client.query('COMMIT');
      return { ok: true, id, status: to };
    } catch (e) {
      await client.query('ROLLBACK');
      return { code: 500, error: e.message };
    } finally {
      client.release();
    }
  }

  const submit = (id, user) => transition(id, 'submit', user);
  const reject = (id, reason, user) => transition(id, 'reject', user, { reason });
  const requestCorrection = (id, reason, user) => transition(id, 'request_correction', user, { reason });

  // APPROVE — the single posting point. Materialises rolls + increments
  // production_records exactly once, inside one transaction, idempotently.
  async function approve(id, user) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const cur = (await client.query(`SELECT * FROM manual_production_entries WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (!cur) { await client.query('ROLLBACK'); return { code: 404, error: 'entry not found' }; }
      if (!canTransition(cur.status, 'approve')) {
        await client.query('ROLLBACK');
        return { code: 409, error: `cannot approve an entry in status ${cur.status} (must be SUBMITTED)` };
      }
      if (cur.rolls_posted) { // idempotency guard — never post twice
        await client.query('ROLLBACK');
        return { code: 409, error: 'entry already posted' };
      }

      const date = cur.record_date instanceof Date ? cur.record_date.toISOString().slice(0, 10) : cur.record_date;
      const total = round3(cur.total_weight_kg);

      // Rolls to materialise: real per-roll weights when captured, else one lot
      // carrying the full total (never invent per-roll sub-weights).
      let rollsIn;
      if (Array.isArray(cur.roll_details) && cur.roll_details.length) {
        rollsIn = cur.roll_details.map((r) => ({ weight_kg: Number(r.weight_kg) }));
      } else {
        rollsIn = [{ weight_kg: total }];
      }

      const ctx = await rollContext(client, cur.machine_id);
      if (!ctx) { await client.query('ROLLBACK'); return { code: 404, error: `unknown machine: ${cur.machine_id}` }; }

      // Fabric for the roll: the entry's chosen item when set, else machine default.
      let fabricType = ctx.defaultFabric || null;
      let fabricItemId = cur.item_id != null ? cur.item_id : ctx.fabric_item_id;
      let operatorRef = user?.username || null;
      if (cur.item_id != null) {
        const it = await client.query(`SELECT item_name FROM items WHERE item_id=$1`, [cur.item_id]);
        if (it.rows.length) fabricType = it.rows[0].item_name;
      }
      if (cur.operator_id != null) {
        const op = await client.query(`SELECT operator_code FROM operators WHERE operator_id=$1`, [cur.operator_id]);
        if (op.rows.length) operatorRef = op.rows[0].operator_code;
      }

      const created = await materializeRolls(
        client,
        { machine_id: cur.machine_id, shift: cur.shift, date, rolls: rollsIn, ctx, fabricType, fabricItemId, operatorRef },
        user?.username);

      // Canonical production_records posting (same ON CONFLICT as roll approval).
      await client.query(
        `INSERT INTO production_records (machine_id, record_date, shift, production_kg, sample_count)
         VALUES ($1,$2,$3,$4,1)
         ON CONFLICT (machine_id, record_date, shift) DO UPDATE SET
           production_kg = production_records.production_kg + $4,
           sample_count  = production_records.sample_count + 1,
           updated_at    = NOW()`,
        [cur.machine_id, date, cur.shift, total]);

      const rollIds = created.map((r) => r.roll_id);
      const upd = await client.query(
        `UPDATE manual_production_entries SET
            status='APPROVED', approved_by=$2, approved_at=NOW(),
            rolls_posted=TRUE, posted_at=NOW(), posted_roll_ids=$3, production_posted_kg=$4,
            modified_by=$2, updated_at=NOW()
          WHERE id=$1 RETURNING *`,
        [id, user?.username || null, rollIds, total]);

      await audit(client, { entry_id: id, action: 'APPROVE', from_status: 'SUBMITTED', to_status: 'APPROVED', actor: user?.username, actor_role: user?.role, after: { posted_roll_ids: rollIds, production_posted_kg: total } });
      await globalAudit(client, user, 'APPROVE', { id, status: 'SUBMITTED' }, { id, status: 'APPROVED', rolls: rollIds, production_kg: total });
      await client.query('COMMIT');
      return { ok: true, entry: upd.rows[0], rolls: created, production_kg: total };
    } catch (e) {
      await client.query('ROLLBACK');
      return { code: 500, error: e.message };
    } finally {
      client.release();
    }
  }

  // CORRECT an APPROVED entry: preserve the original (SUPERSEDED), reverse its
  // postings exactly, and create a new linked entry. Nothing is silently edited.
  async function correct(id, body, user) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const cur = (await client.query(`SELECT * FROM manual_production_entries WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (!cur) { await client.query('ROLLBACK'); return { code: 404, error: 'entry not found' }; }
      if (!canTransition(cur.status, 'correct')) {
        await client.query('ROLLBACK');
        return { code: 409, error: `only an APPROVED entry can be corrected (status is ${cur.status})` };
      }
      if (!body.reason) { await client.query('ROLLBACK'); return { code: 400, error: 'a reason is required to correct an approved entry' }; }

      // 1. Reverse the original's inventory + production postings.
      if (cur.rolls_posted && Array.isArray(cur.posted_roll_ids) && cur.posted_roll_ids.length) {
        await client.query(
          `UPDATE rolls SET status='CANCELLED', warehouse_status='CANCELLED', updated_at=NOW() WHERE roll_id = ANY($1)`,
          [cur.posted_roll_ids]);
      }
      if (cur.production_posted_kg != null) {
        const date = cur.record_date instanceof Date ? cur.record_date.toISOString().slice(0, 10) : cur.record_date;
        await client.query(
          `UPDATE production_records SET
             production_kg = GREATEST(0, production_kg - $4),
             sample_count  = GREATEST(0, sample_count - 1),
             updated_at    = NOW()
           WHERE machine_id=$1 AND record_date=$2 AND shift=$3`,
          [cur.machine_id, date, cur.shift, round3(cur.production_posted_kg)]);
      }

      // 2. Create the replacement entry (DRAFT unless caller submits it).
      // Quantity precedence: explicit new per-roll weights win; else an explicit
      // new total wins (and stale per-roll details are dropped); else inherit the
      // original's per-roll weights, else its total. A new total is never
      // silently overridden by the original's roll_details.
      let repRollDetails; let repTotal;
      if (Array.isArray(body.roll_details) && body.roll_details.length) {
        repRollDetails = body.roll_details; repTotal = undefined;
      } else if (body.total_weight_kg != null) {
        repRollDetails = undefined; repTotal = body.total_weight_kg;
      } else if (Array.isArray(cur.roll_details) && cur.roll_details.length) {
        repRollDetails = cur.roll_details; repTotal = undefined;
      } else {
        repRollDetails = undefined; repTotal = cur.total_weight_kg;
      }
      const replacement = {
        machine_id: body.machine_id ?? cur.machine_id,
        shift: body.shift ?? cur.shift,
        record_date: body.record_date ?? body.date ?? (cur.record_date instanceof Date ? cur.record_date.toISOString().slice(0, 10) : cur.record_date),
        item_id: body.item_id ?? cur.item_id,
        operator_id: body.operator_id ?? cur.operator_id,
        roll_details: repRollDetails,
        total_weight_kg: repTotal,
        roll_count: body.roll_count,
        remarks: body.remarks ?? cur.remarks,
        fabric_override: body.fabric_override ?? cur.fabric_override,
        override_reason: body.override_reason ?? cur.override_reason,
        correction_of: id,
        allow_duplicate: true, // a correction intentionally mirrors the original
        submit: body.submit === true,
      };
      const shapeErrors = validateShape(replacement);
      if (shapeErrors.length) { await client.query('ROLLBACK'); return { code: 400, error: shapeErrors.join('; '), errors: shapeErrors }; }
      const ref = await refChecks(client, replacement);
      if (ref.errors.length) { await client.query('ROLLBACK'); return { code: 400, error: ref.errors.join('; '), errors: ref.errors }; }

      const { rollDetails, rollCount, totalWeight } = deriveTotals(replacement);
      const itemId = replacement.item_id != null ? replacement.item_id : ref.assignedItemId;
      const wantSubmit = replacement.submit === true;
      const ins = await client.query(
        `INSERT INTO manual_production_entries
           (machine_id, record_date, shift, item_id, operator_id, roll_count, total_weight_kg,
            roll_details, remarks, status, fabric_override, override_reason, correction_of,
            submitted_by, submitted_at, created_by, modified_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$16) RETURNING *`,
        [replacement.machine_id, replacement.record_date, replacement.shift, itemId, replacement.operator_id ?? null,
         rollCount, totalWeight, rollDetails ? JSON.stringify(rollDetails) : null, replacement.remarks || null,
         wantSubmit ? 'SUBMITTED' : 'DRAFT', !!replacement.fabric_override, replacement.override_reason || null, id,
         wantSubmit ? (user?.username || null) : null, wantSubmit ? new Date() : null, user?.username || null]);
      const nw = ins.rows[0];
      const entryNo = `MPE-${String(replacement.record_date).replace(/-/g, '')}-${String(nw.id).padStart(5, '0')}`;
      await client.query(`UPDATE manual_production_entries SET entry_no=$1 WHERE id=$2`, [entryNo, nw.id]);
      nw.entry_no = entryNo;

      // 3. Supersede the original.
      await client.query(
        `UPDATE manual_production_entries SET status='SUPERSEDED', superseded_by=$2, rolls_posted=FALSE, modified_by=$3, updated_at=NOW() WHERE id=$1`,
        [id, nw.id, user?.username || null]);

      await audit(client, { entry_id: id, action: 'REVERSE', from_status: 'APPROVED', to_status: 'SUPERSEDED', actor: user?.username, actor_role: user?.role, reason: body.reason, after: { superseded_by: nw.id } });
      await audit(client, { entry_id: nw.id, action: 'CORRECT', to_status: nw.status, actor: user?.username, actor_role: user?.role, reason: body.reason, before: { correction_of: id } });
      await globalAudit(client, user, 'CORRECT', { id, status: 'APPROVED' }, { superseded_by: nw.id, new_entry: entryNo });
      await client.query('COMMIT');
      return { ok: true, superseded: id, entry: nw };
    } catch (e) {
      await client.query('ROLLBACK');
      return { code: 500, error: e.message };
    } finally {
      client.release();
    }
  }

  // Reporting — totals computed only from saved entries; counted vs posted
  // distinguished by status. group_by: machine|shift|operator|fabric|date.
  async function report(f = {}) {
    const cond = []; const params = []; let i = 1;
    if (f.from)       { cond.push(`e.record_date >= $${i++}`); params.push(f.from); }
    if (f.to)         { cond.push(`e.record_date <= $${i++}`); params.push(f.to); }
    if (f.machine_id) { cond.push(`e.machine_id = $${i++}`); params.push(f.machine_id); }
    if (f.shift)      { cond.push(`e.shift = $${i++}`); params.push(f.shift); }
    if (f.operator_id){ cond.push(`e.operator_id = $${i++}`); params.push(f.operator_id); }
    if (f.item_id)    { cond.push(`e.item_id = $${i++}`); params.push(f.item_id); }
    // SUPERSEDED entries are excluded from totals (their postings were reversed).
    cond.push(`e.status <> 'SUPERSEDED'`);
    const where = `WHERE ${cond.join(' AND ')}`;

    const dims = {
      machine:  { sel: `e.machine_id AS key, MAX(m.machine_name) AS label`, grp: `e.machine_id`, join: `LEFT JOIN machines m ON e.machine_id=m.machine_id` },
      shift:    { sel: `e.shift AS key, e.shift AS label`, grp: `e.shift`, join: `` },
      operator: { sel: `e.operator_id::text AS key, MAX(o.operator_name) AS label`, grp: `e.operator_id`, join: `LEFT JOIN operators o ON e.operator_id=o.operator_id` },
      fabric:   { sel: `e.item_id::text AS key, MAX(i.item_name) AS label`, grp: `e.item_id`, join: `LEFT JOIN items i ON e.item_id=i.item_id` },
      date:     { sel: `e.record_date::text AS key, e.record_date::text AS label`, grp: `e.record_date`, join: `` },
    };
    const d = dims[f.group_by] || dims.machine;
    const r = await pool.query(
      `SELECT ${d.sel},
              COUNT(*) AS entries,
              SUM(e.roll_count) AS rolls,
              SUM(e.total_weight_kg) AS total_kg,
              SUM(e.total_weight_kg) FILTER (WHERE e.status='APPROVED') AS approved_kg,
              SUM(e.total_weight_kg) FILTER (WHERE e.status IN ('DRAFT','SUBMITTED','CORRECTION_REQUESTED')) AS pending_kg,
              COUNT(*) FILTER (WHERE e.status='APPROVED') AS approved_entries,
              COUNT(*) FILTER (WHERE e.status='SUBMITTED') AS submitted_entries,
              COUNT(*) FILTER (WHERE e.status='DRAFT') AS draft_entries,
              COUNT(*) FILTER (WHERE e.status='REJECTED') AS rejected_entries,
              COUNT(*) FILTER (WHERE e.status='CORRECTION_REQUESTED') AS correction_entries
         FROM manual_production_entries e
         ${d.join}
         ${where}
         GROUP BY ${d.grp}
         ORDER BY total_kg DESC NULLS LAST`, params);
    const totals = r.rows.reduce((a, x) => {
      a.total_kg += parseFloat(x.total_kg || 0);
      a.approved_kg += parseFloat(x.approved_kg || 0);
      a.pending_kg += parseFloat(x.pending_kg || 0);
      a.rolls += parseInt(x.rolls || 0);
      a.entries += parseInt(x.entries || 0);
      return a;
    }, { total_kg: 0, approved_kg: 0, pending_kg: 0, rolls: 0, entries: 0 });
    return { ok: true, group_by: f.group_by || 'machine', rows: r.rows, totals };
  }

  return { create, get, list, update, submit, approve, reject, requestCorrection, correct, report };
};

// Pure helpers for unit tests (no DB).
module.exports.validateShape = validateShape;
module.exports.deriveTotals = deriveTotals;
module.exports.canTransition = canTransition;
module.exports.nextStatus = nextStatus;
module.exports.SHIFTS = SHIFTS;
module.exports.STATUSES = STATUSES;
module.exports.TRANSITIONS = TRANSITIONS;
