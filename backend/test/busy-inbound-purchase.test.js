// Inbound BUSY Purchase integration (Stage A) — DB-free tests, synthetic data only.
// Direction: BUSY Purchase → MES. No real BUSY, no network, no DB, no secrets.

const {
  build, flags, mappingResolver,
  createPurchaseIngest, createMemoryStore, createMockPurchaseApi,
} = require('../src/lib/busy/inbound');
const createMock = require('../src/lib/busy/adapters/mock-purchase-api');
const connectorMod = require('../src/lib/busy/connector');
const { mapPurchase } = require('../src/lib/busy/inbound/purchase-mapping');

// a synthetic master resolver (BUSY id → MES id); unknown → null
const KNOWN = {
  VENDOR: { 'ACC-V1': 'P100', 'ACC-V2': 'P101', 'ACC-V3': 'P102' },
  ITEM: { 'ITM-1': 'I1', 'ITM-2': 'I2', 'ITM-3': 'I3', 'ITM-4': 'I4' },
  WAREHOUSE: { 'MC-1': 'W1', 'MC-2': 'W2' },
};
const resolver = {
  party: (id) => KNOWN.VENDOR[id] || null,
  item: (id) => KNOWN.ITEM[id] || null,
  warehouse: (mc) => KNOWN.WAREHOUSE[mc] || null,
};
const T = () => '2026-11-28T00:00:00.000Z';
const newIngest = () => createPurchaseIngest({ store: createMemoryStore(), resolver, now: T });
const syn = createMock.synthPurchase;

describe('Stage A — flags & connector contract', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });

  test('feature flag is OFF by default — build() is inert', () => {
    delete process.env.BUSY_INBOUND_PURCHASE;
    expect(build().enabled).toBe(false);
    expect(build({ flags: { inbound_purchase: true } }).enabled).toBe(true); // explicit override only
  });

  test('inbound connector is read-only; a push-capable connector is rejected', () => {
    const c = connectorMod.selectInboundConnector({ connector: 'mock' });
    expect(c.capabilities().can_push_document).toBe(false);
    expect(c.capabilities().can_read_purchases).toBe(true);
    expect(() => connectorMod.assertInboundConnector({ capabilities: () => ({ can_push_document: true }), health() {}, readPurchases() {}, readPurchase() {} }))
      .toThrow(/read-only/i);
  });

  test('outbound push dependency is refused (inbound-only pipeline)', () => {
    expect(() => createPurchaseIngest({ pushDocument: () => {} })).toThrow(/inbound-only/i);
  });
});

describe('Stage A — ingestion (15 required cases)', () => {
  test('1. valid single-line purchase → INGESTED, masters mapped', async () => {
    const r = await newIngest().ingestOne(syn(1));
    expect(r.status).toBe('INGESTED');
    expect(r.external_reference).toBe('BUSY:TRANSACTION:BUSY-OID-0001:PURCHASE');
    expect(r.mes.party.mes_partner_id).toBe('P100');
    expect(r.mes.material_centre.mes_warehouse_id).toBe('W1');
    expect(r.mes.lines[0].mes_item_id).toBe('I1');
    expect(r.mes.busy_voucher_no).toBe('PUR-0001');
    expect(r.mes.original_reference).toBe('BUSY-OID-0001');
  });

  test('2. valid multi-line purchase → all lines mapped', async () => {
    const p = syn(2, { lines: [
      { busy_item_id: 'ITM-1', item_name: 'A', qty: 5, unit: 'KG' },
      { busy_item_id: 'ITM-2', item_name: 'B', qty: 7, unit: 'KG' },
    ] });
    const r = await newIngest().ingestOne(p);
    expect(r.status).toBe('INGESTED');
    expect(r.mes.lines.map((l) => l.mes_item_id)).toEqual(['I1', 'I2']);
  });

  test('3. duplicate purchase (same reference twice) → second is DUPLICATE', async () => {
    const ing = newIngest();
    expect((await ing.ingestOne(syn(1))).status).toBe('INGESTED');
    expect((await ing.ingestOne(syn(1))).status).toBe('DUPLICATE');
    expect(ing.store._rows()).toHaveLength(1);           // only one persisted
  });

  test('4. duplicate API response in one page → one INGESTED, one DUPLICATE', async () => {
    const connector = createMock({ records: [syn(1), { ...syn(1) }] }); // same OriginalID twice
    const out = await newIngest().ingestFromConnector(connector, { pageSize: 5 });
    const statuses = out.results.map((r) => r.status);
    expect(statuses).toContain('INGESTED');
    expect(statuses.filter((s) => s === 'DUPLICATE')).toHaveLength(1);
  });

  test('5. unknown party → MANUAL_REVIEW', async () => {
    const r = await newIngest().ingestOne(syn(1, { party: { busy_id: 'ACC-UNKNOWN' } }));
    expect(r.status).toBe('MANUAL_REVIEW');
    expect(r.reasons).toEqual(expect.arrayContaining(['UNKNOWN_PARTY:ACC-UNKNOWN']));
  });

  test('6. unknown item → MANUAL_REVIEW', async () => {
    const r = await newIngest().ingestOne(syn(1, { lines: [{ busy_item_id: 'ITM-UNKNOWN', qty: 3, unit: 'KG' }] }));
    expect(r.status).toBe('MANUAL_REVIEW');
    expect(r.reasons).toEqual(expect.arrayContaining(['UNKNOWN_ITEM:ITM-UNKNOWN']));
  });

  test('7. unknown/missing unit → MANUAL_REVIEW', async () => {
    const r = await newIngest().ingestOne(syn(1, { lines: [{ busy_item_id: 'ITM-1', qty: 3 }] })); // no unit
    expect(r.status).toBe('MANUAL_REVIEW');
    expect(r.reasons.join(',')).toMatch(/MISSING_UNIT/);
  });

  test('8. unknown material centre → MANUAL_REVIEW', async () => {
    const r = await newIngest().ingestOne(syn(1, { material_centre: { busy_mc: 'MC-UNKNOWN' } }));
    expect(r.status).toBe('MANUAL_REVIEW');
    expect(r.reasons).toEqual(expect.arrayContaining(['UNKNOWN_MATERIAL_CENTRE:MC-UNKNOWN']));
  });

  test('9. missing mandatory data → MANUAL_REVIEW with multiple reasons', async () => {
    const r = await newIngest().ingestOne({ VchType: 'Purchase', OriginalID: 'BUSY-OID-X', lines: [] });
    expect(r.status).toBe('MANUAL_REVIEW');
    expect(r.reasons).toEqual(expect.arrayContaining(['INVALID_OR_MISSING_DATE', 'MISSING_PARTY', 'MISSING_MATERIAL_CENTRE', 'NO_ITEM_LINES']));
  });

  test('10. invalid quantities → MANUAL_REVIEW', async () => {
    const r = await newIngest().ingestOne(syn(1, { lines: [{ busy_item_id: 'ITM-1', qty: 0, unit: 'KG' }] }));
    expect(r.status).toBe('MANUAL_REVIEW');
    expect(r.reasons.join(',')).toMatch(/INVALID_QUANTITY/);
  });

  test('11. invalid date → MANUAL_REVIEW', async () => {
    const r = await newIngest().ingestOne(syn(1, { Date: 'not-a-date' }));
    expect(r.status).toBe('MANUAL_REVIEW');
    expect(r.reasons).toEqual(expect.arrayContaining(['INVALID_OR_MISSING_DATE']));
  });

  test('12. API authentication failure → pipeline stops, reports AUTH_FAILED', async () => {
    const connector = createMock({ requireAuth: true, authenticated: false });
    const out = await newIngest().ingestFromConnector(connector);
    expect(out.ok).toBe(false);
    expect(out.error_code).toBe('AUTH_FAILED');
  });

  test('13. API timeout beyond retries → reports TIMEOUT, nothing ingested', async () => {
    const connector = createMock({ failTimes: 99 });
    const out = await newIngest().ingestFromConnector(connector, { maxRetries: 2 });
    expect(out.ok).toBe(false);
    expect(out.error_code).toBe('TIMEOUT');
    expect(out.results).toHaveLength(0);
  });

  test('14. retry and recovery → transient timeout then success', async () => {
    const connector = createMock({ failTimes: 2, records: [syn(1), syn(2)] });
    const out = await newIngest().ingestFromConnector(connector, { maxRetries: 3, pageSize: 5 });
    expect(out.ok).toBe(true);
    expect(out.results.filter((r) => r.status === 'INGESTED')).toHaveLength(2);
  });

  test('15. audit and reconciliation recorded for each outcome', async () => {
    const ing = newIngest();
    await ing.ingestOne(syn(1));                                  // INGESTED → MATCH
    await ing.ingestOne(syn(2, { party: { busy_id: 'ACC-UNKNOWN' } })); // MANUAL_REVIEW → MISMATCH
    const audits = ing.store._audits().map((a) => a.kind);
    expect(audits).toEqual(expect.arrayContaining(['INGESTED', 'MANUAL_REVIEW']));
    const recon = ing.store._recon().map((r) => r.result).sort();
    expect(recon).toEqual(['MATCH', 'MISMATCH']);
  });
});

describe('Stage A — BUSY-originated purchases are NEVER pushed back to BUSY', () => {
  test('every persisted inbound record is document_origin=BUSY, direction=BUSY_TO_MES', async () => {
    const ing = newIngest();
    await ing.ingestOne(syn(1));
    await ing.ingestOne(syn(2, { party: { busy_id: 'ACC-UNKNOWN' } }));
    for (const row of ing.store._rows()) {
      expect(row.document_origin).toBe('BUSY');
      expect(row.direction).toBe('BUSY_TO_MES');
    }
  });

  test('the external_reference carries BUSY origin (the outbound circular-sync guard skips BUSY origin)', async () => {
    const r = await newIngest().ingestOne(syn(1));
    const { parseExternalReference } = require('../src/lib/busy/identity');
    expect(parseExternalReference(r.external_reference).document_origin).toBe('BUSY');
  });
});
