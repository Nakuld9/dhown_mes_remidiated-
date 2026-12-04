# 141 — API Input Validation Audit (Milestone 110)

**Date:** 2026-12-03.

## 1. Validation posture

- **Request size**: `express.json({ limit: '12mb' })` (server.js:74) caps body size
  (12 MB to allow base64 knitting-structure reference images). Oversized bodies are
  rejected before a handler runs.
- **Known-bad input → 4xx**: the write paths validate and return `400` with a structured
  `{ error }` / `{ errors }` for missing required fields, bad shift, future dates,
  unknown/inactive machine, fabric mismatch without override, invalid role, bad PIN,
  negative/zero quantity, etc. Covered by existing unit suites
  (`manual-production-validate.test.js`, `manual-production-routes.test.js`,
  `machine-validation.test.js`, `machine-routes.test.js`, `sales-role.test.js`, …).
- **Defence in depth at the DB**: even if a handler misses a check, the non-negative
  `CHECK` constraints and NOT NULL/unique/FK constraints (see 139) reject bad rows — a
  negative weight or duplicate business key cannot be written.
- **SQL injection**: all queries are parameterized (`$1,$2,…`). The only interpolated
  SQL is (a) schema/DDL built from catalog identifiers (not user input) and (b)
  `${baseQuery} LIMIT $n OFFSET $n+1` where `baseQuery` is an internally-composed string
  and limit/offset are bound parameters. **No user input reaches SQL text.**
- **Identity**: never taken from the body — only from the verified JWT (see 138).

## 2. Residual behaviour (Low — see §142)

- **Unexpected** errors still surface as `500 { error: err.message }` in ~436 handlers.
  `err.message` can carry a Postgres detail (a column/constraint name) — schema
  disclosure, not a credential or stack trace, and only to an **authenticated** caller.
  For an internal factory MES this is Low. Recommended future improvement: a shared
  error wrapper that maps known DB error codes (`23505` unique, `23503` FK, `23514`
  check, `22P02` bad input) to clean 4xx and logs the rest server-side with a generic
  client message — the global handler already does this for unhandled errors
  (server.js:928 returns a generic 500).
- **Unexpected properties** in a body are ignored (handlers read named fields), so a
  caller cannot set a column that the handler does not explicitly accept; combined with
  "identity never from body", mass-assignment of role/identity is not possible.

## 3. Verdict

Input validation is consistent with the project's conventions and backed by DB
constraints. No Critical/High validation defect. No change was required; the one Low
item (DB-detail in 500s) is documented with a recommended, non-urgent improvement rather
than a 436-handler rewrite (which the milestone cautions against doing unnecessarily).
