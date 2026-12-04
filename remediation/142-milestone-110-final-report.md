# 142 — Milestone 110 Final Report: Security, DB Integrity & RBAC Audit

**Date:** 2026-12-03 · **Branch:** claude/mes-busy-remediation · **HEAD:** 4b95b37
(unchanged — nothing committed) · isolated scratch PostgreSQL only.

## 1. Overall security assessment

DHOWN MES is **secure and dependable at the application layer** and ready to proceed
toward BUSY 21 integration from a security standpoint. The system was already hardened
by earlier remediation; this milestone's job was to **verify those protections with real
tests** and fix any residual defect. Verification found a mature posture — fail-closed
JWT, a structural default-deny auth gate, comprehensive server-side RBAC, token
revocation tied to deactivation, parameterized SQL, and broad DB constraints — and
**two Medium issues**, both now fixed. No Critical or High defect was found.

## 2. Findings by severity

| ID | Sev | Status | Summary |
|----|-----|--------|---------|
| — | **Critical** | — | **None found.** |
| — | **High** | — | **None found.** |
| M110-1 | Medium | **FIXED** | `GET /api/audit-logs` was readable by any authenticated OPERATOR; gated to ADMIN (AUDITOR retains read). Log is append-only (no mutation route exists). |
| M110-2 | Medium | **FIXED** | Migration 0004 assumed `rolls.quarantine_status`; failed on a bare baseline fresh install. Hardened to be column-defensive; unchanged where the column exists. |
| O-1 | Low/Med | Documented | No DB-level CHECK on `rolls.status`/`warehouse_status` (app-enforced). Not added blindly — needs an enumerated value list first (stop-condition). |
| O-2 | Low | Documented | `dispatch_items.roll_id`/`lot_id` have no FK; enforced in the `FOR UPDATE` dispatch transaction. |
| O-3 | Low | Documented | ~436 handlers return `err.message` on unexpected errors (DB-detail disclosure to an authenticated caller). Recommend a shared DB-error→4xx wrapper later. |
| O-4 | Low | Accepted | JWT in `localStorage` (documented design). No XSS sink (0 `dangerouslySetInnerHTML`). |
| O-5 | Info | By design | One-time default-admin password printed to server console at seed; rotate after first login. |
| M110-3 | — | **Improvement** | Added `idx_rolls_status_warehouse` (migration 0005) for the greige-availability hot path. |

## 3. Files changed and why

| File | Change |
|------|--------|
| `backend/src/routes/audit-logs.routes.js` | Gate `GET /` to `requireRole('ADMIN')` (M110-1). |
| `backend/server.js` | Pass `requireRole` into the audit-logs router. |
| `backend/migrations/0004-greige-stock-unification.js` | Column-defensive `quarantine_status` handling; refactor to one shared eligibility predicate (M110-2). |
| `backend/migrations/0005-greige-availability-index.js` | **New.** Additive, reversible operational index (M110-3). |
| `backend/test/rbac-auth.integration.test.js` | **New.** 20 real-middleware RBAC/auth tests over HTTP. |
| `remediation/137–142` | **New.** Audit documentation. |

No business workflow was changed. No existing test was weakened or removed.

## 4. Authentication & authorization results

`test/rbac-auth.integration.test.js` — **20/20 pass** through the real
`apiAuthGate → verifyToken → auditorWriteBlock → requireRole` chain with real signed
JWTs over a real HTTP server: unauthenticated→401, malformed/forged→401, public
probe→200, role-ladder enforcement (OPERATOR/SUPERVISOR/ADMIN), AUDITOR read-only,
display-scope confinement, revocation + deactivation cutoff, and the audit-log ADMIN
gate. Static sweep: 0 ungated write routes of 350; no body-based identity/role.
Full matrix in **138**.

## 5. Database integrity results

Comprehensive PK/FK/unique/NOT NULL/non-negative-CHECK coverage verified on all critical
tables; username unique via partial index; all money/weight/rate columns fixed-point
`NUMERIC` (no floats). One additive index added; two Low observations documented. Full
detail in **139**.

## 6. Concurrency & transaction results

**49/49** integration tests pass against scratch PG covering double-approve,
double-dispatch, double-reserve, duplicate-transaction, mid-transaction rollback and
double-submit — no duplicate stock/rolls, no double dispatch, no partial transactions,
clear 409/badRequest on conflict. Full detail in **140**.

## 7. Migration & fresh-install results

- Fresh DB from `schema/00_baseline_schema.sql`: **loads clean (0 errors, 63 tables)**.
- Migrations **0001→0005 apply cleanly** on the fresh DB; `0005.down()` rollback verified.
- Migration 0004 reviewed and hardened (M110-2); it is additive and **must not be run
  against production automatically without a backup** — the hourly SQL backup remains the
  outer safety net (see 135). On the current new-system assumption there is no historical
  data to backfill, so 0004 is a safe no-op where no legacy manual rolls exist.
- All migrations are additive; none is destructive.

## 8. Full regression results

- Backend DB-free suite: **496 passed**, 31 skipped (integration, gated), 39 of 42 suites.
- Integration suites (scratch PG): **49 passed**.
- Frontend production build: **compiled successfully**.
- Regression for M105/M107/M108/M109 included in the above — all green.

## 9. Remaining risks & unverified items

1. **No production-DB verification** (by constraint). All tests ran on isolated scratch
   PG. Fresh-install and migration behaviour is proven on scratch, not production.
2. **O-1/O-3** (status CHECK, DB-detail in 500s) are documented, not fixed — each needs a
   small follow-up with evidence gathering; neither is a Critical/High risk.
3. **Transport security** (HTTPS/TLS, CORS origin, security headers, reverse-proxy
   `trust proxy`) is a deployment-layer concern and was **not** exercised here — it must
   be confirmed in the factory deployment before pilot.
4. **O-4** JWT-in-localStorage is an accepted design trade-off, safe only as long as the
   frontend stays free of XSS sinks (currently none).
5. Rate-limit thresholds and the DC API-key rotation are operational settings to confirm
   at deployment.

## 10. Git status

Branch `claude/mes-busy-remediation`, **HEAD 4b95b37 (unchanged)**. All M105/M107/M108/
M109 uncommitted work preserved. M110 adds `migrations/0005`, `test/rbac-auth.integration
.test.js`, `remediation/137–142`, and edits `server.js`, `audit-logs.routes.js`, and the
uncommitted `migrations/0004`. **Nothing committed, pushed, merged or deployed.** No
production DB touched, no BUSY activation, no vendor API calls.
