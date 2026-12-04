// Machine routes — DB-free handler tests via a mock pool, plus structural +
// regression assertions that the preserved collector/RFID/live-data routes still
// mount and guard their inputs. Milestone 105, Phases 2/3/4/7.

const { getHandler, runRouteStack, listRoutes, mockRes, makePool, passthrough, requireRoleStub } = require('./helpers/route-harness');
const { requireRole } = require('../src/middleware/auth');

const machinesFactory = require('../src/routes/machines.routes');
const dcFactory = require('../src/routes/data-collectors.routes');
const downtimeFactory = require('../src/routes/downtime.routes');
const rfidFactory = require('../src/routes/rfid.routes');
const liveDataFactory = require('../src/routes/live-data.routes');

function buildMachines(pool) {
  return machinesFactory({
    pool, verifyToken: passthrough, requireRole: requireRoleStub,
    getShiftSettings: async () => ({}), detectCurrentShift: () => 'D',
  });
}
const call = async (handler, req) => { const res = mockRes(); await handler(req, res); return res; };

describe('POST /api/machines (create)', () => {
  const okMatcher = (sql) => {
    if (/SELECT machine_id, serial_number FROM machines/.test(sql)) return { rows: [{ machine_id: 'SJ01', serial_number: 'S1' }] };
    if (/INSERT INTO machines/.test(sql)) return { rows: [{ machine_id: 'SJ20', machine_name: 'Santoni 20' }] };
    return { rows: [] };
  };

  test('creates a valid machine → 201', async () => {
    const router = buildMachines(makePool(okMatcher));
    const res = await call(getHandler(router, 'POST', '/'),
      { body: { machine_id: 'SJ20', machine_name: 'Santoni 20', gauge: '28' }, user: { username: 't' }, params: {} });
    expect(res.statusCode).toBe(201);
    expect(res.body.machine_id).toBe('SJ20');
  });

  test('duplicate machine_id → 409', async () => {
    const router = buildMachines(makePool((sql) =>
      /FROM machines/.test(sql) ? { rows: [{ machine_id: 'SJ20', serial_number: 'S9' }] } : { rows: [] }));
    const res = await call(getHandler(router, 'POST', '/'),
      { body: { machine_id: 'SJ20', machine_name: 'Dup' }, user: { username: 't' }, params: {} });
    expect(res.statusCode).toBe(409);
    expect(res.body.reasons).toContain('DUPLICATE_MACHINE_ID');
  });

  test('missing machine_name → 400', async () => {
    const router = buildMachines(makePool(okMatcher));
    const res = await call(getHandler(router, 'POST', '/'),
      { body: { machine_id: 'SJ21' }, user: { username: 't' }, params: {} });
    expect(res.statusCode).toBe(400);
    expect(res.body.reasons).toContain('MISSING_MACHINE_NAME');
  });

  test('a unique-violation race surfaces as 409', async () => {
    const router = buildMachines(makePool((sql) => {
      if (/SELECT machine_id, serial_number FROM machines/.test(sql)) return { rows: [] };
      if (/INSERT INTO machines/.test(sql)) { const e = new Error('dup'); e.code = '23505'; throw e; }
      return { rows: [] };
    }));
    const res = await call(getHandler(router, 'POST', '/'),
      { body: { machine_id: 'SJ22', machine_name: 'Race' }, user: { username: 't' }, params: {} });
    expect(res.statusCode).toBe(409);
  });
});

describe('PUT /api/machines/:id (update) + deactivate/activate', () => {
  test('updates whitelisted fields → success', async () => {
    const router = buildMachines(makePool((sql) => /UPDATE machines SET/.test(sql) ? { rows: [{ machine_id: 'SJ03' }] } : { rows: [] }));
    const res = await call(getHandler(router, 'PUT', '/:id'),
      { params: { id: 'SJ03' }, body: { machine_name: 'X', rpm_target: '400' }, user: { username: 't' } });
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
  });
  test('empty update → 400', async () => {
    const router = buildMachines(makePool(() => ({ rows: [] })));
    const res = await call(getHandler(router, 'PUT', '/:id'), { params: { id: 'SJ03' }, body: {}, user: {} });
    expect(res.statusCode).toBe(400);
  });
  test('deactivate sets active=false', async () => {
    const router = buildMachines(makePool((sql) => /active = false/.test(sql) ? { rows: [{ machine_id: 'SJ03', active: false }] } : { rows: [] }));
    const res = await call(getHandler(router, 'POST', '/:id/deactivate'), { params: { id: 'SJ03' }, user: { username: 't' } });
    expect(res.statusCode).toBe(200);
    expect(res.body.machine.active).toBe(false);
  });
  test('deactivate missing machine → 404', async () => {
    const router = buildMachines(makePool(() => ({ rows: [] })));
    const res = await call(getHandler(router, 'POST', '/:id/deactivate'), { params: { id: 'NOPE' }, user: {} });
    expect(res.statusCode).toBe(404);
  });
});

describe('GET /api/machines/dashboard (freshness, never stale-as-live)', () => {
  test('classifies LIVE vs STALE and never shows stale as running', async () => {
    const fresh = new Date().toISOString();
    const stale = new Date(Date.now() - 3600 * 1000).toISOString(); // 1h old → STALE
    const rows = [
      { machine_id: 'SJ03', machine_name: 'M3', machine_type: 'SJ', active: true, dc_status: 'online', rpm: 25, last_data_at: fresh, today_production_kg: 10, today_downtime_minutes: 0 },
      { machine_id: 'SJ04', machine_name: 'M4', machine_type: 'SJ', active: true, dc_status: 'online', rpm: 30, last_data_at: stale, today_production_kg: 0, today_downtime_minutes: 0 },
    ];
    const router = buildMachines(makePool(() => ({ rows })));
    const res = await call(getHandler(router, 'GET', '/dashboard'), { query: {} });
    expect(res.statusCode).toBe(200);
    const m3 = res.body.machines.find((m) => m.machine_id === 'SJ03');
    const m4 = res.body.machines.find((m) => m.machine_id === 'SJ04');
    expect(m3.freshness).toBe('LIVE');
    expect(m3.status).toBe('RUNNING');
    expect(m4.freshness).toBe('STALE');
    expect(m4.status).toBe('OFFLINE'); // stale telemetry is NOT shown as running
    expect(res.body.counts.total).toBe(2);
  });
});

describe('POST /api/machines/:id/fabric (item-linked assignment)', () => {
  const okMatcher = (sql) => {
    if (/^\s*(BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [] };
    if (/SELECT machine_id FROM machines WHERE/.test(sql)) return { rows: [{ machine_id: 'SJ03' }] };
    if (/FROM items WHERE item_id/.test(sql)) return { rows: [{ item_id: 42, item_code: 'FG-001', item_name: 'SJ 160', is_active: true, status: 'ACTIVE' }] };
    if (/FROM machine_fabric_assignments WHERE machine_id=\$1 AND status='RUNNING'/.test(sql)) return { rows: [] };
    if (/INSERT INTO machine_fabric_assignments/.test(sql)) return { rows: [{ assignment_id: 1, machine_id: 'SJ03', item_id: 42, status: 'RUNNING' }] };
    return { rows: [] };
  };

  test('assigns an existing item → 201', async () => {
    const router = buildMachines(makePool(okMatcher));
    const res = await call(getHandler(router, 'POST', '/:id/fabric'),
      { params: { id: 'SJ03' }, body: { item_id: 42 }, user: { username: 't' } });
    expect(res.statusCode).toBe(201);
    expect(res.body.item_id).toBe(42);
  });

  test('missing item_id → 400', async () => {
    const router = buildMachines(makePool(okMatcher));
    const res = await call(getHandler(router, 'POST', '/:id/fabric'), { params: { id: 'SJ03' }, body: {}, user: {} });
    expect(res.statusCode).toBe(400);
  });

  test('unknown item_id → 400 UNKNOWN_ITEM', async () => {
    const router = buildMachines(makePool((sql) => {
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [] };
      if (/SELECT machine_id FROM machines WHERE/.test(sql)) return { rows: [{ machine_id: 'SJ03' }] };
      if (/FROM items WHERE item_id/.test(sql)) return { rows: [] };
      return { rows: [] };
    }));
    const res = await call(getHandler(router, 'POST', '/:id/fabric'),
      { params: { id: 'SJ03' }, body: { item_id: 999 }, user: { username: 't' } });
    expect(res.statusCode).toBe(400);
    expect(res.body.reasons).toContain('UNKNOWN_ITEM');
  });
});

describe('structural — new machine routes are mounted', () => {
  test('machines router exposes create/dashboard/fabric/deactivate', () => {
    const routes = listRoutes(buildMachines(makePool(() => ({ rows: [] }))));
    expect(routes).toEqual(expect.arrayContaining([
      'POST /', 'PUT /:id', 'GET /:machineId/details', 'POST /:id/deactivate',
      'GET /dashboard', 'POST /:id/fabric', 'POST /:id/fabric/stop', 'POST /:id/fabric/complete',
      'GET /:id/fabric/current', 'GET /:id/fabric/history',
    ]));
  });
});

// ── Regression: preserved collector / RFID / live-data routes still work ──────
describe('regression — ESP32/live-data, data-collectors, RFID preserved', () => {
  const stub = { getShiftSettings: async () => ({}), detectCurrentShift: () => 'D', updateOEE: async () => {}, computeLiveStatus: () => 'RUNNING', io: { emit: () => {} } };

  test('data-collectors still exposes register/list/update/delete and validates input', async () => {
    const router = dcFactory({ pool: makePool(() => ({ rows: [] })), verifyToken: passthrough, requireRole: requireRoleStub });
    expect(listRoutes(router)).toEqual(expect.arrayContaining(['POST /', 'GET /', 'PUT /:dcId', 'DELETE /:dcId']));
    const res = await call(getHandler(router, 'POST', '/'), { body: {}, user: {} });
    expect(res.statusCode).toBe(400); // dc_id + machine_id required
  });

  test('live-data ingest + snapshot still mounted; ingest validates machine_id', async () => {
    const router = liveDataFactory({ pool: makePool(() => ({ rows: [] })), dcApiKeyGuard: passthrough, verifyToken: passthrough, ...stub });
    expect(listRoutes(router)).toEqual(expect.arrayContaining(['GET /', 'POST /']));
    const res = await call(getHandler(router, 'POST', '/'), { body: {}, user: {} });
    expect(res.statusCode).toBe(400); // machine_id required
  });

  test('RFID lookup/events/scan still mounted; scan validates tag', async () => {
    const router = rfidFactory({ pool: makePool(() => ({ rows: [] })), verifyToken: passthrough, requireRole: requireRoleStub, io: { emit: () => {} } });
    expect(listRoutes(router)).toEqual(expect.arrayContaining(['GET /rfid/:tag', 'GET /rfid-events', 'POST /rfid-scan']));
    const res = await call(getHandler(router, 'POST', '/rfid-scan'), { body: {}, user: {} });
    expect(res.statusCode).toBe(400); // rfid_tag required
  });
});

// ── Downtime overlap/duplicate prevention wired into POST (audit D-Med-1) ─────
describe('POST /api/downtime overlap/duplicate prevention', () => {
  const buildDowntime = (pool) => downtimeFactory({
    pool, verifyToken: passthrough, requireRole: requireRoleStub, io: { emit: () => {} },
    getShiftSettings: async () => ({}), detectCurrentShift: () => 'D',
  });
  const base = (sql) => {
    if (/INSERT INTO machine_downtime/.test(sql)) return { rows: [{ id: 1, machine_id: 'SJ03', status: 'OPEN', source: 'MANUAL' }] };
    return { rows: [] };
  };

  test('creates when no open downtime exists → 200', async () => {
    const router = buildDowntime(makePool(base));
    const res = await call(getHandler(router, 'POST', '/'), { body: { machine_id: 'SJ03', reason: 'Belt' }, user: { username: 't' } });
    expect(res.statusCode).toBe(200);
  });

  test('rejects an overlapping open downtime on the same machine → 409', async () => {
    const router = buildDowntime(makePool((sql) => {
      if (/FROM machine_downtime WHERE machine_id=\$1 AND status='OPEN'/.test(sql)) return { rows: [{ id: 5, machine_id: 'SJ03', source: 'MANUAL', start_time: new Date(Date.now() - 60000).toISOString(), end_time: null }] };
      return base(sql);
    }));
    const res = await call(getHandler(router, 'POST', '/'), { body: { machine_id: 'SJ03', reason: 'Belt again' }, user: { username: 't' } });
    expect(res.statusCode).toBe(409);
    expect(res.body.existing_id).toBe(5);
  });

  test('force:true records anyway despite an open downtime → 200', async () => {
    const router = buildDowntime(makePool((sql) => {
      if (/FROM machine_downtime WHERE machine_id=\$1 AND status='OPEN'/.test(sql)) return { rows: [{ id: 5, machine_id: 'SJ03', source: 'MANUAL', start_time: new Date().toISOString(), end_time: null }] };
      return base(sql);
    }));
    const res = await call(getHandler(router, 'POST', '/'), { body: { machine_id: 'SJ03', reason: 'Second real stop', force: true }, user: { username: 't' } });
    expect(res.statusCode).toBe(200);
  });

  test('unknown category → 400', async () => {
    const router = buildDowntime(makePool(base));
    const res = await call(getHandler(router, 'POST', '/'), { body: { machine_id: 'SJ03', category: 'NONSENSE' }, user: { username: 't' } });
    expect(res.statusCode).toBe(400);
  });
});

// ── Permission enforcement with the REAL requireRole (audit D-Med-2) ──────────
// Builds the router with the production requireRole and runs the full per-route
// middleware chain, so the role gate itself is exercised (not stubbed).
describe('permission enforcement (real requireRole middleware)', () => {
  const buildReal = (pool) => machinesFactory({
    pool, verifyToken: passthrough, requireRole,
    getShiftSettings: async () => ({}), detectCurrentShift: () => 'D',
  });

  test('POST /api/machines is blocked for OPERATOR (needs SUPERVISOR) → 403', async () => {
    const router = buildReal(makePool(() => ({ rows: [] })));
    const res = await runRouteStack(router, 'POST', '/', { params: {}, body: { machine_id: 'SJ30', machine_name: 'X' }, user: { role: 'OPERATOR', username: 'op' } });
    expect(res.statusCode).toBe(403);
  });

  test('POST /api/machines reaches the handler for SUPERVISOR → 201', async () => {
    const router = buildReal(makePool((sql) =>
      /INSERT INTO machines/.test(sql) ? { rows: [{ machine_id: 'SJ30' }] } : { rows: [] }));
    const res = await runRouteStack(router, 'POST', '/', { params: {}, body: { machine_id: 'SJ30', machine_name: 'X' }, user: { role: 'SUPERVISOR', username: 'sup' } });
    expect(res.statusCode).toBe(201);
  });

  test('deactivate is blocked for OPERATOR → 403', async () => {
    const router = buildReal(makePool(() => ({ rows: [] })));
    const res = await runRouteStack(router, 'POST', '/:id/deactivate', { params: { id: 'SJ03' }, user: { role: 'OPERATOR', username: 'op' } });
    expect(res.statusCode).toBe(403);
  });

  test('fabric assign is allowed for OPERATOR (min role) → not 403', async () => {
    const router = buildReal(makePool((sql) => {
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [] };
      if (/SELECT machine_id FROM machines WHERE/.test(sql)) return { rows: [{ machine_id: 'SJ03' }] };
      if (/FROM items WHERE item_id/.test(sql)) return { rows: [{ item_id: 1, item_code: 'F', item_name: 'F', is_active: true, status: 'ACTIVE' }] };
      if (/FROM machine_fabric_assignments WHERE machine_id=\$1 AND status='RUNNING'/.test(sql)) return { rows: [] };
      if (/INSERT INTO machine_fabric_assignments/.test(sql)) return { rows: [{ assignment_id: 1, item_id: 1 }] };
      return { rows: [] };
    }));
    const res = await runRouteStack(router, 'POST', '/:id/fabric', { params: { id: 'SJ03' }, body: { item_id: 1 }, user: { role: 'OPERATOR', username: 'op' } });
    expect(res.statusCode).not.toBe(403);
    expect(res.statusCode).toBe(201);
  });
});
