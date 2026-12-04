# 148 — Shift-Wise Actual Production Integration

**Milestone:** 111 §8 · **Date:** 2026-12-03. **BUSY side BLOCKED** — DocBridge has **no
production voucher** (`143` row 13). No structure invented. **STOP per §8/§13.**

## 1. MES side (verified) — the data exists and is granular

MES records actual production shift-wise and machine-wise already (production-entry domain:
machine-wise rolls/weight per shift, with approval). The data needed for "approved,
machine-wise, shift-wise actual production" **exists in MES** and is the manufacturing
source of truth. (Only approved production would ever be eligible to export — matching §8.)

## 2. The BUSY blocker

The six DocBridge document types are commercial; **none is a production / manufacturing
/ stock-production voucher**. Consequently:

- Shift-wise actual production **cannot be pushed to BUSY over DocBridge**.
- No BUSY result can be verified (no sandbox/creds — `143 §1`).
- Inventing a production `document_type`, XML or fields is forbidden by the milestone.

## 3. What must NOT be done

- Do **not** represent produced fabric as a `sale`/`purchase` to force it across — that
  **duplicates stock** (MES already holds produced rolls) and fabricates commercial
  transactions. (§13 "stock could duplicate" / "affects existing workflows".)
- Do **not** push unapproved production, ever (even once a real contract exists).
- Do **not** claim production sync works from the mock adapter.

## 4. The reliability model that is ALREADY in place (reuse, don't rebuild)

When a verified production/stock contract exists, the existing scaffolding already provides
every reliability property §8/§10 asks for — **do not build a parallel one**:

- **`busy_sync_queue`** `(entity_type, dhown_entity_id, operation, direction, payload,
  external_reference, status, attempt_count, next_retry_at, busy_reference, error_code,
  error_…)` — outbound queue with **idempotency** (`external_reference` = a stable MES key
  such as `batch_id`/`production_entry_id`, so a retry can never create a duplicate),
  **retry/back-off** (`attempt_count` + `next_retry_at`), and **audit** (status + error +
  `busy_reference` for the returned BUSY id).
- **`busy_audit_log`**, **`busy_sync_log`** — audit trail.
- **`busy_reconciliation`**, **`busy_production_batches`**,
  **`busy_production_export_rolls`** — production-export reconciliation scaffolding already
  present from earlier work.

So the moment the vendor confirms a real production/stock document, the work is: map the
approved shift/machine production into that **verified** payload, enqueue it with a stable
`external_reference`, and let the existing queue handle retry/idempotency/audit. No such
document is confirmed today, so nothing is enqueued or pushed.

## 5. Path to unblock

1. Vendor confirms a BUSY production/stock-receipt document reachable via DocBridge (type +
   payload + response), **or** confirms there is none (expected, given the 6-type contract).
2. If none, management decides the operational model (e.g. produced-stock is reflected only
   through the commercial documents BUSY *does* support, with MES keeping production detail;
   or via the read-only bridge for reconciliation). No fabricated voucher either way.

---

## PERMANENT PENDING REQUIREMENTS — BIGNEXT DOCBRIDGE MANUFACTURING INTEGRATION

> **This requirement is NOT cancelled — it is MANDATORY future work.** M111 stopped on a
> temporary external blocker.

### R5 — Actual production push (machine-wise AND shift-wise)

- **Business requirement:** push **actual approved** production from MES to BUSY. **Preferred
  structure: one production entry per machine per shift.** Each entry carries: production
  date; shift; Machine ID; BUSY Work Center; fabric/item; actual production quantity; actual
  production weight; operator (where supported); raw-material consumption (where supported);
  BOM version; production batch/roll reference; the MES production transaction ID; the BUSY
  voucher reference. Example rows: `M001/Morning 120kg`, `M002/Morning 150kg`,
  `M003/Morning 135kg`, `M001/Evening 110kg`.
  - **Do NOT lose machine-wise detail through aggregation.** If BUSY only supports a
    consolidated production voucher, **investigate machine-wise detail lines first** before
    choosing any alternative.
  - **Only approved production** may transfer. **Prevent duplicate production vouchers** and
    **preserve correction/reversal history.**
- **Current MES readiness:** READY — production-entry domain records approved machine-wise,
  shift-wise production. Reliability scaffolding already present: `busy_sync_queue`
  (idempotency via `external_reference` = production_entry_id, retry, audit),
  `busy_production_batches`, `busy_production_export_rolls`, `busy_reconciliation`. **Reuse —
  do not duplicate.**
- **Current DocBridge blocker:** no production / manufacturing / stock-production voucher in
  the 6-type contract (`143` row 13).
- **External dependency (BigNext):** a verified production voucher (type + payload +
  response), ideally with machine-wise/shift-wise detail lines mapped to Work Centers.
- **Evidence needed to unblock:** production-voucher API documentation; confirmation of
  machine-wise line support; sandbox + credentials; sample successful response.
- **Future implementation & acceptance criteria:** map one approved machine+shift entry to
  one production voucher (or detail line), WC-tagged, enqueued idempotently. **Accept when:**
  only approved entries transfer; machine-wise + shift-wise granularity is preserved (not
  aggregated away); re-send of a MES production id never creates a duplicate voucher;
  corrections/reversals are reflected with history retained.
