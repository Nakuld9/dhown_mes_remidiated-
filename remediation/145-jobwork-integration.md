# 145 — Job-Work Integration (knitting / dyeing / finishing)

**Milestone:** 111 §4 · **Date:** 2026-12-03. MES source verified; **BUSY side BLOCKED** —
there is **no DocBridge document type for job-work issue or receipt** (`143` row 14/15, and
`70`). No voucher/XML/endpoint is invented. **STOP per §4/§13.**

## 1. MES is already correct and complete on its own side

Job-work movements are fully modelled and reconciled **inside MES today**:

- **`subcontract_challans`** — the material **issue** to a job worker:
  `challan_id, challan_number, batch_id, partner_id, vendor_name, job_type
  (knitting|dyeing|finishing), challan_type, is_job_work, sent_date,
  expected_return_date, sent_weight_kg, roll_count, rate_per_kg, status, source,
  forwarded_from_challan_id`. `forwarded_from_challan_id` already chains one process stage to
  the next (knit→dye→finish), so multi-stage job-work is traceable.
- **`subcontract_receipts`** — the material **receipt** back from the job worker:
  `receipt_id, challan_id, received_date, received_weight_kg, rejected_weight_kg,
  quality_status, rolls_received_count, balance_yarn_kg, vendor_invoice_no`.

This directly supports **both timing scenarios** the milestone names:

| Scenario | Already handled in MES |
|---|---|
| Issue now, receive later | challan row created at issue; `status` stays open; receipt row(s) added later against `challan_id` |
| Partial / multi-lot return | multiple `subcontract_receipts` per challan; `balance_yarn_kg` tracks the open balance |
| Shortage / rejection | `rejected_weight_kg` + `quality_status` |

**Reconciliation** (issued vs received vs rejected vs balance) is computable from these two
tables per challan — MES does **not** need BUSY to reconcile job-work, and must remain the
source of truth for it.

## 2. The BUSY blocker (unchanged, verified)

DocBridge's six document types are all **commercial** (sale / purchase families). There is:

- **no job-work material-issue document** (confirmed in `70`: "do not invent"),
- **no job-work material-receipt document**,
- **no "challan" / delivery-note / stock-transfer document** in the published contract.

Therefore a job-work issue or receipt **cannot be pushed to BUSY over DocBridge**, and no
BUSY result could be verified (no sandbox/creds either — `143 §1`). Inventing a voucher
type or an XML challan to carry it is explicitly forbidden four times by the milestone.

## 3. What must NOT be done (stop-conditions, stated so they aren't attempted later)

- Do **not** map a job-work issue onto `purchase`/`sale` just because those document types
  exist — that would create a **fictitious commercial transaction** and **double-count
  stock** (MES already holds the real movement). This is the §13 "stock could duplicate"
  and "affects existing workflow" stop-condition.
- Do **not** push a "challan" as a free-text `sale`/`purchase` with zero price — same
  duplication risk, and it mis-states accounting.
- Do **not** simulate a successful job-work push from the mock adapter and present it as
  live integration (§11/§14 forbid this).

## 4. Options to unblock (management/vendor decision — not built here)

1. **Vendor confirms a real job-work document** in DocBridge/BUSY (type + payload +
   response). Only then build issue/receipt push against the verified contract, keyed on
   `challan_id` via `busy_sync_queue.external_reference` for idempotency (see `148 §4`).
2. **Read-bridge reconciliation only:** keep job-work entirely in MES; periodically compare
   MES challan balances against BUSY stock pulled by the read-only bridge, flagging
   divergence — no write to BUSY. This respects "MES is manufacturing source of truth."
3. **Represent only the financial outcome** (e.g. a job-worker service *purchase* invoice,
   if and only if BUSY expects the processing charge as a purchase) — a **commercial**
   document DocBridge does support — while the **material** movement stays in MES. This
   needs explicit accounting sign-off and must never carry the fabric as stock.

No code, queue row, or mapping was created for job-work this milestone.

---

## PERMANENT PENDING REQUIREMENTS — BIGNEXT DOCBRIDGE MANUFACTURING INTEGRATION

> **This requirement is NOT cancelled. M111 was stopped by a TEMPORARY EXTERNAL BLOCKER
> (DocBridge does not yet expose a job-work document). It is a mandatory future DHOWN MES
> integration requirement and must be revisited when BigNext expands DocBridge or supplies
> another verified integration method.**

### R1 — Job-work material issue & receipt (knitting / dyeing / finishing)

- **Business requirement:**
  - **Material Issue Challan** for material issued to knitting / dyeing / finishing parties,
    carrying: party details; item/material details; quantity & weight; issue date;
    roll/batch references; the original MES transaction reference; and the BUSY challan
    number/reference once returned.
  - **Material Receipt after job work** from knitting / dyeing / finishing parties, with:
    partial receipts; shortage qty; rejected qty; accepted qty; outstanding material;
    original issue-challan reference; party-wise reconciliation.
  - Support **both** timing scenarios: (1) material issued first, received after
    processing; (2) job work completed externally and the issue/receipt transactions
    recorded later. Preserve **actual event dates** and **prevent duplicate stock
    movements**.
- **⚠ SINGLE-MAIN-SERIES RULE (mandatory, do not violate):** BUSY has **ONE main voucher
  series only**. Do **NOT** create separate BUSY voucher series for knitting, dyeing and
  finishing. **All** material-issue challans must use the **existing main BUSY series**.
  KNITTING / DYEING / FINISHING are kept as **separate process types inside DHOWN MES only**
  (`subcontract_challans.job_type`), never as separate BUSY series.
- **Current MES readiness:** READY. `subcontract_challans` (issue) + `subcontract_receipts`
  (receipt) already model every field above incl. `job_type`, `partner_id`, `sent_weight_kg`,
  `roll_count`, `sent_date`, `expected_return_date`, `rejected_weight_kg`, `quality_status`,
  `rolls_received_count`, `balance_yarn_kg`, and `forwarded_from_challan_id` for multi-stage
  chaining. Both timing scenarios and partial/shortage/outstanding reconciliation work today
  **within MES**. The `busy_sync_queue` idempotency key would be `challan_id` / `receipt_id`.
- **Current DocBridge blocker:** no job-work / challan / delivery-note / stock-transfer
  document type exists in the 6-type contract (`143` rows 14/15; `70` "do not invent").
- **External dependency (BigNext):** a verified job-work issue document and job-work receipt
  document (type number + payload + response), **routed through the single main series**.
- **Evidence needed to unblock:** BigNext documentation for the job-work documents; a sandbox
  + credentials + `X-Organization-Id` + receiver UUID; a **sample successful response** for
  each; confirmation of how the main-series challan number is assigned/returned.
- **Future implementation & acceptance criteria:** on a verified contract, map challan →
  issue document and each receipt → receipt document, enqueue via `busy_sync_queue` keyed on
  the MES id (idempotent). **Accept when:** issue & receipt post to the **main series** only;
  partial/shortage/rejected/outstanding reconcile party-wise against MES; actual event dates
  are preserved; **no duplicate stock movement**; re-send of the same MES id never creates a
  second BUSY voucher; correction/reversal history is retained.
