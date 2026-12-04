# 138 — Role & Permission Matrix (Milestone 110)

**Date:** 2026-12-03. Derived from `src/middleware/auth.js` (`ROLE_HIERARCHY`,
`requireRole`) and the gate on each router; **verified** by
`test/rbac-auth.integration.test.js`.

## 1. Roles and rank

| Role | Rank | Shape |
|------|------|-------|
| VIEWER | 1 | read-only dashboards |
| AUDITOR | 1 | **read everything, write nothing** (blanket safe-method read pass + global `auditorWriteBlock`) |
| OPERATOR | 2 | shop-floor data entry |
| SALES | 2 | peer of OPERATOR; opts into sales/quotes via `also:['SALES']` |
| ACCOUNTS | 2 | peer of OPERATOR; opts into receipts/credit-notes via `also:['ACCOUNTS']` |
| QC | 2 | peer of OPERATOR; opts into quality decisions via `also:['QC']` |
| SUPERVISOR | 3 | production authority: approvals, GRN, dispatch, subcontract |
| ADMIN | 4 | user & system management |
| SUPER_ADMIN | 5 | everything |

Seniority is a **ladder** (`requireRole('X')` admits rank ≥ X). SALES/ACCOUNTS/QC do
**not** inherit SUPERVISOR authority — they sit at OPERATOR rank and are granted
specific routes explicitly with `also`, which is auditable by grepping for `also`.

## 2. Permission matrix for the milestone's sensitive operations

Gate verified in source; "—" = forbidden (403), "✔" = allowed. AUDITOR = read-only
everywhere (✔ on GET, 403 on any write). SUPER_ADMIN ≥ ADMIN everywhere.

| Operation | Route | OPERATOR | SUPERVISOR | ADMIN |
|-----------|-------|:--------:|:----------:|:-----:|
| Create/submit manual production | `POST /api/production-entry`, `/entries/:id/submit` | ✔ | ✔ | ✔ |
| **Approve** manual production | `POST /api/production-entry/entries/:id/approve` | — | ✔ | ✔ |
| **Reject** manual production | `.../entries/:id/reject` | — | ✔ | ✔ |
| **Request correction / correct** | `.../entries/:id/request-correction`, `/correct` | — | ✔ | ✔ |
| Machine create/update | `POST/PUT /api/machines` | — | ✔ | ✔ |
| Fabric assignment | assignments routes | — | ✔ | ✔ |
| Downtime / needle records (write) | downtime, needle-changes | ✔¹ | ✔ | ✔ |
| Greige roll read / picker | `GET /api/greige` | ✔ | ✔ | ✔ |
| **Dispatch create** | `POST /api/dispatch` | — | ✔ | ✔ |
| Dispatch delete | `DELETE /api/dispatch/:id` | — | — | ✔ |
| **Subcontract challan** (issue/receive/forward) | subcontract routes | — | ✔ | ✔ |
| Subcontract cancel / delete | `PUT/DELETE /api/subcontract/challans/:id` | — | — | ✔ |
| Purchase / material inward (GRN approve) | purchase, grn routes | — | ✔ | ✔ |
| Sales order / quote | sales routes | ✔ (SALES) | ✔ | ✔ |
| Profitability config | `PUT /api/profitability/config` | — | ✔ (+ACCOUNTS) | ✔ |
| **User create/update/delete, set PIN** | `/api/users/*` | — | — | ✔ |
| Revoke user sessions | `POST /api/auth/revoke-user/:id` | — | — | ✔ |
| **Audit log read** (M110 fix) | `GET /api/audit-logs` | — | — | ✔ (+AUDITOR) |

¹ Shop-floor downtime/needle entry is OPERATOR-level by design (the operators record
their own machine events); approvals/closures that matter are SUPERVISOR-gated.

## 3. Identity integrity

- Role and identity come **only** from the verified JWT (`req.user`), never from the
  request body. No route reads `req.body.role` / `req.body.username` for authz.
- A deactivated, deleted, logged-out or password-reset user's existing tokens are
  revoked immediately (per-user cutoff / per-jti), so they cannot keep acting.
- Object-level authorization: records in this single-factory MES are facility-wide, not
  per-user-owned, so authority is **role-based**, not owner-based. The one owner-like
  surface — one user modifying another — is ADMIN-gated; the "only super admin" guard
  prevents locking everyone out.

All rows above were confirmed against the running middleware in
`test/rbac-auth.integration.test.js` (20/20 passing).
