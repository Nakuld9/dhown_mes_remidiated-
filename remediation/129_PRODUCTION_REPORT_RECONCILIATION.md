# 129 — Production & Inventory Report Reconciliation (Milestone 108, Phase 6)

**Date:** 2026-12-03 · Source review + scratch DB.

## Production reports (PASS)

All production-tonnage surfaces read the `production_records` aggregate, into which an
approved manual entry posts exactly once (docs 125, 130). They therefore reconcile and
use one definition (per machine/date/shift, approved production only).

| Surface | Source | Definition | Reconciles? |
|---|---|---|---|
| Production page — manual records table & report | `manual_production_entries` | by status (approved/pending split) | **PASS** |
| `GET /api/production/daily`, `/shift` | `production_records` | approved production per machine/date/shift | **PASS** |
| Main Dashboard production KPIs | `production_records` (+ `dashboard-kpi`) | same | **PASS** |
| Operations Dashboard production | `production_records` / machine `today/shift_production_kg` | same | **PASS** |
| Machine / shift / operator / fabric-wise | `/api/production-entry/report` group_by | approved vs pending, Σ saved entries | **PASS** |

Verified: Σ approved manual entries = `production_records` = Σ posted manual-roll
weight = 38.5 kg on the test dataset. The `/report` endpoint excludes SUPERSEDED entries
so a corrected entry is never double-counted. Totals are single-unit (kg) and never mix
`rolls` with `production_records`.

**Intentional difference (documented):** manual production becomes visible in these
production reports **only after approval** — drafts/submitted are deliberately excluded.
The `/report` endpoint surfaces `pending_kg` separately so pending tonnage is still
visible without being counted as produced.

## Inventory / greige reports (FAIL — F-17, consequence of F-11)

The greige/warehouse inventory totals do **not** reconcile with the Main Dashboard
greige KPI or the Stock Valuation report, because the five surfaces use different
"greige on hand" definitions (doc 126). On the same 38.5 kg of manual greige:

| Surface | greige shown |
|---|---|
| Warehouse Overview / `/api/greige` / Inventory Dashboard | **0 kg** |
| Main Dashboard greige KPI | **38.5 kg** |
| Stock Valuation (live position) | **38.5 kg** |

This is **not an intentional difference** — it is the F-11 defect. Until doc 126's fix
lands, treat greige inventory totals as **unreconciled**: the dashboard greige KPI and
valuation include manual production; the warehouse/greige screens do not.

## Roll inventory totals

Roll counts/weights per the `rolls` table are internally correct (doc 126 PASS), but
which rolls are labelled "greige stock" depends on the same divergent filters, so the
roll-inventory total shown differs by screen for manually-produced rolls (same root
cause).

## Downtime vs production

Downtime (`machine_downtime`) and production (`production_records`) are independent,
unchanged stores; comparing them per machine/shift/date is sound. No schema was
changed, and the comparison was not affected by the manual flow. **PASS.**

## Summary

- **Production reporting: reconciled (PASS).**
- **Inventory/greige reporting: NOT reconciled (FAIL, F-17/F-11)** — fix in doc 126.
