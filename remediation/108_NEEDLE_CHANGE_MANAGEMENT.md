# 108 — Needle Change Management

**Date:** 2026-12-02 · **HEAD:** `93a56c2`. Audit + design; needle-change functionality **preserved**. No code change.

## Existing `[VERIFIED]`
- API `src/routes/needle-changes.routes.js` → `GET /` (list, role OPERATOR), `GET /:id`, **`POST /`** (record a needle change), `GET /cycles`, `GET /standard`; plus `src/routes/needle-capacity.routes.js`.
- Frontend `NeedleChanges.jsx`, `NeedleCapacity.jsx`.
- **Recording + history/cycles already implemented** — this part is "complete", not "create".

## Fields (verify against the needle-change table at build) `[DESIGN]`
machine_id/machine_code, needle_type, needle_specification, needle_size, needle_manufacturer, needle_count_changed, datetime, reason, damaged/broken count, new count, technician, operator, maintenance_ref, production counter reading, remarks. Any field not present in the current table is an **additive** column (non-destructive), only where used.

## Reasons (vocabulary, configurable)
Broken needles, Worn needles, Fabric quality issue, Scheduled replacement, Machine setup, Gauge/fabric change.

## Reporting & trends `[GAP]`
- Machine-wise needle-replacement history (exists via list + filters).
- Replacement **frequency**, broken-needle **trends**, consumption reports — aggregate over the existing records (new read-only report endpoints).
- **Recurring-pattern alerts** only where sufficient data exists.

## Important constraint
**Do not invent automatic needle-life thresholds.** Any threshold/alert is **configurable, added only after business confirmation** — not a hardcoded rule.

## Status
- **EXISTS:** needle-change record + history + cycles + capacity (backend + frontend).
- **GAP (specified, not built):** trend/frequency/consumption reports, configurable recurring-pattern alerts, any additive fields the richer form needs.

---
*Design; needle change preserved + mostly implemented; trends/alerts specified (configurable, post-confirmation); no invented thresholds; no code change; nothing committed/pushed.*
