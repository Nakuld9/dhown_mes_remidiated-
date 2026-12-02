# 50 — Dispatch Customer Identity (partner_id) — Plan & Implementation

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `0992212` (unchanged; uncommitted work).
No schema change, no migration, no production DB, no live API, no commit/push. Reports 34–49 unchanged.

## Problem
`dispatch_challans.partner_id` (FK → `partners.partner_id`, baseline `:527`/`:4857`) exists but was **never written** by the dispatch workflow; only free-text `customer_name` was stored. BUSY Sale integration needs a reliable party identity, and the loader (report 46/49) marks any dispatch without `partner_id` as MANUAL_REVIEW.

## Smallest safe solution (implemented)
Thread an **optional, validated** `partner_id` through the existing dispatch create path. No schema change (column already exists), no new master, no new endpoint, no free-text inference.

### Code changes (two files)
1. **`backend/src/services/dispatch.service.js`** — `create()`:
   - Reads `partner_id` from the request body (optional).
   - If supplied: coerces to a positive integer (else `badRequest`), then validates it against the partner master via `repo.findPartner(pid)`; an id with no active partner → `badRequest`. The validated id is stored.
   - If absent/empty: `partner_id` stays **NULL** (unchanged legacy behaviour).
   - `customer_name` remains **required** and is stored verbatim for display/history.
   - Identity is **never** inferred from `customer_name`, and **never** guessed when absent.
2. **`backend/src/repositories/dispatch.repository.js`**:
   - `createDispatch(...)` now accepts `partner_id = null` and includes it in the `dispatch_challans` INSERT (new `$18`).
   - New read-only helper `findPartner(partner_id)` → `SELECT partner_id, company_name FROM partners WHERE partner_id=$1 AND is_active=true` (returns row or null). Validation is **by id only** — never by name.
   - `findById` already `SELECT *`, so retrieval returns `partner_id` and `customer_name` unchanged (no change needed).

### Exact database columns used
- Written: `dispatch_challans.partner_id` (existing integer FK column).
- Read for validation: `partners.partner_id`, `partners.company_name`, `partners.is_active`.
- Preserved: `dispatch_challans.customer_name` (free text, display/history).
- The loader resolves the party only via `dispatch_challans.partner_id → partners.partner_id/company_name` (report 46/49), never from `customer_name`.

### Requirement compliance
| Requirement | How met |
|---|---|
| Use existing partner master | `partners` via `findPartner`; no new master/endpoint |
| Prefer selecting an existing record | Accepts an explicit `partner_id`; rejects unknown ids |
| Preserve UX | Additive optional field; `customer_name` still required; no other behaviour changed |
| No inference from customer_name | Service never name-matches; `findPartner` takes an id only |
| No silent pick when ambiguous | Absent id → NULL; never auto-selected |
| Preserve customer_name | Still stored verbatim |
| Validate partner_id is a valid partner | `findPartner` existence + `is_active` check |
| Retained through create/edit/retrieval | Stored on create; `findById`/`get` return it; **no edit route exists**, so identity is immutable after create (delete+recreate only) |
| Prevent accidental change post-dispatch | No UPDATE path to `partner_id`; dispatch has no edit endpoint |
| Don't break NULL historical dispatches | `partner_id` optional; NULL preserved |
| Historical NULL → MANUAL_REVIEW | Loader emits `UNRESOLVED_CUSTOMER_IDENTITY` (verified) |

### Note on the frontend
The repository contains **no frontend source** (only `frontend/build/` artifacts). The React customer-selection change (send the chosen partner's `partner_id` alongside `customer_name`) is therefore **out of scope here** and must be made in the separate frontend project against the existing partner master (`GET /api/erp/partners`). The backend now accepts and validates that field.

## Tests (DB-free, `backend/test/dispatch-partner-identity.test.js`, 9 passing)
1. Valid partner → validated and stored (`partner_id=5`).
2. Missing partner selection → `partner_id` NULL, **no** partner lookup, dispatch still created.
3. Invalid partner id (999 / 0 / −1 / 'abc' / object) → `badRequest`, **nothing written**.
4. Customer display-name preserved alongside `partner_id`.
5. Historical NULL `partner_id` → loader `MANUAL_REVIEW` (`UNRESOLVED_CUSTOMER_IDENTITY`).
6. Retrieval returns the stored partner identity.
7. Ambiguous customer (name only) → never auto-selected; `partner_id` stays NULL; `findPartner` not called.
8. No free-text matching → `findPartner` only ever called with the numeric id.
9. `customer_name` still required (unchanged).

### Real-DB confirmation (isolated scratch, see report 51)
A GREIGE dispatch created through the **real** service with a valid `partner_id` stored it correctly and the loader returned **READY** (customer resolved as `{partner_id, company_name}`), the first READY the loader has produced.

## Limitations / open items
- Frontend must be updated to send `partner_id` (separate project).
- Validation accepts any active partner (not only `CUSTOMER`-role), deliberately, so job-work/processor dispatches are not blocked; tightening to role is a management decision.
- `customer_name`→`partner_id` backfill for historical rows is **not** attempted (they remain MANUAL_REVIEW) — a data-quality decision, not code.

---
*No schema/migration/production/live-API change; two source files + one test file (new) on top of HEAD 0992212; reports 34–49 unchanged; uncommitted.*
