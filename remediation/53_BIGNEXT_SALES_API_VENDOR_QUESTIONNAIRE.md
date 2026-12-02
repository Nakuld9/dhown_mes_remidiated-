# 53 — BigNext DocBridge Sales API — Vendor Questionnaire (Sale, document_type = 9)

**Prepared:** 2026-12-02 · **For:** BigNext DocBridge integration/support team · **From:** DHOWN Hosiery Mills MES integration team.
**Scope:** This questionnaire concerns **only the Sale document (`document_type = "sale"`, `transaction_type = 9`)** sent via `POST /api/documents/send/`. It does not cover Purchase, Purchase Order, Purchase Return, Sale Order, or Sale Return.

> Internal note (not part of the message to the vendor): planning/documentation only — no API request, no authentication attempt, no BUSY voucher creation, no production DB access, no connector activation, no code change. Preserves all existing working-tree changes. This is a new, uncommitted file.

---

## A. Purpose
We are integrating our Manufacturing Execution System (MES) with BUSY via DocBridge so that a **sales dispatch created in MES** is posted as a **Sale** in our BUSY company. We have built and unit-tested a mock implementation against your published contract and now need a small number of confirmations before running a **single supervised test in a non-production test company**. Below we first restate what we understand from your documentation (please correct anything wrong), then list the open questions grouped by topic.

## B. What we understand from your documentation (please confirm or correct)
*(Documented facts, from `https://www.bignext.in/docs.html`.)*
- **Endpoint:** `POST https://docbridge.bignext.in/api/documents/send/`; read-back via `GET /api/documents/outbox` (polling; filters `status`, `transaction_type`).
- **Authentication:** HTTP **Basic** (`Authorization: Basic base64(USERNAME:PASSWORD)`) **plus** header `X-Organization-Id`; `Content-Type: application/json`.
- **Envelope:** `{ "document_type": "sale", "receiver": "<UUID>", "payload": { … } }`. Your docs show a fixed receiver UUID `8bb8dd87-3dce-4f02-a6cc-9ef7d84056f2`.
- **Sale payload:** `remarks?`, `party_name`, `item_entries[]`, `location_name`, `transaction_date` (`YYYY-MM-DD`), `transaction_type` (9), `transaction_number` (unique, caller-supplied), `transaction_tax_type` (e.g. `Central-ItemWise`), `transaction_series_name` (e.g. `Main`).
- **Item entry:** `serial_no`, `item_name`, `quantity`, `list_price`, `discount_percent?`, `net_price`, `net_amount`, `tax_rate`, `tax_amount`, `description?`, `short_remarks?`.
- **Masters are referenced by name** (`party_name`, `item_name`, `location_name`) — there is no documented master read/write API or id mapping.
- **Not documented:** the `send` response body, HTTP status codes, voucher-number return, idempotency behaviour, pagination, amendments/cancellation, and the exact meaning of `outbox` `status` values (stated to be "shared at onboarding").

If any of the above is inaccurate, please correct it.

## C. Questions (grouped)
Each question is marked **[CONFIRM]** (please confirm our stated understanding) or **[CLARIFY]** (not in the docs; please provide).

### 1. Sandbox URL and test company
- 1.1 **[CLARIFY]** Is there a **sandbox / test environment** (separate base URL or a designated non-production test company) for integration testing? We will not test against production.
- 1.2 **[CLARIFY]** How do we obtain a **test company** and its **financial year** configured for Sales?

### 2. Organization ID and receiver UUID
- 2.1 **[CLARIFY]** What is the **`X-Organization-Id`** value for our organization (test and, later, production)?
- 2.2 **[CLARIFY]** Is the documented `receiver` UUID (`8bb8dd87-…-9ef7d84056f2`) a **shared/default** value, or is a **receiver UUID assigned per organization**? Please give the exact value we must send.

### 3. API credentials and secure authentication
- 3.1 **[CLARIFY]** Please provision **Basic-auth credentials** (username/password) for the test environment. We will store them in a secure secret store and will **never** place them in source code, logs, or email; please share them through a secure channel.
- 3.2 **[CONFIRM]** Is Basic auth + `X-Organization-Id` the complete authentication requirement, or is any token/expiry/rotation involved?

### 4. Party / customer matching
- 4.1 **[CLARIFY]** Must `party_name` **pre-exist exactly** as a customer ledger in BUSY? Is matching **case-sensitive**? Are leading/trailing spaces or punctuation significant?
- 4.2 **[CLARIFY]** What happens if `party_name` does **not** match an existing ledger — is the document rejected, held, or is a ledger auto-created?
- 4.3 **[CLARIFY]** Can a customer be identified by a **code/GSTIN** instead of name, to avoid ambiguity when two customers share a similar name?

### 5. Item matching
- 5.1 **[CLARIFY]** Must `item_name` **pre-exist exactly** as an item master in BUSY? Case sensitivity and whitespace rules?
- 5.2 **[CLARIFY]** Behaviour on an unmatched `item_name` (reject / hold / auto-create)?
- 5.3 **[CLARIFY]** Is there any **item code / HSN** field for matching? The documented item entry has none.

### 6. Material-centre / location mapping
- 6.1 **[CLARIFY]** Must `location_name` match an existing **branch / material-centre / godown** in BUSY exactly? We dispatch from a single finished-goods store — what should `location_name` contain?
- 6.2 **[CLARIFY]** Behaviour when `location_name` does not match?

### 7. KG unit-of-measure interpretation
- 7.1 **[CLARIFY]** Our dispatch quantity is a **weight in kilograms**. The item entry has **no unit field** — is `quantity` interpreted in the **item's BUSY stocking unit**, and must that unit be **KG** for a correct posting?
- 7.2 **[CLARIFY]** If the BUSY item's unit differs from KG, how should we convey the unit, or must the item be defined in KG?
- 7.3 **[CLARIFY]** Are `list_price` / `net_price` **per that same unit** (i.e. per KG)?

### 8. GST calculation and tax fields
- 8.1 **[CLARIFY]** Is GST expressed **only** by item `tax_rate` + `tax_amount` and header `transaction_tax_type`, or must **CGST/SGST/IGST** be split explicitly? If split, in which fields?
- 8.2 **[CLARIFY]** Are amounts **tax-exclusive** (is `net_amount` the taxable value, with `tax_amount` added on top) or tax-inclusive?
- 8.3 **[CLARIFY]** How is **intra-state vs inter-state** (CGST+SGST vs IGST) determined — by `transaction_tax_type`, by the party's state, or by us?
- 8.4 **[CONFIRM]** We send MES-computed `tax_rate`/`tax_amount` verbatim and do **not** recompute tax on your side — is that correct, or does BUSY recompute?
- 8.5 **[CLARIFY]** **Freight, other charges, and round-off** have no documented fields. If a dispatch total includes freight/other charges or a round-off adjustment, how should these be conveyed on a Sale — as separate charge lines, a header field, or are they not supported?

### 9. Transaction tax type and voucher series
- 9.1 **[CLARIFY]** What are the **valid `transaction_tax_type`** values for a Sale for our company (e.g. `Central-ItemWise`, and any inter-state equivalent)?
- 9.2 **[CLARIFY]** What are the **valid `transaction_series_name`** values for Sales in our company, and which should a standard dispatch use?

### 10. API response schema and BUSY voucher number
- 10.1 **[CLARIFY]** What does `POST /send` **return** on success — please share the **response body schema** and **HTTP status code(s)**.
- 10.2 **[CLARIFY]** Does the response (or `outbox`) include the **BUSY voucher number** and/or an internal document id we can store for reconciliation? Which field?
- 10.3 **[CLARIFY]** Please share the **error response schema** and status codes (validation errors, auth errors, etc.).

### 11. Difference between accepted, created and posted
- 11.1 **[CLARIFY]** Does a 2xx response mean the document was **accepted/queued**, **created in BUSY**, or **posted** to the ledgers? These are distinct to us.
- 11.2 **[CLARIFY]** What **`status`** values does `outbox` return and what does each guarantee (accepted vs created vs posted)?
- 11.3 **[CLARIFY]** What is the **independent way** for us to confirm a voucher is actually posted in the test company (field in `outbox`, or only by looking in BUSY)?

### 12. Duplicate prevention and idempotency
- 12.1 **[CLARIFY]** If we send the **same `transaction_number`** (or an identical payload) **twice**, what happens — rejected as duplicate, deduplicated, or does it create a **second** voucher?
- 12.2 **[CLARIFY]** Is there an **idempotency key** or a recommended safe-resend mechanism?
- 12.3 **[CONFIRM]** Is `transaction_number` the field that must be **unique per document**? Are there format/length constraints (ours look like `DC-26-27-001`)?

### 13. Timeout and retry handling
- 13.1 **[CLARIFY]** If a request **times out** or the connection drops **after** you may have created the voucher, how should we determine whether it was created — poll `outbox` by `transaction_number`? How soon is it reflected?
- 13.2 **[CLARIFY]** Are there **rate limits** and a recommended **retry/backoff** and **`outbox` poll interval**?
- 13.3 **[CONFIRM]** Until idempotency (12.2) is confirmed, we will **not auto-retry** an ambiguous send; we will reconcile via `outbox` first. Is that the correct approach?

### 14. Cancellation and reversal
- 14.1 **[CLARIFY]** How do we **cancel, void, or correct** a previously sent Sale (e.g. a wrong test voucher) — is there an API, or must the accountant reverse it in BUSY?
- 14.2 **[CLARIFY]** Are **amendments** to a sent Sale supported, or must we cancel and resend with a new `transaction_number`?

## D. What we will do once answered
On receiving the above (and sandbox access), we will run **one** synthetic single-line Sale from **one** test dispatch into the **test company**, verify the voucher independently in BUSY, reconcile quantity/taxable value/GST, and report — before any further sends. We will not post to production.

## E. Documented-facts vs confirmation-required — summary
- **Documented (Section B):** endpoint, auth mechanism, envelope, Sale payload/item fields, name-based masters, polling model.
- **Requires vendor confirmation (Section C):** sandbox/test company, our org id + receiver UUID, credentials, name-match rules (party/item/location), UOM interpretation, GST model, valid `transaction_tax_type`/`transaction_series_name`, response/voucher schema, accepted-vs-posted semantics, idempotency/duplicate behaviour, timeout/retry guidance, cancellation/reversal.

---
*Questionnaire only. No API request, no authentication attempt, no BUSY voucher creation, no production DB access, no migration, no connector activation, no application-code change, no commit/push. Purchase and all non-Sale voucher types out of scope. Reports 34–52 unmodified. New uncommitted file.*
