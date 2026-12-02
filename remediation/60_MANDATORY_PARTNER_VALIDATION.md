# 60 — Mandatory `partner_id` Validation for Commercial Sales (Phase 3)

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `51b0deb`.
Backend implemented behind an **OFF-by-default gate**; tested. No commit/push; rule **not enabled** in boot/production.

## What changed — `backend/src/services/dispatch.service.js`
- Factory gains option `requireCommercialPartner`, defaulting to `process.env.REQUIRE_COMMERCIAL_PARTNER === 'true'` — i.e. **OFF** unless explicitly set.
- When **ON**, after pricing is computed: a dispatch that is **commercial** (`hasPricing && dispatch_type !== 'JOBWORK'`) **without** a resolved `partner_id` returns `badRequest: 'partner_id is required for a commercial (priced) sale dispatch'`. `resolvedPartnerId` is already validated (exists + active) by the Phase-0 logic, so this only enforces presence.
- When **OFF** (default), behaviour is **identical to before** — `partner_id` stays optional.

## Requirement compliance
| # | Requirement | Status |
|---|---|---|
| 1 | Verify frontend selector works first | ✅ Phase 1 tests pass (report 58) before any enablement |
| 2 | Server-side validation for commercial dispatches | ✅ predicate `hasPricing && !JOBWORK` |
| 3 | Reject missing / inactive / invalid partner IDs | ✅ missing→this rule; inactive/invalid→`findPartner` (Phase 0) `badRequest` |
| 4 | Preserve JOBWORK behaviour | ✅ excluded by `!JOBWORK` |
| 5 | Preserve legacy records; no silent rewrite | ✅ validation is on **create** only; no historical mutation |
| 6 | Clear, consistent API errors | ✅ `400 { error }` via existing `badRequest` path |
| 7 | Regression tests for all dispatch types | ✅ see below |

## Tests — `backend/test/dispatch-mandatory-partner.test.js` (5 passing)
Rule **ON**: commercial without partner → `badRequest`, nothing written; commercial with valid active partner → created; JOBWORK (priced) without partner → allowed; non-priced without partner → allowed. Rule **OFF (default)**: commercial without partner → still created (no regression). Plus the Phase-0 suite `dispatch-partner-identity.test.js` (9) covers invalid/inactive/absent id.

## Why the rule is NOT enabled now (gate honoured)
> **CORRECTION — 2026-12-02 (per report 64, verified against the isolated scratch DB):** An earlier version of this section claimed enabling the flag **"would break `backend/tests/dispatch-invoice.e2e.js`."** **That claim is INACCURATE and is withdrawn.** Verified: `dispatch-invoice.e2e.js` seeds dispatches via **raw SQL and already includes `partner_id`** (it bypasses `service.create`), and it **passes with the flag ON**; `dispatch-dc.e2e.js` (JOBWORK, excluded) also passes with the flag ON; `medium-batch.e2e.js` uses the repository directly and its single failure is an **unrelated scratch-schema timestamp assertion**, identical with the flag ON or OFF. **No existing repository test exercises a priced, non-JOBWORK `service.create` without `partner_id`, so enabling the flag does NOT break the test suite.**

The rule is implemented correctly and strictly but **left OFF by default** and **not wired into `server.js`/routes**. The **genuine activation dependency is frontend rollout**: older/currently-deployed clients `POST /api/dispatch` for commercial dispatches **without** `partner_id`, so the flag must be enabled only once the selector (report 58) is live and every client sends `partner_id`. Activation is gated on:
1. Frontend selector deployed and in use (report 58) so operators always supply `partner_id`.
2. Confirming no other API client posts a priced non-JOBWORK dispatch without `partner_id` (a short runtime bake/monitor). *(The test fixtures do NOT need changing — `dispatch-invoice.e2e.js` already supplies `partner_id`.)*
3. Business approval of the exact predicate and timing (report 56 §Decisions).
Only then set `REQUIRE_COMMERCIAL_PARTNER=true` (or pass the option) — a configuration step, not a code change.

## Safety
Default OFF → no production feature flag enabled; `selectConnector`/boot untouched; full regression green (see report 62). No commit/push.

---
*Validation implemented + tested, gated OFF; not enabled in boot; existing workflows intact; blocker to activation documented; nothing staged/committed/pushed.*
