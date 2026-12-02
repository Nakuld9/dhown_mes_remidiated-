# 105 — Machine Master & Configuration

**Date:** 2026-12-02 · **HEAD:** `93a56c2`. Audit + design; no code change. Builds on the **existing** `machines` table (do not duplicate it).

## Existing `machines` schema `[VERIFIED]`
`machine_id` (varchar(20) PK — stable internal id), `machine_name`, `machine_type`, `diameter`, `gauge`, `feeders`, `needles_count`, `cylinder_diameter`, `active` (bool), `fabric` (varchar — current running fabric, **free text**), `fabric_code`, `machine_status`, `dc_status`, `model`, `serial_number`, `purchase_date`, `installation_date`.
Existing API: `GET /api/machines` (list), `PUT /api/machines/:id` (update), `GET /api/machines/:id/details`. **No `POST` (create).**

## Gap 1 — Machine create ("＋ Add Machine")
- **Backend `[GAP]`:** add `POST /api/machines` (role SUPERVISOR) inserting a machine; **duplicate prevention** on the stable identifiers: `machine_id` is PK (enforced), plus a **uniqueness check on `serial_number`** (and optionally `machine_code`) before insert → reject duplicates with a clear 400. Mirrors the existing `PUT :id` handler style.
- **Frontend `[GAP]`:** `Machines.jsx` has **no Add Machine control** — add a visible **`＋ ADD MACHINE`** button opening a form with the fields below; on save `POST /api/machines`; support edit (existing PUT), view (details), deactivate (`active=false`, not delete), and machine history (report 108/104).

## Gap 2 — Extended master fields (schema additions — ADDITIVE, non-destructive)
Only add columns that are genuinely new (do not re-add existing ones). Proposed `ALTER TABLE machines ADD COLUMN IF NOT EXISTS` (via an `ensure*()` step or numbered migration, **not executed here**):
`machine_code` (if distinct from machine_id), `manufacturer`, `vendor`, `machine_category`, `production_section`, `commissioning_date`, `machine_location`, `vendor_cloud_device_id`, `data_collection_method` (ESP32_HTTP / VENDOR_CLOUD / MANUAL), `communication_status`, `last_telemetry_at` (for dashboard freshness), `maintenance_notes`.
> **Not every field applies to every machine** — all nullable. **No destructive migration; no column dropped.**

## Form field map (Part 2) — only render fields that exist
| Field | Source |
|---|---|
| Machine ID (stable) | `machine_id` (PK) |
| Code / Name / Type | `machine_code`*/`machine_name`/`machine_type` |
| Manufacturer / Vendor / Model / Serial | `manufacturer`*/`vendor`*/`model`/`serial_number` |
| Category / Section / Location | `machine_category`*/`production_section`*/`machine_location`* |
| Gauge / Diameter / Feeders / Needle count | `gauge`/`diameter` (or `cylinder_diameter`)/`feeders`/`needles_count` |
| Install / Commission date | `installation_date`/`commissioning_date`* |
| Active status | `active` |
| Vendor cloud device id / collection method / comms status | `vendor_cloud_device_id`*/`data_collection_method`*/`communication_status`* |
| Maintenance notes | `maintenance_notes`* |
(* = proposed new column, Gap 2)

## Duplicate-prevention rule
Reject a create when `machine_id` exists (PK) **or** a non-null `serial_number` already exists. Never auto-merge. `[DESIGN]`

## History
Machine history reuses existing records (production rolls by `machine_id`, downtime, needle changes, maintenance, status log) — a read-only history view (report 108/104), **no duplicate production records**.

## Status
- **EXISTS:** machines table, list/update/details, `Machines.jsx`.
- **GAP (specified, not built):** `POST /api/machines` + duplicate check; Add Machine UI; extended columns (additive migration).
- Implementation is an approved per-part build; **no code/schema change executed this turn.**

---
*Design on the existing machines table; create-endpoint + extended fields specified; additive non-destructive schema; no code change; nothing committed/pushed.*
