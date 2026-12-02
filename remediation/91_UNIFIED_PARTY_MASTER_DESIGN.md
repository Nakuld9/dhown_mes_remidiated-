# 91 — Unified Party Master Design

**Date:** 2026-12-02 · **HEAD:** `93a56c2`. Design; no code change / import executed. BUSY is the source of truth for party identity.

## Principle
One canonical **MES `partners.partner_id`** per BUSY party. BUSY owns the commercial party identity; MES references it. **No automatic name matching or merging.**

## Existing foundation `[VERIFIED]`
- `partners` master (MES) — `partner_id`, `partner_code`, `company_name`, `gstin`, `is_active`, …; `partner_roles` (SUPPLIER, CUSTOMER, KNITTING_SUB, DYE_HOUSE, FINISHING_HOUSE, TRANSPORTER, AGENT) in a **separate** table (eligibility, not identity).
- `busy_master_mapping` (DocBridge) — `entity_type ∈ (CUSTOMER,VENDOR,…)`, `dhown_id ↔ busy_id/busy_code`, `sync_status`, `UNIQUE(entity_type,dhown_id)` + `UNIQUE(entity_type,busy_id)`; `mapping.upsert/get/getByBusyId/conflicts`. → the party identity-map already exists (MOCK-ONLY).

## Design — party import & linkage
1. **Import** each BUSY party → `partners` row (if new) + a `busy_master_mapping` row linking `partners.partner_id` (dhown_id) ↔ BUSY party (busy_id/busy_code), `sync_status='SYNCED'`.
2. **Canonical fields preserved from BUSY** (BUSY-owned, not overwritten by MES): stable BUSY identifier (if the vendor exposes one), BUSY party code, party/company name, active/inactive status, commercial details.
3. **MES-local fields** (MES may add): operational contacts, factory notes — never pushed over BUSY-owned fields.
4. **Sync metadata:** `last_synced_at`, `sync_status`, `error` on the mapping row; audit history via `busy_audit_log`/updated_at.
5. **Updates without duplicates:** `UNIQUE(entity_type,busy_id)` + `UNIQUE(entity_type,dhown_id)` enforce one-to-one; re-import **updates** the existing mapping (upsert), never inserts a duplicate.

## Roles are eligibility, not identity (per §3 of the brief)
- **Do not** impose a mandatory CUSTOMER/SUPPLIER/KNITTER/etc. on the canonical master. One party may supply yarn, dye fabric, **and** buy finished goods.
- `partner_roles` (many-per-party) carries workflow eligibility, kept **separate** from the canonical `partners`/`busy_master_mapping` identity. The **transaction context** (report 73) decides which role applies; a party absent the needed role is flagged at the transaction, not blocked from the master.

## Identity-resolution rules
- Resolve a MES `partner_id` → BUSY party via `busy_master_mapping.getByBusyId`/`requireBusyId`. A dispatch/challan carries `partner_id`; DocBridge derives the BUSY party from the mapping — **never from a free-text name**.
- Unmapped party → `sync_status='MANUAL_REVIEW'`; **not** sent to BUSY until mapped/approved.
- **No name auto-match:** candidate matches are surfaced for human review (profiling SQL, report 73), never applied automatically.

## Status
- **IMPLEMENTED:** `partners` + `partner_roles` masters; `busy_master_mapping` + `mapping.js` API (mock).
- **DESIGNED (not built):** the BUSY party **import/refresh** job (needs the vendor master-read API — VENDOR-DEPENDENT, report 97) and the MES-side admin to review MANUAL_REVIEW/conflicts.
- **VENDOR-DEPENDENT:** whether BUSY exposes a stable party id + a master-read/incremental API (report 100).

---
*Design only; one canonical party identity on the existing mapping layer; roles kept separate; no name auto-match; no import executed; nothing committed/pushed.*
