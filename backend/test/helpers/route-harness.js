// Tiny DB-free harness for exercising express route factories without supertest.
// It extracts a route's final handler and invokes it with mock req/res, and
// provides a programmable mock pool (and pool.connect client) whose query() is
// driven by a matcher function the test supplies. No database, no network.

'use strict';

// Pass-through auth stubs so a router builds; the handler-under-test is called
// directly, so role gating (tested elsewhere) is intentionally bypassed here.
const passthrough = (req, res, next) => next();
const requireRoleStub = () => passthrough;

// Find the LAST handler registered for method+path on a router.
function getHandler(router, method, path) {
  for (const layer of router.stack) {
    if (!layer.route) continue;
    if (layer.route.path === path && layer.route.methods[method.toLowerCase()]) {
      const stack = layer.route.stack;
      return stack[stack.length - 1].handle;
    }
  }
  throw new Error(`no handler for ${method} ${path}`);
}

// Run a route's FULL per-route middleware chain (e.g. requireRole + handler) in
// order, chaining next(). Stops as soon as a layer responds (res.headersSent).
// Lets a test exercise the REAL requireRole gate rather than a stub.
async function runRouteStack(router, method, path, req) {
  const res = mockRes();
  let layer = null;
  for (const l of router.stack) {
    if (l.route && l.route.path === path && l.route.methods[method.toLowerCase()]) { layer = l; break; }
  }
  if (!layer) throw new Error(`no route ${method} ${path}`);
  const handlers = layer.route.stack.map((s) => s.handle);
  for (const h of handlers) {
    if (res.headersSent) break;
    let advanced = false;
    const next = (err) => { if (err) throw err; advanced = true; };
    // eslint-disable-next-line no-await-in-loop
    await h(req, res, next);
    if (!advanced) break; // a middleware that responded (or did not call next) ends the chain
  }
  return res;
}

// List registered "METHOD /path" for structural assertions.
function listRoutes(router) {
  const out = [];
  for (const layer of router.stack) {
    if (!layer.route) continue;
    for (const m of Object.keys(layer.route.methods)) out.push(`${m.toUpperCase()} ${layer.route.path}`);
  }
  return out;
}

function mockRes() {
  const res = { statusCode: 200, body: undefined, headersSent: false };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; res.headersSent = true; return res; };
  res.send = (b) => { res.body = b; res.headersSent = true; return res; };
  return res;
}

// mock pool whose query(sql, params) is resolved by `matcher(sql, params)`.
// matcher returns { rows: [...] } (or an array, coerced to { rows }). A matcher
// may throw to simulate a DB error (e.g. a unique-violation with .code).
function makePool(matcher) {
  const norm = (r) => (Array.isArray(r) ? { rows: r } : (r && r.rows ? r : { rows: r ? [r] : [] }));
  const query = async (sql, params) => norm(await matcher(sql, params));
  const client = { query, release: () => {} };
  return { query, connect: async () => client, _client: client };
}

module.exports = { passthrough, requireRoleStub, getHandler, runRouteStack, listRoutes, mockRes, makePool };
