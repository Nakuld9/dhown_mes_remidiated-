# 150 — Manufacturing Integration Final Report (Milestone 111)

**Date:** 2026-12-03 · **Branch:** claude/mes-busy-remediation · **HEAD:** 4b95b37
(unchanged — **nothing committed, pushed, merged or deployed**). Scratch PostgreSQL only.
**No production DB touched. No real BUSY voucher created. No vendor API called.**

## 1. Outcome in one line

The milestone's manufacturing/job-work integration **cannot be built as a live integration**
because the verified BigNext DocBridge contract supports **none** of the required operations
and **no sandbox/credentials exist**. Per the milestone's own §2/§13 stop-conditions, the
build is **STOPPED and reported**, not simulated. The MES side is documented as ready; the
blocker is entirely external (vendor contract + credentials).

## 2. What was required vs what DocBridge actually supports

| Milestone requirement | DocBridge capability (verified `143`) | Verdict |
|---|---|---|
| §4 Job-work material **issue** | No job-work/challan/stock-transfer document | **UNSUPPORTED → STOP** |
| §4 Job-work material **receipt** | No job-work receipt document | **UNSUPPORTED → STOP** |
| §5 **BOM** transfer (approved, versioned) | No BOM document; MES has no version/approval model | **UNSUPPORTED → STOP** |
| §6 Machine → **Work Center** | No work-center concept | **UNSUPPORTED → STOP** |
| §7 **Material Center** | Only free-text `location_name`, name-based, no master/id | **UNVERIFIED → STOP** |
| §8 Shift-wise **production** push | No production voucher | **UNSUPPORTED → STOP** |
| §3 **Master** (party/item) id mapping | Masters name-only; no id, no master API | **BLOCKED** (cannot obtain `busy_id` via DocBridge) |
| §1 Commercial docs (context only) | sale/so/sret/purchase/po/pret as JSON | DOCUMENTED (sale only implemented+mock-tested) |

Every manufacturing operation the milestone asked to build is UNSUPPORTED or UNVERIFIABLE.
Building any of them would require inventing a document type, XML, endpoint, voucher type or
field — which the milestone forbids four times.

## 3. What WAS delivered (honest, non-simulated)

- **`143`** — DocBridge capability matrix (the §2 deliverable): per-operation request/response/
  fields/tested-result/limitation, grounded in the project's dated analyses (`44`/`53`/`70`)
  and the mock adapter header. Confirms the 6-type JSON contract and the gaps.
- **`144`–`148`** — MES-side readiness specs: verified source tables for master mapping,
  job-work (issue/receipt, both timing scenarios, reconciliation), BOM, WC/MC, and shift
  production — each with the exact BUSY blocker and a "what must NOT be done" stop list.
- **`149`** — reconciliation & test report: green M105–M110 regression (496 + 49 + 34),
  job-work reconcilable within MES, and the explicit **no-live-verification** statement.
- Confirmation that the **existing** integration scaffolding (`busy_master_mapping`,
  `busy_sync_queue` with idempotency/retry/audit, `busy_reconciliation`,
  `busy_production_*`) is the control centre to **reuse** — nothing duplicated, nothing new
  built toward an unverified target.

**No MES runtime code was changed.** No queue rows, mappings, vouchers or adapters were
created. Existing uncommitted M105–M110 work is **preserved** (HEAD 4b95b37).

## 4. Vendor / management dependencies to unblock (the real next step)

1. **DocBridge test environment:** sandbox base URL + non-production test company + financial
   year (`53 §1`).
2. **Credentials & routing:** Basic-auth username/password + the correct `X-Organization-Id`
   + the correct `receiver` UUID (`53 §2/§3`). Deliver via `request_credential` / secure
   secret — never in chat or the repo.
3. **Response/error contract:** the `send` response schema, HTTP codes, whether BUSY returns
   its voucher number, duplicate behaviour, and `outbox`/`inbox` status meanings (`143` rows
   6–9).
4. **Manufacturing capability ruling:** does DocBridge/BUSY 21 support **any** document for
   job-work issue, job-work receipt, BOM, Work Center, Material Center, and shift-wise
   production? If yes → exact `document_type` + payload + response for each. If no (expected
   from the 6-type contract) → a **management decision on the operational model**:
   - keep all manufacturing/job-work/production in MES (source of truth) and send BUSY only
     the **commercial** documents it supports; and/or
   - use the **read-only** accounting bridge to reconcile MES vs BUSY stock without writing.

Until items 1–4 are supplied, no live manufacturing voucher can be created or verified, and
none was attempted.

## 5. Compliance with milestone safety constraints

- Did **not** commit, push, merge or deploy. HEAD unchanged at 4b95b37.
- Did **not** access any production database; scratch PG only.
- Did **not** create any real BUSY voucher; did **not** call any vendor API.
- Did **not** invent XML, endpoints, voucher types or fields.
- Did **not** claim live integration from mock tests (`149 §5`).
- **Preserved** all existing uncommitted work; nothing reset, cleaned, stashed, or discarded.

---

## 6. PERMANENT PENDING REQUIREMENTS — BIGNEXT DOCBRIDGE MANUFACTURING INTEGRATION

> **⚠ M111 being STOPPED must NEVER be read as these requirements being cancelled.** They are
> a **TEMPORARY EXTERNAL BLOCKER** (the currently verified DocBridge API does not support
> manufacturing operations), and they remain **mandatory future DHOWN MES integration
> requirements**. Do not forget, remove, drop, or mark them cancelled. When BigNext expands
> DocBridge, provides additional APIs, or supplies another verified integration method,
> these requirements must be revisited and implemented.

### 6.1 Backlog index (full detail in the linked docs)

| ID | Requirement | Detail doc | MES readiness | Blocker |
|----|-------------|-----------|---------------|---------|
| **R1** | Job-work issue & receipt (knit/dye/finish; both timing scenarios; partial/shortage/outstanding reconciliation) | `145` | READY | No job-work document type |
| **R2** | Approved, version-controlled BOM transfer | `146` | PARTIAL (needs MES BOM versioning) | No BOM document type |
| **R3** | Machine ID → BUSY Work Center | `147` | READY | No Work Center concept |
| **R4** | Inventory location → BUSY Material Center (distinct from WC) | `147` | READY | Only free-text `location_name` |
| **R5** | Actual approved production, machine-wise **and** shift-wise | `148` | READY | No production voucher |
| **R6** | Party & Item Master mapping (stable ids, no name-only match) | `144` | READY | Masters name-only, no id/API |

### 6.2 Non-negotiable business & integration rules (carry into every future milestone)

1. **DHOWN MES is the manufacturing source of truth; BUSY is the accounting source of truth.**
2. **Do NOT build an accounting module inside DHOWN MES.**
3. **Do NOT invent unsupported DocBridge APIs or voucher types.**
4. **Do NOT replace job-work challans with ordinary sales/purchase vouchers** without
   verified business + stock behaviour.
5. **Do NOT change existing MES manufacturing workflows** merely because BUSY integration is
   unavailable.
6. **MES must keep operating when BUSY or DocBridge is unavailable.**
7. **Maintain a pending-integration queue** (`busy_sync_queue`) until a supported transfer
   path exists.
8. **Never claim mock integration is live integration.**
9. **Single-main-series rule:** BUSY has **one main voucher series**; job-work knit/dye/finish
   challans all use it — KNITTING/DYEING/FINISHING stay as MES-only process types.
10. **Preserve all existing M105–M110 work.**

### 6.3 Reopening conditions — revisit the backlog when BigNext provides any of:

- Manufacturing API documentation · job-work issue & receipt support · BOM API support ·
  Work Center support · Material Center support · production voucher support · machine-wise
  & shift-wise production support · party/item master identifiers or a supported mapping
  method · **sandbox credentials + sample successful responses**.

**Each capability must be verified against a real/sandbox DocBridge instance before any
implementation** — re-run the `143` capability-matrix method first.

### 6.4 Mandatory reading rule for future sessions

**Every future BUSY / DocBridge milestone MUST read this backlog (`143`–`150`) before
planning or writing any code.** This is also recorded in `HANDOFF.md`.
