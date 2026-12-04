// Machine Master validation (pure, DB-free).
//
// Milestone 105, Phase 2. Server-side validation + duplicate detection for
// creating/updating a machine. No DB access here: the caller supplies the sets
// of already-used ids/serials (read with a parameterized query) and this decides
// accept/reject. Keeping it pure makes every rule unit-testable with no database.
//
// Duplicate rule (report 105): reject when machine_id already exists (PK), OR a
// NON-EMPTY serial_number already exists on another machine. Never auto-merge.

'use strict';

// Columns a create/update may set, with light type coercion. machine_id is the
// stable PK and is only settable on create. Only these keys are ever written —
// anything else in the body is ignored (whitelist), which is what keeps a
// dynamic UPDATE safe.
const TEXT = 'text';
const INT = 'int';
const NUM = 'num';
const BOOL = 'bool';
const DATE = 'date';

// field → { type, maxLen? }  (maxLen mirrors the DB varchar widths)
const FIELDS = Object.freeze({
  machine_name: { type: TEXT, maxLen: 100 },
  machine_type: { type: TEXT, maxLen: 20 },
  machine_code: { type: TEXT, maxLen: 50 },
  manufacturer: { type: TEXT, maxLen: 100 },
  vendor: { type: TEXT, maxLen: 100 },
  model: { type: TEXT, maxLen: 100 },
  serial_number: { type: TEXT, maxLen: 100 },
  machine_category: { type: TEXT, maxLen: 50 },
  production_section: { type: TEXT, maxLen: 50 },
  machine_location: { type: TEXT, maxLen: 100 },
  diameter: { type: INT },
  gauge: { type: INT },
  feeders: { type: INT },
  needles_count: { type: INT },
  cylinder_diameter: { type: NUM },
  rpm_target: { type: INT },
  kg_per_counter: { type: NUM },
  dc_id: { type: TEXT, maxLen: 50 },
  vendor_cloud_device_id: { type: TEXT, maxLen: 100 },
  data_collection_method: { type: TEXT, maxLen: 30 },
  communication_status: { type: TEXT, maxLen: 20 },
  machine_status: { type: TEXT, maxLen: 20 },
  fabric: { type: TEXT, maxLen: 100 },
  fabric_code: { type: TEXT, maxLen: 10 },
  installation_date: { type: DATE },
  commissioning_date: { type: DATE },
  purchase_date: { type: DATE },
  maintenance_notes: { type: TEXT },
  active: { type: BOOL },
});

// Allowed values for the small controlled fields. Empty/absent is allowed (all
// nullable) — we only reject a NON-EMPTY value that is not in the set.
const DATA_COLLECTION_METHODS = Object.freeze(['ESP32_HTTP', 'VENDOR_CLOUD', 'MANUAL', 'RS485', 'WIFI']);

function coerce(type, v) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  switch (type) {
    case INT: {
      const n = parseInt(v, 10);
      return Number.isFinite(n) ? n : NaN;
    }
    case NUM: {
      const n = Number(v);
      return Number.isFinite(n) ? n : NaN;
    }
    case BOOL:
      if (typeof v === 'boolean') return v;
      if (v === 'true' || v === 1 || v === '1') return true;
      if (v === 'false' || v === 0 || v === '0') return false;
      return Boolean(v);
    case DATE: {
      // accept YYYY-MM-DD or anything Date.parse understands; store as YYYY-MM-DD
      const t = Date.parse(String(v));
      if (Number.isNaN(t)) return NaN;
      return new Date(t).toISOString().slice(0, 10);
    }
    default:
      return String(v).trim();
  }
}

// Build the cleaned, whitelisted value map for the given keys present in body.
// Returns { value, errors }.
function cleanFields(body, allowedKeys) {
  const value = {};
  const errors = [];
  for (const key of allowedKeys) {
    if (!(key in (body || {}))) continue;
    const spec = FIELDS[key];
    const c = coerce(spec.type, body[key]);
    if (Number.isNaN(c)) { errors.push(`INVALID_${key.toUpperCase()}`); continue; }
    if (typeof c === 'string' && spec.maxLen && c.length > spec.maxLen) {
      errors.push(`TOO_LONG_${key.toUpperCase()}`); continue;
    }
    if (key === 'data_collection_method' && c && !DATA_COLLECTION_METHODS.includes(c)) {
      errors.push(`INVALID_DATA_COLLECTION_METHOD`); continue;
    }
    if ((spec.type === INT || spec.type === NUM) && c !== null && c < 0) {
      errors.push(`NEGATIVE_${key.toUpperCase()}`); continue;
    }
    value[key] = c;
  }
  return { value, errors };
}

// validateMachineCreate(body, { existingIds, existingSerials })
//   existingIds / existingSerials: arrays (or Sets) of values already in use.
//   returns { ok, machine_id?, value?, errors? }
function validateMachineCreate(body, ctx = {}) {
  body = body || {};
  const errors = [];

  const machineId = body.machine_id != null ? String(body.machine_id).trim() : '';
  if (!machineId) errors.push('MISSING_MACHINE_ID');
  else if (machineId.length > 20) errors.push('MACHINE_ID_TOO_LONG');
  else if (!/^[A-Za-z0-9_\-]+$/.test(machineId)) errors.push('INVALID_MACHINE_ID_FORMAT');

  if (!body.machine_name || !String(body.machine_name).trim()) errors.push('MISSING_MACHINE_NAME');

  const ids = ctx.existingIds instanceof Set ? ctx.existingIds : new Set((ctx.existingIds || []).map(String));
  if (machineId && ids.has(machineId)) errors.push('DUPLICATE_MACHINE_ID');

  // serial duplicate — only a non-empty serial counts
  const serial = body.serial_number != null ? String(body.serial_number).trim() : '';
  if (serial) {
    const serials = ctx.existingSerials instanceof Set
      ? ctx.existingSerials
      : new Set((ctx.existingSerials || []).map((s) => String(s).trim()).filter(Boolean));
    if (serials.has(serial)) errors.push('DUPLICATE_SERIAL_NUMBER');
  }

  const { value, errors: fieldErrors } = cleanFields(body, Object.keys(FIELDS).filter((k) => k !== 'machine_id'));
  errors.push(...fieldErrors);

  if (errors.length) return { ok: false, errors };
  return { ok: true, machine_id: machineId, value };
}

// validateMachineUpdate(body) — for the edit path. machine_id is NOT updatable
// (it is the identity). Returns the whitelisted set of columns to update.
function validateMachineUpdate(body) {
  const { value, errors } = cleanFields(body || {}, Object.keys(FIELDS).filter((k) => k !== 'machine_id'));
  if (errors.length) return { ok: false, errors };
  if (Object.keys(value).length === 0) return { ok: false, errors: ['NO_UPDATABLE_FIELDS'] };
  return { ok: true, value };
}

module.exports = {
  FIELDS, DATA_COLLECTION_METHODS,
  coerce, cleanFields, validateMachineCreate, validateMachineUpdate,
};
