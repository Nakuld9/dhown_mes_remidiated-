// MOCK of the BigNext DocBridge HTTP endpoint (POST /api/documents/send/, GET
// outbox/inbox). SYNTHETIC — it NEVER opens a socket or calls the real endpoint.
// It exists so the sale connector and tests can run without any live request.
//
// The real HTTP client is intentionally NOT implemented here — the connector
// takes an injected `http` and this mock is the only one provided, so no live
// call can occur until a real client is added under explicit approval.
//
// Response shapes are SIMULATED because the vendor docs do not publish response
// bodies (doc 44 §1/§3). Scenarios are selectable for tests.

function createMockDocBridgeHttp(opts = {}) {
  const sent = [];                         // everything POSTed (for assertions)
  let timeoutsLeft = Number(opts.timeoutTimes || 0);

  class HttpError extends Error { constructor(m, kind) { super(m); this.name = 'HttpError'; this.kind = kind; } }

  // scenario: 'accepted' (2xx, no voucher) | 'accepted_with_voucher' | 'validation' |
  //           'auth' | 'timeout' | 'unexpected'
  async function post(path, body, headers) {
    sent.push({ path, body, headers: redact(headers) });
    const scenario = opts.scenario || 'accepted';
    if (opts.scenario === 'timeout' || timeoutsLeft > 0) { if (timeoutsLeft > 0) timeoutsLeft -= 1; throw new HttpError('request timed out', 'TIMEOUT'); }
    if (scenario === 'auth') return { httpStatus: 401, body: { error: 'unauthorized' } };
    if (scenario === 'validation') return { httpStatus: 422, body: { error: 'validation_failed', detail: opts.detail || 'party not found' } };
    if (scenario === 'server') return { httpStatus: 503, body: { error: 'service unavailable' } }; // 5xx — connector must NOT auto-retry
    if (scenario === 'unexpected') return { httpStatus: 200, body: 'OK (plain text, not JSON)' }; // shape the connector must reject
    if (scenario === 'accepted_with_voucher') return { httpStatus: 200, body: { status: 'accepted', busy_voucher_no: opts.voucher || 'SALE/TEST/0001', internal_id: opts.internalId || 'bn-int-0001' } };
    // default: accepted, NO voucher number yet
    return { httpStatus: 200, body: { status: 'accepted' } };
  }

  async function get(path, query, headers) {
    sent.push({ path, query, headers: redact(headers) });
    return { httpStatus: 200, body: { documents: opts.feed || [] } };
  }

  function redact(h) { // never retain the Authorization credential in captured metadata
    const c = { ...(h || {}) };
    if (c.Authorization) c.Authorization = 'Basic ***redacted***';
    return c;
  }

  return { post, get, _sent: () => sent.slice(), HttpError };
}

module.exports = { createMockDocBridgeHttp };
