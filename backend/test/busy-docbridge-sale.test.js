// MES Dispatch → BigNext DocBridge "sale" (type 9) — mock-only outbound tests.
// No real DocBridge endpoint is contacted. Synthetic data only.

const { createDocBridgeSaleConnector } = require('../src/lib/busy/adapters/docbridge-sale');
const { createMockDocBridgeHttp } = require('../src/lib/busy/adapters/mock-docbridge-http');
const { mapDispatchToSale } = require('../src/lib/busy/sale-mapping');

const CONFIG = { receiver: '8bb8dd87-3dce-4f02-a6cc-9ef7d84056f2', transaction_tax_type: 'Central-ItemWise', transaction_series_name: 'Main', orgId: 'ORG-TEST', basicAuthB64: 'dGVzdDp0ZXN0' };
const RES = {
  party: (d) => (d.customer_name === 'ACME MILLS' ? 'ACME MILLS LEDGER' : null),
  item: (L) => ({ 'FG-1': 'GREIGE 30s', 'FG-2': 'GREIGE 40s' }[L.item_ref] || null),
  location: (d) => (d.location_ref === 'WH-1' ? 'LUDHIANA' : null),
};
const line = (over = {}) => ({ item_ref: 'FG-1', weight_kg: 100, rate_per_kg: 200, taxable_value: 20000, gst_rate: 5, gst_amount: 1000, line_total: 21000, item_description: 'lot#1', ...over });
const dispatch = (over = {}) => ({ dispatch_number: 'DC-0001', dispatch_date: '2026-12-02', customer_name: 'ACME MILLS', location_ref: 'WH-1', notes: 'test', lines: [line()], ...over });
const conn = (httpOpts = {}, cfg = CONFIG) => createDocBridgeSaleConnector({ http: createMockDocBridgeHttp(httpOpts), resolver: RES, config: cfg });
const push = (c, d = dispatch()) => c.pushDocument({ external_reference: 'MES:TRANSACTION:DC-0001:DISPATCH', operation: 'DISPATCH', payload: { dispatch: d } });

describe('DocBridge sale — mapping fidelity (type 9)', () => {
  test('7. GST + tax fields map correctly; net_amount=taxable_value; tt=9', () => {
    const m = mapDispatchToSale(dispatch(), RES, CONFIG);
    expect(m.ok).toBe(true);
    expect(m.envelope.document_type).toBe('sale');
    expect(m.envelope.payload.transaction_type).toBe(9);
    expect(m.envelope.payload.transaction_number).toBe('DC-0001');   // MES voucher no. unchanged
    const e = m.envelope.payload.item_entries[0];
    expect(e).toMatchObject({ serial_no: 1, item_name: 'GREIGE 30s', quantity: 100, list_price: 200, net_amount: 20000, tax_rate: 5, tax_amount: 1000 });
    expect(m.envelope.payload.transaction_tax_type).toBe('Central-ItemWise');
    expect(m.envelope.receiver).toBe(CONFIG.receiver);
  });
});

describe('DocBridge sale — connector outcomes', () => {
  test('1. valid single-item → accepted → AWAITING_BUSY (not SUCCESS), no voucher', async () => {
    const r = await push(conn({ scenario: 'accepted' }));
    expect(r.ok).toBe(true);
    expect(r.status).toBe('AWAITING_BUSY');
    expect(r.busy_reference).toBeNull();
  });

  test('2. valid multi-item → both lines in envelope; accepted', async () => {
    const c = createMockDocBridgeHttp({ scenario: 'accepted' });
    const r = await createDocBridgeSaleConnector({ http: c, resolver: RES, config: CONFIG })
      .pushDocument({ external_reference: 'MES:TRANSACTION:DC-0002:DISPATCH', operation: 'DISPATCH', payload: { dispatch: dispatch({ dispatch_number: 'DC-0002', lines: [line(), line({ item_ref: 'FG-2', weight_kg: 50 })] }) } });
    expect(r.ok).toBe(true);
    expect(c._sent()[0].body.payload.item_entries).toHaveLength(2);
  });

  test('3. missing customer mapping → permanent failure, NO api call', async () => {
    const http = createMockDocBridgeHttp({ scenario: 'accepted' });
    const r = await createDocBridgeSaleConnector({ http, resolver: RES, config: CONFIG })
      .pushDocument({ external_reference: 'r', operation: 'DISPATCH', payload: { dispatch: dispatch({ customer_name: 'UNKNOWN CO' }) } });
    expect(r.ok).toBe(false);
    expect(r.retryable).toBe(false);
    expect(r.reasons).toEqual(expect.arrayContaining(['UNMAPPED_CUSTOMER']));
    expect(http._sent()).toHaveLength(0);                     // never contacted the API
  });

  test('4. missing item mapping → permanent failure, no api call', async () => {
    const http = createMockDocBridgeHttp({ scenario: 'accepted' });
    const r = await createDocBridgeSaleConnector({ http, resolver: RES, config: CONFIG })
      .pushDocument({ external_reference: 'r', operation: 'DISPATCH', payload: { dispatch: dispatch({ lines: [line({ item_ref: 'FG-UNKNOWN' })] }) } });
    expect(r.ok).toBe(false);
    expect(r.error_message).toMatch(/UNMAPPED_ITEM/);
    expect(http._sent()).toHaveLength(0);
  });

  test('5. missing warehouse/material-centre mapping → permanent failure', async () => {
    const http = createMockDocBridgeHttp({ scenario: 'accepted' });
    const r = await createDocBridgeSaleConnector({ http, resolver: RES, config: CONFIG })
      .pushDocument({ external_reference: 'r', operation: 'DISPATCH', payload: { dispatch: dispatch({ location_ref: 'WH-UNKNOWN' }) } });
    expect(r.ok).toBe(false);
    expect(r.error_message).toMatch(/UNMAPPED_LOCATION/);
    expect(http._sent()).toHaveLength(0);
  });

  test('6. invalid quantity/price → permanent failure, no api call', async () => {
    const http = createMockDocBridgeHttp({ scenario: 'accepted' });
    const r = await createDocBridgeSaleConnector({ http, resolver: RES, config: CONFIG })
      .pushDocument({ external_reference: 'r', operation: 'DISPATCH', payload: { dispatch: dispatch({ lines: [line({ weight_kg: 0 })] }) } });
    expect(r.ok).toBe(false);
    expect(r.error_message).toMatch(/INVALID_QUANTITY/);
    expect(http._sent()).toHaveLength(0);
  });

  test('8. timeout → ambiguous, NOT retryable (duplicate-safe), no auto-retry', async () => {
    const r = await push(conn({ scenario: 'timeout' }));
    expect(r.ok).toBe(false);
    expect(r.retryable).toBe(false);                          // must NOT auto-retry (idempotency unconfirmed)
    expect(r.error_code).toBe('SEND_AMBIGUOUS');
    expect(r.error_message).toMatch(/outbox/);
  });

  test('9. duplicate submission → deterministic envelope; connector never self-resends on ambiguity', async () => {
    const a = mapDispatchToSale(dispatch(), RES, CONFIG);
    const b = mapDispatchToSale(dispatch(), RES, CONFIG);
    expect(JSON.stringify(a.envelope)).toBe(JSON.stringify(b.envelope)); // stable → queue UNIQUE(external_reference) dedups enqueue
    const r = await push(conn({ scenario: 'timeout' }));
    expect(r.retryable).toBe(false);                          // no blind resend that could duplicate the voucher
  });

  test('10. API auth failure (401) → AUTH_FAILED, not retryable', async () => {
    const r = await push(conn({ scenario: 'auth' }));
    expect(r.ok).toBe(false); expect(r.error_code).toBe('AUTH_FAILED'); expect(r.retryable).toBe(false);
  });

  test('11. API validation failure (422) → VALIDATION_FAILED, not retryable', async () => {
    const r = await push(conn({ scenario: 'validation', detail: 'party ledger not found' }));
    expect(r.ok).toBe(false); expect(r.error_code).toBe('VALIDATION_FAILED'); expect(r.retryable).toBe(false);
  });

  test('12. unexpected (non-JSON) response → UNEXPECTED_RESPONSE', async () => {
    const r = await push(conn({ scenario: 'unexpected' }));
    expect(r.ok).toBe(false); expect(r.error_code).toBe('UNEXPECTED_RESPONSE');
  });

  test('13. accepted but NO confirmed voucher → AWAITING_BUSY, busy_reference null (not posted)', async () => {
    const r = await push(conn({ scenario: 'accepted' }));
    expect(r.status).toBe('AWAITING_BUSY');
    expect(r.busy_reference).toBeNull();
  });

  test('14. voucher returned: stored; SUCCESS only when vendor-confirmed posted-semantics', async () => {
    const def = await push(conn({ scenario: 'accepted_with_voucher', voucher: 'SALE/26-27/0007' }));
    expect(def.status).toBe('AWAITING_BUSY');                 // default: voucher present but NOT treated as posted
    expect(def.busy_reference).toBe('SALE/26-27/0007');       // stored because actually returned
    const confirmed = await push(conn({ scenario: 'accepted_with_voucher', voucher: 'SALE/26-27/0007' }, { ...CONFIG, voucherMeansPosted: true }));
    expect(confirmed.status).toBe('SUCCESS');
    expect(confirmed.busy_reference).toBe('SALE/26-27/0007');
  });

  test('15. failed API calls never report posted/SUCCESS', async () => {
    for (const sc of ['auth', 'validation', 'unexpected', 'timeout']) {
      const r = await push(conn({ scenario: sc }));
      expect(r.ok).toBe(false);
      expect(r.status).not.toBe('SUCCESS');                   // a failure can never mark the dispatch posted in BUSY
      expect(r.busy_reference).toBeUndefined();
    }
    // posting status for an accepted-only doc is explicitly unconfirmed (not posted)
    const ps = await conn({ scenario: 'accepted' }).getPostingStatus('SALE/X');
    expect(ps.posted).toBe(false);
  });

  test('credentials are never retained in captured request metadata', async () => {
    const http = createMockDocBridgeHttp({ scenario: 'accepted' });
    await createDocBridgeSaleConnector({ http, resolver: RES, config: CONFIG }).pushDocument({ external_reference: 'r', operation: 'DISPATCH', payload: { dispatch: dispatch() } });
    expect(http._sent()[0].headers.Authorization).toMatch(/redacted/);
  });

  test('missing accounting-critical config (tax type / series / receiver) → permanent failure, no api call', async () => {
    const http = createMockDocBridgeHttp({ scenario: 'accepted' });
    const r = await createDocBridgeSaleConnector({ http, resolver: RES, config: { orgId: 'O', basicAuthB64: 'x' } })
      .pushDocument({ external_reference: 'r', operation: 'DISPATCH', payload: { dispatch: dispatch() } });
    expect(r.ok).toBe(false);
    expect(r.error_message).toMatch(/MISSING_RECEIVER|MISSING_TRANSACTION_TAX_TYPE|MISSING_TRANSACTION_SERIES/);
    expect(http._sent()).toHaveLength(0);
  });
});
