# 43 — Stage A: Mock-First Inbound BUSY Purchase Integration

**Date:** 2026-11-28 · **Branch:** `claude/mes-busy-remediation` · **Baseline:** `421f180`.
**Mock-first, synthetic-data-only implementation.** No real BUSY/vendor connection, no credentials, no network, no production DB, no direct BUSY-DB write, no deployment-config change. Feature flag **OFF by default**. No commit/push.

**Direction (approved):** **BUSY Purchase → DHOWN MES.** BUSY remains the source of truth for Purchase vouchers and accounting; MES receives and maintains the **operational Purchase reference** only. Inbound records are **never pushed back to BUSY**.

## Files added / modified
| File | Change |
|---|---|
| `backend/src/lib/busy/connector.js` | **modified (additive)** — added `can_read_purchases` capability + a **separate** inbound read contract (`INBOUND_READ_METHODS`, `assertInboundConnector`, `selectInboundConnector`). Outbound `REQUIRED_METHODS`/`selectConnector` unchanged. |
| `backend/src/lib/busy/mapping.js` | **modified (additive)** — added `getByBusyId(entity_type, busy_id)` (BUSY id → MES dhown_id, SYNCED only, else null). No existing function changed. |
| `backend/src/lib/busy/adapters/mock-purchase-api.js` | **new** — synthetic inbound Purchase API connector |
| `backend/src/lib/busy/inbound/purchase-mapping.js` | **new** — pure BUSY→MES purchase mapping + validation |
| `backend/src/lib/busy/inbound/purchase-ingest.js` | **new** — ingestion pipeline + in-memory store |
| `backend/src/lib/busy/inbound/store-db.js` | **new** — DB-backed store (persists to `busy_sync_queue`/`busy_audit_log`/`busy_reconciliation`; flag-gated, not unit-tested) |
| `backend/src/lib/busy/inbound/flags.js` | **new** — `BUSY_INBOUND_PURCHASE` flag, **OFF by default** |
| `backend/src/lib/busy/inbound/index.js` | **new** — flag-gated entrypoint; inert when OFF; not wired into boot |
| `backend/test/busy-inbound-purchase.test.js` | **new** — 20 DB-free tests |
| `remediation/43_INBOUND_PURCHASE_STAGE_A.md` | **new** — this doc |

## Architecture
```
MockPurchaseApiConnector (synthetic, read-only)
  → readPurchases({since,cursor,pageSize}) / readPurchase(ref)   [pagination, auth/timeout/retry injection]
    → purchase-ingest.ingestFromConnector  (bounded retry on transient errors)
        → mapPurchase (validate + resolve masters via resolver)
        → external_reference = BUSY:TRANSACTION:<OriginalID|VchNo>:PURCHASE   (origin=BUSY)
        → duplicate check (store.getByRef)                          [idempotent]
        → persist (busy_sync_queue: document_origin=BUSY, direction=BUSY_TO_MES, status)
        → audit (busy_audit_log) → reconciliation (busy_reconciliation)
```
Dependency-injected (`store`, `resolver`, `now`) → runs **DB-free** in tests with an in-memory store + synthetic resolver; a DB store persists into the existing bridge tables in production (behind the flag, against the isolated DB).

## Capabilities reused (not duplicated)
- **Identity / idempotency:** `identity.makeExternalReference` (origin=BUSY) + `busy_sync_queue.UNIQUE(external_reference)` → a repeated reference is a no-op (`DUPLICATE`).
- **Master mapping:** `mapping.getByBusyId` over `busy_master_mapping` (VENDOR/ITEM/WAREHOUSE). Unmapped → **MANUAL_REVIEW** (never auto-created, never name-matched).
- **Audit / reconciliation:** `busy_audit_log` (append-only) and `busy_reconciliation` (`MATCH`/`MISMATCH`).
- **Circular-sync prevention:** records are `document_origin='BUSY'`, `direction='BUSY_TO_MES'`; the pipeline has no outbound push path and **refuses** an outbound-push dependency — a BUSY-originated purchase can never be re-sent to BUSY.

## Purchase mapping (only schema-supported fields; nothing invented)
| BUSY field (synthetic) | MES target | Notes |
|---|---|---|
| `OriginalID` / `VchNo` | `reference` / `original_reference` / `busy_voucher_no` | **preserved**; dedup anchor |
| `AutoVchNo` | `busy_auto_voucher_no` | preserved |
| `Date` | `date` | validated (must be a real date) |
| `party.busy_id` | `party.mes_partner_id` via mapping(VENDOR) | unmapped → MANUAL_REVIEW |
| `material_centre.busy_mc` | `material_centre.mes_warehouse_id` via mapping(WAREHOUSE) | exact; unmapped → MANUAL_REVIEW |
| line `busy_item_id` | `mes_item_id` via mapping(ITEM) | unmapped → MANUAL_REVIEW |
| line `qty` / `unit` / `alt_qty` / `conv_factor` | carried; qty>0 required | |
| line `amount` / `hsn` | carried for reference | **value is BUSY-owned** (not re-computed) |

**Reported gaps (not silently altered):** Stage A persists the operational Purchase **mirror** into `busy_sync_queue` (the verified bridge structure). Promotion into MES `purchase_orders`/`purchase_order_items` is **deferred** — the BUSY→`purchase_orders` field set still has unresolved mandatory fields (docs 40/41), and the vendor Purchase API shape is `PENDING BUSY VENDOR`. No MES schema was changed.

## Tests — results
`backend/test/busy-inbound-purchase.test.js`: **20 passed / 20** (DB-free). Covers the 15 required cases — valid single/multi-line, duplicate purchase, duplicate API response, unknown party/item/unit/material-centre, missing mandatory data, invalid quantities, invalid dates, API auth failure, API timeout, retry+recovery, audit+reconciliation — plus flag-OFF-by-default, inbound-connector read-only contract, outbound-push refusal, and **"inbound purchases are never pushed back to BUSY"**.
**Full regression:** `npm test` → **338 passed / 338** (28 suites; 318 prior + 20 new), **0 failed / 0 skipped**.

## Dependency staging (what needs vendor input)
- **Now (synthetic, done):** connector interface, mock API, mapping/validation, ingestion, idempotency, audit, reconciliation, tests.
- **Needs vendor documentation:** real Purchase API shape/fields, `OriginalID` writeability/semantics, pagination/rate limits, error model → real adapter + final mapping.
- **Needs vendor credentials:** real authentication (token/key lifecycle) via secure secret flow.
- **Needs BUSY test company:** sandbox validation/shadow-run before any real use.

## Safety confirmation
Feature flag **OFF by default**; mock/synthetic only; no live BUSY connection; no vendor credentials; no production DB; no direct BUSY-DB write; no outbound push; no auto-activation; not wired into `server.js` boot; no deployment-config change; no real party/item/financial values. Existing outbound connector and all prior behaviour intact (regression green).
