# 51 — Sales/Dispatch → BigNext DocBridge: Sandbox Test Readiness

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `0992212` (unchanged; uncommitted).
Mock-only. No connector registration, no real HTTP client, no live BigNext call, no production DB/BUSY, no commit/push. Reports 34–49 unchanged. Builds on 44/45/46/49/50.

## 1. MES-side readiness summary
With customer identity now capturable (report 50) and the `roll_id` type fixed (reports 48/49), a **roll-sourced GREIGE dispatch with a valid `partner_id`** flows cleanly MES-side all the way to a submittable Sale envelope. Verified end-to-end on an isolated scratch DB: dispatch(+partner) → loader **READY** → envelope (type 9) → mock connector **AWAITING_BUSY**. What remains before a supervised BUSY test-company Sale is **vendor/management configuration** (§6), not MES code.

## 2. Dispatch loader behaviour (Stage 2 — reviewed, unchanged)
`loadDispatchForSale(dispatch_number)` (reviewed; no change needed — it already meets every requirement, re-verified against the migrated schema):
- Parameterized SELECT-only; preserves `dispatch_number` exactly; preserves **KG**.
- Item identity via the now-working `roll_id (varchar) → rolls.fabric_item_id → items` join (report 49 proved this on PG18). FG/YARN lines without a reliable item link → `UNRESOLVED_ITEM_IDENTITY` (blocked).
- Customer identity **only** via `partner_id → partners`; free text never used. NULL `partner_id` → `UNRESOLVED_CUSTOMER_IDENTITY`.
- FG-STORE warehouse resolved via `warehouses.code='FG-STORE'`; missing → `MISSING_FG_STORE_WAREHOUSE`.
- Structured result **READY / MANUAL_REVIEW / INVALID** with field-level reasons. **Only READY** can produce a Sale envelope (`toSaleEnvelope` blocks non-READY before any mapping/API).

## 3. BigNext Sale field mapping (Stage 3) — classification
Document type **`sale` = 9**, `POST /api/documents/send/`. Classification of each field in `sale-mapping.js` against the documented contract (reports 44/45). GST fields are MES values — **they are not proof of BUSY tax semantics** (see VENDOR rows).

| Payload field | Source | Classification |
|---|---|---|
| `transaction_type` = 9 | constant (sale) | **EXACT** (documented code) |
| `transaction_number` | `dispatch_challans.dispatch_number` (unchanged) | **EXACT** |
| `transaction_date` | `dispatch_challans.dispatch_date` (YYYY-MM-DD) | **EXACT** (validated as a date) |
| `party_name` | `partners.company_name` via resolver → BUSY ledger name | **VENDOR CONFIRMATION REQUIRED** (exact ledger name-match rule) |
| `item_entries[].serial_no` | line index (1-based) | **TRANSFORMED** |
| `item_entries[].item_name` | `items.item_name` (roll path) via resolver → BUSY item name | **VENDOR CONFIRMATION REQUIRED** (item name-match rule) |
| `item_entries[].quantity` | `dispatch_items.weight_kg` | **TRANSFORMED** (weight treated as qty; no unit field in API) |
| `item_entries[].list_price` | `dispatch_items.rate_per_kg` | **EXACT (value)** / UOM semantics VENDOR |
| `item_entries[].net_price` | `rate_per_kg` when no separate net | **TRANSFORMED** (MES has no per-line net_price) |
| `item_entries[].net_amount` | `dispatch_items.taxable_value` | **EXACT (value)** |
| `item_entries[].tax_rate` | `dispatch_items.gst_rate` | **EXACT (value)** / tax model VENDOR |
| `item_entries[].tax_amount` | `dispatch_items.gst_amount` | **EXACT (value)** / tax model VENDOR |
| `item_entries[].discount_percent` | 0 (MES dispatch has none) | **TRANSFORMED** (non-accounting-critical default) |
| `item_entries[].description` | `dispatch_items.item_description` | **EXACT** (optional) |
| `location_name` | FG-STORE → BUSY material-centre name via resolver | **CONFIGURATION REQUIRED** (MC name mapping) |
| `remarks` | `dispatch_challans.notes` | **EXACT** (optional) |
| `transaction_tax_type` | — (e.g. Central-ItemWise) | **CONFIGURATION REQUIRED** — never invented (→ MISSING_TRANSACTION_TAX_TYPE) |
| `transaction_series_name` | — (e.g. Main) | **CONFIGURATION REQUIRED** — never invented |
| `receiver` (envelope) | — (fixed org UUID) | **CONFIGURATION REQUIRED** — never invented |
| GST split (CGST/SGST/IGST), inclusive/exclusive | — | **VENDOR CONFIRMATION REQUIRED** — MES GST ≠ proof of BUSY semantics |
| UOM behaviour (send KG vs stocking unit) | `items.uom_id` vs KG | **VENDOR CONFIRMATION REQUIRED** |
| HSN / GSTIN per line | — | **NOT AVAILABLE** in the documented item entry |
| Response body / BUSY voucher no. | — | **NOT AVAILABLE / VENDOR CONFIRMATION REQUIRED** (undocumented) |

The mapper **refuses to invent** `receiver`, `transaction_tax_type`, `transaction_series_name` (emits `MISSING_*` → MANUAL_REVIEW, no API call), and emits `UNMAPPED_CUSTOMER/ITEM/LOCATION` when a resolver returns null.

## 4. Connector safety (Stage 4 — reviewed, unchanged)
`DocBridgeSaleConnector` (+ mock HTTP) confirmed against every requirement:
- **Replaceable** (implements the outbound `BusyConnector` contract); **no direct BUSY DB write** (`writes_directly_to_busy_db:false`).
- **No real HTTP client exists** — connector requires an injected `http`; the only one provided is the synthetic mock, so **no live call is possible** this milestone.
- Maps + validates **before** any send; invalid/unmapped → permanent failure, **no API call**, no retry.
- **accepted ≠ created ≠ posted**: 2xx without a verified voucher → `AWAITING_BUSY`; a voucher is stored only when actually returned, and treated as **posted (SUCCESS)** only when `voucherMeansPosted` (vendor-confirmed) is set.
- **Timeout/ambiguous → MANUAL_REVIEW, not retried** (`SEND_AMBIGUOUS`, `retryable:false`) — no duplicate submission; reconcile via outbox.
- **Deterministic external reference** preserved; **MES dispatch number passed through unchanged**; **credentials redacted** (never in captured metadata/logs/reports).
- **Not registered** in `selectConnector` (default `mock`; a `docbridge` value is not a case and would throw); **feature flags OFF**; not wired into boot/production selection.

## 5. Tests & actual results (Stage 5) — synthetic data only
Full backend regression after this milestone: **32 suites / 381 tests — all pass** (+15 vs the prior 366: 9 partner-identity + 6 chained-flow; +2 suites).

| Area | Suite | Count |
|---|---|---|
| Customer identity (service, DB-free) | `test/dispatch-partner-identity.test.js` | 9 |
| Chained flow loader→envelope→connector (DB-free) | `test/busy-sales-dispatch-flow.test.js` | 6 |
| Loader structured validation (DB-free) | `test/busy-dispatch-loader.test.js` | 11 |
| DocBridge sale mapping + connector outcomes (DB-free) | `test/busy-docbridge-sale.test.js` | 17 |

Scenario coverage across these suites (all passing): valid GREIGE; missing partner; invalid partner; missing item mapping; missing warehouse mapping; multiple lines; GST calculation & field mapping; missing BigNext configuration; authentication failure (401); timeout (ambiguous, no duplicate resend); unexpected (non-JSON) response; duplicate submission (deterministic envelope, no self-resend); API accepted **without** voucher (AWAITING_BUSY); confirmed voucher (SUCCESS only with vendor-confirmed semantics); and the invariant that **a failed/ambiguous outcome never marks a dispatch posted**.

### Isolated end-to-end (real modules, scratch DB)
On the rebuilt isolated PG18 scratch DB (`dhown_mes_scratch`, 127.0.0.1:55432, §7): seeded a CUSTOMER partner + fabric item + alphanumeric roll → real `dispatch.service.create` with `partner_id` → stored `partner_id` (customer_name preserved) → loader **READY** → `toSaleEnvelope` (type 9, item mapped, qty 50 / net 10000 / tax 500) → mock connector **AWAITING_BUSY**, auth redacted.

## 6. BigNext vendor readiness checklist (Stage 6)
**Documented facts** (from vendor docs, reports 44/45): base URL `https://docbridge.bignext.in`; `POST /api/documents/send/`; `sale`=9; Basic auth + `X-Organization-Id`; envelope `{document_type, receiver, payload}`; the Sale payload/item-entry field list in §3; polling via `GET /api/documents/outbox` (no webhook); receiver (sample org) UUID `8bb8dd87-3dce-4f02-a6cc-9ef7d84056f2` (must be confirmed for our org).

**Must be supplied / confirmed by vendor or management before a sandbox Sale:**
| Item | Status |
|---|---|
| API username / password (sandbox) | VENDOR — not in repo (use `request_credential`/secret store; never in source) |
| Organization ID (`X-Organization-Id`) | VENDOR/CONFIG |
| Receiver UUID for our org | VENDOR CONFIRMATION (do not reuse the sample) |
| Sandbox URL / test-company endpoint | VENDOR CONFIRMATION |
| Test company + financial year | MANAGEMENT/VENDOR |
| Customer ledger name-matching rules | VENDOR CONFIRMATION |
| Item master name-matching rules | VENDOR CONFIRMATION |
| Material-centre / location mapping (FG-STORE → BUSY MC name) | CONFIG (management) |
| UOM semantics (KG vs stocking unit) | VENDOR/MANAGEMENT |
| GST/tax model (CGST/SGST/IGST, inclusive/exclusive) | VENDOR CONFIRMATION |
| `transaction_tax_type` value | CONFIG (vendor-guided) |
| `transaction_series_name` value | CONFIG (vendor-guided) |
| Response schema + BUSY voucher number field | VENDOR CONFIRMATION (undocumented) |
| Idempotency / duplicate-submission behaviour | VENDOR CONFIRMATION (drives safe retry) |
| Cancellation / reversal procedure | VENDOR CONFIRMATION |

No email/contact was sent.

## 7. Database environment used
Isolated ephemeral **PostgreSQL 18** scratch cluster `dhown_mes_scratch`, `127.0.0.1:55432`, local `trust` auth, in-container data dir — **not** `dhown_mes`/`vdknits_mes`/production. Rebuilt this session (baseline schema → full `ensure*()` boot shape → `quality_inspections` legacy migration → `0001` roll_id migration). DB-free jest suites need no database.

## 8. Remaining limitations
- Frontend must send `partner_id` (separate project; report 50).
- Only **GREIGE/roll-sourced** dispatches reach READY; FG and YARN lines are intentionally blocked (no reliable item-master link) — a mapping gap, not a bug.
- No real HTTP client; connector not registered; flags OFF.
- Historical dispatches with NULL `partner_id` remain MANUAL_REVIEW (no backfill attempted).

## 9. Production rollout blockers
1. **Vendor/config items in §6** — chiefly receiver UUID, tax type, series, name-match rules, response/voucher schema, idempotency — none may be invented.
2. **roll_id migration not applied to production** (reports 48/49) — required for GREIGE dispatch to persist/join; apply via a scheduled, backed-up deploy.
3. **Frontend partner selection** not yet shipped.
4. **Real HTTP client + connector registration + flag enablement** — deliberately deferred to a later, separately-approved milestone; requires the §6 config and a supervised test-company dry run first.
5. **FG/YARN item identity** unresolved for those dispatch types.

## 10. BigNext questions (open)
Per reports 44/45 §9: exact party/item/location name-match semantics; documented response body and the BUSY voucher-number field; idempotency key / duplicate handling; cancellation/reversal; GST model; UOM handling; and confirmation of our org's receiver UUID and sandbox endpoint.

---
*Mock-only; connector not registered; no real HTTP client; no live BigNext call; no production DB/BUSY; isolated scratch DB only; two source files + two test files (new) on HEAD 0992212; reports 34–49 unchanged; uncommitted. Stop — awaiting approval and vendor configuration.*
