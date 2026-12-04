# 123 — Production Reporting (M107, Phase 6)

**Date:** 2026-12-03 · **Branch:** `claude/mes-busy-remediation`

## Endpoint

`GET /api/production-entry/report` (authenticated). Query params:
`group_by` (`machine` | `shift` | `operator` | `fabric` | `date`; default
`machine`), `from`, `to`, `machine_id`, `shift`, `operator_id`, `item_id`.

Returns `{ ok, group_by, rows[], totals }` where each row carries, for the group:

| Field | Meaning |
|---|---|
| `key` / `label` | group id + display name |
| `entries` | number of entries |
| `rolls` | Σ `roll_count` |
| `total_kg` | Σ `total_weight_kg` (all live statuses) |
| `approved_kg` | Σ weight of APPROVED entries |
| `pending_kg` | Σ weight of DRAFT / SUBMITTED / CORRECTION_REQUESTED |
| `approved_entries`, `submitted_entries`, `draft_entries`, `rejected_entries`, `correction_entries` | per-status counts |

`totals` aggregates `total_kg`, `approved_kg`, `pending_kg`, `rolls`, `entries`
across the returned rows.

## Integrity rules

- **Totals come only from saved entries** — the query reads
  `manual_production_entries` directly, never recomputed from telemetry.
- **No double counting / no unit mixing** — a single `SUM(total_weight_kg)` in kg
  per group; `roll_count` summed separately as a count. The report never joins
  `rolls` and `production_records` into one figure.
- **Entered vs submitted vs approved are distinguished** via the per-status
  columns and `approved_kg` / `pending_kg`, so a supervisor can see approved
  versus still-pending tonnage at a glance.
- **Superseded entries are excluded** (`status <> 'SUPERSEDED'`) because their
  postings were reversed — including them would double-count a corrected entry.
- Rejected and correction-requested counts are exposed for visibility.

## Relationship to existing production reports

The existing `/api/production/daily` and `/shift` continue to read the
`production_records` aggregate. Because M107 now posts approved manual production
into `production_records` (doc 122), **manual production finally appears in those
dashboards and the shift/daily KPIs** — a correctness gap the legacy manual path
left open. Downtime-vs-production comparison is available by reading the existing
downtime data alongside these production figures for the same machine/shift/date;
no downtime schema was changed.
