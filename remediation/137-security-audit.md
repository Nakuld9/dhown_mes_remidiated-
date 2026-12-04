# 137 — Security Audit (Milestone 110)

**Date:** 2026-12-03 · **Branch:** claude/mes-busy-remediation · **HEAD:** 4b95b37 (uncommitted)
**Scope:** authentication, authorization, secret handling, error disclosure, input safety.
**Method:** code audit **plus** real end-to-end tests — the middleware and routers were
exercised with real signed JWTs over a real HTTP server, not trusted by reading.

## 1. Overall assessment

DHOWN MES has a **mature, previously-hardened** security layer. The M-series
remediation already established, and this audit **verified by test**:

- **Fail-closed JWT** (`src/middleware/auth.js`): refuses to boot without a strong
  `JWT_SECRET`, and rejects the former public built-in secret outright.
- **Default-deny gate**: `app.use('/api', apiAuthGate)` (server.js:108) authenticates
  every `/api` route by default; public endpoints are a small, explicit, reviewed
  allow-list (login, health probes, DC ingest, WhatsApp webhook, web-chat widget).
- **Server-side RBAC**: a role ladder (`ROLE_HIERARCHY`) + `requireRole(min,{also})`;
  SALES/ACCOUNTS/QC are peers of OPERATOR that opt into specific routes, never
  inheriting production authority.
- **AUDITOR** is read-everything/write-nothing, enforced centrally (`auditorWriteBlock`).
- **Token revocation** (`lib/token-revocation.js`) wired to logout (per-jti), and to
  **deactivation, deletion and password change** (per-user cutoff) — verified.
- **DC ingest** authenticates with a constant-time API-key compare, fails closed.
- **Rate limiters** on login, supervisor-PIN and AI endpoints.
- **Parameterized SQL** throughout; **no** user input reaches SQL text.

No Critical or High defect was found. Two Medium issues were found and **fixed**;
the rest are Low observations or accepted design, documented in §142.

## 2. Findings

### M110-1 (Medium, FIXED) — audit trail readable by any authenticated user
`GET /api/audit-logs` was gated by `verifyToken` only, so any OPERATOR could read
the cross-module audit trail (actor, action, module, before/after values). The only
consumer is the ADMIN-only User Management page.
**Fix:** gated to `requireRole('ADMIN')` (AUDITOR keeps read access automatically via
the safe-method pass). The log remains **append-only** — there is no update/delete
route for `audit_logs` anywhere in the API. Files: `src/routes/audit-logs.routes.js`,
`server.js`. Verified: `test/rbac-auth.integration.test.js` (OPERATOR/SUPERVISOR→403,
ADMIN/AUDITOR→200).

### M110-2 (Medium, FIXED) — migration 0004 not self-contained
`0004-greige-stock-unification` referenced `rolls.quarantine_status`, a column added
by an `ensure*()` step that the real boot runs *before* migrations — so it worked in
the real order but **failed on a bare baseline fresh install**.
**Fix:** 0004 now detects the column and omits the quarantine predicate when absent;
behaviour is unchanged where the column exists (every real install). Verified by the
fresh-install test (§140 / 139). 0004 has never been committed or deployed, so this
hardening disturbs no production history.

## 3. Authentication & authorization — verified (not assumed)

`test/rbac-auth.integration.test.js` (20 tests, real JWTs over HTTP through the real
`apiAuthGate → verifyToken → auditorWriteBlock → requireRole` chain and real routers):

| Check | Result |
|-------|--------|
| Unauthenticated → protected route | **401** |
| Malformed token / wrong-secret forged token | **401** |
| Public probe (`/api/health/live`) without token | **200** |
| OPERATOR → list/create users (ADMIN) | **403** |
| OPERATOR → approve production entry (SUPERVISOR) | **403** |
| SUPERVISOR → create user (ADMIN-only) | **403** |
| SUPERVISOR → approval route | **passes gate** |
| ADMIN → list users | **200** |
| AUDITOR → any read | **200** |
| AUDITOR → any write | **403** |
| display-scoped token → non-dashboard route | **403** |
| revoked (logged-out) token | **401** |
| deactivated-user cutoff kills prior tokens | **401** |
| audit log: OPERATOR/SUPERVISOR vs ADMIN/AUDITOR | **403 / 200** |

Static confirmation across all 85 routers: of 350 write handlers, **every** one is
either role-gated (`requireRole`, directly or via a named middleware const) or on the
reviewed public allow-list (auth, web-chat, WhatsApp HMAC). **No ungated write route.**
Critical routes confirmed: manual-production approve/reject/correct → SUPERVISOR;
dispatch create → SUPERVISOR, delete → ADMIN; subcontract → SUPERVISOR/ADMIN; users →
ADMIN. **No route trusts `req.body` for identity or role** (no spoofing surface).

## 4. Secrets & error disclosure

- No credentials/stack traces returned to clients. The global error handler
  (server.js:928) records the stack internally and returns a generic 500.
- The only secret written to a log is the **one-time** default-admin bootstrap
  password printed once to the server console at seed (`schema.js:28`) — by design;
  rotate after first login.
- No secrets in the frontend bundle; the token lives in `localStorage` (documented
  design), and there is **no** `dangerouslySetInnerHTML` anywhere (no XSS sink).

See `138` (role matrix), `139` (DB integrity), `140` (concurrency), `141` (validation),
`142` (final report with the full Low/observation list and remaining risks).
