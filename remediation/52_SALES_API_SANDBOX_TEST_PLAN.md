# 52 — Sales API Sandbox Test Plan (BigNext DocBridge `sale` = 9)

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `51b0deb` (pushed).
**Planning only.** No application code changed; no HTTP/API request sent; no live auth; no BUSY voucher created; no DB access; no flag enabled; no connector registered; no commit/push of new changes; nothing staged. Scope strictly **Sales / DocBridge Sale type 9**. Grounded in actual repo content (the four committed Sales modules) and report 44's reading of the public docs. Purchase/inbound untouched. This is a new, uncommitted report.

---

## 1. Current implementation assessment (actual committed code, `2bf9bb0`/`51b0deb`)
- **`backend/src/lib/busy/sale-mapping.js`** — pure `mapDispatchToSale(dispatch, resolver, config)` → `{ ok, errors, unmapped, envelope }`. Builds the documented envelope; **refuses to invent** `receiver`, `transaction_tax_type`, `transaction_series_name` (emits `MISSING_*`), and emits `UNMAPPED_CUSTOMER/ITEM/LOCATION` when a resolver returns null. `transaction_type=9`, `transaction_number=dispatch_number` (unchanged). Line values from the dispatch (`weight_kg`→quantity, `rate_per_kg`→list_price/net_price, `taxable_value`→net_amount, `gst_rate`→tax_rate, `gst_amount`→tax_amount); `discount_percent` defaults 0.
- **`backend/src/lib/busy/dispatch-loader.js`** — read-only `loadDispatchForSale` + `toSaleEnvelope`. Parameterized SELECTs only; customer only via `partner_id→partners`; item only via `roll_id→rolls.fabric_item_id→items`; FG-STORE via `warehouses.code`; preserves KG and `dispatch_number`. Returns READY / MANUAL_REVIEW / INVALID with field-level reasons. **Only READY yields an envelope**; `toSaleEnvelope` blocks non-READY before any mapping/API.
- **`backend/src/lib/busy/adapters/docbridge-sale.js`** — outbound connector. Requires an **injected** `http` (no real client exists). Maps+validates **before** any send; classifies 2xx-no-voucher → `AWAITING_BUSY`, 2xx+voucher → stored but posted (`SUCCESS`) only when `voucherMeansPosted` is set; 401/403 → `AUTH_FAILED`; 4xx → `VALIDATION_FAILED`; 5xx → `SERVER_ERROR` (not retried); timeout/connection drop → `SEND_AMBIGUOUS` (not retried); non-JSON → `UNEXPECTED_RESPONSE`. `writes_directly_to_busy_db:false`. Credentials redacted. Not registered in `selectConnector`.
- **`backend/src/lib/busy/adapters/mock-docbridge-http.js`** — synthetic; never opens a socket; scenario-driven (`accepted`, `accepted_with_voucher`, `validation`, `auth`, `timeout`, `unexpected`); redacts `Authorization`.
- **Tests (committed, green now): 34 pass** — `busy-dispatch-loader` (11) + `busy-docbridge-sale` (17) + `busy-sales-dispatch-flow` (6). Full regression elsewhere: 32 suites / 381.

**Assessment:** MES-side Sale construction + safe outbound mocking are complete and tested. What is missing before a real sandbox request is **vendor configuration + a real HTTP client**, neither of which exists by design.

## 2. Documented API contract (report 44 §1, from `https://www.bignext.in/docs.html`)
- **Endpoint:** `POST https://docbridge.bignext.in/api/documents/send/`; read feeds `GET /api/documents/outbox` (what we sent), `GET /api/documents/inbox` (from trading partners, polled).
- **Auth:** HTTP **Basic** (`Authorization: Basic base64(USER:PASS)`) **plus** `X-Organization-Id`; `Content-Type: application/json`.
- **Envelope:** `{ document_type: "sale", receiver: "<fixed UUID>", payload: {…} }`. Documented fixed receiver sample: `8bb8dd87-3dce-4f02-a6cc-9ef7d84056f2` (must be confirmed for our org).
- **Sale payload (type 9):** `remarks?`, `party_name` (req, name), `item_entries[]` (req), `location_name` (req, name), `transaction_date` (req, `YYYY-MM-DD`), `transaction_type` (req, 9), `transaction_number` (req, unique, caller-supplied), `transaction_tax_type` (req, e.g. `Central-ItemWise`), `transaction_series_name` (req, e.g. `Main`).
- **Item entry (11):** `serial_no`, `item_name`, `quantity`, `list_price`, `discount_percent?`, `net_price`, `net_amount`, `tax_rate`, `tax_amount`, `description?`, `short_remarks?`.
- **Response/errors: NOT documented** (no body, no status codes, no voucher-number field). Idempotency, pagination, amendments, webhook: **not documented**; polling only. `status` filter values "shared at onboarding".

## 3. Complete Sale field mapping matrix
Legend: **DOC** = confirmed by BigNext docs · **MES** = available from MES · **CFG** = requires configuration · **VENDOR** = requires BigNext confirmation · **N/S** = not currently supported.

| Field | MES source (actual) | Classification |
|---|---|---|
| `document_type` = "sale" | constant | DOC |
| `receiver` (UUID) | `config.receiver` (not invented) | DOC (shape) · **CFG/VENDOR** (our org's value) |
| `payload.transaction_type` = 9 | constant | DOC |
| `payload.transaction_number` | `dispatch_challans.dispatch_number` | DOC · MES |
| `payload.transaction_date` | `dispatch_challans.dispatch_date` (YYYY-MM-DD) | DOC · MES |
| `payload.party_name` | `partners.company_name` via resolver | MES (now, via partner_id) · **VENDOR** (exact BUSY ledger name-match rule) |
| `payload.location_name` | FG-STORE → BUSY MC name via resolver | **CFG** (MC name map) · **VENDOR** (match rule) |
| `payload.remarks` | `dispatch_challans.notes` | DOC (opt) · MES |
| `payload.transaction_tax_type` | `config` (e.g. Central-ItemWise) | **CFG** · **VENDOR** (valid values + semantics) |
| `payload.transaction_series_name` | `config` (e.g. Main) | **CFG** · **VENDOR** (valid series) |
| `item.serial_no` | line index (1-based) | DOC · MES |
| `item.item_name` | `items.item_name` (roll path) via resolver | MES (roll-sourced) · **VENDOR** (item name-match) |
| `item.quantity` | `dispatch_items.weight_kg` | MES · **VENDOR** (is qty in KG? UOM semantics) |
| `item.list_price` | `dispatch_items.rate_per_kg` | MES · **VENDOR** (per-KG vs per-stocking-unit) |
| `item.discount_percent` | 0 (MES has none) | DOC (opt) · MES default |
| `item.net_price` | `rate_per_kg` when undiscounted | MES · **VENDOR** (is net_price per-unit net or line net?) |
| `item.net_amount` | `dispatch_items.taxable_value` (= weight×rate) | MES · **VENDOR** (inclusive/exclusive of tax?) |
| `item.tax_rate` | `dispatch_items.gst_rate` | MES · **VENDOR** (tax model) |
| `item.tax_amount` | `dispatch_items.gst_amount` | MES · **VENDOR** (CGST/SGST/IGST split?) |
| `item.description` | `dispatch_items.item_description` | DOC (opt) · MES |
| `item.short_remarks` | — | DOC (opt) · N/S (not mapped) |
| CGST/SGST/IGST split | — | N/S · **VENDOR** (not in documented contract) |
| Freight / other charges / round-off | `grand_total` vs Σ line `taxable_value` | N/S · **VENDOR** (no documented field) |
| HSN / GSTIN / UOM per line | `items`/`dispatch_items` have some | N/S in API · **VENDOR** (no documented fields) |
| BUSY voucher number (response) | — | N/S · **VENDOR** (response undocumented) |

**MES GST fields are not proof of BUSY tax semantics** — every tax row above carries a VENDOR flag.

## 4. Missing vendor / configuration prerequisites
| Prerequisite | Status |
|---|---|
| Sandbox URL / test-company endpoint | **VENDOR** (prod base URL is all that's documented) |
| Test credentials (Basic user/pass) | **VENDOR** — store via `request_credential`/secret store; **never in source/reports** |
| Secure secret storage | Use the environment secret mechanism; connector reads creds at call time, redacts in logs |
| `X-Organization-Id` (sandbox org) | **VENDOR/CFG** |
| Receiver UUID (our org) | **VENDOR** (do not reuse the sample) |
| Party (customer) name-match rules | **VENDOR** |
| Item name-match rules | **VENDOR** |
| Location/material-centre mapping (FG-STORE → BUSY MC) | **CFG** (management) · **VENDOR** (match rule) |
| GST model (CGST/SGST/IGST, inclusive/exclusive) | **VENDOR** |
| `transaction_tax_type` value | **CFG** (vendor-guided) |
| UOM semantics (KG vs stocking unit) | **VENDOR/CFG** |
| `transaction_series_name` | **CFG** (vendor-guided) |
| Response schema + voucher-number field | **VENDOR** |
| Idempotency / duplicate behaviour | **VENDOR** |
| Cancellation / reversal procedure | **VENDOR** |

## 5. Synthetic example payload (illustrative only — NOT to send)
Fully synthetic; no real customer/credential/voucher. Placeholders in angle brackets must come from vendor/config, not be invented.
```json
{
  "document_type": "sale",
  "receiver": "<VENDOR-CONFIRMED-RECEIVER-UUID>",
  "payload": {
    "remarks": "isolated sandbox test",
    "party_name": "<BUSY-LEDGER-NAME-FOR-TEST-CUSTOMER>",
    "location_name": "<BUSY-MATERIAL-CENTRE-FOR-FG-STORE>",
    "transaction_date": "2026-12-02",
    "transaction_type": 9,
    "transaction_number": "DC-26-27-001",
    "transaction_tax_type": "<VENDOR-CONFIRMED-e.g.-Central-ItemWise>",
    "transaction_series_name": "<VENDOR-CONFIRMED-e.g.-Main>",
    "item_entries": [
      { "serial_no": 1, "item_name": "<BUSY-ITEM-NAME-FOR-COTTON-30S>",
        "quantity": 50, "list_price": 200, "discount_percent": 0,
        "net_price": 200, "net_amount": 10000, "tax_rate": 5, "tax_amount": 500,
        "description": "Roll #DHM-SJ03-COT-G24-20261202-A-001" }
    ]
  }
}
```
Request headers (synthetic creds only; a dummy in the required format, never a real key):
`Authorization: Basic <base64 sandbox user:pass>` · `X-Organization-Id: <sandbox org id>` · `Content-Type: application/json`.

## 6. Sandbox test cases & expected outcomes
All to be run **only after go/no-go (§9) is met**, against the **sandbox/test company**, with synthetic data. "Accepted" = HTTP 2xx; "posted" = a BUSY voucher actually exists (verify independently, §7).

| # | Case | Input | Expected |
|---|---|---|---|
| 1 | Auth success | valid sandbox Basic + org id | 2xx; request reaches API |
| 2 | Auth failure | wrong/absent creds | 401/403 → connector `AUTH_FAILED`, not retried |
| 3 | Valid Sale | READY dispatch, full config | 2xx accepted → `AWAITING_BUSY` (until voucher confirmed) |
| 4 | Missing/invalid party | unresolved `party_name` | mapping `UNMAPPED_CUSTOMER` → **no API call**; or API 4xx if vendor rejects name |
| 5 | Missing/invalid item | unresolved `item_name` | mapping `UNMAPPED_ITEM` → **no API call**; or API 4xx |
| 6 | Invalid tax config | missing `transaction_tax_type`/series/receiver | mapping `MISSING_*` → **no API call** |
| 7 | Document acceptance | valid Sale | 2xx; appears in `GET /outbox` |
| 8 | Actual voucher verification | after #7 | BUSY test company shows the voucher (§7) — the real success signal |
| 9 | Duplicate submission | re-send same `transaction_number` | per vendor: dedup/reject/duplicate — **record which**; connector sends a byte-identical envelope so MES never self-duplicates |
| 10 | Timeout / 5xx / ambiguous | simulated timeout, slow, or 5xx | timeout/connection → `SEND_AMBIGUOUS`; 5xx → `SERVER_ERROR`; both **not retried**; reconcile via `/outbox` |
| 11 | Retry without duplicate voucher | after an ambiguous #10 | confirm via `/outbox` first; only resend if absent; verify **exactly one** voucher in BUSY |
| 12 | Reconciliation | after #8 | dispatch `weight_kg`/`taxable_value`/`gst_amount` equal the BUSY voucher's qty/taxable/GST |

Cases 2–6, 9(shape), 10 are already proven against the **mock** (34 tests). Cases 1,7,8,11,12 need the live sandbox + vendor answers.

## 7. Independent BUSY voucher verification (acceptance ≠ posting)
HTTP 2xx only means DocBridge accepted the envelope. Independent evidence that a voucher was **created/posted** in the BUSY test company:
1. **`GET /api/documents/outbox`** filtered by `transaction_type=9` — find our `transaction_number`; capture whatever `status`/voucher field it returns (values per vendor).
2. **In the BUSY test company directly** (by the accountant, not via this integration): confirm a Sale voucher exists with the matching number/party/date and line totals.
3. **Reconcile fields:** BUSY voucher qty = dispatch `weight_kg`; taxable = `taxable_value`; GST = `gst_amount`.
Only when (2)+(3) hold is the dispatch "posted". The connector must keep `AWAITING_BUSY` until this is confirmed, and store the BUSY voucher number only when actually returned.

## 8. BigNext vendor questions (Sales-specific, before live sandbox)
1. Sandbox/test-company base URL, org id, and test credentials?
2. Our org's **receiver UUID** (is the documented one a shared default or per-org)?
3. `POST /send` **response schema** (success + error), HTTP status codes, and does it return the **BUSY voucher number**?
4. Allowed `status` values on `/outbox` and their meaning (accepted vs created vs posted)?
5. **Idempotency:** same `transaction_number` twice — dedup, reject, or duplicate? Idempotency key?
6. Party/item/location **name-match rules** (exact? case? must pre-exist? unmatched handling)?
7. **Tax model:** is `tax_rate`/`tax_amount`+`transaction_tax_type` sufficient, or are CGST/SGST/IGST/ledgers needed? Valid `transaction_tax_type` values?
8. **UOM:** is `quantity` sent in KG acceptable, or must it be the item's BUSY stocking unit? Is `list_price`/`net_price` per that unit?
9. `net_price` vs `net_amount` semantics (per-unit net vs line net; tax-inclusive?).
10. **Cancellation/reversal** of a sent Sale, and **amendment** support?
11. Valid `transaction_series_name` values for Sales?
12. Rate limits / recommended poll interval for `/outbox`.

## 9. Go / No-Go criteria for the FIRST sandbox request
**GO only when ALL hold:**
1. Vendor provides **sandbox** URL, org id, and **test credentials** (stored in the secret store, never source). 
2. **Receiver UUID** for our org confirmed.
3. `transaction_tax_type`, `transaction_series_name`, and **FG-STORE→BUSY MC** name confirmed/configured.
4. **Party + item name-match rules** confirmed; a synthetic test customer + test item exist in the **test company** with known names.
5. **Response schema + voucher-number field** and **`status` meanings** confirmed (so acceptance vs posting is distinguishable).
6. **Idempotency/duplicate** behaviour confirmed (so retry is safe).
7. A **real HTTP client** is implemented behind the injected-`http` seam and unit-tested against the mock, under separate approval — **still not registered in `selectConnector`; flags OFF**; used only against the sandbox.
8. Explicit management approval to execute against the test company.

**NO-GO (do not send) if any of 1–6 is unanswered**, if only production (not sandbox) is available, if credentials would live in source, or if acceptance cannot be distinguished from posting. Until GO, the connector stays mock-only.

### Controlled first-run procedure (once GO)
One synthetic GREIGE dispatch (isolated DB) → loader READY → one Sale to the **test company** → poll `/outbox` → verify the single voucher in BUSY (§7) → reconcile (§6 #12) → document the real response schema, then stop and report before any second send.

---
*Planning only; no API request, no live auth, no BUSY voucher, no DB change, no deployment, no flag, no connector registration, no commit/push, nothing staged. Sales scope only; Purchase/inbound untouched; reports 34–51 unmodified. New uncommitted file.*
