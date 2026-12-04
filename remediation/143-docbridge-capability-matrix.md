# 143 — BigNext DocBridge Capability Matrix

**Milestone:** 111 (BUSY 21 Manufacturing & Job-Work Integration) · **Date:** 2026-12-03
**Branch:** claude/mes-busy-remediation · **HEAD:** 4b95b37 (uncommitted work preserved)

> **Headline result:** The verified DocBridge contract supports **only six commercial
> document types** (sale, sale order, sale return, purchase, purchase order, purchase
> return) as JSON pushes with **name-based** masters and an **undocumented response
> body**. **None** of the manufacturing/job-work capabilities this milestone requires —
> job-work material issue/receipt, BOM transfer, Work Center, Material Center,
> shift-wise production vouchers — exist in the documented contract. There is also **no
> sandbox, no credentials and no `X-Organization-Id`** provisioned, so no live result
> can be verified. **Per the milestone's own §2/§13 stop-conditions, the live
> manufacturing-integration build is STOPPED and reported, not simulated.**

## 1. Source of truth for this matrix

Everything below is grounded in the project's prior, dated analysis — not re-invented:

- **`remediation/44_BIGNEXT_DOCBRIDGE_API_ANALYSIS.md`** — analysis of the *public* docs
  page `https://www.bignext.in/docs.html` (the only published source). Labels every fact
  `[DOC-FACT]` / `[INFERENCE]` / `[UNANSWERED]`.
- **`remediation/53_BIGNEXT_SALES_API_VENDOR_QUESTIONNAIRE.md`** — the still-open vendor
  questionnaire (sandbox, org-id, receiver UUID, credentials, response schema, voucher
  return, idempotency, amend/cancel — all `[CLARIFY]`, unanswered).
- **`remediation/70_PURCHASE_SALES_RETURN_DOCBRIDGE_SCOPE.md`** — "**No DocBridge document
  type for job-work issue; do not invent.**"
- **`backend/src/lib/busy/adapters/mock-docbridge-http.js`** — the **mock** HTTP adapter;
  its header states responses are **SIMULATED** "because the vendor docs do not publish
  response bodies," and that **no real HTTP client exists**, so no live call can occur.

No DocBridge XML samples, no sandbox endpoint, and no credentials were found in the repo
or supplied with this milestone. `backend/tests/fixtures/busy-comp0004.json` is from the
**read-only accounting bridge** (a Busy `.bds` Access-DB extractor) — it is accounting
data (chart of accounts / TB / P&L), not a DocBridge write sample, and MES explicitly
does **not** build accounting.

## 2. Verified contract (what DocBridge *does* document) `[DOC-FACT]`

- **Transport:** JSON over HTTPS. **Not XML.** `POST https://docbridge.bignext.in/api/documents/send/`,
  plus read feeds `GET /api/documents/outbox` and `GET /api/documents/inbox` (polling).
- **Auth:** HTTP Basic + header `X-Organization-Id` (value provided "at onboarding" — **not
  provisioned**). `Content-Type: application/json`.
- **Envelope:** `{ document_type, receiver (fixed UUID 8bb8dd87-…-9ef7d84056f2), payload }`.
- **Document types (the only six):** `sale`=9, `sale_order`=12, `sale_return`=3,
  `purchase`=2, `purchase_order`=13, `purchase_return`=10.
- **Payload header:** `remarks?`, `party_name`, `item_entries[]`, `location_name`,
  `transaction_date`, `transaction_type`, `transaction_number` (caller-supplied, "unique"),
  `transaction_tax_type`, `transaction_series_name`.
- **Item entry (11 fields):** `serial_no, item_name, quantity, list_price, discount_percent?,
  net_price, net_amount, tax_rate, tax_amount, description?, short_remarks?`.
- **Masters:** referenced **by name** (`party_name`, `item_name`, `location_name`). **No
  master read/write API, no id mapping.**

## 3. Capability matrix — per operation this milestone requires

Legend: **DOCUMENTED** (in the public contract) · **UNDOCUMENTED** (contract silent) ·
**UNSUPPORTED** (no document type exists) · **UNVERIFIABLE** (needs sandbox/creds we do
not have). "Tested" = mock only unless stated.

| # | Operation (milestone §2) | Status | Actual request format | Actual response | Required fields | Tested result | Limitation / vendor dependency |
|---|---|---|---|---|---|---|---|
| 1 | Authentication / connection | **UNVERIFIABLE** | Basic + `X-Organization-Id` `[DOC-FACT]` | n/a | username, password, org-id | **Not attempted** — no credentials/org-id provisioned | Q53 §3 open; no secure creds; must not call blind |
| 2 | XML import/export | **UNSUPPORTED** | — | — | — | n/a | DocBridge is **JSON**, not XML. The milestone's "XML" premise does not match the contract. Do not invent XML. |
| 3 | Master data retrieval (party/item/location) | **UNSUPPORTED** | — | — | — | n/a | No master read API; masters are name-only (44 §3) |
| 4 | Voucher creation (commercial) | **DOCUMENTED** | `POST /send` envelope + payload | **UNDOCUMENTED** | per §2 payload | mock accepts; **no live** | Only the 6 commercial types; sale=9 is the only one implemented+mock-tested |
| 5 | Voucher modification / cancellation | **UNDOCUMENTED** | — | — | — | n/a | "only create/send shown" (44 §3). Cannot amend/cancel. |
| 6 | Response & error handling | **UNDOCUMENTED** | n/a | **no schema, no HTTP codes published** | — | mock **simulates** 2xx/401/422/503 | Real shapes "shared at onboarding" (44 §1/§3) |
| 7 | Voucher identifiers (BUSY voucher no. return) | **UNDOCUMENTED** | — | not shown | — | mock returns a fake `busy_voucher_no` | Whether BUSY returns its number is unknown (44 §3) |
| 8 | Duplicate detection | **UNDOCUMENTED** | `transaction_number` "unique" | not shown | — | n/a | No dedup behaviour stated; MES must enforce its own |
| 9 | Transaction status retrieval | **UNDOCUMENTED (partial)** | `GET /outbox?status=` | status **values' meaning** "shared at onboarding" | — | n/a | Cannot map accepted vs created vs posted |
| 10 | **Work Center support** | **UNSUPPORTED** | — | — | — | n/a | No Work Center concept in the contract; `location_name` is a warehouse name string, not a work center |
| 11 | **Material Center support** | **UNSUPPORTED (name only)** | `location_name` string in payload | — | — | n/a | No Material Center master/API; only a free-text location name |
| 12 | **BOM / production structure** | **UNSUPPORTED** | — | — | — | n/a | No BOM document type; do not invent |
| 13 | **Production voucher (shift-wise)** | **UNSUPPORTED** | — | — | — | n/a | Not among the 6 types; no production voucher |
| 14 | **Job-work material issue** | **UNSUPPORTED** | — | — | — | n/a | **"No DocBridge document type for job-work issue; do not invent."** (70) |
| 15 | **Job-work material receipt** | **UNSUPPORTED** | — | — | — | n/a | Same — no job-work receipt document type |

## 4. What this means for Milestone 111

Of the operations the milestone asks to build (job-work issue/receipt, BOM, Work Center,
Material Center, shift production), **every one is UNSUPPORTED or UNVERIFIABLE** against the
actual DocBridge contract. Implementing them would require inventing document types, XML
structures, endpoints, voucher types and fields — which the milestone forbids four times.

Therefore, per milestone **§2** ("If an operation is not supported, STOP that integration
portion and report the limitation. Do not simulate successful live integration.") and
**§13** stop-conditions, the live manufacturing-integration build is **STOPPED**. The
MES-side readiness, mapping model and vendor dependencies are documented in
`144`–`148`; the test position and the final report are in `149`–`150`.

## 5. Exactly what is needed to unblock (vendor dependencies)

1. A **sandbox** base URL + a non-production **test company** + financial year (Q53 §1).
2. **Credentials** + the **`X-Organization-Id`** + the correct **receiver UUID** (Q53 §2/§3).
3. The **response/error schema** for `send` and the **status values** for `outbox`/`inbox`
   (voucher-number return, idempotency, duplicate behaviour).
4. **Confirmation (or denial) of manufacturing capability:** whether DocBridge/BUSY support
   any document for **job-work issue, job-work receipt, BOM, Work Center, Material Center,
   and shift-wise production**, and if so their exact `document_type`, payload and response.
5. If (4) is "no" (likely, given the 6-type contract), a management decision on the
   **operational model** (e.g. represent job-work movements as stock adjustments / the
   read-bridge, or keep manufacturing entirely in MES and send BUSY only the commercial
   documents it supports).

Until 1–4 are provided, no live manufacturing voucher can be created or verified, and
none is attempted here.
