# 65 — Sales Deployment Packaging, Corrections & Runbook

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `51b0deb`.
Planning/packaging + documentation correction. No app/frontend code change, no staging/commit/push, no deploy, no production, no migration run, no flag activation, no BigNext, no Purchase change. All working-tree changes preserved. Sources of truth: reports 60, 63, 64.

## Part A — Documentation corrections applied
Corrected the inaccurate `REQUIRE_COMMERCIAL_PARTNER` claim in **report 60** (§"Why the rule is NOT enabled now") and **report 63** (⛔ BLOCKED bullet). Both now carry a clearly-marked **CORRECTION** referencing report 64. Verified finding recorded:
- `dispatch-invoice.e2e.js` **passes with the flag ON** (seeds via raw SQL, already includes `partner_id`, bypasses `service.create`).
- `dispatch-dc.e2e.js` (JOBWORK, excluded) **passes with the flag ON**.
- `medium-batch.e2e.js` uses the repository directly; its one failure is an **unrelated scratch-schema timestamp assertion**, identical with the flag ON/OFF.
- **No existing repository test** exercises a priced non-JOBWORK `service.create` without `partner_id`.
- **Genuine activation dependency = frontend rollout** (older deployed clients don't send `partner_id`); **no fixture change needed**.
Historical reports are preserved; only the specific inaccurate statements are annotated as withdrawn/corrected.

## Part B — Proposed isolated commit candidates (NOTHING staged)
Working tree reviewed in full. **Excluded from all Sales groups** (unrelated Purchase/inbound + pre-existing shared modifications): `backend/src/lib/busy/connector.js` (M), `backend/src/lib/busy/mapping.js` (M), `backend/src/lib/busy/adapters/mock-purchase-api.js`, `backend/src/lib/busy/inbound/`, `backend/test/busy-inbound-purchase.test.js`, `remediation/42_*`, `remediation/43_*`. *(The Sales modules do not import the Stage-A additions in connector.js/mapping.js.)*

**Group 1 — Backend Sales/Dispatch implementation**
- `backend/src/services/dispatch.service.js` (gated `requireCommercialPartner` rule; the Phase-0 `partner_id` handling is already in HEAD `51b0deb`)
- `backend/src/lib/busy/adapters/mock-docbridge-http.js` (adds the 5xx `server` scenario)
- *Dependencies:* `dispatch.service.js` relies on `repo.findPartner` (already committed in `51b0deb`); `mock-docbridge-http.js` is a delta to the stack committed in `2bf9bb0`. No new deps. Commit first.

**Group 2 — Frontend customer selector**
- `frontend/src/pages/Dispatch.jsx`
- `frontend/package-lock.json` *(incidental: updated by the `npm install` required to build/test; may be committed with the group or reverted — note it, do not silently drop)*
- *Dependencies:* backend endpoint `GET /api/erp/partners` (already in HEAD). Independent of Group 1. Can commit in parallel.

**Group 3 — Automated tests**
- `backend/test/dispatch-mandatory-partner.test.js` (needs Group 1)
- `backend/test/sales-pipeline-e2e.test.js` (needs the committed Sales stack + Group 1's 5xx scenario)
- `frontend/src/pages/Dispatch.partner.test.js` (needs Group 2)
- *Dependencies:* commit **after** Groups 1 & 2 so the suite is green at that commit.

**Group 4 — Migration & deployment documentation**
- `remediation/` 45, 46, 47, 48, 55, 56, 57, 58, 59 (+ `59_historical_partner_id_profiling.sql`, `59_partner_mapping_template.csv`), 60, 61, 62, 63, 64, 65
- *Dependencies:* docs only; commit any time (independent).

**Group 5 — BigNext Sales API documentation**
- `remediation/` 44, 52, 53 (+ `53_BIGNEXT_SALES_API_VENDOR_QUESTIONNAIRE.pdf`)
- *Dependencies:* docs only; independent.

*(Suggested commit order: G1 → G3 (code+tests green), G2 (frontend), then G4/G5 (docs). Each is independently reviewable; none pulls in Purchase/inbound.)*

## Part C — Deployment runbook

### Deployment order (S1–S8, from report 64)
S1 Backend deploy (gated code, flag OFF) → S2 Migration 0001 on **non-prod** rehearsal → S3 Frontend deploy (rebuild `frontend/build`) → S4 Smoke (create FG+GREIGE dispatch, confirm `partner_id`; JOBWORK free-text) → S5 **Production** migration 0001 (scheduled window) → S6 Flag activation (`REQUIRE_COMMERCIAL_PARTNER=true`) → S7 Historical-data handling (separate) → S8 Regression + smoke.

### Pre-deployment checks
- Backend jest **404** green; frontend tests **5** green; `react-scripts build` succeeds.
- Confirm deploy target path: backend serves **repo-root `frontend/build`** (`server.js:83/85`) — build must land there (not the stale `backend/frontend/build`).
- `npm run migrate:status` on the target shows `0001` pending; target DB is **not** production for the rehearsal.
- Confirm `REQUIRE_COMMERCIAL_PARTNER` is **unset** (flag OFF) going in.

### Backup requirements
- Full database backup / verified restore point **immediately before** any migration (non-prod and prod). Restore is the sole rollback path for the migration.

### Migration & rollback (0001)
- **Run:** boot or `npm run migrate` → `ALTER COLUMN roll_id TYPE varchar(50) USING roll_id::varchar` (lossless; NULLs preserved; no FK/index). Idempotent (no-op if already varchar).
- **Lock/downtime:** ACCESS EXCLUSIVE + table rewrite — sub-second on small `dispatch_items`, but briefly blocks reads/writes; run in a low-traffic window. Boot auto-applies, so schedule the deploy accordingly.
- **Post-check:** type = `character varying(50)`; data preserved; only `schema_migrations` row added.
- **Rollback:** restore the backup. Do **not** attempt `varchar→integer` (destructive once alphanumeric ids written; `down()` is a no-op).

### Frontend deployment & rollback
- **Deploy:** `cd frontend && npm install && npm run build` → `frontend/build` → restart/redeploy the static dir.
- **Rollback:** redeploy the previously-kept `frontend/build`, or `git revert` `Dispatch.jsx` + rebuild. No data involved → instant, safe.

### Feature-flag activation gate (`REQUIRE_COMMERCIAL_PARTNER`)
Enable **only** when ALL hold: (1) frontend selector live (S3/S4); (2) a runtime bake confirms no client posts a priced non-JOBWORK dispatch without `partner_id`; (3) business approval of predicate (`hasPricing && !JOBWORK`) + timing. Then set the env var (config change, not code). Keep the predicate strict; do not weaken.

### Post-deployment smoke tests
- Create an **FG** and a **GREIGE** dispatch via the UI → partner selector lists active customers; selecting one stores `partner_id` and mirrors `customer_name`; dispatch saves.
- Create a **JOBWORK** dispatch → free-text processor field unchanged; saves without `partner_id`.
- A priced dispatch still raises its DRAFT invoice (existing behaviour).
- After S5: a GREIGE roll-sourced dispatch loads **READY** in the loader; `stock_ledger` OUT row correct.
- After S6: a commercial dispatch without `partner_id` is rejected with a clear 400.

### Historical-data approval process (report 59)
Run profiling SQL on a sanctioned non-prod snapshot → named reviewer fills `59_partner_mapping_template.csv` (CONFIRM/REJECT/LEAVE_NULL; ambiguous/none → LEAVE_NULL) → second approver signs off → only then a separate, approved, backed-up, non-prod-first backfill migration. Never auto-match on name; never run from production ad-hoc.

### Explicit STOP conditions
Stop and escalate (do not proceed/bypass) if: a pre-check fails or tests are not green; the migration pre-check shows an unexpected `roll_id` type or non-empty unexpected diff; no fresh backup exists; the deploy would write to the wrong `frontend/build`; any client still posts commercial dispatches without `partner_id` at the flag-activation gate; the prod migration window/approval is not in place; or any step requires production access, a live BigNext call, or connector registration. A live DocBridge **Sale** remains **NO-GO** pending BigNext (report 63/questionnaire 53).

## Files reviewed
Entire working tree (`git status --porcelain`): 6 modified (`mock-docbridge-http.js`, `connector.js`*, `mapping.js`*, `dispatch.service.js`, `frontend/package-lock.json`, `Dispatch.jsx`) and the untracked set (tests + `remediation/42–64`). *(\* = excluded as Purchase/inbound/shared.)*

## Remaining deployment blockers
- **Business approval:** prod migration 0001 (S5), flag activation (S6), historical backfill (S7).
- **Infrastructure access:** sanctioned non-prod DB snapshot (S2/rehearsal + profiling); prod deploy pipeline + maintenance window (S5).
- **Vendor (BigNext):** everything for a live DocBridge Sale (questionnaire 53) — out of this MES-side release.
- **Not approved:** prod migration execution, live send, connector registration, flag enablement, backfill.

---
*Docs corrected (60, 63) with marked references to 64; commit groups proposed (nothing staged); runbook prepared; no code/deploy/production/migration/flag/vendor action; nothing staged/committed/pushed; all working-tree changes preserved.*
