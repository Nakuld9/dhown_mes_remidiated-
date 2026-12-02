// MockPurchaseApiConnector — a SYNTHETIC, in-memory inbound Purchase API (Stage A).
//
// It implements the inbound read contract (connector.js INBOUND_READ_METHODS):
//   capabilities(), health(), readPurchases({since,cursor,pageSize}), readPurchase(ref)
//
// It is READ-ONLY (BUSY → MES) and NEVER connects to a real BUSY, a vendor API,
// a network, or a database. All data is SYNTHETIC — no real company, party,
// item, GSTIN or financial values. It does NOT prove compatibility with any real
// BUSY Purchase API (vendor API shape is PENDING BUSY VENDOR).
//
// Scenario injection (for tests): authentication failure, timeout + retry,
// duplicate responses, invalid records, pagination.

// ---- errors the ingestion pipeline recognises ----
class PurchaseApiError extends Error {
  constructor(message, code, retryable = false) { super(message); this.name = 'PurchaseApiError'; this.code = code; this.retryable = retryable; }
}

// Build one synthetic BUSY purchase voucher (shape mirrors the observed export in
// doc 38/40 — but every value here is fake). `n` seeds deterministic fields.
function synthPurchase(n, over = {}) {
  const id = String(n).padStart(4, '0');
  return {
    VchType: 'Purchase',
    VchNo: `PUR-${id}`,
    AutoVchNo: `A${id}`,
    OriginalID: `BUSY-OID-${id}`,
    Date: '2026-04-10',
    party: { busy_id: `ACC-V${((n - 1) % 3) + 1}`, name: `SYNTHETIC VENDOR ${((n - 1) % 3) + 1}` },
    material_centre: { busy_mc: `MC-${((n - 1) % 2) + 1}` },
    lines: [
      { busy_item_id: `ITM-${((n - 1) % 4) + 1}`, item_name: `SYN ITEM ${((n - 1) % 4) + 1}`,
        qty: 10 + n, unit: 'KG', alt_qty: null, conv_factor: 1, amount: 100 * (10 + n), hsn: '6006' },
    ],
    ...over,
  };
}

// opts:
//   requireAuth (bool), token (expected), authenticated (bool)
//   failTimes (int) — first N readPurchases calls throw a retryable timeout
//   records (array) — explicit synthetic purchases to serve (else 5 generated)
//   includeDuplicate (bool) — serve the same voucher twice
//   includeInvalid (bool) — serve a structurally invalid record
function createMockPurchaseApi(opts = {}) {
  const source = 'mock-purchase-api';
  let authed = opts.authenticated !== false && !opts.requireAuth; // if requireAuth, must authenticate()
  let failCountdown = Number(opts.failTimes || 0);

  // assemble the synthetic dataset
  let data = Array.isArray(opts.records) ? opts.records.slice()
    : [synthPurchase(1), synthPurchase(2), synthPurchase(3), synthPurchase(4), synthPurchase(5)];
  if (opts.includeDuplicate && data.length) data.push({ ...data[0] });          // same OriginalID twice
  if (opts.includeInvalid) data.push({ VchType: 'Purchase', VchNo: 'PUR-BAD', OriginalID: 'BUSY-OID-BAD', lines: [] }); // no party/date/lines

  function requireAuthed() {
    if (opts.requireAuth && !authed) throw new PurchaseApiError('not authenticated', 'AUTH_FAILED', false);
  }
  function maybeTimeout() {
    if (failCountdown > 0) { failCountdown -= 1; throw new PurchaseApiError('upstream timeout', 'TIMEOUT', true); }
  }

  return {
    // ---- inbound read contract ----
    capabilities: () => ({
      method: 'MOCK_INBOUND',
      can_read_masters: false,
      can_push_document: false,          // read-only — must stay false
      can_read_purchases: true,
      is_async_posting: false,
      writes_directly_to_busy_db: false, // never
    }),
    async health() { return { connected: true, authed, source, count: data.length }; },

    // test-only: simulate a vendor login
    authenticate(token) {
      if (opts.requireAuth && opts.token && token !== opts.token) throw new PurchaseApiError('bad credentials', 'AUTH_FAILED', false);
      authed = true; return { ok: true };
    },

    // read a page of purchases since a cursor. cursor is a simple numeric offset.
    async readPurchases({ since = null, cursor = 0, pageSize = 2 } = {}) {
      requireAuthed();
      maybeTimeout();
      const start = Number(cursor) || 0;
      const page = data.slice(start, start + pageSize);
      const next = start + pageSize < data.length ? start + pageSize : null;
      return { source, since: since || null, purchases: page.map((p) => ({ ...p })), nextCursor: next };
    },

    // read a single purchase by its reference (VchNo or OriginalID).
    async readPurchase(reference) {
      requireAuthed();
      maybeTimeout();
      const p = data.find((x) => x.OriginalID === reference || x.VchNo === reference);
      return p ? { ...p } : null;
    },

    _data: () => data.map((p) => ({ ...p })),
  };
}

module.exports = createMockPurchaseApi;
module.exports.PurchaseApiError = PurchaseApiError;
module.exports.synthPurchase = synthPurchase;
