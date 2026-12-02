# 90 — MES ↔ BUSY 21 Unified Architecture (via DocBridge)

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `93a56c2`.
**Design/architecture (Stage 1–3), read-only.** No code change, no production/vendor access, no commit/push. Grounds the design in the **existing** DocBridge infrastructure (`src/lib/busy/*`) and reports 44–78. Status legend used across 90–100: **IMPLEMENTED&TESTED · MOCK-ONLY · DESIGNED (not built) · VENDOR-DEPENDENT · AWAITING APPROVAL**.

## 1. Ownership model (authoritative)
- **BUSY 21 owns:** party masters, commercial item masters, party/item codes & stable identifiers, commercial descriptions, accounting groups, ledgers/vouchers, purchase & sales accounting, GST accounting/returns, receivables/payables, financial statements, tax configuration. **System of record for finance + commercial masters.**
- **DHOWN MES owns:** manufacturing, production planning, knitting/dyeing/finishing/job-work, material issue/receipt, roll & batch identity, inventory movement, warehouses/locations, production specs (GSM/width/count/colour/finish), operational QC/wastage/rejection, operational costing, traceability, dispatch, operational reports.
- **DocBridge owns:** integration orchestration, master sync, identity mapping, transaction mapping, validation, idempotency, retry, error handling, audit logs, transaction status, reconciliation, monitoring.
- **No exception to this model is introduced here.** Any future exception requires documented approval.
- **Guardrails already enforced in code:** accounting engine removed (reports 66–72, MES builds no `acct` schema); `assertConnector` forbids direct BUSY-DB writes; MES never accesses the BUSY internal DB.

## 2. Existing infrastructure (what is already built — grounds the design) `[VERIFIED in src/lib/busy/]`
- **Identity mapping** — `busy_master_mapping` (`schema.js`): `entity_type ∈ (CUSTOMER,VENDOR,ITEM,WAREHOUSE,TRANSACTION)`, `dhown_id ↔ busy_id/busy_code`, `sync_status ∈ (PENDING,SYNCED,FAILED,MANUAL_REVIEW)`, `UNIQUE(entity_type,dhown_id)` + `UNIQUE(entity_type,busy_id)`. `mapping.js` API: `upsert/get/getByBusyId/requireBusyId/syncWarehousesFromBusy/conflicts`. → **the canonical "one MES id ↔ one BUSY id" layer already exists.** (MOCK-ONLY)
- **Transaction queue** — `busy_sync_queue` (`schema.js`/`queue.js`): `document_origin ∈ (MES,BUSY)`, `direction ∈ (MES_TO_BUSY,BUSY_TO_MES)`, `status ∈ (PENDING,PROCESSING,AWAITING_BUSY,SUCCESS,FAILED,RETRY,MANUAL_REVIEW)`, **idempotent** `UNIQUE(external_reference)` + `ON CONFLICT DO NOTHING`, atomic claim, backoff/retry, `busy_audit_log`, `busy_reconciliation` (`MATCH,MISMATCH,MISSING_IN_BUSY,MISSING_IN_MES,DUPLICATE`), `busy_connection_state`. (MOCK-ONLY)
- **Deterministic references** — `identity.js` `makeExternalReference({document_origin,entity_type,dhown_entity_id,operation})` → `origin:entity:id:operation`.
- **Sales type-9** — `sale-mapping.js` + `dispatch-loader.js` + `adapters/docbridge-sale.js` + `mock-docbridge-http.js`: full MES-dispatch→BUSY Sale mapping, loader READY/MANUAL_REVIEW/INVALID, connector with accepted≠posted semantics. **IMPLEMENTED & TESTED (mock).**
- **Inbound Purchase (Stage A)** — `inbound/*`: mock BUSY→MES purchase ingest (PAUSED; carries a known defect — §below). MOCK-ONLY/PAUSED.

## 3. Logical flow (§8 of the brief, realised on the existing layer)
```
BUSY master data ──▶ DocBridge master sync ──▶ busy_master_mapping ──▶ MES party & item masters
        ▲                                                                      │
        │                                                             MES operational txn
        │                                                                      │
        │                                              DocBridge validation + mapping (sale-mapping, loaders)
        │                                                                      │
        │                                              busy_sync_queue (idempotent) ──push──▶ BUSY financial txn
        └────────────── reconcile (busy_reconciliation) ◀── BUSY response ◀──────────────────┘
                                                                               │
                                                                       MES transaction status
```

## 4. Transaction status model (§8) — mapped to existing states (no duplicate system)
| Brief state | Existing `busy_sync_queue.status` / signal |
|---|---|
| DRAFT | (pre-queue) MES record exists; loader not yet READY |
| READY | loader returns `READY` (identity/pricing resolved) |
| QUEUED | `PENDING` (enqueued, `UNIQUE(external_reference)`) |
| SENT | `PROCESSING` / posted to connector |
| ACKNOWLEDGED | `AWAITING_BUSY` (2xx accepted — **not** posted) or `SUCCESS` (vendor-confirmed posted) |
| FAILED | `FAILED` |
| REQUIRES_REVIEW | `MANUAL_REVIEW` |
| RECONCILED | `busy_reconciliation.result='MATCH'` |
> **Invariant (already enforced):** acceptance (`AWAITING_BUSY`) is never treated as posted; `SUCCESS` only on vendor-confirmed semantics; timeouts → `MANUAL_REVIEW`, never auto-retried. A queue placement is **never** success.

## 5. Known defects to fix before real integration `[VERIFIED]`
- **Inbound `store-db.js` CRITICAL:** inserts `status='INGESTED'`, which is **not** in the `busy_sync_queue` status CHECK — would error at runtime. Must be corrected (to a valid state) when inbound Purchase resumes (report 100).
- **Outbound direction guard:** the shared queue needs direction-aware filtering confirmed for inbound vs outbound processing (report 96).

## 6. Scope of this milestone
Stages 1–3 (audit, master design, matrix) + design for Stages 4–9 — **documentation only** (reports 90–100). No master import executed, no connector registered, no real API called, no vendor doc type invented. The verified path to real BUSY integration is in report 100.

## 7. Final-acceptance alignment (§18) — summary status
1–2 canonical party/item identity → **DESIGNED** on `busy_master_mapping` (reports 91–92). 3 no duplicates → DESIGNED (unique constraints exist). 4–5 same identity across purchase/subcontract/sales → **dispatch IMPLEMENTED; others DESIGNED** (report 73/93/94/95). 6 manufacturing specs preserved → **IMPLEMENTED** (MES owns). 7 traceability → IMPLEMENTED (stock_ledger/rolls). 8 duplicate-safe sync → **IMPLEMENTED (mock)** (queue idempotency). 9 failure/reconciliation → IMPLEMENTED (mock) + DESIGNED (reports 96/98). 10 offline → DESIGNED (report 98). 11 no accounting engine → **IMPLEMENTED & VERIFIED** (reports 66–72). 12 path to real integration → VENDOR-DEPENDENT (report 100).

---
*Architecture/design only; grounded in existing `src/lib/busy/*`; no code change, no production/vendor access, no doc type invented, no commit/push; all prior uncommitted work preserved.*
