// Manual production — route wiring, role gating and validation passthrough.
// DB-free: a matcher-driven mock pool stands in for Postgres. Milestone 107,
// Phase 11. (Full behavioural assertions — single-post, idempotency, reversal,
// duplicate guard, reporting — live in manual-production.integration.test.js
// against an isolated scratch DB.)

const { getHandler, runRouteStack, mockRes, makePool, passthrough } = require('./helpers/route-harness');
const { requireRole } = require('../src/middleware/auth');
const factory = require('../src/routes/production-entry.routes');

const build = (pool) => factory({ pool, verifyToken: passthrough, requireRole });
const call = async (handler, req) => { const res = mockRes(); await handler(req, res); return res; };
const run = (router, method, path, req) => runRouteStack(router, method, path, req);

// Happy-path create matcher: machine active, no fabric assignment, no duplicate,
// insert returns a DRAFT row, follow-up updates/audits succeed.
const createMatcher = (sql) => {
  if (/FROM machines WHERE machine_id/.test(sql)) return { rows: [{ machine_id: 'SJ01', active: true, fabric: 'F', fabric_code: 'G20' }] };
  if (/FROM machine_fabric_assignments/.test(sql)) return { rows: [] };
  if (/INSERT INTO manual_production_entries/.test(sql)) return { rows: [{ id: 1, status: 'DRAFT', record_date: '2026-01-01' }] };
  return { rows: [] };
};

describe('role gating (real requireRole)', () => {
  test('OPERATOR is allowed through to create (not 403)', async () => {
    const router = build(makePool(createMatcher));
    const res = await run(router, 'POST', '/entries', { user: { username: 'op', role: 'OPERATOR' }, body: { machine_id: '' }, params: {}, query: {} });
    expect(res.statusCode).not.toBe(403); // reaches handler → validation 400, not a gate block
    expect(res.statusCode).toBe(400);
  });
  test('OPERATOR cannot approve (403)', async () => {
    const router = build(makePool(() => ({ rows: [] })));
    const res = await run(router, 'POST', '/entries/:id/approve', { user: { username: 'op', role: 'OPERATOR' }, params: { id: '1' }, body: {}, query: {} });
    expect(res.statusCode).toBe(403);
  });
  test('VIEWER cannot approve (403)', async () => {
    const router = build(makePool(() => ({ rows: [] })));
    const res = await run(router, 'POST', '/entries/:id/approve', { user: { username: 'v', role: 'VIEWER' }, params: { id: '1' }, body: {}, query: {} });
    expect(res.statusCode).toBe(403);
  });
  test('SUPERVISOR is allowed through to approve (not 403)', async () => {
    // matcher: entry not found → handler returns 404, proving the gate passed.
    const router = build(makePool(() => ({ rows: [] })));
    const res = await run(router, 'POST', '/entries/:id/approve', { user: { username: 's', role: 'SUPERVISOR' }, params: { id: '999' }, body: {}, query: {} });
    expect(res.statusCode).not.toBe(403);
    expect(res.statusCode).toBe(404);
  });
});

describe('validation passthrough (no DB touched before validateShape)', () => {
  test('invalid body → 400 with error list', async () => {
    const router = build(makePool(() => { throw new Error('pool should not be queried for an invalid body'); }));
    const res = await call(getHandler(router, 'POST', '/entries'), { user: { username: 'op', role: 'OPERATOR' }, body: { shift: 'A', total_weight_kg: -1 }, params: {}, query: {} });
    expect(res.statusCode).toBe(400);
    expect(Array.isArray(res.body.errors)).toBe(true);
  });
  test('valid body → 201 and an entry id', async () => {
    const router = build(makePool(createMatcher));
    const res = await call(getHandler(router, 'POST', '/entries'),
      { user: { username: 'op', role: 'OPERATOR' }, body: { machine_id: 'SJ01', shift: 'D', record_date: '2026-01-01', total_weight_kg: 10 }, params: {}, query: {} });
    expect(res.statusCode).toBe(201);
    expect(res.body.entry.id).toBe(1);
  });
});

describe('reject requires a reason', () => {
  test('SUBMITTED entry + no reason → 400', async () => {
    const matcher = (sql) => (/FROM manual_production_entries WHERE id=\$1 FOR UPDATE/.test(sql)
      ? { rows: [{ id: 1, status: 'SUBMITTED' }] } : { rows: [] });
    const router = build(makePool(matcher));
    const res = await call(getHandler(router, 'POST', '/entries/:id/reject'),
      { user: { username: 's', role: 'SUPERVISOR' }, params: { id: '1' }, body: {}, query: {} });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/reason is required/i);
  });
});

describe('read endpoints', () => {
  test('GET /entries returns the list', async () => {
    const router = build(makePool((sql) => (/FROM manual_production_entries e/.test(sql)
      ? { rows: [{ id: 1, entry_no: 'MPE-1', status: 'APPROVED', total_weight_kg: 10 }] } : { rows: [] })));
    const res = await call(getHandler(router, 'GET', '/entries'), { user: { role: 'OPERATOR' }, params: {}, query: {} });
    expect(res.statusCode).toBe(200);
    expect(res.body.entries[0].entry_no).toBe('MPE-1');
  });
});
