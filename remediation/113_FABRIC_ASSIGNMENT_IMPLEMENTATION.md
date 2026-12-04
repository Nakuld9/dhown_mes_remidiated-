# 113 — Fabric Assignment Implementation (from Item Masters)

**Date:** 2026-12-03 · **Base:** `4b95b37`. **Status: IMPLEMENTED & TESTED.** Supersedes the design in report 109 for the parts now built. BUSY item sync remains ON HOLD — selectable items come from the MES `items` master only.

## Principle
The running fabric on a machine is a **real MES Item Master item** (`items.item_id`). Identity is the canonical `item_id`; the item name/code stored on the assignment is a **display snapshot**. A free-text name is never used as a relationship.

## Schema — `machine_fabric_assignments` (migration 0002, additive, new table)
`assignment_id BIGSERIAL PK, machine_id→machines, item_id→items, item_code, item_name, operator_id, operator_name, assigned_by, production_ref, expected_qty_kg, status ∈ {RUNNING,STOPPED,COMPLETED,CHANGED} (CHECK), started_at, ended_at, previous_assignment_id, notes, created_at`.
Indexes: `idx_mfa_machine_status (machine_id,status)`, `idx_mfa_item (item_id)`, and the invariant **`uq_mfa_one_running`** — a partial unique index guaranteeing **at most one RUNNING assignment per machine**. `machines.fabric_item_id` is the denormalised "current" link; the free-text `machines.fabric` is kept as a display label.

## Lifecycle (pure planner `src/lib/machine/fabric-assignment.js`, unit-tested)
- **Start** (no current): open a RUNNING assignment; set machine current fabric/fabric_item_id.
- **Change** (current running, different item): close the current as **CHANGED** (`ended_at` set), open the new, link `previous_assignment_id`. History is preserved — closing never deletes.
- **Same item again**: idempotent **no-op** (unless `force`).
- **Stop / Complete**: close current as **STOPPED/COMPLETED**; clear `machines.fabric_item_id` (history row kept).
- Production quantity is **never invented** — `expected_qty_kg` is optional pass-through.

## API (mounted on `/api/machines`)
| Method | Route | Role | Notes |
|---|---|---|---|
| POST | `/:id/fabric` | OPERATOR | Assign/change. Resolves `item_id` against `items` (must exist + active); rejects unknown/inactive. Transactional close-then-open. Concurrent double-RUNNING → 409 (unique index). Audit `ASSIGN_FABRIC`. |
| POST | `/:id/fabric/stop` | OPERATOR | Close RUNNING → STOPPED. |
| POST | `/:id/fabric/complete` | OPERATOR | Close RUNNING → COMPLETED. |
| GET | `/:id/fabric/current` | any auth | Current RUNNING assignment (or null). |
| GET | `/:id/fabric/history` | any auth | Full assignment history, newest first. |

## Frontend
`Machines.jsx` **Assign Fabric** modal: searches the Item Master via `GET /api/erp/items?status=ACTIVE&q=` (debounced on input), shows `item_code · item_name · category`, posts `{item_id}`. The running fabric then shows item-linked in the Machine Master and Monitor.

## Data rules honoured `[VERIFIED by live integration]`
Real item IDs only · no duplicate fabric records · no free-text relationship · machine↔item relationship maintained · full history with start/end timestamps · operator + production_ref captured when supplied · previous assignment closed on change · concurrent conflicts rejected · no invented quantities.

## Tests
- `test/machine-fabric-assignment.test.js` — start/change/noop/force, stop/complete, error cases.
- Live scratch-DB integration: assign → re-assign-same(noop) → change(→ exactly 1 RUNNING, 1 CHANGED) → history(2) → stop(STOPPED). All PASS against PG18.

## Status
- **IMPLEMENTED:** item-linked assignment + lifecycle + history + selector UI.
- **ON HOLD (unchanged):** BUSY item-master mapping — items remain MES-local.
