# 62 — Sales Mock End-to-End Test Results (Phase 5)

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `51b0deb`.
Mock-only. **No real HTTP request, no BigNext auth, no BUSY voucher.** HTTP 2xx is kept strictly distinct from an independently-verified BUSY voucher. No commit/push.

## Test assets
- `backend/test/sales-pipeline-e2e.test.js` (new) — chained loader(fake db) → mapping → connector(mock http).
- `backend/test/dispatch-mandatory-partner.test.js` (new) — Phase 3 gated rule.
- `backend/test/dispatch-partner-identity.test.js` (Phase 0) — partner id valid/invalid/inactive/absent.
- `backend/test/busy-dispatch-loader.test.js`, `busy-docbridge-sale.test.js`, `busy-sales-dispatch-flow.test.js` (existing).
- `backend/src/lib/busy/adapters/mock-docbridge-http.js` — **strengthened**: added a `server` (HTTP 503) scenario for the 5xx path.
- Scenarios 12 & 19 run against the isolated scratch DB via `queue.js` (report 61).

## Scenario matrix & results
| # | Scenario | Where | Result |
|---|---|---|---|
| 1 | Valid FG dispatch | pipeline | **MANUAL_REVIEW** — FG has no reliable item identity (documented gap), correctly not auto-sent |
| 2 | Valid GREIGE dispatch | pipeline | **READY → envelope type 9** (item/qty/tax mapped) |
| 3 | Missing `partner_id` | pipeline + service | loader MANUAL_REVIEW; service (rule ON) `badRequest` |
| 4 | Inactive partner | partner-identity | `findPartner` returns null → `badRequest` |
| 5 | Invalid `partner_id` | partner-identity | `badRequest`, nothing written |
| 6 | JOBWORK compatibility | pipeline + frontend | non-roll/non-fg line → MANUAL_REVIEW (never silent sale); frontend keeps free-text, no partner_id |
| 7 | Missing fabric item | pipeline | roll without `fabric_item_id` → `UNRESOLVED_ITEM_IDENTITY` → MANUAL_REVIEW |
| 8 | Missing roll→item relationship | pipeline | same as 7 |
| 9 | Missing pricing | pipeline | mapping blocks envelope (`ok:false`, null) |
| 10 | Missing GST data | pipeline | mapping blocks envelope |
| 11 | Header vs line total mismatch | pipeline | mismatch demonstrably detectable; productionised reconciliation is **proposed (report 56 P3), not yet enforced in code** |
| 12 | Duplicate dispatch | scratch queue | second enqueue → `duplicate:true`, **1** queue row (`ON CONFLICT`); deterministic identical envelope |
| 13 | Invalid payload (missing config) | pipeline | connector `MAP_INVALID`, **no API call** |
| 14 | HTTP 2xx | pipeline | **AWAITING_BUSY**, `busy_reference` null — **not posted** |
| 15 | HTTP 4xx | pipeline | `VALIDATION_FAILED`, not retried |
| 16 | HTTP 5xx | pipeline | `SERVER_ERROR`, not retried |
| 17 | Timeout | pipeline | `SEND_AMBIGUOUS`, not retried |
| 18 | Ambiguous send | pipeline | never `SUCCESS`, no `busy_reference` |
| 19 | Audit trail & reconciliation | scratch queue | audit row `AWAITING_BUSY` written; `reconcile` wrote `busy_reconciliation` = `MISSING_IN_BUSY` (accepted ≠ confirmed in BUSY) |
| +  | Voucher present | pipeline | stored but **AWAITING_BUSY** unless `voucherMeansPosted` (vendor-confirmed) → then SUCCESS |

**Accepted ≠ posted:** every 2xx path yields `AWAITING_BUSY` with no voucher; a voucher is treated as posted only under an explicit vendor-confirmed flag; a failed/ambiguous outcome can never mark a dispatch posted; reconciliation independently reports `MISSING_IN_BUSY` until the document is confirmed in BUSY. A mock HTTP success is **not** claimed as BUSY voucher creation.

## Counts
- New pipeline + mandatory-partner suites: **23 tests pass** (18 pipeline incl. 5xx/unexpected + 5 mandatory-partner).
- Scratch queue harness: duplicate idempotency + audit + reconciliation verified (report 61).

## Safety
No real HTTP client exists; mock never opens a socket; no BigNext auth; no BUSY voucher created; the DocBridge connector is **not registered** in `selectConnector`; Sales feature flags remain OFF. No commit/push.

---
*Mock-only; HTTP 2xx ≠ BUSY posting; no live request/auth/voucher; scratch DB used for queue/audit/reconciliation; nothing staged/committed/pushed.*
