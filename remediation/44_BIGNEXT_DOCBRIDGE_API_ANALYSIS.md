# 44 — BigNext DocBridge Document API — Documentation Analysis

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **Baseline:** `421f180`.
**Documentation analysis only.** No source/schema/env change; no API request to the integration endpoint; no BUSY connection; no commit/push; no feature flag enabled. Only the **public docs page** `https://www.bignext.in/docs.html` was read (via the allow-listed docs host). This is a **new, uncommitted** report; no existing file was modified.

**Labelling:** `[DOC-FACT]` = stated in the documentation · `[INFERENCE]` = architectural reading of the facts · `[UNANSWERED]` = not in the docs / needs vendor confirmation.

---

## 1. API architecture `[DOC-FACT]`
- **Product:** "DocBridge Document API" — create/send business documents to BUSY **through DocBridge**, plus two read feeds.
- **Base URL:** `https://docbridge.bignext.in`
- **Endpoints:**
  - `POST /api/documents/send/` — send/create a document (the `document_type` decides which).
  - `GET /api/documents/outbox` — "documents your organization has **sent**" (confirm/reconcile what was pushed).
  - `GET /api/documents/inbox` — "documents your organization has **received** … sent to you by your **trading partners**. **Poll it** to pick up incoming orders, invoices and returns."
- **Auth:** HTTP **Basic (Base64 `USERNAME:PASSWORD`)** via `Authorization` header, **plus** `X-Organization-Id` header (unique org id provided at onboarding). `Content-Type: application/json` on POST.
- **Organization ID:** `X-Organization-Id` header on every request.
- **Receiver ID:** a **fixed** UUID in the envelope — `8bb8dd87-3dce-4f02-a6cc-9ef7d84056f2` ("Fixed receiver ID for the integration").
- **Envelope (JSON):** `{ document_type (string, req), receiver (UUID, req, fixed value above), payload (object, req) }`.
- **Document types + transaction_type codes:** `sale_order`=12, `sale`=9, `sale_return`=3, `purchase_order`=13, `purchase`=2, `purchase_return`=10.
- **Payload (all six share this header shape):** `remarks` (opt), `party_name` (req — customer or supplier **name**), `item_entries[]` (req), `location_name` (req — branch/warehouse **name**), `transaction_date` (req, `YYYY-MM-DD`), `transaction_type` (req, int code), `transaction_number` (req — "**unique** transaction/bill number", caller-supplied), `transaction_tax_type` (req, e.g. `Central-ItemWise`), `transaction_series_name` (req, e.g. `Main`).
- **Item entry (11 fields):** `serial_no`(req), `item_name`(req, **name**), `quantity`(req), `list_price`(req), `discount_percent`(opt), `net_price`(req), `net_amount`(req), `tax_rate`(req), `tax_amount`(req), `description`(opt), `short_remarks`(opt).
- **Read feeds query params:** `status` (opt; "accepted values shared at onboarding") and `transaction_type` (opt, int). **No pagination / date-range / cursor documented.**
- **Response / errors:** **NOT documented.** No success/error body, no HTTP status codes, no example response is shown for `send`, `outbox` or `inbox`. `[UNANSWERED]`

## 2. Direction of integration — the key finding
Our approved rules: **Purchase originates in BUSY → MES**; other operational/inventory transactions **MES → BUSY**.
- **MES → BUSY (create in BUSY): `[DOC-FACT]` fully supported** by `POST /send` for all six document types (incl. `purchase`). The API's native strength is **pushing documents into BUSY**.
- **BUSY → MES (read Purchase vouchers created in BUSY): `[UNANSWERED]` — NOT established.** The only read feeds are `outbox` (**documents *you* sent**) and `inbox` (**documents *received from trading partners***). The docs describe DocBridge as a **document exchange between organizations**, not a "read the vouchers that exist inside *our own* BUSY company" API. **Whether `inbox` surfaces Purchase vouchers created inside DHOWN's own BUSY by the accountant (our BUSY→MES case) is not stated.** `[INFERENCE]` `inbox` looks like inter-partner EDI (a supplier sends you a doc), which is a different concept from "the DHOWN accountant posts a purchase voucher in BUSY and MES pulls it."
- **Per the task's explicit caution:** the `POST purchase` endpoint does **not** provide inbound Purchase retrieval — it *creates* a purchase in BUSY. Reading BUSY-origin purchases depends on `inbox` semantics, which are **unconfirmed**.
- **Material tension for management/vendor:** the documented API makes **MES→BUSY purchase creation** easy, which is the *opposite* of our "purchase originates in BUSY" rule. Either (a) the DHOWN purchase is genuinely created in BUSY first and MES reads it via `inbox` (needs confirmation that inbox returns BUSY-internal vouchers), or (b) the intended model is MES-creates-purchase-in-BUSY (which contradicts doc 37's D5 ownership). **This must be resolved before any build.**

## 3. Coverage against our requirements
| Requirement | Status | Evidence / note |
|---|---|---|
| Purchase (create) | **DOCUMENTED** | `document_type=purchase`, tt `2`, POST send |
| Purchase Order | **DOCUMENTED** | `purchase_order`, tt `13` |
| Purchase Return | **DOCUMENTED** | `purchase_return`, tt `10` |
| Sales | **DOCUMENTED** | `sale`, tt `9` |
| Sales Return | **DOCUMENTED** | `sale_return`, tt `3` (Sale Order `12` also present) |
| Vendor & item master mapping | **PARTIALLY** | referenced by **name** (`party_name`, `item_name`) in payload; **no master read/write API, no ID mapping** documented |
| Warehouse / material-centre mapping | **PARTIALLY** | `location_name` (string) in payload; no material-centre master API |
| Tax & GST details | **PARTIALLY** | item `tax_rate`/`tax_amount` + header `transaction_tax_type` (e.g. `Central-ItemWise`); **CGST/SGST/IGST split not shown**, no tax-ledger detail |
| BUSY voucher number preservation | **NOT DOCUMENTED** | payload carries *your* `transaction_number`; whether BUSY returns its own voucher no. is not shown |
| Original voucher references | **PARTIALLY** | caller supplies `transaction_number`/`transaction_series_name`; BUSY-side reference return not documented |
| Idempotency | **NOT DOCUMENTED** → **REQUIRES VENDOR CONFIRMATION** | `transaction_number` is called "unique" but no dedup behaviour stated |
| Duplicate detection | **NOT DOCUMENTED** | — |
| API response IDs | **NOT DOCUMENTED** | no response schema at all |
| Posting confirmation | **PARTIALLY** → **REQUIRES VENDOR CONFIRMATION** | `outbox` has a `status` filter, but the status **values and their meaning (accepted vs created vs posted) are "shared at onboarding"**, not in the docs |
| Amendments / cancellations / deletions | **NOT DOCUMENTED** | only create/send shown |
| Pagination / historical retrieval | **NOT DOCUMENTED** | feeds filter only by `status` + `transaction_type`; no page/cursor/date range |
| Webhooks or polling | **polling DOCUMENTED, webhooks NOT** | inbox: "**Poll it** to pick up incoming…"; no webhook/callback documented |

## 4. Comparison with existing remediation docs
- **vs 35 (vendor intake):** the docs answer several [M] items — **auth** (Basic + `X-Organization-Id`), **endpoints** (one POST send + GET outbox/inbox), **polling** (yes; no webhook). They **leave unanswered**: response schema/IDs, mandatory-field completeness beyond the examples, idempotency, pagination/history, and — critically — **a read API for BUSY-internal Purchase vouchers**.
- **vs 37 (ownership matrix):** direct tension (see §2). The API supports MES→BUSY **purchase creation**; our rule is purchase **originates in BUSY**. D5/ownership needs re-confirmation against what `inbox` actually returns.
- **vs 38 / 40 (schema mapping):** those were built from the **XML export** (`Purcs/Sale`, `VchNo`, `AutoVchNo`, `OriginalID`, `MC`, `ItemEntries/ItemDetail`). **The DocBridge API uses a different, name-based schema** (`party_name`, `item_name`, `location_name`, `transaction_number`, `transaction_series_name`, `transaction_tax_type`; item `serial_no/list_price/net_price/net_amount/tax_rate/tax_amount`). **Masters are referenced by name, not by BUSY id** — so the id↔id `busy_master_mapping` assumption and `OriginalID` correlation in docs 38/40 **do not match the API**. Mapping must be re-derived against this API envelope (name-based).
- **vs 41 (readiness):** the built reliability layer (deterministic `external_reference`, `UNIQUE(external_reference)` idempotency, audit, reconciliation) remains useful, but the API documents **no** server-side idempotency or response id, so MES-side idempotency stays essential and cannot yet be anchored to a BUSY-returned id.
- **vs 43 (Stage A inbound Purchase):** Stage A built a mock **inbound read** adapter (`readPurchases/readPurchase`). The real API **does** offer a GET read feed (`inbox`, polled, filterable by `transaction_type`) — so an inbound read mechanism exists in shape. **But** (a) it is unconfirmed whether `inbox` returns DHOWN's own BUSY-created purchases, and (b) the read/response schema is name-based and undocumented. Stage A's envelope/mapping and its connector `readPurchases` semantics would need revision to the real `inbox` model. (The Critical/High defects from the Stage A review — invalid `INGESTED` status, shared-queue direction guard — still stand.)

## 5. Vendor clarification questions for BigNext
1. **Read of BUSY-created purchases:** Does `GET /inbox` return **Purchase vouchers created inside our own BUSY company** (our accountant's entries), or only documents a **trading partner** sent us via DocBridge? If the former, how is a BUSY-internal purchase surfaced to our org's inbox?
2. **Historical retrieval & pagination:** Can we retrieve **historical** vouchers, and how are large result sets paged (date range? cursor? page size)? The feeds show only `status`/`transaction_type` filters.
3. **New/updated notifications:** Is there any **webhook/callback**, or is **polling** `inbox`/`outbox` the only mechanism? Recommended poll interval / rate limits?
4. **Response body:** What exactly does `POST /send` return — a document id, the **BUSY voucher number**, BUSY's internal id, or only an acknowledgement? Please share the **success and error response schemas** and HTTP status codes.
5. **Posting status:** What are the allowed `status` values and what does each guarantee — **accepted / created-in-BUSY / posted**? (Docs defer these to onboarding.)
6. **Idempotency / duplicates:** If the same `transaction_number` (or the same payload) is sent twice, what happens — rejected, deduped, or duplicated? Is there an idempotency key?
7. **Amendments / cancellations / deletions:** Are updates, cancellations or voids of a previously sent document supported, and how?
8. **Masters:** Are vendor/customer, item and location/material-centre **masters readable or writable** via API? Since payloads use **names**, what are the exact matching rules (must the name pre-exist in BUSY exactly? case sensitivity? how are unmatched names handled)?
9. **Tax model:** Is GST only `tax_rate`/`tax_amount` + `transaction_tax_type`, or can CGST/SGST/IGST and tax ledgers be specified? What `transaction_tax_type` values are valid?
10. **Field completeness:** Beyond the published examples, what **additional / conditional** payload fields exist (e.g., GSTIN, HSN, unit of measure, batch, e-invoice/e-way bill)? The item entry shows no HSN/unit fields.
11. **Test environment:** Is there a **sandbox / test organization** for integration testing (never production)?

## 6. Recommendation on Stage A
**HOLD Stage A inbound Purchase as-is; do not enable; do not commit it as production-ready.** Reasons:
- The core premise of our BUSY→MES Purchase flow — a **read API that returns BUSY-created Purchase vouchers** — is **not confirmed** by this documentation (`inbox` is "documents received from trading partners," semantics unconfirmed — §2). Until BigNext answers Q1/Q2/Q4/Q5, we cannot know the real read contract.
- The real API schema is **name-based** and the **response is undocumented**, so Stage A's mock envelope, its `busy_id→dhown_id` mapping, and `OriginalID` correlation would need **revision** to match `inbox` once confirmed.
- The Stage A **Critical/High defects** (invalid `INGESTED` queue status; outbound queue lacks a direction guard) remain unresolved and must not be shipped.

**Keep (do not delete) the Stage A scaffolding** — the replaceable connector interface, the mock-first approach, and the MES-side idempotency/audit/mapping reuse are still the right shape; they simply need re-pointing at the confirmed `inbox` read model and the real (name-based) envelope. **Revise after** BigNext confirms Q1–Q5 and provides a sandbox.
- Separately, management + BigNext must resolve the **direction tension** (§2): confirm that purchases are created in BUSY and read out (BUSY→MES), versus the API's native MES→BUSY create path — this affects doc 37's ownership rules.

---
## Separation of facts / inference / unanswered
- **Facts** are only what the docs state (§1, §3 "DOCUMENTED" rows, the code/field lists).
- **Inferences** (§2 EDI reading of inbox; schema mismatch with 38/40) are labelled and flagged for confirmation.
- **Unanswered** items are the vendor questions (§5) and every "NOT DOCUMENTED / REQUIRES VENDOR CONFIRMATION" row.

*No code/schema/env change; no API call to the integration endpoint; no BUSY connection; no commit/push; no flag enabled. New uncommitted file only.*
