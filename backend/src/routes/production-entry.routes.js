// Manual shift-production entry. Mounted at /api/production-entry.
//
// Legacy endpoints (POST /, GET /recent) are preserved verbatim for backward
// compatibility with the existing Shift Production Entry page. Milestone 107
// adds the manual-production lifecycle under /entries (+ /report): create,
// list, detail, edit, submit, approve/reject/request-correction/correct.
// Operators create & submit; supervisors approve/reject/correct.
const express = require('express');

module.exports = ({ pool, verifyToken, requireRole }) => {
  const router = express.Router();
  const svc = require('../lib/production-entry')(pool);        // legacy weights-only path
  const mp = require('../lib/manual-production')(pool);        // M107 lifecycle
  const fail = (res, o) => res.status(o.code || 400).json({ error: o.error, errors: o.errors });
  const done = (res, o, okCode = 200) => (o && o.error ? fail(res, o) : res.status(o.code || okCode).json(o));

  // ── Legacy (unchanged) ────────────────────────────────────────────────────
  router.post('/', verifyToken, requireRole('OPERATOR'), async (req, res) => {
    try { const o = await svc.create(req.body || {}, req.user?.username); if (o.error) return fail(res, o); res.status(201).json(o); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.get('/recent', verifyToken, requireRole('OPERATOR'), async (req, res) => {
    try { res.json(await svc.recent({})); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });

  // ── M107 reporting (read) ─────────────────────────────────────────────────
  router.get('/report', verifyToken, async (req, res) => {
    try { done(res, await mp.report(req.query || {})); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });

  // ── M107 lifecycle ─────────────────────────────────────────────────────────
  router.get('/entries', verifyToken, async (req, res) => {
    try { done(res, await mp.list(req.query || {})); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.get('/entries/:id', verifyToken, async (req, res) => {
    try { done(res, await mp.get(req.params.id)); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.post('/entries', verifyToken, requireRole('OPERATOR'), async (req, res) => {
    try { done(res, await mp.create(req.body || {}, req.user), 201); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.put('/entries/:id', verifyToken, requireRole('OPERATOR'), async (req, res) => {
    try { done(res, await mp.update(req.params.id, req.body || {}, req.user)); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.post('/entries/:id/submit', verifyToken, requireRole('OPERATOR'), async (req, res) => {
    try { done(res, await mp.submit(req.params.id, req.user)); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.post('/entries/:id/approve', verifyToken, requireRole('SUPERVISOR'), async (req, res) => {
    try { done(res, await mp.approve(req.params.id, req.user)); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.post('/entries/:id/reject', verifyToken, requireRole('SUPERVISOR'), async (req, res) => {
    try { done(res, await mp.reject(req.params.id, (req.body || {}).reason, req.user)); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.post('/entries/:id/request-correction', verifyToken, requireRole('SUPERVISOR'), async (req, res) => {
    try { done(res, await mp.requestCorrection(req.params.id, (req.body || {}).reason, req.user)); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.post('/entries/:id/correct', verifyToken, requireRole('SUPERVISOR'), async (req, res) => {
    try { done(res, await mp.correct(req.params.id, req.body || {}, req.user), 201); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });

  return router;
};
