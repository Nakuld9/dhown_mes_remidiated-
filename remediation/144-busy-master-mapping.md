# 144 — BUSY Master Mapping (MES-side readiness)

**Milestone:** 111 · **Date:** 2026-12-03. Grounded in verified MES tables; **no BUSY
structure invented**. Live mapping is **blocked** pending the vendor dependencies in `143 §5`.

## 1. What already exists (do not duplicate)

MES already has the mapping and reliability infrastructure from the earlier sales work:

- **`busy_master_mapping`** `(entity_type, dhown_id, dhown_name, busy_id, busy_code,
  sync_status, last_synced_at, error, …)` — a stable **MES-id ↔ BUSY-id** table, already
  the correct shape for "use stable BUSY identifiers." It is **not** populated by name
  matching; `dhown_id` is the MES id and `busy_id`/`busy_code` are filled only from a
  confirmed BUSY identifier.
- **`partners`** (unified party master, with `partner_id`, `partner_code`) and **`items`**
  (unified item master, with `item_code`, UoM, attributes) are the MES masters to map.

So the mapping **screens and model already exist**; this milestone would *populate* them,
not rebuild them. No new master module is proposed.

## 2. The hard blocker (from 143)

DocBridge references masters **by name only** (`party_name`, `item_name`, `location_name`)
and publishes **no master read/write API and no id**. Consequently:

- There is **no DocBridge mechanism to obtain a stable `busy_id`** for a party or item. The
  `busy_master_mapping.busy_id` column cannot be filled from DocBridge.
- "Do not automatically match parties using names alone" (milestone §3) is correct and
  **unachievable via DocBridge**, because name is the *only* key DocBridge exposes. A
  name-only push risks BUSY silently creating or mis-matching a master.

**Conclusion:** controlled id-based master mapping is **not possible over DocBridge**. It
requires either (a) a BUSY-side master id export (the read-bridge already extracts BUSY
masters from the `.bds` file — `tools/busy-bridge/` — and could seed `busy_id`/`busy_code`
under human review), or (b) a vendor-provided master API. **STOP: do not auto-create or
name-match parties/items over DocBridge.**

## 3. Party & item scope (MES side, ready to map once ids exist)

| MES party role (`partners.*` / `subcontract_challans`) | Maps to BUSY party |
|---|---|
| Customer | BUSY customer ledger |
| Supplier | BUSY supplier ledger |
| Job worker — knitting / dyeing / finishing | BUSY job-worker ledger(s) |

| MES item class (`items` / fabric lifecycle) | Maps to BUSY item |
|---|---|
| Yarn / raw material | BUSY stock item |
| Greige fabric | BUSY stock item |
| Processed (dyed/finished) fabric | BUSY stock item |
| Finished fabric | BUSY stock item |
| Other manufacturing materials | BUSY stock item |

Item codes, UoM and attributes are preserved in `items`; the mapping keeps the MES code
and records the BUSY code/id side-by-side in `busy_master_mapping` (no overwrite of the MES
master — MES remains the manufacturing source of truth).

## 4. Recommended path (no code built this milestone)

1. Obtain BUSY master ids via the **read-bridge** export (already read-only) or a vendor
   master API; load them into `busy_master_mapping.busy_id/busy_code` under human review.
2. Only then enable name→id resolution on outbound documents, with an **unmapped-master
   guard** (refuse to push a document whose party/item/location is not mapped) so a push can
   never silently create a BUSY master by name.

No mapping screen change and no auto-matching were implemented, per the stop-conditions.

---

## PERMANENT PENDING REQUIREMENTS — BIGNEXT DOCBRIDGE MANUFACTURING INTEGRATION

> **This requirement is NOT cancelled.** M111 stopped on a temporary external blocker. It
> remains a mandatory future DHOWN MES integration requirement.

### R6 — Party & Item Master mapping (stable identifiers, controlled sync)

- **Business requirement:** support Party Master mapping and Item Master mapping using
  **stable BUSY identifiers**, with **controlled synchronization**, **no name-only automatic
  matching**, and **duplicate prevention**.
- **Current MES readiness:** READY — `busy_master_mapping (entity_type, dhown_id, dhown_name,
  busy_id, busy_code, sync_status, …)` is already the correct MES-id ↔ BUSY-id table;
  `partners` and `items` are the masters to map.
- **Current DocBridge blocker:** masters are referenced **by name only**; there is **no id
  and no master read/write API** (`143` rows 3/8), so `busy_id` cannot be obtained via
  DocBridge, and name-only matching is unsafe (BUSY may silently create/mismatch).
- **External dependency (BigNext):** a master id export/API, **or** use the existing
  **read-only** `.bds` bridge to seed `busy_id`/`busy_code` under human review.
- **Evidence needed to unblock:** a documented source of stable BUSY party/item ids; sample
  data confirming id stability.
- **Future implementation & acceptance criteria:** populate `busy_master_mapping.busy_id/
  busy_code` under human review; add an **unmapped-master guard** on every outbound document.
  **Accept when:** no document pushes with an unmapped party/item/location; no master is
  auto-created by name; mappings are stable across syncs; duplicates are prevented.
