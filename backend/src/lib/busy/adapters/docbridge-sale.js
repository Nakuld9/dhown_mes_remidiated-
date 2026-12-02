// DocBridgeSaleConnector — outbound MES→BUSY Sale adapter over the BigNext
// DocBridge Document API (document_type 'sale', transaction_type 9).
//
// Implements the replaceable outbound BusyConnector contract (connector.js
// REQUIRED_METHODS). It maps a FULL MES dispatch to the documented send envelope
// (sale-mapping.js) and submits via an INJECTED http client. The ONLY http client
// provided is the synthetic mock (mock-docbridge-http.js) — there is no real
// client here, so no live request can occur without a deliberate, approved change.
//
// Safety / correctness (Stage 3):
//   * No direct BUSY DB write (capabilities.writes_directly_to_busy_db=false).
//   * Mapping/validation happens BEFORE any send; invalid/unmapped → permanent
//     failure, NO API call, NO auto-retry (→ queue MANUAL_REVIEW).
//   * Response is classified into distinct outcomes — accepted ≠ created ≠ posted:
//       - 2xx without a verified BUSY voucher no. → AWAITING_BUSY (accepted only).
//       - 2xx WITH a voucher no. → still AWAITING_BUSY by default and the voucher
//         is STORED; it is treated as POSTED only if config.voucherMeansPosted is
//         true AND the vendor has confirmed that semantics (default false).
//   * TIMEOUT / ambiguous outcome → permanent MANUAL_REVIEW, NOT retried, because
//     BigNext idempotency is UNCONFIRMED and a blind retry could duplicate the
//     sale in BUSY. Reconcile via outbox instead.
//   * 4xx validation / 401 auth → permanent failure, not retried.
//   * Unexpected/unparseable response → permanent MANUAL_REVIEW.
//   * Credentials are never placed in audit metadata (mock redacts Authorization).
//   * The MES voucher number (transaction_number) is passed through unchanged.

const { mapDispatchToSale } = require('../sale-mapping');

function createDocBridgeSaleConnector(opts = {}) {
  const http = opts.http;                       // REQUIRED — inject the (mock) client; no real default
  if (!http || typeof http.post !== 'function') {
    throw new Error('DocBridgeSaleConnector requires an injected http client (mock only until a real client is approved)');
  }
  const resolver = opts.resolver || {};
  const config = opts.config || {};             // { receiver, transaction_tax_type, transaction_series_name, baseUrl?, orgId?, voucherMeansPosted? }
  const dispatchLoader = opts.dispatchLoader;   // optional: (dhown_entity_id) -> full dispatch; else payload must carry it
  const SEND_PATH = '/api/documents/send/';

  function authHeaders() {
    // Basic auth + X-Organization-Id. Credentials come from config/secret store at
    // call time; they are never logged (the http mock redacts Authorization).
    const h = { 'Content-Type': 'application/json' };
    if (config.orgId) h['X-Organization-Id'] = config.orgId;
    if (config.basicAuthB64) h.Authorization = `Basic ${config.basicAuthB64}`;
    return h;
  }

  async function pushDocument({ external_reference, operation, payload }) {
    if (!external_reference) return { ok: false, retryable: false, error_code: 'NO_REF', error_message: 'external_reference required' };

    // 1. obtain the FULL dispatch (the thin capture payload is not enough to build a sale)
    let dispatch = payload && payload.dispatch ? payload.dispatch : payload;
    if (dispatchLoader && payload && payload.dhown_entity_id && !(payload.lines)) {
      dispatch = await dispatchLoader(payload.dhown_entity_id);
    }

    // 2. map + validate BEFORE any network call
    const m = mapDispatchToSale(dispatch, resolver, config);
    if (!m.ok) {
      const reasons = [...m.errors, ...m.unmapped];
      return { ok: false, retryable: false, error_code: 'MAP_INVALID', error_message: reasons.join(','), reasons };
    }

    // 3. submit (mock only). Network/timeout handling is duplicate-safe.
    let res;
    try {
      res = await http.post(SEND_PATH, m.envelope, authHeaders());
    } catch (e) {
      // ambiguous: the request may or may not have reached BUSY → DO NOT auto-retry
      // (idempotency unconfirmed). Route to MANUAL_REVIEW for outbox reconciliation.
      return { ok: false, retryable: false, error_code: 'SEND_AMBIGUOUS', error_message: `${e.kind || 'NETWORK'}: ${e.message} — verify via outbox before resend` };
    }

    // 4. classify the response — accepted / created / posted are NOT equivalent
    const status = res && res.httpStatus;
    const body = res && res.body;
    if (status === 401 || status === 403) return { ok: false, retryable: false, error_code: 'AUTH_FAILED', error_message: 'authentication/authorization failed' };
    if (status >= 400 && status < 500) return { ok: false, retryable: false, error_code: 'VALIDATION_FAILED', error_message: safeMsg(body) };
    if (status >= 500) return { ok: false, retryable: false, error_code: 'SERVER_ERROR', error_message: `server ${status} — verify via outbox before resend` }; // not auto-retried (idempotency unconfirmed)
    if (status !== 200 && status !== 201 && status !== 202) return { ok: false, retryable: false, error_code: 'UNEXPECTED_RESPONSE', error_message: `unexpected status ${status}` };
    if (!body || typeof body !== 'object') return { ok: false, retryable: false, error_code: 'UNEXPECTED_RESPONSE', error_message: 'response body was not a JSON object' };

    const voucher = body.busy_voucher_no || body.voucher_no || null;
    const internalId = body.internal_id || body.id || null;
    // Accepted. Only call it SUCCESS/posted when the vendor-confirmed semantics say so.
    if (voucher && config.voucherMeansPosted === true) {
      return { ok: true, status: 'SUCCESS', busy_reference: voucher, response: { accepted: true, internal_id: internalId } };
    }
    // Default: accepted (and created, perhaps) but NOT confirmed posted → AWAITING_BUSY.
    return { ok: true, status: 'AWAITING_BUSY', busy_reference: voucher || null, response: { accepted: true, voucher_present: !!voucher, internal_id: internalId } };
  }

  async function getDocumentReference(external_reference) {
    // Reconcile via outbox (GET). Returns the stored BUSY reference for this doc, if any.
    const r = await http.get('/api/documents/outbox', { }, authHeaders()).catch(() => null);
    if (!r || !r.body || !Array.isArray(r.body.documents)) return null;
    const hit = r.body.documents.find((x) => x && (x.external_reference === external_reference || x.transaction_number === external_reference));
    return hit ? (hit.busy_voucher_no || hit.voucher_no || null) : null;
  }

  async function getPostingStatus(busy_reference) {
    if (!busy_reference) return { posted: false, status: 'UNKNOWN' };
    // Posting confirmation semantics are vendor-unconfirmed; report what we know.
    return { posted: false, status: 'ACCEPTED_UNCONFIRMED', busy_reference };
  }

  async function listMasters() { return { ok: false, error: 'DocBridge does not document a masters read API' }; }
  async function health() { return { connected: true, kind: 'docbridge-sale(mock-http)', send_path: SEND_PATH }; }
  function capabilities() {
    return {
      method: 'DOCBRIDGE_SALE',
      can_read_masters: false,
      can_push_document: true,
      can_return_reference: false,       // vendor has not confirmed a synchronous voucher return
      is_async_posting: true,            // accepted ≠ posted; confirm later via outbox
      can_read_posting_status: false,    // not confirmed
      writes_directly_to_busy_db: false, // never
    };
  }

  function safeMsg(body) {
    if (!body) return 'validation failed';
    if (typeof body === 'string') return body.slice(0, 200);
    return (body.detail || body.error || 'validation failed').toString().slice(0, 200);
  }

  return { capabilities, health, listMasters, pushDocument, getDocumentReference, getPostingStatus };
}

module.exports = { createDocBridgeSaleConnector };
