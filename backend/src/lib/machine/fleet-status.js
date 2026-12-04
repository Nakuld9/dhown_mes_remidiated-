// Canonical MES fleet-status calculation — ONE source of truth for machine
// status + fleet counts, shared by every dashboard surface (Main Dashboard,
// Operations Dashboard, TV Dashboard). Built on the vendor-neutral telemetry
// layer (./telemetry) so freshness and status rules are applied identically
// everywhere. There must be exactly one of these: do not re-derive machine
// status inline in a route or a frontend.
//
// Operational policy (DHOWN, decided 2026-12):
//   * MANUAL is the current production-data source.
//   * VENDOR_CLOUD is a FUTURE optional integration.
//   * ESP32 is NOT used — it is never treated as an active/required monitoring
//     source and is never presented as "live". Historical ESP32 rows are kept.
//   * Never display unavailable or stale telemetry as live.
//   * Fleet counts use the ACTIVE-machine denominator; inactive machines are
//     reported separately and never inflate running/offline tallies.

'use strict';

const t = require('./telemetry');

// Which telemetry sources are operationally live today. ESP32 is retired.
const SOURCE_STATE = Object.freeze({
  [t.SOURCES.MANUAL]: 'ACTIVE',        // current production-data source
  [t.SOURCES.VENDOR_CLOUD]: 'FUTURE',  // optional future integration
  [t.SOURCES.RFID]: 'PRESENCE',        // presence/assignment only, not production
  [t.SOURCES.ESP32_HTTP]: 'RETIRED',   // not used; never shown as live
});

// Normalise a machine's configured data_collection_method into a display-safe
// descriptor. A RETIRED source (ESP32) is reported as having NO active monitoring
// so the UI never implies a live ESP32 feed.
function displaySource(method) {
  const raw = method ? String(method).trim().toUpperCase() : '';
  const known = t.SOURCES[raw] ? raw : null;
  const state = known ? SOURCE_STATE[known] : 'NONE';
  if (!known || state === 'RETIRED') {
    // No active source (ESP32 retired, or nothing configured): manual entry only.
    return { source: t.SOURCES.MANUAL, configured: known || null, state: 'MANUAL_ONLY' };
  }
  return { source: known, configured: known, state };
}

// Freshness of a machine's last telemetry timestamp.
function freshnessOf(lastDataAt, now) {
  return t.classifyFreshness(lastDataAt, now);
}

// THE single machine-status classification. Every dashboard uses this — no
// endpoint or component re-implements it.
//
// row fields used: { active, downtime_id, machine_status, dc_status, rpm, last_data_at }
// Rules (in order):
//   1. inactive machine                      → INACTIVE (excluded from fleet counts)
//   2. an OPEN downtime record               → DOWNTIME
//   3. telemetry LIVE/DELAYED                 → RUNNING (online & rpm>0) / IDLE (online & rpm==0) / OFFLINE (not online)
//   4. configured MAINTENANCE, no live data   → MAINTENANCE
//   5. otherwise (stale / unavailable / none) → OFFLINE   (never asserted as live)
function classifyMachineStatus(row, now) {
  // INACTIVE and DOWNTIME are fleet-level statuses (not part of the telemetry
  // STATUS vocabulary), so they are literals here.
  if (row.active === false) return 'INACTIVE';
  if (row.downtime_id != null) return 'DOWNTIME';

  const fr = freshnessOf(row.last_data_at, now).freshness;
  const live = fr === t.FRESHNESS.LIVE || fr === t.FRESHNESS.DELAYED;
  if (live) return t.statusFromRpm(row.dc_status, row.rpm);

  if (t.normalizeStatus(row.machine_status) === t.STATUS.MAINTENANCE) return t.STATUS.MAINTENANCE;
  return t.STATUS.OFFLINE; // stale/unavailable/no telemetry — honest OFFLINE, never "live"
}

// The canonical fleet count shape. Counts are over ACTIVE machines only;
// active_total is the denominator every surface must use. inactive is separate.
const COUNT_KEYS = ['RUNNING', 'IDLE', 'STOPPED', 'DOWNTIME', 'MAINTENANCE', 'OFFLINE'];

function tally(machines) {
  const counts = { RUNNING: 0, IDLE: 0, STOPPED: 0, DOWNTIME: 0, MAINTENANCE: 0, OFFLINE: 0 };
  let active = 0;
  let inactive = 0;
  for (const m of machines) {
    if (m.status === 'INACTIVE') { inactive += 1; continue; }
    active += 1;
    if (counts[m.status] === undefined) counts[m.status] = 0;
    counts[m.status] += 1;
  }
  return {
    ...counts,
    active_total: active,  // denominator for "X running / N"
    inactive,
    total: active,         // alias: fleet size shown to users = active machines
  };
}

// The one query every dashboard's machine view is built from. Mirrors the data
// the Main Dashboard grid, the Operations summary and the TV board all need, so
// they can share both the numbers and the per-machine detail.
const FLEET_QUERY = `
  SELECT
    m.machine_id, m.machine_name, m.machine_type, m.active, m.machine_status,
    m.fabric, m.fabric_item_id, m.data_collection_method, m.vendor_cloud_device_id,
    m.rpm_target,
    ld.rpm, ld.production_counter, ld.dc_status,
    ld.timestamp AS last_data_at,
    oa.operator_name AS assigned_operator,
    fa.item_id AS running_item_id, fa.item_code AS running_item_code,
    fa.item_name AS running_item_name, fa.operator_name AS fabric_operator, fa.started_at AS fabric_assigned_at,
    dt.id AS downtime_id, dt.reason AS downtime_reason, dt.start_time AS downtime_start,
    COALESCE(pr_today.today_kg, 0) AS today_production_kg,
    COALESCE(dtt.today_minutes, 0) AS today_downtime_minutes
  FROM machines m
  LEFT JOIN machine_live_data ld ON m.machine_id = ld.machine_id
  LEFT JOIN LATERAL (
    SELECT operator_name FROM operator_assignments
    WHERE machine_id = m.machine_id AND status='ACTIVE'
    ORDER BY assigned_at DESC LIMIT 1
  ) oa ON true
  LEFT JOIN LATERAL (
    SELECT item_id, item_code, item_name, operator_name, started_at FROM machine_fabric_assignments
    WHERE machine_id = m.machine_id AND status='RUNNING'
    ORDER BY started_at DESC LIMIT 1
  ) fa ON true
  LEFT JOIN LATERAL (
    SELECT id, reason, start_time FROM machine_downtime
    WHERE machine_id = m.machine_id AND status='OPEN'
    ORDER BY start_time DESC LIMIT 1
  ) dt ON true
  LEFT JOIN (
    SELECT machine_id, ROUND(SUM(production_kg)::NUMERIC,3) AS today_kg
    FROM production_records WHERE record_date=CURRENT_DATE GROUP BY machine_id
  ) pr_today ON pr_today.machine_id = m.machine_id
  LEFT JOIN (
    SELECT machine_id, ROUND(SUM(CASE WHEN end_time IS NULL
             THEN EXTRACT(EPOCH FROM(NOW()-start_time))/60 ELSE duration_minutes END)::NUMERIC,1) AS today_minutes
    FROM machine_downtime WHERE DATE(start_time)=CURRENT_DATE GROUP BY machine_id
  ) dtt ON dtt.machine_id = m.machine_id
  ORDER BY CASE SUBSTRING(m.machine_id,1,2) WHEN 'SJ' THEN 1 WHEN 'RB' THEN 2 WHEN 'IL' THEN 3 ELSE 4 END, m.machine_id`;

// Map a raw DB row to the canonical per-machine object every dashboard renders.
function toMachine(row, now) {
  const status = classifyMachineStatus(row, now);
  const fr = freshnessOf(row.last_data_at, now);
  const live = fr.freshness === t.FRESHNESS.LIVE || fr.freshness === t.FRESHNESS.DELAYED;
  const src = displaySource(row.data_collection_method);
  return {
    machine_id: row.machine_id,
    machine_name: row.machine_name,
    machine_type: row.machine_type,
    active: row.active,
    status,
    live_status: status,                 // alias for legacy consumers (TV/Main grid)
    freshness: fr.freshness,
    age_seconds: fr.ageSeconds,
    data_source: src.source,             // effective live source (never ESP32)
    source_state: src.state,             // ACTIVE | FUTURE | PRESENCE | MANUAL_ONLY
    configured_source: src.configured,   // what the master record says (may be retired)
    running_fabric: row.running_item_name || row.fabric || null,
    running_item_id: row.running_item_id || row.fabric_item_id || null,
    running_item_code: row.running_item_code || null,
    fabric_assigned_at: row.fabric_assigned_at || null,
    assigned_operator: row.assigned_operator || row.fabric_operator || null,
    // Numeric telemetry is only surfaced when the reading is actually live/delayed;
    // a stale or absent reading shows null, never a frozen old number as "live".
    rpm: live && row.rpm != null ? Number(row.rpm) : null,
    rpm_target: row.rpm_target != null ? Number(row.rpm_target) : null,
    production_counter: live && row.production_counter != null ? Number(row.production_counter) : null,
    last_telemetry_at: row.last_data_at || null,
    today_production_kg: Number(row.today_production_kg || 0),
    today_downtime_minutes: Number(row.today_downtime_minutes || 0),
    open_downtime_reason: row.downtime_reason || null,
  };
}

// computeFleetStatus(pool, opts) → the canonical snapshot used by all dashboards.
//   opts.now                — override "now" (ms/Date/ISO) for deterministic tests
//   opts.getShiftSettings   — optional, to label the current shift
//   opts.detectCurrentShift — optional
async function computeFleetStatus(pool, opts = {}) {
  const now = t.toEpochMs(opts.now) != null ? t.toEpochMs(opts.now) : Date.now();
  let shift = null;
  if (typeof opts.getShiftSettings === 'function' && typeof opts.detectCurrentShift === 'function') {
    try { shift = opts.detectCurrentShift(await opts.getShiftSettings()); } catch { shift = null; }
  }
  const { rows } = await pool.query(FLEET_QUERY);
  const machines = rows.map((r) => toMachine(r, now));
  const counts = tally(machines);
  return {
    as_of: new Date(now).toISOString(),
    shift,
    counts,
    denominator: counts.active_total,
    machines,
  };
}

module.exports = {
  SOURCE_STATE, COUNT_KEYS, FLEET_QUERY,
  displaySource, freshnessOf, classifyMachineStatus, tally, toMachine, computeFleetStatus,
};
