// Stage 5 — complete Sales/Dispatch → DocBridge flow, chained end-to-end, DB-free.
// loader (fake db) -> toSaleEnvelope -> DocBridge sale connector (mock http).
// The exhaustive connector scenario matrix also lives in busy-docbridge-sale.test.js;
// this suite proves the modules compose correctly through the loader + partner identity.

const { createDispatchLoader } = require('../src/lib/busy/dispatch-loader');
const { createDocBridgeSaleConnector } = require('../src/lib/busy/adapters/docbridge-sale');
const { createMockDocBridgeHttp } = require('../src/lib/busy/adapters/mock-docbridge-http');

// fake db producing a GREIGE dispatch; `partnerSet` toggles customer identity
function fakeDb({ partnerSet = true, lines } = {}) {
  const rollLine = { item_id: 1, roll_id: 'DHM-SJ03-COT-G24-20261202-A-1', fg_id: null, weight_kg: 50, rate_per_kg: 200,
    taxable_value: 10000, gst_rate: 5, gst_amount: 500, item_description: 'roll', fabric_item_id: 9, item_code: 'COT-30S', item_name: 'COTTON 30s', fg_location: null };
  return { async query(sql) {
    if (/FROM dispatch_challans/i.test(sql)) return { rows: [{ dispatch_id: 1, dispatch_number: 'DC-26-27-001', dispatch_date: '2026-12-02', customer_name: 'ACME (greige)', partner_id: partnerSet ? 5 : null }] };
    if (/FROM dispatch_items di/i.test(sql)) return { rows: lines || [rollLine] };
    if (/FROM warehouses/i.test(sql)) return { rows: [{ warehouse_id: 9, code: 'FG-STORE', name: 'FG' }] };
    if (/FROM partners/i.test(sql)) return { rows: partnerSet ? [{ partner_id: 5, company_name: 'ACME MILLS LTD' }] : [] };
    return { rows: [] };
  } };
}
const RESOLVER = {
  party: (d) => (d.customer ? d.customer.company_name : null),
  item: (L) => L.resolved_item_name,
  location: (d) => (d.location_ref === 'FG-STORE' ? 'MAIN-GODOWN' : null),
};
const CONFIG = { receiver: '8bb8dd87-3dce-4f02-a6cc-9ef7d84056f2', transaction_tax_type: 'Central-ItemWise', transaction_series_name: 'Main', orgId: 'ORG', basicAuthB64: 'ZHVtbXk6ZHVtbXk=' };
const loaderFor = (opts) => createDispatchLoader(fakeDb(opts));

describe('Sales/Dispatch → DocBridge — chained flow', () => {
  test('valid GREIGE: READY → envelope(type 9, GST mapped) → connector AWAITING_BUSY', async () => {
    const env = await loaderFor({}).toSaleEnvelope('DC-26-27-001', RESOLVER, CONFIG);
    expect(env.ok).toBe(true);
    expect(env.envelope.payload.transaction_type).toBe(9);
    expect(env.envelope.payload.transaction_number).toBe('DC-26-27-001');
    expect(env.envelope.payload.item_entries[0]).toMatchObject({ item_name: 'COTTON 30s', quantity: 50, list_price: 200, net_amount: 10000, tax_rate: 5, tax_amount: 500 });

    const http = createMockDocBridgeHttp({ scenario: 'accepted' });
    const loaded = await loaderFor({}).loadDispatchForSale('DC-26-27-001');
    const r = await createDocBridgeSaleConnector({ http, resolver: RESOLVER, config: CONFIG })
      .pushDocument({ external_reference: 'MES:TRANSACTION:DC-26-27-001:DISPATCH', operation: 'DISPATCH', payload: { dispatch: loaded.dispatch } });
    expect(r.status).toBe('AWAITING_BUSY');     // accepted ≠ posted
    expect(r.busy_reference).toBeNull();
    expect(http._sent()[0].headers.Authorization).toMatch(/redacted/);  // creds never retained
  });

  test('missing partner: loader MANUAL_REVIEW → no envelope → connector makes NO api call', async () => {
    const env = await loaderFor({ partnerSet: false }).toSaleEnvelope('DC-26-27-001', RESOLVER, CONFIG);
    expect(env.ok).toBe(false);
    expect(env.status).toBe('MANUAL_REVIEW');
    expect(env.envelope).toBeNull();

    const http = createMockDocBridgeHttp({ scenario: 'accepted' });
    const loaded = await loaderFor({ partnerSet: false }).loadDispatchForSale('DC-26-27-001');
    const r = await createDocBridgeSaleConnector({ http, resolver: RESOLVER, config: CONFIG })
      .pushDocument({ external_reference: 'r', operation: 'DISPATCH', payload: { dispatch: loaded.dispatch } });
    expect(r.ok).toBe(false);
    expect(http._sent()).toHaveLength(0);       // unresolved party never hits the API
  });

  test('multiple lines all roll-sourced → two item entries', async () => {
    const two = [
      { item_id: 1, roll_id: 'R-1', weight_kg: 50, rate_per_kg: 200, taxable_value: 10000, gst_rate: 5, gst_amount: 500, fabric_item_id: 9, item_name: 'COTTON 30s' },
      { item_id: 2, roll_id: 'R-2', weight_kg: 30, rate_per_kg: 210, taxable_value: 6300, gst_rate: 5, gst_amount: 315, fabric_item_id: 9, item_name: 'COTTON 40s' },
    ];
    const env = await loaderFor({ lines: two }).toSaleEnvelope('DC-26-27-001', RESOLVER, CONFIG);
    expect(env.ok).toBe(true);
    expect(env.envelope.payload.item_entries.map((e) => e.item_name)).toEqual(['COTTON 30s', 'COTTON 40s']);
  });

  test('missing BigNext config → permanent failure, no api call', async () => {
    const http = createMockDocBridgeHttp({ scenario: 'accepted' });
    const loaded = await loaderFor({}).loadDispatchForSale('DC-26-27-001');
    const r = await createDocBridgeSaleConnector({ http, resolver: RESOLVER, config: { orgId: 'O', basicAuthB64: 'x' } })
      .pushDocument({ external_reference: 'r', operation: 'DISPATCH', payload: { dispatch: loaded.dispatch } });
    expect(r.ok).toBe(false);
    expect(r.error_message).toMatch(/MISSING_RECEIVER|MISSING_TRANSACTION_TAX_TYPE|MISSING_TRANSACTION_SERIES/);
    expect(http._sent()).toHaveLength(0);
  });

  test('confirmed voucher (vendor-confirmed posted semantics) → SUCCESS with reference', async () => {
    const loaded = await loaderFor({}).loadDispatchForSale('DC-26-27-001');
    const http = createMockDocBridgeHttp({ scenario: 'accepted_with_voucher', voucher: 'SALE/26-27/0007' });
    const r = await createDocBridgeSaleConnector({ http, resolver: RESOLVER, config: { ...CONFIG, voucherMeansPosted: true } })
      .pushDocument({ external_reference: 'r', operation: 'DISPATCH', payload: { dispatch: loaded.dispatch } });
    expect(r.status).toBe('SUCCESS');
    expect(r.busy_reference).toBe('SALE/26-27/0007');
  });

  test('a failed/ambiguous API outcome never marks the dispatch posted', async () => {
    const loaded = await loaderFor({}).loadDispatchForSale('DC-26-27-001');
    for (const sc of ['auth', 'validation', 'unexpected', 'timeout']) {
      const http = createMockDocBridgeHttp({ scenario: sc });
      const r = await createDocBridgeSaleConnector({ http, resolver: RESOLVER, config: CONFIG })
        .pushDocument({ external_reference: 'r', operation: 'DISPATCH', payload: { dispatch: loaded.dispatch } });
      expect(r.ok).toBe(false);
      expect(r.status).not.toBe('SUCCESS');
      expect(r.busy_reference).toBeUndefined();
      if (sc === 'timeout') { expect(r.error_code).toBe('SEND_AMBIGUOUS'); expect(r.retryable).toBe(false); } // no duplicate resend
    }
  });
});
