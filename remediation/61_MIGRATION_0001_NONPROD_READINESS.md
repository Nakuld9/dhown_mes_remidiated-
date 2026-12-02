# 61 — Migration 0001 Non-Production Readiness & Execution (Phase 4)

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `51b0deb`.
Executed on a **freshly-created isolated scratch database only**. **PRODUCTION MIGRATION NOT APPROVED / NOT RUN.** No production connection. No commit/push.

## The migration (committed in `0992212`)
`backend/migrations/0001-dispatch-items-roll-id-to-varchar.js` — `ALTER TABLE dispatch_items ALTER COLUMN roll_id TYPE varchar(50) USING roll_id::varchar`, with a pre-check (abort if column missing; idempotent no-op if already varchar) and a post-check (throws, rolling back, unless varchar(50)). `down()` is a documented no-op (rollback = backup restore).

## Schema inspection & data-compatibility `[VERIFIED]`
- Baseline/prod type: `dispatch_items.roll_id = integer`; target: `rolls.roll_id = varchar(50)` (alphanumeric PK). The fix aligns the child column with the identity domain (reports 47–49).
- Conversion `integer::varchar` is **lossless**: existing integers stringify, NULLs stay NULL; no truncation. No FK/index references `dispatch_items.roll_id`, so nothing is dropped/recreated.
- **Rollback implications:** forward is safe; reverse (`varchar→integer`) is destructive once any alphanumeric roll id is written, so `down()` is intentionally a no-op and rollback is by **backup restore** (`docs/DISASTER_RECOVERY.md`).

## Isolated execution — PERFORMED (freshly created scratch DB)
A throwaway PostgreSQL 18 cluster was created at `127.0.0.1:55432`, database `dhown_mes_scratch` (local `trust`; **not** `dhown_mes`/`vdknits_mes`/production), loaded with the baseline schema + full `ensure*()` boot shape + the legacy `quality_inspections` migration.
- **Pre:** `dispatch_items.roll_id = integer`; seeded probe rows (`roll_id=777`, `roll_id=NULL`).
- **Apply:** `migrate.run` → `baseline recorded (20 scripts)`, then `applied 0001-… (15ms)`.
- **Post:** `dispatch_items.roll_id = character varying(50)`; probe values preserved (`777` as text, `NULL` as NULL); re-run is a clean no-op (`[]`).
- **Functional:** a seeded GREIGE roll dispatch (partner + fabric item + alphanumeric roll) created via the real service → loader **READY** → Sale envelope type 9; `stock_ledger` OUT row correct; queue enqueue/process/audit/reconcile cycle ran (report 62).
- *(Transparency: this cluster was **created** this session, not pre-existing. It is demonstrably isolated and non-production, consistent with the previously-sanctioned scratch-DB validation path, reports 49/51. No production connection was made.)*

## NON-PRODUCTION deployment checklist (for the eventual sanctioned non-prod target)
1. Confirm target is **not** `dhown_mes`/`vdknits_mes`.
2. **Backup** the target (restore is the rollback path).
3. **Pre-check:** `information_schema` shows `roll_id = integer`; `npm run migrate:status` lists `0001` pending; record row counts + fingerprint.
4. **Apply:** `npm run migrate` (or boot); expect one `applied 0001`, idempotent on re-run.
5. **Post-check:** `roll_id = character varying(50)`; data preserved; only `schema_migrations` changed.
6. **Functional + regression:** GREIGE roll dispatch READY; jest suite green.
7. **Sign-off:** fingerprint before/after; management approval **before** any production scheduling (ACCESS EXCLUSIVE lock, brief; backed-up window).

## Status
Non-production validation **COMPLETE** (on the freshly-created scratch DB). Production migration **PENDING APPROVAL** (not run). No commit/push.

---
*Validated on an isolated scratch DB only; production migration not approved/not run; no production connection; schema/app checks green; nothing staged/committed/pushed.*
