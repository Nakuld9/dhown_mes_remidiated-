// Read-only full-dispatch loader tests (Sales/Dispatch → DocBridge sale).
// DB-free: a fake `db` returns fixtures, records every call, and REJECTS any write.

const { createDispatchLoader } = require('../src/lib/busy/dispatch-loader');

// fake db: returns fixtures by SQL shape; throws on any non-SELECT (proves read-only)
function fakeDb(fx) {
  const calls = [];
  return {
    calls,
    async query(sql, params = []) {
      calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
      if (/\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE)\b/i.test(sql)) throw new Error('WRITE ATTEMPTED by loader');
      if (/FROM dispatch_challans WHERE dispatch_number/i.test(sql)) return { rows: fx.header || [] };
      if (/FROM dispatch_items di/i.test(sql)) return { rows: fx.lines || [] };
      if (/FROM warehouses WHERE code/i.test(sql)) return { rows: ('warehouse' in fx) ? fx.warehouse : [{ warehouse_id: 1, code: 'FG-STORE', name: 'Finished Goods Store' }] };
      if (/FROM partners WHERE partner_id/i.test(sql)) return { rows: fx.partner || [] };
      return { rows: [] };
    },
  };
}
const header = (o = {}) => [{ dispatch_id: 10, dispatch_number: 'DC-9', customer_name: 'ACME', partner_id: 5, dispatch_date: '2026-12-02', notes: 'n', dispatch_type: 'GREIGE', ...o }];
const rollLine = (o = {}) => ({ item_id: 1, dispatch_id: 10, roll_id: 'R1', fg_id: null, weight_kg: 100, rate_per_kg: 200, taxable_value: 20000, gst_rate: 5, gst_amount: 1000, item_description: 'd', fabric_item_id: 77, item_code: 'ITM-1', item_name: 'GREIGE 30s', fg_location: null, ...o });
const fgLine = (o = {}) => ({ item_id: 2, dispatch_id: 10, roll_id: null, fg_id: 50, weight_kg: 50, rate_per_kg: 100, taxable_value: 5000, gst_rate: 5, gst_amount: 250, item_description: 'fg', fabric_item_id: null, item_code: null, item_name: null, fg_location: 'RACK-A', ...o });
const partner = [{ partner_id: 5, company_name: 'ACME MILLS LTD' }];

describe('dispatch-loader — structured validation', () => {
  test('1. valid roll-based dispatch → READY, item resolved via rolls.fabric_item_id', async () => {
    const { loadDispatchForSale } = createDispatchLoader(fakeDb({ header: header(), lines: [rollLine()], partner }));
    const r = await loadDispatchForSale('DC-9');
    expect(r.status).toBe('READY');
    expect(r.reasons).toHaveLength(0);
    expect(r.dispatch_number).toBe('DC-9');
    expect(r.dispatch.lines[0].resolved_item_name).toBe('GREIGE 30s');
    expect(r.dispatch.lines[0].item_ref.source).toBe('ROLL');
    expect(r.dispatch.lines[0].unit).toBe('KG');
    expect(r.dispatch.customer).toMatchObject({ partner_id: 5, company_name: 'ACME MILLS LTD' });
    expect(r.dispatch.location_ref).toBe('FG-STORE');
  });

  test('2. FG/ad-hoc line without item mapping → MANUAL_REVIEW with field reason', async () => {
    const { loadDispatchForSale } = createDispatchLoader(fakeDb({ header: header(), lines: [fgLine()], partner }));
    const r = await loadDispatchForSale('DC-9');
    expect(r.status).toBe('MANUAL_REVIEW');
    expect(r.reasons.find((x) => x.code === 'UNRESOLVED_ITEM_IDENTITY')).toBeTruthy();
    expect(r.dispatch.lines[0].resolved_item_name).toBeNull();
  });

  test('3. missing customer identity (partner_id null) → MANUAL_REVIEW, not inferred from free text', async () => {
    const { loadDispatchForSale } = createDispatchLoader(fakeDb({ header: header({ partner_id: null }), lines: [rollLine()] }));
    const r = await loadDispatchForSale('DC-9');
    expect(r.status).toBe('MANUAL_REVIEW');
    expect(r.reasons.find((x) => x.code === 'UNRESOLVED_CUSTOMER_IDENTITY')).toBeTruthy();
    expect(r.dispatch.customer).toBeNull();
  });

  test('4. missing FG-STORE warehouse → MANUAL_REVIEW location reason', async () => {
    const { loadDispatchForSale } = createDispatchLoader(fakeDb({ header: header(), lines: [rollLine()], partner, warehouse: [] }));
    const r = await loadDispatchForSale('DC-9');
    expect(r.status).toBe('MANUAL_REVIEW');
    expect(r.reasons.find((x) => x.code === 'MISSING_FG_STORE_WAREHOUSE')).toBeTruthy();
  });

  test('5. multiple dispatch lines all resolved → READY, lines preserved in order', async () => {
    const { loadDispatchForSale } = createDispatchLoader(fakeDb({ header: header(), lines: [rollLine(), rollLine({ item_id: 2, roll_id: 'R2', item_name: 'GREIGE 40s', weight_kg: 60 })], partner }));
    const r = await loadDispatchForSale('DC-9');
    expect(r.status).toBe('READY');
    expect(r.dispatch.lines.map((l) => l.resolved_item_name)).toEqual(['GREIGE 30s', 'GREIGE 40s']);
  });

  test('6. unknown dispatch number → INVALID', async () => {
    const { loadDispatchForSale } = createDispatchLoader(fakeDb({ header: [] }));
    const r = await loadDispatchForSale('DC-NONE');
    expect(r.status).toBe('INVALID');
    expect(r.reasons[0].code).toBe('UNKNOWN_DISPATCH');
    expect(r.dispatch).toBeNull();
  });

  test('7. duplicate dispatch number → INVALID (protected even though schema is UNIQUE)', async () => {
    const { loadDispatchForSale } = createDispatchLoader(fakeDb({ header: [header()[0], header()[0]] }));
    const r = await loadDispatchForSale('DC-9');
    expect(r.status).toBe('INVALID');
    expect(r.reasons[0].code).toBe('DUPLICATE_DISPATCH_NUMBER');
  });

  test('8. read-only: loader issues only SELECTs; a write fixture would throw', async () => {
    const db = fakeDb({ header: header(), lines: [rollLine()], partner });
    await createDispatchLoader(db).loadDispatchForSale('DC-9');
    expect(db.calls.length).toBeGreaterThan(0);
    expect(db.calls.every((c) => /^SELECT/i.test(c.sql))).toBe(true);
  });

  test('9. parameterized query safety: dispatch_number only in params, never interpolated', async () => {
    const db = fakeDb({ header: header(), lines: [rollLine()], partner });
    await createDispatchLoader(db).loadDispatchForSale("DC-9'; DROP TABLE dispatch_challans;--");
    const headerCall = db.calls.find((c) => /FROM dispatch_challans WHERE dispatch_number/i.test(c.sql));
    expect(headerCall.sql).toContain('$1');
    expect(headerCall.sql).not.toMatch(/DROP TABLE/i);                 // injection string never entered the SQL text
    expect(headerCall.params[0]).toBe("DC-9'; DROP TABLE dispatch_challans;--"); // carried only as a bound param
  });

  test('10. mapping errors prevent API submission (non-READY never yields an envelope)', async () => {
    const resolver = { party: (d) => (d.customer ? d.customer.company_name : null), item: (L) => L.resolved_item_name, location: (d) => d.location_name_mes };
    const config = { receiver: 'R-UUID', transaction_tax_type: 'Central-ItemWise', transaction_series_name: 'Main' };
    // MANUAL_REVIEW load (fg line) → blocked before mapping
    const blocked = await createDispatchLoader(fakeDb({ header: header(), lines: [fgLine()], partner })).toSaleEnvelope('DC-9', resolver, config);
    expect(blocked.ok).toBe(false);
    expect(blocked.status).toBe('MANUAL_REVIEW');
    expect(blocked.envelope).toBeNull();
    // READY load → mapping produces a sale envelope (type 9), dispatch_number preserved
    const ok = await createDispatchLoader(fakeDb({ header: header(), lines: [rollLine()], partner })).toSaleEnvelope('DC-9', resolver, config);
    expect(ok.ok).toBe(true);
    expect(ok.envelope.payload.transaction_type).toBe(9);
    expect(ok.envelope.payload.transaction_number).toBe('DC-9');
    expect(ok.envelope.payload.item_entries[0].item_name).toBe('GREIGE 30s');
  });

  test('preserves dispatch_number exactly and changes no state (no write calls)', async () => {
    const db = fakeDb({ header: header({ dispatch_number: 'DC/26-27/000123' }), lines: [rollLine()], partner });
    const r = await createDispatchLoader(db).loadDispatchForSale('DC/26-27/000123');
    expect(r.dispatch_number).toBe('DC/26-27/000123');
    expect(db.calls.some((c) => /INSERT|UPDATE|DELETE/i.test(c.sql))).toBe(false);
  });
});
