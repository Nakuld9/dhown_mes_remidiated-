# 93 — Purchase & Material Inward Unification

**Date:** 2026-12-02 · **HEAD:** `93a56c2`. Design; Purchase preserved (not removed); inbound Stage-A untouched. No vendor doc type invented.

## Objective
Purchase and Material Inward share **one supplier identity** (`partner_id`, role SUPPLIER) and **one item identity** (canonical commercial item) across one operational lifecycle.

## Lifecycle
`Purchase Order / Purchase Record → Material Inward → GRN → Roll & Stock Entry → DocBridge → BUSY accounting (where supported & approved)`

## Current state `[VERIFIED]`
- **GRN** (`grn`/`grn_items`, `/api/grn`): `grn.partner_id` column **exists** but free-text `supplier_name` is used (partner_id unvalidated/unpopulated) → **GAP**. Stock IN via `postToLedger`; costing via `addCostEntry`.
- **Purchase order** (`purchase_orders`): **no `partner_id`** column → schema change needed; `[REVIEW]` whether PO lives in MES or is BUSY-origin.
- **Direct inward without PO:** supported by GRN (no mandatory PO link) `[VERIFIED]`.
- **Purchase return:** header to locate/define; reference original supplier + transaction → **PLAN**.
- **Inbound Purchase (BUSY→MES):** `src/lib/busy/inbound/*` mock scaffolding **PAUSED**, preserved untouched; carries the `store-db.js` `INGESTED` status defect (report 90 §5).

## Design (per the dispatch pattern, report 73)
1. **Supplier identity:** validate `partner_id` (exists + active + role SUPPLIER) on GRN create; keep `supplier_name` as snapshot; same `partner_id` carried through **every receipt** (partial receipts reference the GRN/PO).
2. **Item identity:** canonical `items.item_id` via the item mapping; rolls link `rolls.fabric_item_id`.
3. **Original reference:** GRN → PO (where present); purchase return → original purchase; validate **same supplier** across the chain.
4. **Stock/roll traceability:** `stock_ledger` IN + `rolls` preserved.
5. **No duplicate masters:** supplier + item resolved via `busy_master_mapping`; never re-created by name.

## DocBridge direction & doc type
- Approved rule: **Purchase originates in BUSY → MES** (inbound). BigNext `purchase=2` is **documented** but the **inbox read semantics are unconfirmed** (report 44 §2) → **VENDOR-DEPENDENT / PAUSED**.
- Material-inward/GRN representation in BUSY is **not documented** → VENDOR-DEPENDENT.
- **No Purchase API document type invented; no new Purchase integration built this milestone.**

## Status
- **IMPLEMENTED:** GRN material inward, stock IN, costing, roll entry (operational).
- **GAP/PLAN:** supplier `partner_id` validation (GRN), PO `partner_id` (schema), purchase-return header + original-supplier reference.
- **VENDOR-DEPENDENT/PAUSED:** BUSY→MES purchase read; inbound Stage-A defect fix (report 100).

---
*Design; Purchase preserved; supplier/item unification planned on the mapping layer; inbound untouched; no doc type invented; nothing committed/pushed.*
