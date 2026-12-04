# 120 — Manual Production Entry: Implementation (M107, Phases 2–3)

**Date:** 2026-12-03 · **Branch:** `claude/mes-busy-remediation`

Manual production entry extends the existing `/api/production-entry` surface and
the existing Production page. It records what a machine knitted in a shift as a
**business transaction** with server-side validation and a stable set of DB-id
references (machine / item / operator / shift). No telemetry is invented.

## Schema (migration `0003-manual-production-entries.js`, additive/idempotent)

`manual_production_entries` (header) + `manual_production_entry_audit` (trail).
Header columns of note:

| Column | Purpose |
|---|---|
| `entry_no` | human ref `MPE-YYYYMMDD-#####` keyed on the row id (unique) |
| `machine_id` FK → machines | the machine (validated active) |
| `record_date`, `shift` | date + canonical shift code `D`/`N`/`C` |
| `item_id` FK → items | fabric from the Item Master (defaults to the machine's assigned fabric) |
| `operator_id` FK → operators | who produced it (validated active) |
| `roll_count`, `total_weight_kg`, `roll_details` jsonb | quantities; per-roll weights authoritative when present |
| `start_time`, `end_time`, `duration_minutes` | optional timing |
| `remarks` | free text |
| `status` | lifecycle (doc 121) |
| `fabric_override`, `override_reason` | supervisor exception vs assigned fabric |
| `correction_of`, `superseded_by` | correction linkage (doc 121) |
| `rolls_posted`, `posted_at`, `posted_roll_ids`, `production_posted_kg` | posting idempotency + exact-reversal (doc 122) |
| `created_by/at`, `modified_by`, `updated_at` | creator/modifier audit |

## APIs (`backend/src/routes/production-entry.routes.js`)

| Method & path | Role | Action |
|---|---|---|
| `POST /api/production-entry/entries` | OPERATOR | create (DRAFT, or SUBMITTED with `submit:true`) |
| `GET /api/production-entry/entries` | any auth | list + filters (`from,to,machine_id,shift,operator_id,item_id,status,limit`) |
| `GET /api/production-entry/entries/:id` | any auth | detail + audit history + posted rolls |
| `PUT /api/production-entry/entries/:id` | OPERATOR | edit (DRAFT / CORRECTION_REQUESTED only) |
| `POST …/:id/submit` | OPERATOR | DRAFT/CORRECTION_REQUESTED → SUBMITTED |
| `POST …/:id/approve` | SUPERVISOR | post + APPROVED (doc 122) |
| `POST …/:id/reject` | SUPERVISOR | REJECTED (reason required) |
| `POST …/:id/request-correction` | SUPERVISOR | CORRECTION_REQUESTED (reason required) |
| `POST …/:id/correct` | SUPERVISOR | reverse + supersede + new linked entry |
| `GET /api/production-entry/report` | any auth | aggregates (doc 123) |

Legacy `POST /api/production-entry` and `GET /recent` are **unchanged** (the old
Shift Production Entry page keeps working).

## Validation (`backend/src/lib/manual-production.js`)

Pure shape checks (`validateShape`, unit-tested without a DB):
- `machine_id` required; `shift ∈ {D,N,C}`; `record_date` present, well-formed,
  not in the future.
- `total_weight_kg > 0` (derived from `roll_details` when per-roll weights are
  given); `roll_count` a non-negative integer; each per-roll weight `> 0`;
  `roll_count` must match the number of `roll_details`; `end_time` after
  `start_time`.

DB-backed reference checks (`refChecks`, inside the transaction):
- machine exists **and is active**; item exists **and is active**
  (`status='ACTIVE' AND is_active`); operator exists **and not INACTIVE**.
- fabric-vs-assignment: a differing `item_id` requires `fabric_override` **and**
  `override_reason` (otherwise rejected).
- duplicate guard: same machine/date/shift/operator/total still-live entry is
  rejected `409` unless `allow_duplicate`.

All writes are parameterized and wrapped in a transaction; nothing is ever
overwritten silently (history preserved — doc 121).
