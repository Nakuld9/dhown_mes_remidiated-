# 121 — Production Approval Lifecycle & Audit (M107, Phase 5)

**Date:** 2026-12-03 · **Branch:** `claude/mes-busy-remediation`

The lifecycle uses the **existing** role ladder (`requireRole`) — no new
permission system. Ranks: OPERATOR=2, SUPERVISOR=3, ADMIN=4, SUPER_ADMIN=5.

## States & transitions

```
                 submit                 approve
 DRAFT ────────────────▶ SUBMITTED ──────────────▶ APPROVED ──(correct)──▶ SUPERSEDED
   ▲   update               │  │ reject                (locked)              │ creates
   └──────── CORRECTION_REQUESTED ◀─ request_correction                      ▼
             (operator edits + resubmits)      REJECTED (terminal)   new linked DRAFT/SUBMITTED
```

Transition table (`TRANSITIONS`, unit-tested):

| From | Allowed actions |
|---|---|
| DRAFT | update, submit→SUBMITTED |
| CORRECTION_REQUESTED | update, submit→SUBMITTED |
| SUBMITTED | approve→APPROVED, reject→REJECTED, request_correction→CORRECTION_REQUESTED |
| APPROVED | correct→SUPERSEDED (nothing else) |
| REJECTED / SUPERSEDED | (terminal) |

## Rules enforced

- **Operators** (rank ≥ 2) create, edit (DRAFT / CORRECTION_REQUESTED only) and
  submit. Editing an APPROVED/SUBMITTED/REJECTED entry returns `409`.
- **Supervisors** (rank ≥ 3) approve / reject / request-correction / correct.
  Reject and request-correction **require a non-empty reason** (`400` otherwise).
- **Approved entries are immutable.** They are never edited in place. A change
  goes through `correct`: the original is preserved and marked `SUPERSEDED`
  (`superseded_by` set), its postings are reversed (doc 122), and a **new linked
  entry** (`correction_of = original.id`) is created. This gives a controlled
  correction process with full history and no silent overwrite.
- A correction that supplies a new total does **not** inherit the original's
  stale per-roll weights (quantity precedence: explicit roll_details → explicit
  total → inherited roll_details → inherited total).

## Audit

Two layers, both written inside the same transaction as the state change:

1. `manual_production_entry_audit` — append-only, one row per transition:
   `action`, `from_status`, `to_status`, `actor`, `actor_role`, `reason`,
   `before`/`after` JSON snapshots, `created_at`. This is surfaced as the
   **correction/approval history** in the UI detail drawer.
2. `audit_logs` — the cross-module trail (module `MANUAL_PRODUCTION`), recording
   `username` + action. `user_id` is left NULL so a best-effort audit write can
   never fail the business transaction on the users FK; the per-entry trail
   above captures the actor and role in full.

Every create, update, submit, approve, reject, request-correction and correct is
captured, so who did what and when is always recoverable.
