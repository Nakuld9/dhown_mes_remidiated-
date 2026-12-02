# 92 — Unified Item Master Design

**Date:** 2026-12-02 · **HEAD:** `93a56c2`. Design; no code change / import executed. BUSY is the source of truth for commercial item identity; MES extends it with manufacturing attributes.

## Principle
One canonical **commercial item** (BUSY-owned) ↔ one MES `items.item_id`, extended by MES manufacturing attributes. **Many rolls/batches/lots per commercial item.** A manufacturing-spec change does **not** create a new commercial item.

## Existing foundation `[VERIFIED]`
- MES `items` — `item_id`, `item_code`, `item_name`, `category_id`, `uom_id`→`uom`, `hsn_id`, `gst_rate`, `is_active`, plus manufacturing fields; `rolls.fabric_item_id`→`items.item_id` (roll↔commercial item); `roll_id varchar(50)` (migration 0001).
- `busy_master_mapping` `entity_type='ITEM'` — `item_id (dhown_id) ↔ busy_id/busy_code`, `sync_status`. → the item identity-map exists (MOCK-ONLY).

## Design — item import & extension
1. **Import** each BUSY commercial item → MES `items` row (if new) + `busy_master_mapping` (ITEM) linking `items.item_id` ↔ BUSY item, `sync_status='SYNCED'`.
2. **BUSY-owned (preserved, not overwritten by MES):** stable BUSY item id, BUSY item code, item name, commercial description, item group, HSN, GST classification, base unit, tax configuration, active/inactive.
3. **MES-owned extension (never overwritten during sync):** fabric construction, yarn count, GSM, width, colour, finish, production specs, quality params, roll/batch identity, operational categories.
4. **One-to-many:** a commercial `items` row has many `rolls` (`fabric_item_id`), batches, lots. A spec variation (e.g. a GSM run) is a **production attribute of rolls**, not a new commercial item — unless BUSY defines a distinct commercial item, in which case it is a separate mapped item.

## Field-level ownership (no silent overwrite)
| Field class | Owner | Sync behaviour |
|---|---|---|
| item code/name/description, HSN, GST, base unit, group, active | **BUSY** | overwrite MES copy on sync; MES never pushes these back silently |
| GSM/width/count/colour/finish, roll/batch, quality, operational category | **MES** | never touched by master sync |
| Conflicts | — | flagged `MANUAL_REVIEW` (report 97), human-resolved |

## Unmapped & identity rules
- **MES-only operational item** (no BUSY commercial counterpart yet) → allowed with explicit **`sync_status != 'SYNCED'`** (unmapped); **never sent to BUSY** without an approved mapping or master-creation process.
- **Do not assume `item_code`/`item_name` is permanently unique** without vendor confirmation — identity is the BUSY stable id via the mapping, not the name (report 100 vendor Q).
- DocBridge resolves the BUSY item from `busy_master_mapping`, not the item name.

## Status
- **IMPLEMENTED:** `items` master + `rolls.fabric_item_id` relationship; `busy_master_mapping` ITEM rows (mock); the Sales loader already resolves item via `roll_id→rolls.fabric_item_id→items` (reports 49/51).
- **DESIGNED (not built):** BUSY item import/refresh job; MES admin for unmapped/conflict review; field-ownership enforcement in the sync job.
- **VENDOR-DEPENDENT:** BUSY stable item id + master-read/incremental API; name-uniqueness rules (report 100).

---
*Design only; one commercial item identity, MES manufacturing extension, one-to-many rolls; field-level ownership; unmapped items never sent; no import executed; nothing committed/pushed.*
