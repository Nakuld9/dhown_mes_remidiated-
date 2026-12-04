// M110 — Role-based access control & authentication, tested end-to-end through
// the REAL security middleware (apiAuthGate → verifyToken → auditorWriteBlock →
// requireRole) and REAL routers, with REAL signed JWTs driven over a real HTTP
// server. DB-free: the gate rejects before any handler touches the pool, and the
// few handlers that run use a mock pool. No production DB, no network.
//
// This is the "test actual routes with realistic authenticated/unauthenticated
// requests" verification the milestone requires — it does not trust the
// middleware by reading it, it exercises it.

// JWT_SECRET must be set before requiring the auth middleware (it fails closed).
process.env.JWT_SECRET = process.env.JWT_SECRET || 'm110-test-secret-not-a-real-key';

const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');

const { apiAuthGate, verifyToken, requireRole } = require('../src/middleware/auth');
const revocation = require('../src/lib/token-revocation');
const { makePool } = require('./helpers/route-harness');

// A mock pool good enough for the handlers that DO run (role passes the gate).
const mockPool = makePool((sql) => {
  if (/COUNT\(\*\)/i.test(sql)) return { rows: [{ count: '0' }] };
  if (/FROM users/i.test(sql)) return { rows: [{ id: 9, username: 'x', role: 'OPERATOR', full_name: 'X', active: true }] };
  return { rows: [] };
});

function buildApp() {
  const app = express();
  app.use(express.json());
  // Public probe (in PUBLIC_ROUTES) — must answer without a token.
  app.get('/api/health/live', (req, res) => res.json({ ok: true }));
  // The ONE global gate, exactly as server.js mounts it.
  app.use('/api', apiAuthGate);
  // Real routers.
  app.use('/api/users', require('../src/routes/users.routes')({ pool: mockPool, verifyToken, requireRole }));
  app.use('/api/production-entry', require('../src/routes/production-entry.routes')({ pool: mockPool, verifyToken, requireRole }));
  app.use('/api/greige', require('../src/routes/greige.routes')({ pool: mockPool, verifyToken }));
  app.use('/api/audit-logs', require('../src/routes/audit-logs.routes')({ pool: mockPool, verifyToken, requireRole }));
  app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));
  return app;
}

const sign = (payload, opts = {}) => jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '8h', jwtid: crypto.randomUUID(), ...opts });
const tok = (role, extra = {}) => sign({ id: extra.id ?? 100, username: role.toLowerCase(), role, ...extra });

let server; let base;
beforeAll((done) => {
  // Keep the revocation cache empty/known (no DB).
  revocation._caches.revokedJti.clear();
  revocation._caches.userCutoff.clear();
  server = buildApp().listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; done(); });
});
afterAll((done) => { server.close(done); });

const call = async (method, path, { token, body } = {}) => {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch { /* no body */ }
  return { status: res.status, json };
};

describe('M110 authentication gate', () => {
  test('unauthenticated request to a protected route → 401', async () => {
    expect((await call('GET', '/api/users')).status).toBe(401);
  });
  test('malformed/invalid token → 401', async () => {
    expect((await call('GET', '/api/users', { token: 'garbage.not.a.jwt' })).status).toBe(401);
  });
  test('token signed with the wrong secret → 401', async () => {
    const forged = jwt.sign({ id: 1, role: 'ADMIN' }, 'the-wrong-secret', { expiresIn: '1h', jwtid: 'x' });
    expect((await call('GET', '/api/users', { token: forged })).status).toBe(401);
  });
  test('public probe answers without a token → 200', async () => {
    expect((await call('GET', '/api/health/live')).status).toBe(200);
  });
});

describe('M110 role enforcement (server-side)', () => {
  test('OPERATOR cannot list users (ADMIN/SUPERVISOR gate) → 403', async () => {
    expect((await call('GET', '/api/users', { token: tok('OPERATOR') })).status).toBe(403);
  });
  test('OPERATOR cannot create a user (ADMIN) → 403', async () => {
    expect((await call('POST', '/api/users', { token: tok('OPERATOR'), body: { username: 'a' } })).status).toBe(403);
  });
  test('OPERATOR cannot approve a production entry (SUPERVISOR) → 403', async () => {
    expect((await call('POST', '/api/production-entry/entries/5/approve', { token: tok('OPERATOR') })).status).toBe(403);
  });
  test('SUPERVISOR cannot create a user (ADMIN-only) → 403', async () => {
    expect((await call('POST', '/api/users', { token: tok('SUPERVISOR'), body: { username: 'a' } })).status).toBe(403);
  });
  test('SUPERVISOR CAN reach the approval route (passes the gate, not 401/403)', async () => {
    const r = await call('POST', '/api/production-entry/entries/5/approve', { token: tok('SUPERVISOR') });
    expect([401, 403]).not.toContain(r.status);
  });
  test('ADMIN CAN list users (passes the gate)', async () => {
    const r = await call('GET', '/api/users', { token: tok('ADMIN') });
    expect(r.status).toBe(200);
  });
  test('any authenticated role can read greige (auth-only route)', async () => {
    const r = await call('GET', '/api/greige', { token: tok('OPERATOR') });
    expect([401, 403]).not.toContain(r.status);
  });
});

describe('M110 AUDITOR is strictly read-only', () => {
  test('AUDITOR can read (safe method clears the gate)', async () => {
    const r = await call('GET', '/api/users', { token: tok('AUDITOR') });
    expect(r.status).toBe(200); // blanket read pass, even on a SUPERVISOR-gated read
  });
  test('AUDITOR cannot write anything → 403', async () => {
    expect((await call('POST', '/api/users', { token: tok('AUDITOR'), body: { username: 'a' } })).status).toBe(403);
    expect((await call('POST', '/api/production-entry/entries/5/approve', { token: tok('AUDITOR') })).status).toBe(403);
  });
});

describe('M110 audit log is ADMIN-read-only + append-only (fix)', () => {
  test('OPERATOR cannot read the audit log → 403', async () => {
    expect((await call('GET', '/api/audit-logs', { token: tok('OPERATOR') })).status).toBe(403);
  });
  test('SUPERVISOR cannot read the audit log → 403', async () => {
    expect((await call('GET', '/api/audit-logs', { token: tok('SUPERVISOR') })).status).toBe(403);
  });
  test('ADMIN can read the audit log → 200', async () => {
    expect((await call('GET', '/api/audit-logs', { token: tok('ADMIN') })).status).toBe(200);
  });
  test('AUDITOR (read-only) can read the audit log → 200', async () => {
    expect((await call('GET', '/api/audit-logs', { token: tok('AUDITOR') })).status).toBe(200);
  });
});

describe('M110 display-scoped token is confined', () => {
  test('display token is refused on a non-dashboard route → 403', async () => {
    const r = await call('GET', '/api/users', { token: sign({ id: 0, role: 'VIEWER', scope: 'display' }) });
    expect(r.status).toBe(403);
  });
});

describe('M110 revocation & deactivation', () => {
  test('a revoked (logged-out) token is rejected → 401', async () => {
    const jti = crypto.randomUUID();
    const t = jwt.sign({ id: 100, role: 'ADMIN' }, process.env.JWT_SECRET, { expiresIn: '8h', jwtid: jti });
    revocation._caches.revokedJti.set(jti, Date.now() + 3600e3);
    expect((await call('GET', '/api/users', { token: t })).status).toBe(401);
    revocation._caches.revokedJti.delete(jti);
  });
  test('a deactivated user cutoff kills tokens issued before it → 401', async () => {
    const t = jwt.sign({ id: 777, role: 'ADMIN' }, process.env.JWT_SECRET, { expiresIn: '8h', jwtid: crypto.randomUUID() });
    // Simulate revokeAllForUser: set a cutoff AFTER this token's iat.
    revocation._caches.userCutoff.set(777, Date.now() + 1000);
    expect((await call('GET', '/api/users', { token: t })).status).toBe(401);
    revocation._caches.userCutoff.delete(777);
  });
});
