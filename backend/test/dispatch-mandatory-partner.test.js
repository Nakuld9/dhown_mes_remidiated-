// Phase 3 — mandatory partner_id for commercial sale dispatches (gated).
// DB-free: fake repo injected into the dispatch.service factory.
const makeService = require('../src/services/dispatch.service');

const PARTNERS = { 5: { partner_id: 5, company_name: 'ACME MILLS LTD' } };
function makeRepo() {
  const calls = { createDispatch: [] };
  return {
    calls,
    async findPartner(id) { return PARTNERS[id] || null; },
    async createDispatch(args) { calls.createDispatch.push(args); return { row: { dispatch_id: 1, dispatch_number: 'DC-T', ...args } }; },
    async insertAudit() {}, async costSnapshot() {}, async ledgerOut() {}, async findById() { return null; },
  };
}
const deps = (over = {}) => ({ nextSeq: async () => 'DC-T', numOrNull: (v) => (v === '' || v == null ? null : (Number.isFinite(Number(v)) ? Number(v) : null)), autoInvoice: null, ...over });
const body = (over = {}) => ({ customer_name: 'ACME', dispatch_date: '2026-12-02', items: [{ fg_id: 1, weight_kg: 10, rate_per_kg: 100, gst_rate: 5 }], ...over });

describe('mandatory partner_id (commercial sale dispatch)', () => {
  // ---- rule ENABLED ----
  const on = (repo) => makeService(repo, deps({ requireCommercialPartner: true }));

  test('commercial (priced, non-jobwork) WITHOUT partner_id → badRequest, nothing written', async () => {
    const repo = makeRepo();
    const r = await on(repo).create(body(), 'u');
    expect(r.badRequest).toMatch(/partner_id is required/);
    expect(repo.calls.createDispatch).toHaveLength(0);
  });

  test('commercial WITH valid active partner_id → created', async () => {
    const repo = makeRepo();
    const r = await on(repo).create(body({ partner_id: 5 }), 'u');
    expect(r.row).toBeTruthy();
    expect(repo.calls.createDispatch[0].partner_id).toBe(5);
  });

  test('JOBWORK (priced) WITHOUT partner_id → allowed (not a commercial sale)', async () => {
    const repo = makeRepo();
    const r = await on(repo).create(body({ dispatch_type: 'JOBWORK', items: [{ description: 'x', weight_kg: 5, rate_per_kg: 120, gst_rate: 5 }] }), 'u');
    expect(r.badRequest).toBeFalsy();
    expect(repo.calls.createDispatch).toHaveLength(1);
  });

  test('non-priced (no rate) dispatch WITHOUT partner_id → allowed (not commercial)', async () => {
    const repo = makeRepo();
    const r = await on(repo).create(body({ items: [{ fg_id: 1, weight_kg: 10 }] }), 'u');
    expect(r.badRequest).toBeFalsy();
    expect(repo.calls.createDispatch).toHaveLength(1);
  });

  // ---- rule DISABLED (default) — unchanged behaviour ----
  test('default (rule OFF): commercial WITHOUT partner_id → still created (no regression)', async () => {
    const repo = makeRepo();
    const r = await makeService(repo, deps()).create(body(), 'u');
    expect(r.badRequest).toBeFalsy();
    expect(repo.calls.createDispatch[0].partner_id).toBeNull();
  });
});
