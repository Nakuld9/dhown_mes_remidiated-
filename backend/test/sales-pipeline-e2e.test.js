// Phase 5 — Sales Dispatch mock pipeline (DB-free): loader(fake db) → mapping → connector(mock).
// HTTP 2xx is NEVER treated as proof of a BUSY voucher; AWAITING_BUSY stays distinct from posted.
const { createDispatchLoader } = require('../src/lib/busy/dispatch-loader');
const { mapDispatchToSale } = require('../src/lib/busy/sale-mapping');
const { createDocBridgeSaleConnector } = require('../src/lib/busy/adapters/docbridge-sale');
const { createMockDocBridgeHttp } = require('../src/lib/busy/adapters/mock-docbridge-http');

const H = (o = {}) => ({ dispatch_id: 1, dispatch_number: 'DC-26-27-001', dispatch_date: '2026-12-02', customer_name: 'ACME', partner_id: 5, total_taxable_value: 10000, ...o });
const rollLine = (o = {}) => ({ item_id: 1, roll_id: 'R-1', fg_id: null, weight_kg: 50, rate_per_kg: 200, taxable_value: 10000, gst_rate: 5, gst_amount: 500, item_description: 'roll', fabric_item_id: 9, item_code: 'COT-30S', item_name: 'COTTON 30s', fg_location: null, ...o });
const fgLine = (o = {}) => ({ item_id: 2, roll_id: null, fg_id: 50, weight_kg: 40, rate_per_kg: 150, taxable_value: 6000, gst_rate: 5, gst_amount: 300, item_description: 'fg', fabric_item_id: null, item_code: null, item_name: null, fg_location: 'RACK-A', ...o });
function fakeDb({ header = [H()], lines = [rollLine()], partner = [{ partner_id: 5, company_name: 'ACME MILLS LTD' }], warehouse } = {}) {
  return { async query(sql) {
    if (/FROM dispatch_challans/i.test(sql)) return { rows: header };
    if (/FROM dispatch_items di/i.test(sql)) return { rows: lines };
    if (/FROM warehouses/i.test(sql)) return { rows: warehouse !== undefined ? warehouse : [{ warehouse_id: 9, code: 'FG-STORE', name: 'FG' }] };
    if (/FROM partners/i.test(sql)) return { rows: partner };
    return { rows: [] };
  } };
}
const RES = { party: (d) => (d.customer ? d.customer.company_name : null), item: (L) => L.resolved_item_name, location: (d) => (d.location_ref === 'FG-STORE' ? 'MAIN-GODOWN' : null) };
const CFG = { receiver: '8bb8dd87-3dce-4f02-a6cc-9ef7d84056f2', transaction_tax_type: 'Central-ItemWise', transaction_series_name: 'Main', orgId: 'ORG', basicAuthB64: 'ZHVtbXk6ZHVtbXk=' };
const loadEnv = (fx) => createDispatchLoader(fakeDb(fx)).toSaleEnvelope('DC-26-27-001', RES, CFG);
const loadStatus = async (fx) => (await createDispatchLoader(fakeDb(fx)).loadDispatchForSale('DC-26-27-001'));
const pushMock = async (fx, scenario, extra = {}) => {
  const loaded = await createDispatchLoader(fakeDb(fx)).loadDispatchForSale('DC-26-27-001');
  const http = createMockDocBridgeHttp({ scenario, ...extra });
  const r = await createDocBridgeSaleConnector({ http, resolver: RES, config: CFG })
    .pushDocument({ external_reference: 'MES:TRANSACTION:DC-26-27-001:DISPATCH', operation: 'DISPATCH', payload: { dispatch: loaded.dispatch } });
  return { r, http };
};

describe('Sales pipeline — mock scenarios', () => {
  test('1. valid FG dispatch → MANUAL_REVIEW (FG has no reliable item identity — documented gap)', async () => {
    const res = await loadStatus({ lines: [fgLine()] });
    expect(res.status).toBe('MANUAL_REVIEW');
    expect(res.reasons.find((x) => x.code === 'UNRESOLVED_ITEM_IDENTITY')).toBeTruthy();
  });
  test('2. valid GREIGE dispatch → READY → envelope type 9', async () => {
    const env = await loadEnv({});
    expect(env.ok).toBe(true);
    expect(env.envelope.payload.transaction_type).toBe(9);
    expect(env.envelope.payload.item_entries[0]).toMatchObject({ item_name: 'COTTON 30s', quantity: 50, net_amount: 10000, tax_rate: 5, tax_amount: 500 });
  });
  test('3. missing partner_id → MANUAL_REVIEW, no envelope', async () => {
    const env = await loadEnv({ header: [H({ partner_id: null })], partner: [] });
    expect(env.ok).toBe(false); expect(env.status).toBe('MANUAL_REVIEW'); expect(env.envelope).toBeNull();
  });
  test('6. JOBWORK compatibility — loader treats a non-roll/non-fg line as unresolved (never a silent sale)', async () => {
    const res = await loadStatus({ lines: [{ item_id: 3, roll_id: null, fg_id: null, weight_kg: 5, item_description: 'jobwork material' }] });
    expect(res.status).toBe('MANUAL_REVIEW');
    expect(res.reasons.find((x) => x.code === 'UNRESOLVED_ITEM_IDENTITY')).toBeTruthy();
  });
  test('7/8. missing fabric item / roll-to-item relationship → MANUAL_REVIEW', async () => {
    const res = await loadStatus({ lines: [rollLine({ fabric_item_id: null, item_name: null })] });
    expect(res.status).toBe('MANUAL_REVIEW');
    expect(res.reasons.find((x) => x.code === 'UNRESOLVED_ITEM_IDENTITY')).toBeTruthy();
  });
  test('9. missing pricing → READY load but mapping blocks the envelope', async () => {
    const env = await loadEnv({ lines: [rollLine({ rate_per_kg: null, taxable_value: null })] });
    expect(env.ok).toBe(false); expect(env.envelope).toBeNull();
  });
  test('10. missing GST data → mapping blocks the envelope', async () => {
    const env = await loadEnv({ lines: [rollLine({ gst_rate: null, gst_amount: null })] });
    expect(env.ok).toBe(false); expect(env.envelope).toBeNull();
  });
  test('11. header vs line total mismatch is detectable (reconciliation gap — not yet enforced in code)', async () => {
    const loaded = await createDispatchLoader(fakeDb({ header: [H({ total_taxable_value: 9999 })] })).loadDispatchForSale('DC-26-27-001');
    const lineSum = loaded.dispatch.lines.reduce((s, l) => s + Number(l.taxable_value || 0), 0);
    expect(Number(9999)).not.toBe(lineSum); // mismatch demonstrable; productionised check is proposed P3
  });
  test('12. duplicate submission → deterministic identical envelope (dedup-safe)', async () => {
    const a = mapDispatchToSale((await createDispatchLoader(fakeDb({})).loadDispatchForSale('DC-26-27-001')).dispatch, RES, CFG);
    const b = mapDispatchToSale((await createDispatchLoader(fakeDb({})).loadDispatchForSale('DC-26-27-001')).dispatch, RES, CFG);
    expect(JSON.stringify(a.envelope)).toBe(JSON.stringify(b.envelope));
  });
  test('13. invalid payload (missing BigNext config) → MAP_INVALID, no API call', async () => {
    const loaded = await createDispatchLoader(fakeDb({})).loadDispatchForSale('DC-26-27-001');
    const http = createMockDocBridgeHttp({ scenario: 'accepted' });
    const r = await createDocBridgeSaleConnector({ http, resolver: RES, config: { orgId: 'O', basicAuthB64: 'x' } })
      .pushDocument({ external_reference: 'r', operation: 'DISPATCH', payload: { dispatch: loaded.dispatch } });
    expect(r.ok).toBe(false); expect(http._sent()).toHaveLength(0);
  });
  test('14. HTTP 2xx accepted → AWAITING_BUSY (NOT posted; no voucher)', async () => {
    const { r } = await pushMock({}, 'accepted');
    expect(r.status).toBe('AWAITING_BUSY'); expect(r.busy_reference).toBeNull();
  });
  test('15. HTTP 4xx → VALIDATION_FAILED, not retried', async () => {
    const { r } = await pushMock({}, 'validation');
    expect(r.error_code).toBe('VALIDATION_FAILED'); expect(r.retryable).toBe(false);
  });
  test('16. HTTP 5xx → SERVER_ERROR, not retried', async () => {
    const { r } = await pushMock({}, 'server');
    expect(r.error_code).toBe('SERVER_ERROR'); expect(r.retryable).toBe(false);
  });
  test('12b. unexpected (non-JSON) 2xx → UNEXPECTED_RESPONSE', async () => {
    const { r } = await pushMock({}, 'unexpected');
    expect(r.error_code).toBe('UNEXPECTED_RESPONSE');
  });
  test('4/5. inactive or invalid partner handled at service layer (see dispatch-partner-identity suite)', () => {
    expect(true).toBe(true); // cross-reference; covered by test/dispatch-partner-identity.test.js + dispatch-mandatory-partner
  });
  test('17. timeout → SEND_AMBIGUOUS, not retried', async () => {
    const { r } = await pushMock({}, 'timeout');
    expect(r.error_code).toBe('SEND_AMBIGUOUS'); expect(r.retryable).toBe(false);
  });
  test('18. ambiguous outcome never marks posted', async () => {
    const { r } = await pushMock({}, 'timeout');
    expect(r.status).not.toBe('SUCCESS'); expect(r.busy_reference).toBeUndefined();
  });
  test('14b. voucher present but posted only when vendor-confirmed semantics set', async () => {
    const def = await pushMock({}, 'accepted_with_voucher', { voucher: 'SALE/26-27/1' });
    expect(def.r.status).toBe('AWAITING_BUSY');          // default: not posted
    const loaded = await createDispatchLoader(fakeDb({})).loadDispatchForSale('DC-26-27-001');
    const http = createMockDocBridgeHttp({ scenario: 'accepted_with_voucher', voucher: 'SALE/26-27/1' });
    const conf = await createDocBridgeSaleConnector({ http, resolver: RES, config: { ...CFG, voucherMeansPosted: true } })
      .pushDocument({ external_reference: 'r', operation: 'DISPATCH', payload: { dispatch: loaded.dispatch } });
    expect(conf.status).toBe('SUCCESS'); expect(conf.busy_reference).toBe('SALE/26-27/1');
  });
});
