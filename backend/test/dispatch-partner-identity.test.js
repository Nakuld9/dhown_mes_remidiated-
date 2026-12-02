// Stage 1 — dispatch customer identity (partner_id) via the service, DB-free.
// Injects a fake repository into the dispatch.service factory; no database.

const makeService = require('../src/services/dispatch.service');
const { createDispatchLoader } = require('../src/lib/busy/dispatch-loader');

const PARTNERS = { 5: { partner_id: 5, company_name: 'ACME MILLS LTD' } };

function makeRepo() {
  const calls = { findPartner: [], createDispatch: [], audit: [] };
  return {
    calls,
    _stored: null,
    async findPartner(id) { calls.findPartner.push(id); return PARTNERS[id] || null; },
    async createDispatch(args) {
      calls.createDispatch.push(args);
      return { row: { dispatch_id: 1, dispatch_number: args.dispatch_number, customer_name: args.customer_name, partner_id: args.partner_id } };
    },
    async insertAudit(...a) { calls.audit.push(a); },
    async costSnapshot() {},
    async ledgerOut() {},
    async findById() { return this._stored; },
  };
}
const deps = {
  nextSeq: async () => 'DC-TEST-001',
  numOrNull: (v) => (v === null || v === undefined || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null)),
  autoInvoice: null,
};
const svc = (repo) => makeService(repo, deps);
const body = (over = {}) => ({ customer_name: 'ACME MILLS', dispatch_date: '2026-12-02', items: [{ fg_id: 1, weight_kg: 10 }], ...over });

describe('dispatch customer identity (partner_id)', () => {
  test('1. valid partner → partner_id validated and stored', async () => {
    const repo = makeRepo();
    const r = await svc(repo).create(body({ partner_id: 5 }), 'tester');
    expect(repo.calls.findPartner).toEqual([5]);
    expect(repo.calls.createDispatch[0].partner_id).toBe(5);
    expect(r.row.partner_id).toBe(5);
  });

  test('2. missing partner selection → partner_id NULL, no partner lookup, dispatch still created', async () => {
    const repo = makeRepo();
    const r = await svc(repo).create(body(), 'tester');
    expect(repo.calls.findPartner).toHaveLength(0);          // never looked anything up
    expect(repo.calls.createDispatch[0].partner_id).toBeNull();
    expect(r.row.dispatch_number).toBe('DC-TEST-001');
  });

  test('3. invalid partner id → badRequest, dispatch NOT created', async () => {
    for (const bad of [999, 0, -1, 'abc', {}]) {
      const repo = makeRepo();
      const r = await svc(repo).create(body({ partner_id: bad }), 'tester');
      expect(r.badRequest).toBeTruthy();
      expect(repo.calls.createDispatch).toHaveLength(0);     // nothing written on a bad id
    }
  });

  test('4. customer display-name preserved alongside partner_id', async () => {
    const repo = makeRepo();
    await svc(repo).create(body({ partner_id: 5, customer_name: 'ACME MILLS (Unit 2)' }), 'tester');
    expect(repo.calls.createDispatch[0].customer_name).toBe('ACME MILLS (Unit 2)');
    expect(repo.calls.createDispatch[0].partner_id).toBe(5);
  });

  test('5. historical dispatch with NULL partner_id → loader MANUAL_REVIEW', async () => {
    const fakeDb = { async query(sql) {
      if (/FROM dispatch_challans/i.test(sql)) return { rows: [{ dispatch_id: 7, dispatch_number: 'DC-OLD', customer_name: 'LEGACY CO', partner_id: null }] };
      if (/FROM dispatch_items di/i.test(sql)) return { rows: [{ item_id: 1, roll_id: 'R-1', fabric_item_id: 9, item_name: 'X', weight_kg: 5, rate_per_kg: 1, taxable_value: 5, gst_rate: 5, gst_amount: 0.25 }] };
      if (/FROM warehouses/i.test(sql)) return { rows: [{ warehouse_id: 1, code: 'FG-STORE', name: 'FG' }] };
      return { rows: [] };
    } };
    const res = await createDispatchLoader(fakeDb).loadDispatchForSale('DC-OLD');
    expect(res.status).toBe('MANUAL_REVIEW');
    expect(res.reasons.find((x) => x.code === 'UNRESOLVED_CUSTOMER_IDENTITY')).toBeTruthy();
  });

  test('6. retrieval returns the stored partner identity', async () => {
    const repo = makeRepo();
    repo._stored = { dispatch_id: 1, dispatch_number: 'DC-TEST-001', customer_name: 'ACME MILLS', partner_id: 5 };
    const got = await svc(repo).get(1);
    expect(got.row.partner_id).toBe(5);
    expect(got.row.customer_name).toBe('ACME MILLS');
  });

  test('7. ambiguous customer (name only, no id) → never auto-selected; partner_id stays NULL', async () => {
    const repo = makeRepo();
    await svc(repo).create(body({ customer_name: 'COMMON NAME' }), 'tester');  // a name that could match many partners
    expect(repo.calls.findPartner).toHaveLength(0);          // no name-based resolution attempted
    expect(repo.calls.createDispatch[0].partner_id).toBeNull();
  });

  test('8. no automatic free-text matching: findPartner is only ever called with the explicit numeric id', async () => {
    const repo = makeRepo();
    await svc(repo).create(body({ partner_id: 5, customer_name: 'ACME MILLS' }), 'tester');
    expect(repo.calls.findPartner).toEqual([5]);             // the id, never the name
    expect(repo.calls.findPartner.every((x) => typeof x === 'number')).toBe(true);
  });

  test('customer_name remains required (unchanged behaviour)', async () => {
    const repo = makeRepo();
    const r = await svc(repo).create(body({ customer_name: '', partner_id: 5 }), 'tester');
    expect(r.badRequest).toMatch(/customer_name/);
    expect(repo.calls.createDispatch).toHaveLength(0);
  });
});
