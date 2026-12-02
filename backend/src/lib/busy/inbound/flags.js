// Inbound Purchase feature flags — OFF BY DEFAULT.
//
// With the flag OFF, no inbound Purchase ingestion runs automatically and the
// module has no side effects. An override (Set | array | {flag:true} | 'all')
// lets tests enable a flag without process-global env. There is NO real vendor
// connection in this module regardless of the flag — it only gates the MOCK
// synthetic pipeline.

const FLAGS = ['inbound_purchase']; // PRODSIM-style: PRODSIM? no — BUSY_INBOUND_PURCHASE

function envEnabled(flag) {
  if (flag === 'inbound_purchase') {
    const v = process.env.BUSY_INBOUND_PURCHASE;
    return !!(v && /^(1|on|true|yes)$/i.test(v));
  }
  return false;
}

function isEnabled(flag, override) {
  if (override !== undefined && override !== null) {
    if (override === 'all') return true;
    if (override instanceof Set) return override.has(flag);
    if (Array.isArray(override)) return override.includes(flag);
    if (typeof override === 'object') return !!override[flag];
  }
  return envEnabled(flag);
}

module.exports = { FLAGS, isEnabled };
