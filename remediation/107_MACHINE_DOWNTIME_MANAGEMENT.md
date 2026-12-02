# 107 — Machine Downtime Management

**Date:** 2026-12-02 · **HEAD:** `93a56c2`. Audit + design; downtime functionality **preserved**. No code change.

## Existing `[VERIFIED]`
- Table `machine_downtime`: `machine_id`, `reason`, `start_time`, `end_time`, `duration_minutes`, `status` (OPEN default), **`source`** (MANUAL default).
- API `src/routes/downtime.routes.js` → `/api/downtime`: `GET /` (list), `POST /` (create, role OPERATOR), `PUT /:id/close`, `GET /open`, `GET /stats`, `PUT /:id/reason`. `Downtime.jsx` frontend.
- **Manual entry already works** (source='MANUAL'); open/close lifecycle + stats exist.

## Gaps (additive, non-destructive) `[GAP/DESIGN]`
1. **Richer capture columns** (`ALTER TABLE machine_downtime ADD COLUMN IF NOT EXISTS`, not executed here): `category`, `vendor_reason`, `operator_reason`, `maintenance_ref`, `technician`, `remarks`, `resolution_status`, `external_ref` (vendor dedup key).
2. **Category vocabulary** (configurable, not hardcoded business rules): Mechanical, Electrical, Needle-related, Yarn/Material shortage, Setup/Changeover, Quality issue, Planned maintenance, Other.
3. **Source distinction (do not silently combine):** extend `source` to `MANUAL` / `VENDOR_CLOUD:<vendor>` / `INFERRED`. The three are reported **separately**; a reconciliation view may relate them but never merges silently.
4. **Duplicate prevention:** when vendor data overlaps a manual entry, dedup on (`machine_id`, overlapping time window, `external_ref`) → flag as potential duplicate for review rather than auto-create. Vendor records carry `external_ref`; a UNIQUE(`source`,`external_ref`) partial index prevents re-import duplicates.
5. **Reports:** machine-wise and date-wise downtime (reuse `GET /stats` + new filters by category/source).

## Design rules
- Manual downtime entry **always available** when vendor cloud is unavailable (already true).
- Automatically-inferred downtime (e.g. from telemetry gaps) is tagged `INFERRED` and kept distinct — **not invented as fact**; thresholds configurable after business confirmation.
- No destructive migration; existing rows unaffected.

## Status
- **EXISTS:** downtime CRUD + manual entry + source field + stats.
- **GAP (specified, not built):** category/technician/remarks columns, vendor/inferred source handling, dedup index, enriched reports.

---
*Design; downtime preserved; source distinction + dedup + categories specified; additive schema only; no code change; nothing committed/pushed.*
