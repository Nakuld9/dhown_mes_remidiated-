// Machine running-fabric assignment — lifecycle planning (pure, DB-free).
//
// Milestone 105, Phase 3. The running fabric on a machine is an EXISTING MES
// Item Master item (items.item_id), never a free-text name used as a
// relationship. This module decides, given the machine's current open
// assignment and a requested action, WHAT database operations to perform —
// close the current open assignment, open a new one, set the denormalised
// "current fabric" display on machines — without touching the database itself.
//
// Rules enforced here:
//   * Identity is the canonical item_id. The item name/code is a display
//     snapshot only.
//   * Exactly one RUNNING assignment per machine. Starting/changing closes the
//     current open one first (CHANGED when swapping fabric, COMPLETED/STOPPED on
//     explicit stop/complete). History is preserved — closing never deletes.
//   * Conflicting concurrent assignment attempts are rejected, not merged.
//   * Production quantities are never invented — expected_qty_kg is optional and
//     passed through only if the caller supplied it.

'use strict';

const STATUS = Object.freeze({
  RUNNING: 'RUNNING',
  STOPPED: 'STOPPED',
  COMPLETED: 'COMPLETED',
  CHANGED: 'CHANGED',
});

const OPEN_STATUSES = Object.freeze([STATUS.RUNNING]);

function isOpen(assignment) {
  return !!assignment && OPEN_STATUSES.includes(assignment.status);
}

// planAssign(current, request) → { ok, errors?, ops? }
//   current: the machine's current OPEN assignment row (or null).
//   request: { machine_id, item, operator?, production_ref?, expected_qty_kg?, now?, force? }
//            item: a resolved item master row { item_id, item_code, item_name } — REQUIRED.
// ops (when ok):
//   { close?: { assignment_id, status, ended_at },      // close the old one (status CHANGED)
//     open:   { machine_id, item_id, item_code, item_name, operator_id, operator_name,
//               production_ref, expected_qty_kg, started_at, previous_assignment_id },
//     setCurrent: { machine_id, fabric, fabric_item_id } }
function planAssign(current, request = {}) {
  const errors = [];
  const machineId = request.machine_id != null ? String(request.machine_id).trim() : '';
  if (!machineId) errors.push('MISSING_MACHINE_ID');

  const item = request.item;
  if (!item || item.item_id == null) errors.push('MISSING_OR_UNKNOWN_ITEM');
  if (item && item.item_id != null && !(Number.isFinite(Number(item.item_id)))) errors.push('INVALID_ITEM_ID');

  // Optional expected qty — never invented; reject only a malformed non-empty value.
  let expectedQty = null;
  if (request.expected_qty_kg !== undefined && request.expected_qty_kg !== null && request.expected_qty_kg !== '') {
    const q = Number(request.expected_qty_kg);
    if (!Number.isFinite(q) || q < 0) errors.push('INVALID_EXPECTED_QTY');
    else expectedQty = q;
  }

  // Optional operator_id — the operators PK is an INTEGER. A non-integer code
  // (e.g. "OP-101") must be rejected here as a 400, not reach the DB and blow up
  // as a 500 ("invalid input syntax for type integer"). operator_name is free text.
  let operatorId = null;
  const rawOpId = request.operator ? request.operator.operator_id : undefined;
  if (rawOpId !== undefined && rawOpId !== null && rawOpId !== '') {
    const oid = Number(rawOpId);
    if (!Number.isInteger(oid) || oid < 0) errors.push('INVALID_OPERATOR_ID');
    else operatorId = oid;
  }

  if (errors.length) return { ok: false, errors };

  const itemId = Number(item.item_id);
  const now = request.now || new Date().toISOString();

  // Same item already running → idempotent no-op (not an error), unless forced.
  if (isOpen(current) && Number(current.item_id) === itemId && !request.force) {
    return { ok: true, noop: true, reason: 'ALREADY_RUNNING_SAME_ITEM', ops: null };
  }

  const ops = { open: null, close: null, setCurrent: null };
  if (isOpen(current)) {
    ops.close = { assignment_id: current.assignment_id, status: STATUS.CHANGED, ended_at: now };
  }
  ops.open = {
    machine_id: machineId,
    item_id: itemId,
    item_code: item.item_code != null ? String(item.item_code) : null,
    item_name: item.item_name != null ? String(item.item_name) : null,
    operator_id: operatorId,
    operator_name: request.operator && request.operator.operator_name != null ? request.operator.operator_name : null,
    production_ref: request.production_ref != null && request.production_ref !== '' ? String(request.production_ref) : null,
    expected_qty_kg: expectedQty,
    started_at: now,
    previous_assignment_id: isOpen(current) ? current.assignment_id : null,
  };
  ops.setCurrent = {
    machine_id: machineId,
    fabric: item.item_name != null ? String(item.item_name) : (item.item_code != null ? String(item.item_code) : null),
    fabric_item_id: itemId,
  };
  return { ok: true, noop: false, ops };
}

// planClose(current, request) → { ok, errors?, ops? }
//   Stop or complete the machine's current open assignment.
//   request: { machine_id, action: 'stop'|'complete', now? }
function planClose(current, request = {}) {
  const errors = [];
  const machineId = request.machine_id != null ? String(request.machine_id).trim() : '';
  if (!machineId) errors.push('MISSING_MACHINE_ID');
  const action = String(request.action || '').toLowerCase();
  if (action !== 'stop' && action !== 'complete') errors.push('INVALID_ACTION');
  if (errors.length) return { ok: false, errors };

  if (!isOpen(current)) {
    return { ok: false, errors: ['NO_OPEN_ASSIGNMENT'] };
  }
  const now = request.now || new Date().toISOString();
  const status = action === 'complete' ? STATUS.COMPLETED : STATUS.STOPPED;
  return {
    ok: true,
    ops: {
      close: { assignment_id: current.assignment_id, status, ended_at: now },
    },
  };
}

module.exports = { STATUS, OPEN_STATUSES, isOpen, planAssign, planClose };
