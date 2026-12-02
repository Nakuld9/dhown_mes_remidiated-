# 63 — Sales Sandbox Readiness (Consolidated Final)

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `51b0deb` (nothing committed/pushed).
Consolidates Phases 1–5 (reports 58–62). No BigNext/BUSY connection, no real HTTP, no voucher, no production DB, no production migration, no connector/flag activation, no Purchase change. All prior uncommitted work preserved.

## Status classification
### ✅ COMPLETED
- **Phase 1 — Customer selector** in `frontend/src/pages/Dispatch.jsx` (FG/GREIGE; `partner_id` + mirrored `customer_name`; loading/empty/error/type-change handling; JOBWORK/YARN free-text unchanged). Report 58.
- **Phase 3 — Mandatory-partner validation** implemented in `dispatch.service.js`, predicate `hasPricing && !JOBWORK`, **gated OFF by default**. Report 60.
- **Phase 2 — Historical assessment** prepared: read-only profiling SQL + human-reviewed mapping template; no backfill. Report 59.
- **Phase 5 — Mock pipeline** strengthened (added 5xx mock scenario) and exercised across all 19 scenarios. Report 62.
- **Migration 0001** validated on a freshly-created isolated scratch DB. Report 61.

### 🧪 TESTED
- Backend: **34 suites / 404 tests pass** (full regression).
- Frontend: **1 suite / 5 tests pass** (`Dispatch.partner.test.js`).
- Frontend production build: **success**.
- Migration 0001 on scratch: integer→varchar(50), data preserved, idempotent.
- Scratch queue cycle: duplicate-enqueue idempotency; audit row; reconciliation (`MISSING_IN_BUSY`).

### ⛔ BLOCKED (documented, not bypassed)
- **Activating the mandatory-partner rule** is gated on frontend rollout (left OFF for now). **CORRECTION (per report 64):** an earlier version here claimed enabling it "would break `dispatch-invoice.e2e.js`" — that is **inaccurate and withdrawn**; verified, that e2e (and `dispatch-dc.e2e.js`) **pass with the flag ON**, and no repository test exercises a priced non-JOBWORK `service.create` without `partner_id`. The real dependency is that older deployed clients do not yet send `partner_id`, so activation waits for the selector (report 58) to be live; **no fixture change is needed**.
- **Real BigNext sandbox send** is blocked: no real HTTP client (by design), no sandbox credentials/URL, and vendor semantics unconfirmed.

### ⏳ PENDING APPROVAL
- **Production migration 0001** (not run; needs scheduled, backed-up, approved deployment).
- **Historical `partner_id` backfill** (template prepared; needs human review + separate approval; DB measurement pending).
- **Enabling `REQUIRE_COMMERCIAL_PARTNER`** (predicate/timing).
- **Header↔line reconciliation + amount-consistency validation** (report 56 P2/P3) — proposed, not implemented.

### 🔌 VENDOR DEPENDENCY (BigNext — questionnaire 53)
Sandbox URL/test company; our `X-Organization-Id` + receiver UUID; credentials; party/item/location name-match rules; KG/UOM semantics; GST model; valid `transaction_tax_type`/`transaction_series_name`; freight/round-off handling; response schema + voucher-number field; accepted-vs-posted meaning; idempotency/duplicate behaviour; timeout/retry; cancellation/reversal. None answered.

## Data not yet measured
Real counts of NULL-`partner_id` dispatches, rolls missing `fabric_item_id`, non-priced lines, and header/line drift — **pending** a sanctioned non-production snapshot (production forbidden; scratch holds only synthetic data).

## Safety invariants (verified)
- DocBridge connector **not registered** in `selectConnector` (no `docbridge` case).
- `REQUIRE_COMMERCIAL_PARTNER` **not wired** into `server.js`/routes (defaults OFF).
- No real HTTP client exists; mock never opens a socket; **no BigNext auth, no BUSY voucher**.
- Purchase/inbound untouched; ownership rules unchanged; no schema change beyond the already-committed `0001` (validated on scratch only).

## Final GO / NO-GO for Sales sandbox testing
**NO-GO** for a live sandbox send. MES-side readiness is **COMPLETE and TESTED** for the GREIGE roll-sourced commercial path (identity → loader READY → envelope → safe mock connector), but a real send remains gated on: (1) BigNext vendor configuration (questionnaire 53), (2) a real HTTP client built behind the injected seam under separate approval (connector stays unregistered, flags OFF), (3) production migration 0001 scheduled, and (4) the frontend selector deployed so `partner_id` is reliably supplied. FG/YARN remain out (no reliable item identity).

---
*Consolidated; mock-only; no live BigNext/BUSY, no real HTTP, no voucher, no production DB/migration, no connector/flag activation; nothing staged/committed/pushed; all prior uncommitted work preserved.*
