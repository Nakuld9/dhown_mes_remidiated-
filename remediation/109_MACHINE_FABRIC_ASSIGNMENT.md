# 109 — Machine Running-Fabric Assignment (from Item Master)

**Date:** 2026-12-02 · **HEAD:** `93a56c2`. Design; uses the **existing MES Item Master**. BUSY item sync is ON HOLD — use MES `items` only. No code change.

## Current state `[VERIFIED]`
- `machines.fabric` / `machines.fabric_code` are **free-text** — the current "running fabric" is a string, **not linked to `items`**.
- `items` master exists (`item_id`, `item_code`, `item_name`, `uom_id`, `gst_rate`, …) with manufacturing attributes; `rolls.fabric_item_id`→`items.item_id` links produced rolls to a commercial item.
- `GET /api/erp/partners` style selectors exist; an item selector pattern can mirror it.

## Gap — item-linked assignment with history `[GAP/DESIGN]`
1. **Selector (frontend):** searchable fabric/item selector sourced from MES `items` (`GET /api/items?q=` or existing items endpoint). Display **only attributes that exist** in the current item schema (item_code, item_name, and whatever manufacturing columns are actually present — GSM/width/count/construction/colour/finish **only if** those columns exist; do not show absent fields).
2. **New table `machine_fabric_assignments`** (additive; do **not** overwrite `machines.fabric` history):
   `assignment_id PK, machine_id→machines, item_id→items, assigned_at, assigned_by (operator), expected_qty_kg?, production_ref?, status ∈ (RUNNING, STOPPED, COMPLETED, CHANGED), started_at, ended_at, previous_assignment_id?`.
   FKs to `machines`/`items`; index on `(machine_id, status)`; one **RUNNING** per machine (partial unique).
3. **Lifecycle:** Start production → create RUNNING assignment; Change fabric → **close the current** (status CHANGED/COMPLETED, set `ended_at`) and open a new one; Stop → STOPPED; Complete → COMPLETED. `machines.fabric`/`fabric_code` updated as a denormalised "current" display, but **history lives in the assignments table** (never overwritten).
4. **API:** `POST /api/machines/:id/fabric` (assign), `POST /api/machines/:id/fabric/stop|complete`, `GET /api/machines/:id/fabric/history`.

## Rules
- Item identity is the **canonical `item_id`**; the item name is a display snapshot. Never infer item by name.
- Preserve historical assignments; closing an assignment never deletes it.
- BUSY item-master sync remains ON HOLD — selectable items come from MES `items` only; unmapped-to-BUSY is fine operationally.

## Status
- **EXISTS:** free-text `machines.fabric`; `items` master; roll↔item link.
- **GAP (specified, not built):** `machine_fabric_assignments` table + selector + lifecycle API + history view.

---
*Design; item-linked machine fabric assignment with preserved history; uses MES items (BUSY on hold); additive schema; no code change; nothing committed/pushed.*
