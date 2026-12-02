# 45 — MES Sales/Dispatch → BUSY (BigNext DocBridge) Readiness

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **Baseline:** `421f180`.
**Mock-first, outbound only (MES → BUSY `sale`, type 9).** No production BUSY, no production credentials/data, no live DocBridge call, no deploy, no commit/push, no feature flag enabled, no change to the ownership matrix, original MES install untouched. Scope strictly **Sales/Dispatch** — no Purchase / Purchase Order / Purchase Return / Sales Return; the paused Stage A inbound-Purchase work was not touched.

**Field-classification key:** `EXACT` · `TRANSFORMED` · `DEFAULT REQUIRED` · `NOT AVAILABLE` · `VENDOR CONFIRMATION REQUIRED`.

## 1. Verified MES source workflow & schema `[VERIFIED IN SOURCE]`
- **Header `dispatch_challans`:** `dispatch_id` PK, `dispatch_number` (unique), `customer_name`, `partner_id`→`partners`, `dispatch_date`, `dispatch_type`, `total_weight_kg`, `total_taxable_value`, `total_gst`, `grand_total`, `vehicle_number`, `status`, `notes`, `created_by`.
- **Lines `dispatch_items`:** `dispatch_id`→challan (CASCADE), `fg_id`→`finished_goods`, `weight_kg`, `rate_per_kg`, `gst_rate`, `taxable_value`, `gst_amount`, `line_total`, `fabric_type`, `color_name`, `item_description`, `roll_id`, `lot_id`. **No `item_id`→`items` FK, no unit column, no warehouse/location column** on dispatch.
- **Route:** `backend/src/routes/dispatch.routes.js` → `POST /api/dispatch` (`requireRole('SUPERVISOR')`), number via injected `nextSeq`, `postToLedger`/`autoInvoice`; wraps `busyEvents.captureMw('dispatch')`.
- **Existing BUSY wiring:** `operational-events.js` workflow `dispatch` = `{entity_type:TRANSACTION, operation:DISPATCH, direction:MES_TO_BUSY, bidirectional:false}`; **flag OFF by default**. Capture payload is **thin**: `{dhown_entity_id: dispatch_number, customer, dispatch_type}` — **not enough to build a sale** (no lines/amounts/tax). → see §4 gap.
- **Outbound connector contract** (`connector.js`): `capabilities, health, listMasters, pushDocument, getDocumentReference, getPostingStatus`; `assertConnector` forbids direct BUSY-DB writes. Queue (`queue.js`) gives `UNIQUE(external_reference)` idempotent enqueue, atomic claim, backoff, append-only `busy_audit_log`, `busy_reconciliation`. Identity (`identity.js`) = `origin:entity_type:dhown_entity_id:operation`.

## 2. BigNext documented API facts `[DOC-FACT]` (docs.html, re-derived for the name-based JSON API)
- `POST https://docbridge.bignext.in/api/documents/send/`; Basic auth + `X-Organization-Id`; JSON envelope `{document_type, receiver, payload}`.
- `document_type='sale'`, `transaction_type=9`; fixed `receiver` UUID `8bb8dd87-…56f2`.
- Payload (name-based): `remarks?`, `party_name`, `item_entries[]`, `location_name`, `transaction_date (YYYY-MM-DD)`, `transaction_type`, `transaction_number`, `transaction_tax_type` (e.g. `Central-ItemWise`), `transaction_series_name` (e.g. `Main`).
- Item entry (11): `serial_no, item_name, quantity, list_price, discount_percent?, net_price, net_amount, tax_rate, tax_amount, description?, short_remarks?` — **no unit field, no HSN, no GSTIN**.
- **Response body NOT documented**; `GET outbox` (your sent docs, filters `status`/`transaction_type`) is the only confirm/reconcile path; no pagination/date filter documented; polling only (no webhook).

## 3. Field mapping table (MES dispatch → DocBridge sale)
| DocBridge field | MES source | Classification | Note |
|---|---|---|---|
| `document_type='sale'` | constant | **EXACT** | documented |
| `transaction_type=9` | constant | **EXACT** | documented |
| `receiver` | config | **VENDOR CONFIRMATION REQUIRED** | published UUID may be example-specific — confirm ours |
| `transaction_number` | `dispatch_number` | **EXACT** | MES voucher no. carried **unchanged** |
| `transaction_date` | `dispatch_date` | **EXACT** | format `YYYY-MM-DD` |
| `party_name` | `partners.company_name` / `customer_name` resolved to BUSY ledger name | **TRANSFORMED** + **VENDOR CONFIRMATION** | API matches by **name**; exact BUSY ledger name/match rules unconfirmed |
| `location_name` | — (no warehouse on dispatch) | **NOT AVAILABLE** → **VENDOR CONFIRMATION** | must derive a BUSY material-centre name; source field absent in dispatch |
| `transaction_tax_type` | — | **VENDOR CONFIRMATION REQUIRED** | GST classification (intra/inter-state, inclusive/exclusive) — accounting-critical, not invented |
| `transaction_series_name` | — | **VENDOR CONFIRMATION REQUIRED** | which BUSY series to post under |
| item `serial_no` | line index | **EXACT** | |
| item `item_name` | `finished_goods`/`fabric_type`/`item_description` resolved | **TRANSFORMED** + **VENDOR CONFIRMATION** | no `items` FK on dispatch; name-match rules unconfirmed |
| item `quantity` | `weight_kg` | **TRANSFORMED** | dispatch qty is weight in **KG**; **no unit field in API** |
| (unit of measure) | implicit KG | **NOT AVAILABLE** → **VENDOR CONFIRMATION** | API item entry has no unit field — how is UOM conveyed? |
| item `list_price` | `rate_per_kg` | **TRANSFORMED** | |
| item `net_price` | `rate_per_kg` (no separate MES net_price) | **DEFAULT REQUIRED** | equals list price when undiscounted |
| item `discount_percent` | — | **DEFAULT REQUIRED** (0) | MES dispatch has no per-line discount (non-accounting-critical default) |
| item `net_amount` | `taxable_value` | **TRANSFORMED** | |
| item `tax_rate` | `gst_rate` | **TRANSFORMED** | |
| item `tax_amount` | `gst_amount` | **TRANSFORMED** | accounting-critical — taken from MES, never computed/guessed |
| item `description` | `item_description` | **TRANSFORMED** | |
| item `short_remarks` | — | **NOT AVAILABLE** | optional |

## 4. Unsupported / ambiguous fields & gaps
- **Capture payload gap:** the current `dispatch` capture stores only `{dispatch_number, customer, dispatch_type}`. To build a sale the connector needs the **full dispatch (lines/amounts/tax/location)** — so either enrich the capture payload or have the connector load the dispatch by `dispatch_number` at push time. (The connector supports an injected `dispatchLoader`; wiring is a future change.)
- **Unit of measure:** no API field → `VENDOR CONFIRMATION`.
- **GST model:** API exposes only item `tax_rate`/`tax_amount` + header `transaction_tax_type`; **CGST/SGST/IGST split, inclusive vs exclusive, and intra/inter-state determination are unconfirmed** → `VENDOR CONFIRMATION`. We pass MES `gst_rate`/`gst_amount` verbatim and do **not** invent tax.
- **Freight / other charges / round-off:** no documented fields; MES `grand_total` may differ from Σ`line_total` by round-off → `NOT AVAILABLE`/`VENDOR CONFIRMATION` (how to convey).
- **Partial dispatches:** each dispatch is its own `transaction_number`; multiple partial dispatches → multiple sales (no documented link to an order) — acceptable but note reconciliation.
- **Multiple item lines:** supported (`item_entries` array) — OK.
- **Response / voucher / idempotency:** undocumented → `VENDOR CONFIRMATION` (see §7).

## 5. Code changes made (new files only; nothing existing modified, nothing wired to boot)
- `backend/src/lib/busy/sale-mapping.js` — pure MES-dispatch→sale mapping + validation (name-based; never invents accounting-critical fields).
- `backend/src/lib/busy/adapters/mock-docbridge-http.js` — synthetic mock of the DocBridge HTTP endpoint (no sockets; the **only** http client provided — no real client shipped, so no live call is possible by default). Redacts `Authorization`.
- `backend/src/lib/busy/adapters/docbridge-sale.js` — replaceable outbound `DocBridgeSaleConnector` implementing the existing connector contract; maps+validates before any send; classifies accepted/created/posted distinctly; duplicate-safe on timeouts.
- `backend/test/busy-docbridge-sale.test.js` — 17 mock tests.
- `remediation/45_…md` — this report.
- **Not done (by design):** the adapter is **not registered** in `selectConnector` (that would edit `connector.js`) and **not wired** into any route/boot; no flag enabled; no real HTTP client.

## 6. Mock test results
`npx jest test/busy-docbridge-sale.test.js` → **17 passed / 17** (the 15 required cases + credential-redaction + missing-config). Full regression `npm test` → **355 passed / 355** (29 suites; 338 prior + 17 new), 0 failed/skipped. **No real DocBridge endpoint contacted.**
Mapped cases: valid single/multi-item; missing customer/item/location mapping (permanent, no API call); invalid quantity/price (no API call); GST/tax mapping fidelity; timeout (ambiguous, **not retried**); duplicate (deterministic envelope; no self-resend); auth failure; validation failure; unexpected response; accepted-without-voucher → **AWAITING_BUSY** (not SUCCESS); voucher returned → stored, SUCCESS only when vendor-confirmed posted-semantics; failed calls **never** report SUCCESS/posted.

## 7. Security & idempotency assessment
- **No direct BUSY DB write** (capability false). **Credentials** supplied via `config`/secret store at call time, never logged (mock redacts `Authorization`). Real HTTP client intentionally absent → **no live call without an approved change**.
- **Deterministic external reference** `MES:TRANSACTION:<dispatch_number>:DISPATCH`; **queue `UNIQUE(external_reference)`** dedups enqueue; identical input → identical envelope (tested).
- **Accepted ≠ created ≠ posted:** 2xx without a verified voucher → `AWAITING_BUSY`; voucher stored only when actually returned; `SUCCESS/posted` only if `voucherMeansPosted` (vendor-confirmed). `getPostingStatus` reports `ACCEPTED_UNCONFIRMED` — a failure can never mark the dispatch posted.
- **Duplicate safety:** because BigNext idempotency is **unconfirmed**, timeouts/ambiguous/5xx are **not auto-retried** — they go to MANUAL_REVIEW for **outbox reconciliation**, avoiding a duplicate sale. Validation/auth are permanent (no retry). Only a clear pre-send network failure would be safely retryable.
- **MES voucher number unchanged**; source document identity (`dispatch_number`) preserved end-to-end.
- **Residual risk:** a lost response after BUSY actually created the sale requires **manual outbox reconciliation** (we do not auto-resend) until the vendor confirms an idempotency key.

## 8. Test-company readiness checklist (Stage 5 — DO NOT EXECUTE; supervised later)
| Prerequisite | Needed |
|---|---|
| Credentials | DocBridge Basic-auth `USERNAME:PASSWORD` (test), via secure secret flow — never in source/chat |
| Organization ID | test `X-Organization-Id` |
| Receiver UUID | confirmed receiver for our org (not assumed from the example) |
| Test company + FY | a **non-production** BUSY test company and the financial year |
| Customer master | the sale's `party_name` must pre-exist in BUSY (exact name) |
| Item master | each `item_name` must pre-exist (exact name) |
| Material centre | the `location_name` must pre-exist |
| Sample sales doc | one synthetic single-line dispatch (small qty/amount) |
| Expected result | the BUSY voucher the sale should create (type/series/number) + how to read it back (outbox) |
| Reversal/cancellation | the agreed procedure to cancel/delete the test voucher in BUSY if wrong (vendor + accountant) |
Gate: run only after BigNext answers §9 and provides a sandbox; one document, supervised, verify in BUSY, then reconcile.

## 9. Outstanding BigNext questions (sales-specific)
1. Our org's **receiver UUID** and test **credentials/Organization-Id**.
2. **Name matching:** must `party_name`/`item_name`/`location_name` pre-exist in BUSY exactly? case sensitivity? behaviour on no-match?
3. **Unit of measure:** how is UOM (we dispatch in KG) conveyed, since the item entry has no unit field?
4. **GST:** is it only `tax_rate`/`tax_amount` + `transaction_tax_type`, or CGST/SGST/IGST? inclusive vs exclusive? valid `transaction_tax_type` values and how intra/inter-state is decided?
5. **`transaction_series_name`:** valid values for our company.
6. **Freight / other charges / round-off:** how are these conveyed (no documented fields)?
7. **Response body:** does `send` return the **BUSY voucher number** and an **internal id**? Please share success/error schemas and HTTP codes.
8. **Status meaning:** does a 2xx mean **accepted**, **created**, or **posted**? What `status` values does `outbox` return?
9. **Idempotency:** resending the same `transaction_number`/payload — rejected, deduped, or duplicated? Is there an idempotency key?
10. **Cancellation:** how to cancel/correct a wrongly-sent sale.
11. **Sandbox/test company** availability.

---
*New uncommitted files only; docs 34–44 untouched; no production/live/deploy/commit; ownership matrix unchanged; Stage A inbound Purchase not touched. Stop before any live API request or test-company posting — awaiting approval.*
