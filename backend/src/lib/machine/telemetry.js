// Common MES machine-telemetry layer (vendor-neutral).
//
// Milestone 105, Phase 8. One normalisation + reconciliation model that EVERY
// source feeds into: the existing ESP32/RS-485/Wi-Fi HTTP collectors, RFID, a
// manual operator entry, and — in future — any vendor-cloud adapter. Nothing in
// here talks to a database, a device, or a network; it is pure, synchronous and
// unit-tested, so the dashboard, downtime and vendor adapters can all rely on
// one agreed shape and one agreed set of rules.
//
// Two hard rules the brief calls out, enforced here by construction:
//   1. Never render stale telemetry as live  → freshness is explicit on every
//      normalised sample and is derived from (observed_at vs now), not assumed.
//   2. Two sources must never SILENTLY overwrite each other's production counter
//      or status → reconcile() picks ONE authoritative sample by an explicit
//      precedence and returns every disagreement as a `conflicts` list. A caller
//      that ignores conflicts still gets a deterministic choice; a caller that
//      surfaces them shows the operator exactly where sources disagree.

'use strict';

// ── Vocabulary ──────────────────────────────────────────────────────────────

// Where a telemetry sample came from. VENDOR_CLOUD is a family; a concrete
// vendor is identified by sourceLabel = 'VENDOR_CLOUD:<vendor_key>'.
const SOURCES = Object.freeze({
  ESP32_HTTP: 'ESP32_HTTP',   // the existing /api/live-data collector path
  VENDOR_CLOUD: 'VENDOR_CLOUD',
  RFID: 'RFID',
  MANUAL: 'MANUAL',
});

// The single normalised machine-status vocabulary. Adapters map their native
// words onto these; the dashboard only ever sees these.
const STATUS = Object.freeze({
  RUNNING: 'RUNNING',
  IDLE: 'IDLE',
  STOPPED: 'STOPPED',
  OFFLINE: 'OFFLINE',
  MAINTENANCE: 'MAINTENANCE',
  UNKNOWN: 'UNKNOWN',
});

// How recent the data is. This is about the DATA, not the machine.
const FRESHNESS = Object.freeze({
  LIVE: 'LIVE',               // within the live window
  DELAYED: 'DELAYED',         // past live, within the delayed window
  STALE: 'STALE',             // past the delayed window — do NOT treat as current
  UNAVAILABLE: 'UNAVAILABLE', // no observation at all / unparseable timestamp
});

// Default freshness windows (seconds). The ESP32 collectors push roughly every
// 10s, so 120s LIVE / 600s DELAYED is forgiving of a few missed ticks without
// ever calling a ten-minute-old reading "live". Overridable per call.
const DEFAULT_THRESHOLDS = Object.freeze({
  liveSeconds: 120,
  delayedSeconds: 600,
});

// Default production-counter reconciliation tolerance (absolute counter units).
// Two sources sampled a moment apart on a running machine legitimately differ by
// a few counts; a zero tolerance would flag every such timing skew as a conflict.
// A small non-zero default keeps genuine divergence visible without the noise.
// Callers pass `counterTolerance` to override (e.g. 0 for an exact-match check).
const DEFAULT_COUNTER_TOLERANCE = 5;

// Explicit source precedence (higher wins) used by reconcile() when two sources
// describe the same machine and no per-machine primary is configured. The
// on-site ESP32 collector is the system of record for live floor state today;
// a vendor cloud is a strong second; RFID only ever implies presence/assignment;
// a manual entry is a human fallback and ranks lowest for AUTOMATIC telemetry
// (manual DOWNTIME is handled separately and is always allowed — see downtime).
const SOURCE_PRECEDENCE = Object.freeze({
  [SOURCES.ESP32_HTTP]: 100,
  [SOURCES.VENDOR_CLOUD]: 80,
  [SOURCES.RFID]: 40,
  [SOURCES.MANUAL]: 10,
});

// Downtime categories (configurable vocabulary, NOT hardcoded business rules).
const DOWNTIME_CATEGORIES = Object.freeze([
  'MECHANICAL', 'ELECTRICAL', 'NEEDLE_RELATED', 'YARN_RELATED',
  'SETUP_CHANGEOVER', 'QUALITY', 'PLANNED_MAINTENANCE', 'OTHER',
]);

// ── Helpers ───────────────────────────────────────────────────────────────

// Parse any accepted timestamp to epoch ms, or null if unusable. Accepts a Date,
// a number (epoch ms), or an ISO/parseable string. Never throws.
function toEpochMs(ts) {
  if (ts === null || ts === undefined || ts === '') return null;
  if (ts instanceof Date) return Number.isNaN(ts.getTime()) ? null : ts.getTime();
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts : null;
  const t = Date.parse(String(ts));
  return Number.isNaN(t) ? null : t;
}

function nowMs(now) {
  const n = toEpochMs(now);
  return n === null ? Date.now() : n;
}

// ── Freshness ───────────────────────────────────────────────────────────────

// classifyFreshness(observedAt, now, thresholds)
//   observedAt: when the sample was observed at the SOURCE (device/vendor tz,
//               already normalised to an absolute instant by the adapter).
//   returns { freshness, ageSeconds } — ageSeconds is null when UNAVAILABLE.
function classifyFreshness(observedAt, now, thresholds = {}) {
  const t = { ...DEFAULT_THRESHOLDS, ...thresholds };
  const obs = toEpochMs(observedAt);
  if (obs === null) return { freshness: FRESHNESS.UNAVAILABLE, ageSeconds: null };
  const ageSeconds = Math.max(0, Math.round((nowMs(now) - obs) / 1000));
  let freshness;
  if (ageSeconds <= t.liveSeconds) freshness = FRESHNESS.LIVE;
  else if (ageSeconds <= t.delayedSeconds) freshness = FRESHNESS.DELAYED;
  else freshness = FRESHNESS.STALE;
  return { freshness, ageSeconds };
}

// ── Status normalisation ────────────────────────────────────────────────────

// Map a free-form status/dc_status word onto the normalised STATUS vocabulary.
// Unknown words become UNKNOWN (never silently RUNNING) so a mis-mapped vendor
// value can be spotted rather than shown as production.
const _STATUS_ALIASES = {
  running: STATUS.RUNNING, run: STATUS.RUNNING, active: STATUS.RUNNING, on: STATUS.RUNNING, online: STATUS.RUNNING,
  idle: STATUS.IDLE, standby: STATUS.IDLE, waiting: STATUS.IDLE,
  stopped: STATUS.STOPPED, stop: STATUS.STOPPED, halted: STATUS.STOPPED, down: STATUS.STOPPED, paused: STATUS.STOPPED,
  offline: STATUS.OFFLINE, off: STATUS.OFFLINE, disconnected: STATUS.OFFLINE, no_data: STATUS.OFFLINE,
  maintenance: STATUS.MAINTENANCE, service: STATUS.MAINTENANCE, servicing: STATUS.MAINTENANCE,
};

function normalizeStatus(raw) {
  if (raw === null || raw === undefined) return STATUS.UNKNOWN;
  const key = String(raw).trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (STATUS[String(raw).trim().toUpperCase()]) return STATUS[String(raw).trim().toUpperCase()];
  return _STATUS_ALIASES[key] || STATUS.UNKNOWN;
}

// Derive a status from a dc_status + rpm pair the way the existing ESP32 path
// does (lib/machine.computeLiveStatus), but into the common IDLE-aware model:
// offline → OFFLINE; online & rpm>0 → RUNNING; online & rpm==0 → IDLE.
// (The legacy path calls the rpm==0 case STOPPED; here IDLE means "connected but
// not turning", which the dashboard distinguishes from a STOPPED fault.)
function statusFromRpm(dcStatus, rpm) {
  if (String(dcStatus || '').trim().toLowerCase() !== 'online') return STATUS.OFFLINE;
  return Number(rpm || 0) > 0 ? STATUS.RUNNING : STATUS.IDLE;
}

// ── Normalisation to the common model ─────────────────────────────────────────

// normalizeTelemetry(raw, opts) → { ok, sample?, errors? }
//   raw: a source-native object already shallow-shaped by the adapter with at
//        least machine_id; status/rpm/production_counter/observed_at optional.
//   opts: { source, vendorKey?, now?, thresholds? }
// The returned sample is the ONE shape every downstream consumer uses. Invalid
// input (no machine_id, bad source) is rejected with reasons — never coerced.
function normalizeTelemetry(raw, opts = {}) {
  const errors = [];
  const source = opts.source;
  if (!source || !SOURCES[source]) errors.push(`INVALID_SOURCE:${source}`);
  const machineId = raw && raw.machine_id != null ? String(raw.machine_id).trim() : '';
  if (!machineId) errors.push('MISSING_MACHINE_ID');
  if (source === SOURCES.VENDOR_CLOUD && !opts.vendorKey) errors.push('MISSING_VENDOR_KEY');
  if (errors.length) return { ok: false, errors };

  const sourceLabel = source === SOURCES.VENDOR_CLOUD ? `VENDOR_CLOUD:${opts.vendorKey}` : source;

  // Status: prefer an explicit status; else derive from dc_status + rpm.
  let status;
  if (raw.status != null && raw.status !== '') status = normalizeStatus(raw.status);
  else if (raw.dc_status != null || raw.rpm != null) status = statusFromRpm(raw.dc_status, raw.rpm);
  else status = STATUS.UNKNOWN;

  const observedAt = raw.observed_at != null ? raw.observed_at : raw.timestamp;
  const { freshness, ageSeconds } = classifyFreshness(observedAt, opts.now, opts.thresholds);

  const rpm = raw.rpm != null && raw.rpm !== '' && Number.isFinite(Number(raw.rpm)) ? Number(raw.rpm) : null;
  const productionCounter = raw.production_counter != null && raw.production_counter !== '' && Number.isFinite(Number(raw.production_counter))
    ? Number(raw.production_counter) : null;

  return {
    ok: true,
    sample: {
      machine_id: machineId,
      source,
      source_label: sourceLabel,
      vendor_key: opts.vendorKey || null,
      status,
      rpm,
      production_counter: productionCounter,
      observed_at: toEpochMs(observedAt) != null ? new Date(toEpochMs(observedAt)).toISOString() : null,
      received_at: new Date(nowMs(opts.now)).toISOString(),
      freshness,
      age_seconds: ageSeconds,
    },
  };
}

// ── Reconciliation (multi-source) ─────────────────────────────────────────────

// reconcile(samples, opts) → { chosen, freshness, status, conflicts, considered }
//   samples: normalised samples (from normalizeTelemetry) for the SAME machine.
//   opts.primarySource: a per-machine configured primary (machines.data_collection_method)
//                       — when its sample is present AND usable it is preferred.
//
// Choice rule (deterministic, explicit — never a silent overwrite):
//   * A sample is "usable" when freshness is LIVE or DELAYED.
//   * Among usable samples, the one with the highest effective precedence wins;
//     the configured primarySource gets a precedence boost so it wins ties.
//   * If NO sample is usable, the highest-precedence sample is still chosen but
//     carried through with its real (STALE/UNAVAILABLE) freshness, so the UI
//     shows "stale", never "live".
//   * Every disagreement between the chosen sample and any OTHER usable sample
//     (different status, or a production_counter gap beyond tolerance) is listed
//     in `conflicts`. Counters are NEVER summed across sources.
function reconcile(samples, opts = {}) {
  const list = (samples || []).filter(Boolean);
  if (list.length === 0) {
    return { chosen: null, freshness: FRESHNESS.UNAVAILABLE, status: STATUS.OFFLINE, conflicts: [], considered: 0 };
  }

  const counterTolerance = opts.counterTolerance != null ? opts.counterTolerance : DEFAULT_COUNTER_TOLERANCE;
  const prec = (s) => {
    let base = SOURCE_PRECEDENCE[s.source] || 0;
    if (opts.primarySource && s.source === opts.primarySource) base += 1000; // configured primary wins
    return base;
  };
  const usable = (s) => s.freshness === FRESHNESS.LIVE || s.freshness === FRESHNESS.DELAYED;

  const pool = list.some(usable) ? list.filter(usable) : list;
  // Highest precedence first; break ties by freshest (smallest age).
  const ranked = [...pool].sort((a, b) => {
    const dp = prec(b) - prec(a);
    if (dp !== 0) return dp;
    const aa = a.age_seconds == null ? Infinity : a.age_seconds;
    const bb = b.age_seconds == null ? Infinity : b.age_seconds;
    return aa - bb;
  });
  const chosen = ranked[0];

  // Conflicts: compare the chosen sample against every OTHER usable sample.
  const conflicts = [];
  for (const s of list) {
    if (s === chosen) continue;
    if (!usable(s) && !usable(chosen)) continue; // both stale → not a live conflict
    if (s.status !== chosen.status && s.status !== STATUS.UNKNOWN && chosen.status !== STATUS.UNKNOWN) {
      conflicts.push({
        type: 'STATUS_DISAGREEMENT',
        source: s.source_label, source_status: s.status,
        chosen: chosen.source_label, chosen_status: chosen.status,
      });
    }
    if (s.production_counter != null && chosen.production_counter != null &&
        Math.abs(s.production_counter - chosen.production_counter) > counterTolerance) {
      conflicts.push({
        type: 'COUNTER_DISAGREEMENT',
        source: s.source_label, source_counter: s.production_counter,
        chosen: chosen.source_label, chosen_counter: chosen.production_counter,
        gap: Math.abs(s.production_counter - chosen.production_counter),
      });
    }
  }

  return {
    chosen,
    freshness: chosen.freshness,
    status: chosen.freshness === FRESHNESS.STALE || chosen.freshness === FRESHNESS.UNAVAILABLE
      ? STATUS.OFFLINE                   // stale data ⇒ we do NOT assert a live status
      : chosen.status,
    conflicts,
    considered: list.length,
  };
}

// ── Downtime de-duplication helpers (pure) ────────────────────────────────────

// A stable idempotency key for a vendor/collector-originated downtime event, so
// re-polling the same event never creates a second row. Manual events have no
// external_ref and are never auto-deduped by key.
function downtimeDedupKey(evt) {
  if (!evt || !evt.external_ref) return null;
  const src = evt.source || SOURCES.VENDOR_CLOUD;
  return `${src}::${evt.external_ref}`;
}

// Two [start,end) intervals overlap? An open event (no end) is treated as
// extending to `openEnd` (default: +∞) for the comparison.
function intervalsOverlap(aStart, aEnd, bStart, bEnd, openEnd = Infinity) {
  const as = toEpochMs(aStart); const bs = toEpochMs(bStart);
  if (as === null || bs === null) return false;
  const ae = toEpochMs(aEnd) == null ? openEnd : toEpochMs(aEnd);
  const be = toEpochMs(bEnd) == null ? openEnd : toEpochMs(bEnd);
  return as < be && bs < ae;
}

// Is `candidate` a likely duplicate of one of `existing` downtime rows?
// Duplicate when the external_ref key matches (hard duplicate), OR same machine
// with overlapping time window (soft/potential duplicate → flag for review,
// never auto-merge). Returns { duplicate, kind, matchedRef? }.
function findDowntimeDuplicate(candidate, existing = [], opts = {}) {
  const key = downtimeDedupKey(candidate);
  for (const e of existing) {
    if (key && downtimeDedupKey(e) === key) {
      return { duplicate: true, kind: 'EXACT_REF', matchedRef: e.external_ref };
    }
  }
  for (const e of existing) {
    if (e.machine_id !== candidate.machine_id) continue;
    if (intervalsOverlap(candidate.start_time, candidate.end_time, e.start_time, e.end_time)) {
      return { duplicate: true, kind: 'TIME_OVERLAP', matchedRef: e.external_ref || null, matchedId: e.id != null ? e.id : null };
    }
  }
  return { duplicate: false, kind: null };
}

module.exports = {
  SOURCES, STATUS, FRESHNESS, DEFAULT_THRESHOLDS, DEFAULT_COUNTER_TOLERANCE, SOURCE_PRECEDENCE, DOWNTIME_CATEGORIES,
  toEpochMs,
  classifyFreshness, normalizeStatus, statusFromRpm, normalizeTelemetry, reconcile,
  downtimeDedupKey, intervalsOverlap, findDowntimeDuplicate,
};
