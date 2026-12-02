# 59 — Historical NULL `partner_id` Assessment & Backfill Strategy (Phase 2)

**Date:** 2026-12-02 · **Branch:** `claude/mes-busy-remediation` · **HEAD:** `51b0deb`.
**Assessment/preparation only — NO backfill performed.** No production DB access; no record updated; read-only SQL + a human-reviewed template prepared. No commit/push.

## Code-supported ways to classify a NULL-`partner_id` dispatch `[VERIFIED]`
From the dispatch loader (`dispatch-loader.js`): a dispatch with `partner_id IS NULL` resolves customer identity to **none** → reason `UNRESOLVED_CUSTOMER_IDENTITY` → **MANUAL_REVIEW** (never READY, never a Sale envelope). Free-text `customer_name` is **never** used to infer identity. So every NULL-`partner_id` dispatch is already, by code, held for manual review — the safe default.

## Read-only profiling (prepared) — `remediation/59_historical_partner_id_profiling.sql`
SELECT-only; run on a **non-production snapshot**:
1. Coverage — total vs with-`partner_id` vs NULL.
2. NULL-`partner_id` counts **by `dispatch_type`** (only commercial FG/GREIGE become Sales).
3. Distinct NULL-`partner_id` `customer_name` values with volumes.
4. **Candidate** matches for **human review** — each distinct name classified `ONE_CANDIDATE` / `MULTIPLE_CANDIDATES` / `NONE` by an exact, case-folded, trimmed compare to `partners.company_name` (a candidate is a *suggestion*, not an identity).
5. Summary counts per review class.

> The SQL **does not update anything** and **does not auto-link**; query 4 only *suggests* candidates for a person to confirm.

## Human-reviewed mapping template (prepared) — `remediation/59_partner_mapping_template.csv`
One row per distinct NULL-`partner_id` `customer_name`. Columns: the name, the SQL `review_class`, the candidate partner (id/name/active), and reviewer fields (`reviewer_decision` ∈ CONFIRM/REJECT/LEAVE_NULL, `approved_partner_id`, `reviewer`, `review_date`, `notes`). A row becomes a backfill instruction **only** when a human sets `reviewer_decision=CONFIRM` with a verified `approved_partner_id`.

## Rules enforced by this strategy
- **No automatic `customer_name → partner_id` matching.** `[VERIFIED]` (SQL produces candidates only; template requires human CONFIRM).
- **Ambiguous (`MULTIPLE_CANDIDATES`) and unmatched (`NONE`) records remain MANUAL_REVIEW** — left NULL unless a human explicitly confirms. `[VERIFIED by design]`
- **No backfill without an approved mapping AND separate explicit approval.** A backfill, when approved, runs as its own reviewed, backed-up, non-production-first migration — **not** part of `0001`, **not** executed here.

## Database validation status
**PENDING — no suitable database available for the real counts.** Production is forbidden; the isolated scratch DB holds only synthetic rows. So the profiling SQL and template are **prepared and ready**, but the actual historical numbers (how many NULL-`partner_id`, the review-class distribution) **have not been measured** and must be run on a sanctioned non-production snapshot before any backfill decision.

## Decisions requiring approval
- Who performs the human review; acceptance bar for a CONFIRM.
- Timing and target of any approved backfill (non-production first).
- Policy for `NONE`/`MULTIPLE_CANDIDATES` (expected: leave NULL → MANUAL_REVIEW).

---
*Assessment only; no backfill; no production DB; read-only SQL + reviewed template prepared; DB validation pending; nothing staged/committed/pushed.*
