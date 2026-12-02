# 64 — Sales Release Readiness Review (MES-side deployment plan)

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `51b0deb`.
**Read-only review/planning.** No app/frontend change, no DB write, no production access, no migration run, no BigNext/BUSY, no connector/flag activation, no Purchase work, nothing staged/committed/pushed. Reviews the Phase 1–5 work (reports 58–63). `[VERIFIED]` = checked in source/by running against the isolated scratch DB · `[APPROVAL]`/`[INFRA]`/`[VENDOR]` = external dependency.

## Correction to reports 60 & 63 (important)
Those reports stated that enabling `REQUIRE_COMMERCIAL_PARTNER` "would break `dispatch-invoice.e2e.js`." **That is incorrect** — verified this review:
- `dispatch-invoice.e2e.js` seeds dispatches via **raw SQL** (not `service.create`) **and already inserts `partner_id`**, so the service-level flag cannot affect it. Run with the flag ON against scratch → **All checks passed**.
- `dispatch-dc.e2e.js` (JOBWORK via `service.create`) → excluded by `!JOBWORK` → **passed** with the flag ON.
- `medium-batch.e2e.js` uses `dispatchRepo.createDispatch` **directly** (bypasses the service), so the flag does not apply; its single unrelated failure ("one table without a timestamp") is a **scratch-schema artifact**, present with and without the flag.
- **No existing repo test exercises a priced, non-JOBWORK `service.create` without `partner_id`.** So enabling the flag does **not** break the test suite.

**The genuine compatibility issue is runtime, not the fixture:** the **currently deployed frontend** (before the new selector ships) and any other client that `POST`s `/api/dispatch` send a priced commercial dispatch with `customer_name` only and **no `partner_id`**. Enabling the flag before the selector is live would reject those real dispatches. So activation must follow the frontend rollout — a legitimate ordering gate, for the right reason.

## 1. Frontend deployment `[VERIFIED]`
- **How it is served:** `backend/server.js` statically serves `path.join(__dirname,'..','frontend','build')` = **repo-root `frontend/build`** (`server.js:83/85`, SPA fallback near `:940`). So the browser app is whatever sits in `frontend/build` when the backend starts.
- **How the new `Dispatch.jsx` reaches production:** rebuild the CRA app → `cd frontend && npm install && npm run build` → emits to `frontend/build` → the running backend serves it (restart or redeploy the static dir). The selector change is pure frontend; no API shape change (the existing `POST /api/dispatch` already carries `partner_id` via the form spread).
- **Build requirement:** `frontend` had no `node_modules` and its `package-lock.json` was out of sync; `npm install` (not `npm ci`) is required and updates the lockfile (incidental). Build verified: `react-scripts build` succeeds.
- **Rollback:** redeploy the previous `frontend/build` (keep the prior build artifact), or `git revert` the `Dispatch.jsx` change and rebuild. No data/schema involved → rollback is instant and safe.
- *(Note: a separate stale `backend/frontend/build` exists but is NOT the path `server.js` serves — do not confuse the two. Confirm the deploy writes to repo-root `frontend/build`.)*

## 2. Mandatory partner validation `[VERIFIED]`
- **Why the earlier "e2e break" claim was wrong:** see the Correction above — `dispatch-invoice.e2e.js` bypasses the service and already supplies `partner_id`.
- **Classification:** not an outdated fixture and not a code-compatibility defect. The real concern is a **legitimate runtime ordering dependency** — the live UI/clients must send `partner_id` before the rule is enabled.
- **Safe resolution (no enablement now):**
  1. Deploy the frontend selector (Phase 1) so commercial dispatches always carry `partner_id`.
  2. Confirm no other API client posts commercial dispatches without `partner_id` (grep integrations; monitor for a short bake period).
  3. Then enable `REQUIRE_COMMERCIAL_PARTNER=true` (env/config — not a code change), predicate `hasPricing && !JOBWORK`.
  4. Keep the gated code as-is (strict; already tested ON and OFF). **Do not weaken** the predicate.
- **Flag stays OFF** until the above — not enabled in this task.

## 3. Migration 0001 (production requirements) `[VERIFIED on scratch; prod PENDING]`
- **Change:** `ALTER TABLE dispatch_items ALTER COLUMN roll_id TYPE varchar(50) USING roll_id::varchar` — lossless (integer→text; NULLs preserved); no FK/index on the column.
- **Backup:** full backup / verified restore point immediately before (restore is the rollback path; `down()` is a no-op).
- **Pre-check:** confirm target is **not** `dhown_mes`/`vdknits_mes` for the non-prod pass; `information_schema` shows `roll_id=integer`; `npm run migrate:status` lists `0001` pending; record row counts + fingerprint.
- **Execution:** `npm run migrate` (or boot runs `migrate.run`); expect one `applied 0001`, idempotent on re-run.
- **Post-check:** `roll_id=character varying(50)`; probe values preserved; only `schema_migrations` row added; fingerprint delta is exactly this column.
- **Rollback:** restore the backup (do not attempt `varchar→integer`, which is destructive once alphanumeric ids are written).
- **Downtime / locking risk:** `ALTER COLUMN ... TYPE` takes an **ACCESS EXCLUSIVE** lock and **rewrites the table**; `dispatch_items` is small so this is sub-second, but it briefly blocks reads/writes — run in a **scheduled low-traffic window** after backup. Boot auto-applies it (`server.js:1004 migrate.run`), so the deploy itself triggers it; schedule the deploy accordingly.
- **Not executed against production here; no production connection made.**

## 4. Historical partner identity `[VERIFIED prepared; no prod data accessed]`
- **Assets:** `59_historical_partner_id_profiling.sql` (read-only SELECTs; candidates only, no auto-link) and `59_partner_mapping_template.csv` (human-review columns; a row becomes a backfill instruction only on `reviewer_decision=CONFIRM` with a verified `approved_partner_id`).
- **Review/approval workflow for authorized personnel:**
  1. An authorized operator runs the profiling SQL on a **sanctioned non-production snapshot** (never production ad-hoc) and exports query 4.
  2. A named reviewer (accounts/sales authority) fills the template per distinct `customer_name`: CONFIRM (with id) / REJECT / LEAVE_NULL. Ambiguous/none → LEAVE_NULL (stays MANUAL_REVIEW).
  3. A second approver signs off the completed template.
  4. Only then is an approved, backed-up, **non-production-first** backfill migration prepared — **separate** from `0001`, and run under explicit approval. Not part of this release.
- **No production customer data was accessed; no backfill performed.** Real counts remain **unmeasured** (pending the snapshot).

## 5. Deployment sequencing (dependency-aware)
| Step | Action | Depends on | Gate |
|---|---|---|---|
| S1 | **Backend deploy** (gated validation code present, flag OFF; mock stack; migration file) | — | Ready |
| S2 | **Migration 0001** on a sanctioned **non-prod** DB → verify (report 61) | S1 | `[APPROVAL]` + `[INFRA]` |
| S3 | **Frontend deploy** — rebuild `frontend/build`, serve it | S1 | Ready (build verified) |
| S4 | **Smoke test** — create an FG & a GREIGE dispatch via the UI; confirm `partner_id` stored; JOBWORK still free-text | S3 | Ready |
| S5 | **Production migration 0001** (scheduled, backed-up window) | S2 sign-off | `[APPROVAL]` + `[INFRA]` |
| S6 | **Partner-validation activation** — set `REQUIRE_COMMERCIAL_PARTNER=true` after S3/S4 confirm `partner_id` always sent, and after confirming no other client omits it | S3, S4 | `[APPROVAL]` |
| S7 | **Historical-data handling** — profiling → reviewed mapping → approved backfill (separate) | S5 | `[APPROVAL]` + `[INFRA]` |
| S8 | **Regression + smoke** — backend jest (404), frontend tests (5), e2e against non-prod; UI smoke of dispatch + invoice | each step | Ready (automated green) |
> Backend/migration precede the flag; the flag follows the frontend; historical backfill is last and independent. Sales DocBridge send stays **out of this release** (vendor-gated).

## 6. Final readiness assessment
### ✅ Ready for deployment (no external dependency)
- Backend code (gated validation OFF; mock stack; migration file) — tested (404 backend).
- Frontend selector — tested (5) + production build succeeds.
- Migration 0001 — validated on isolated scratch; checklist ready.
- Profiling SQL + mapping template — prepared.

### ⏳ Requires business approval
- Production migration 0001 scheduling (S5).
- Enabling `REQUIRE_COMMERCIAL_PARTNER` (S6) and its predicate/timing.
- Historical-data review + backfill (S7).

### 🔧 Requires infrastructure access
- A sanctioned **non-production** DB snapshot for migration rehearsal (S2) and profiling (S7).
- The production deploy pipeline / maintenance window for S5.

### 🔌 Requires vendor response (BigNext — questionnaire 53)
- Everything for an actual DocBridge Sale send: sandbox URL/creds, org id + receiver UUID, name-match rules, UOM/GST semantics, response/voucher schema, idempotency, cancellation. **Not part of this MES-side release.**

### ⛔ Not approved
- Production migration execution; live BigNext send; connector registration; feature-flag enablement; historical backfill.

## Final recommendation
The **MES-side Sales Dispatch improvements are ready to deploy** in the S1→S4/S8 order (backend + frontend + non-prod migration rehearsal + smoke/regression). Production migration (S5), validation activation (S6), and historical backfill (S7) proceed on business approval + infra access. A live DocBridge sandbox **Sale remains NO-GO** pending BigNext (report 63 unchanged).

---
*Read-only review; corrects the report 60/63 e2e-blocker claim (verified against scratch); no app/frontend/DB/production/migration/vendor/connector/flag action; nothing staged/committed/pushed; all working-tree changes preserved. New uncommitted report.*
