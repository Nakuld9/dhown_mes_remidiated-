# 94 — Subcontracting Transaction Mapping (Knitting / Dyeing / Finishing / Job Work)

**Date:** 2026-12-02 · **HEAD:** `93a56c2`. Design; operational lifecycles preserved. Issue & receipt are **operational stock movements, not financial vouchers.** Builds on reports 69/76.

## Lifecycles (preserved) `[VERIFIED from source]`
- **KNITTING:** yarn issue → knitting → fabric receipt (`knitting-challans` → rolls; `/receive`).
- **DYEING:** grey issue → dyeing → dyed receipt (`/challans` job_type=DYEING; dyed→FINISHING rule enforced).
- **FINISHING:** dyed issue → finishing → finished receipt (`/challans` FINISHING).
- **JOB WORK:** material issue → job work → material receipt (same subcontract tables).
Tables: `subcontract_challans` (header, has `partner_id`), `subcontract_receipts` (receipt → `challan_id`), `subcontract_challan_items`, `sc_challan_yarn_items`, `subcontract_receipt_items`.

## Identity design (per report 73; do not impose restrictive roles)
- **Canonical `partner_id`** on `subcontract_challans` (header), validated against the partner master; role is **process-specific eligibility** (KNITTING_SUB/DYE_HOUSE/FINISHING_HOUSE), not a hard identity constraint — one party may do multiple processes. **Do not invent a generic SUBCONTRACTOR role.**
- **Canonical `item_id`** via roll/fabric-item mapping.
- **Receipts inherit** the challan's `partner_id` (no duplicate column) + a **consistency check** vs the issue challan.

## Capability status
| Capability | Status |
|---|---|
| Canonical partner_id | **GAP** — column exists, free-text `vendor_name` used; validate+populate (report 73) |
| Canonical item_id | ◑ roll→item for knitting; dyeing/finishing roll granularity `[REVIEW]` |
| Original challan reference (receipt→issue) | ✅ `challan_id` |
| Roll-wise, qty, weight | ✅ |
| Partial receipts | ✅ (`SUM(received)`) |
| Shortage / process loss | ✅ (`WASTAGE` cost entry) |
| **Excess receipt** | ❌ GAP (no rule — **do not invent**) |
| Rejection / wastage | ✅ (`rejected_weight_kg`, `quality_status`, WASTAGE) |
| Outstanding material | ◑ GAP (no consolidated view) |
| Subcontractor-wise reconciliation | ◑ GAP (confirm operational, non-accounting view) |
| Service charges / costing | ✅ (`rate_per_kg` + `addCostEntry`) |

## DocBridge direction & doc type
- Capture workflows `party_issue` / `party_recovery` (`operational-events.js`, flag-OFF) → `busy_sync_queue`.
- **No BigNext document type exists for job-work issue/receipt** (not among the 6 documented types) → **VENDOR-DEPENDENT / UNKNOWN; do not invent.** Only synchronize to BUSY when a documented vendor API + approved business rule exists.
- Issue/receipt remain **operational stock movements** — never emitted as accounting vouchers.

## Status
- **IMPLEMENTED (operational):** full issue/receipt/partial/wastage/rates/stock lifecycle for all three processes + job work.
- **GAP/PLAN:** partner_id validation (process role), excess handling, outstanding + vendor-wise recon views, item_id granularity for dyeing/finishing.
- **VENDOR-DEPENDENT:** any BUSY sync of job-work movements (no documented type).

---
*Design; subcontracting operational lifecycles preserved; partner/item identity planned; no job-work doc type invented; issue/receipt stay operational; nothing committed/pushed.*
