# 112 — Machine Master Implementation

**Date:** 2026-12-03 · **Branch:** `claude/mes-busy-remediation` · **Base:** `4b95b37`.
**Status: IMPLEMENTED & TESTED** (backend jest + isolated scratch-DB + live route integration; frontend build). Nothing committed/pushed without authorization. No production DB, no vendor call.

This supersedes the *design-only* report 105 for the parts now built. The `machines` schema was verified against the live baseline (`backend/schema/00_baseline_schema.sql`), not assumed from 105.

## What was actually on `machines` (verified) `[VERIFIED]`
PK `machine_id varchar(20)`, plus `machine_name, machine_type, diameter, gauge, feeders, active, fabric, dc_id, rpm_target, machine_status, kg_per_counter, dc_status, fabric_code, manufacturer, model, serial_number, needles_count, cylinder_diameter, purchase_date, installation_date` (+ `cylinder_needles/dial_needles` from `ensureMaintenanceSchema`). **manufacturer/model/serial_number/needles_count/cylinder_diameter/rpm_target/kg_per_counter already existed — they were NOT re-added.**

## Schema added — migration `0002-machine-master-and-fabric-assignment.js` (ADDITIVE)
`ALTER TABLE machines ADD COLUMN IF NOT EXISTS` for the genuinely-new columns only:
`machine_code, vendor, machine_category, production_section, machine_location, commissioning_date, vendor_cloud_device_id, data_collection_method, communication_status, last_telemetry_at, maintenance_notes, fabric_item_id`.
Plus two lookup indexes (`idx_machines_serial`, `idx_machines_vendor_device`, both partial/NULL-safe) and FK `fabric_item_id → items(item_id)`.
- All `IF NOT EXISTS` → idempotent; verified by running `up()` twice on a scratch cluster.
- **No column dropped, no data rewritten.** No UNIQUE constraint placed on existing machine data (so legacy duplicate/blank serials cannot make boot fail) — duplicate prevention is enforced in the create handler.

## API
| Method | Route | Role | Notes |
|---|---|---|---|
| GET | `/api/machines` | any auth | **preserved**; now also LEFT-JOINs the current RUNNING fabric assignment (`running_item_id/code/name`). |
| GET | `/api/machines/:id/details` | any auth | **preserved**; same assignment join added. |
| **POST** | `/api/machines` | **SUPERVISOR** | **NEW.** Create. Duplicate prevention (PK + non-empty serial). Validation via `machine-validation.js`. Whitelisted parameterized INSERT. Audit `CREATE_MACHINE`. Unique-violation race → 409. |
| PUT | `/api/machines/:id` | SUPERVISOR | **preserved + extended**: original editable fields still work; extended columns now editable. Whitelisted dynamic SET (only fields present in body change). Audit `UPDATE_MACHINE`. |
| **POST** | `/api/machines/:id/deactivate` | SUPERVISOR | **NEW.** `active=false` (never deletes). Audit. |
| **POST** | `/api/machines/:id/activate` | SUPERVISOR | **NEW.** `active=true`. Audit. |

Validation (`backend/src/lib/machine/machine-validation.js`, pure/unit-tested): required `machine_id` (format-checked, ≤20) + `machine_name`; duplicate `machine_id`/`serial_number`; per-field type coercion + length guards; `data_collection_method` restricted to a known set; **non-whitelisted keys ignored** (no mass-assignment). All nullable extended fields — users are never forced to enter unavailable data.

## Frontend — `frontend/src/pages/Machines.jsx` (rewritten)
- Visible **`＋ ADD MACHINE`** button (SUPERVISOR+), **Edit** / **Deactivate|Activate** per row (SUPERVISOR+), **Assign Fabric** (OPERATOR+), **Details** link, **search box** + **show-inactive** filter.
- Add/Edit modal covers the full field set (id locked on edit); empty inputs omitted so the server treats them as "not provided".
- Role gate mirrors the backend ladder; the server remains authoritative.
- Columns now show **Running Fabric** (item-linked) and live status; WhatsApp alert retained.

## Tests `[VERIFIED]`
- `test/machine-validation.test.js` — 15 cases (required fields, dup id/serial, empty-serial no-collision, format, coercion, negative, method set, mass-assignment guard, update whitelist).
- `test/machine-routes.test.js` — create 201 / dup 409 / invalid 400 / race 409; update; deactivate 200/404; structural route presence. DB-free via mock pool.
- Live scratch-DB integration (PG18): create → duplicate-id 409 → duplicate-serial 409 → GET list → GET details all pass against the real schema.

## Deployment dependency — migration 0002 is a hard prerequisite `[IMPORTANT]`
The new/updated machine code **requires migration `0002` to be applied** before it serves traffic:
- `GET /api/machines`, `/dashboard`, `/:id/details` LATERAL-join `machine_fabric_assignments` (created by 0002). Without the table these core reads return 500.
- `POST /api/downtime`'s overlap check and the fabric routes reference columns added by 0002 (`machine_downtime.external_ref`, `machines.fabric_item_id`, etc.).

This is safe in normal operation because the boot sequence runs `await migrate.run({ by: 'boot' })` (`backend/server.js`, after the `ensure*()` calls) before the server accepts requests, so a standard restart applies 0002 automatically. **Operational guidance:** on deploy, confirm `npm run migrate:status` shows `0002-machine-master-and-fabric-assignment.js` applied and `pending: []`; if migrations are ever disabled or 0002 fails, roll back the code deploy too — do not run the new machine code against a pre-0002 schema. There is no graceful degradation path for a missing 0002 (by design: the milestone's schema and code ship together).

## Status
- **IMPLEMENTED:** create/edit/deactivate/activate + validation + duplicate prevention + extended fields + UI. Backend jest tests green; migration idempotent on scratch; build OK.
- **Not done (out of this milestone's scope, by rule):** no commit/push without authorization.
