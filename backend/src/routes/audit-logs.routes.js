// Audit-logs routes — paginated audit log (layered architecture).
// Mounted at /api/audit-logs.
//
// M110 (security audit): the audit trail records the actor, action, module and
// before/after values of sensitive operations across every module. It must not
// be readable by an ordinary OPERATOR. The only consumer is the ADMIN-only User
// Management page, so this is gated to ADMIN. requireRole grants AUDITOR a read
// pass automatically (safe methods), so the read-only auditor still sees it.
// The log remains append-only: there is no write/update/delete route here or
// anywhere else in the API.
const express = require('express');
const makeRepository = require('../repositories/audit-logs.repository');
const makeService = require('../services/audit-logs.service');
const makeController = require('../controllers/audit-logs.controller');

module.exports = ({ pool, verifyToken, requireRole }) => {
  const router = express.Router();
  const controller = makeController(makeService(makeRepository(pool)));
  // Fall back to a no-op gate only if requireRole was not injected (keeps the
  // router importable in isolation), but the mounted app always injects it.
  const admin = requireRole ? requireRole('ADMIN') : (req, res, next) => next();
  router.get('/', verifyToken, admin, controller.list);
  return router;
};
