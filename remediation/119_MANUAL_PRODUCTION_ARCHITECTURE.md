# 119 — Manual Production Management: Architecture & Design (Milestone 107, Phase 1)

**Date:** 2026-12-03
**Branch:** `claude/mes-busy-remediation`
**Scope:** Complete manual production recording + tracking, integrated with the
existing Machine Master, Item Masters, operators, shifts, rolls and inventory.
Manual entry is the **current operational source of truth** for production (no
data collector is wired in the pilot; ESP32 is explicitly out of scope — see
`116_...` and Phase 10 below).

This document is the Phase-1 audit record and the design decision it leads to.
It changes no code. Implementation follows in Phases 2–12 (docs 120–124).

---

## 1. What already exists (audited, not re-audited)

### 1.1 Production data stores

| Store | Grain | Written by | Read by |
|---|---|---|---|
| `production_records` | one row per (machine, date, shift); `UNIQUE(machine_id, record_date, shift)` | roll **approval** (`PUT /api/rolls/approve/:id`) via `ON CONFLICT … production_kg = production_kg + $` | `GET /api/production/daily`, `/shift`; dashboard shift/daily KPIs |
| `production_history` | HOURLY / SHIFT / DAILY telemetry buckets | live collector path | trend charts |
| `rolls` | one row per physical roll (inventory unit) | live close/approve **and** the legacy manual-entry lib | `GET /api/rolls`, Production page roll table, greige-stock KPI |
| `machine_fabric_assignments` | running-fabric history per machine (M105) | fabric assignment (`machines.routes`) | machine fabric display, assignment history |
| `machine_live_data` | latest telemetry snapshot | collector | live status (fleet-status module) |

**Canonical production-posting point.** The *only* place that writes
`production_records` today is roll approval in `rolls.routes.js`:

```sql
INSERT INTO production_records (machine_id, record_date, shift, production_kg, sample_count)
VALUES ($1,$2,$3,$4,1)
ON CONFLICT (machine_id, record_date, shift) DO UPDATE SET
  production_kg = production_records.production_kg + $4,
  sample_count  = production_records.sample_count + 1,
  updated_at    = NOW();
```

M107 mirrors this exact statement — it does **not** invent a second posting
convention.

### 1.2 Existing manual-entry path (to be extended, not duplicated)

- `backend/src/lib/production-entry.js` — `create({machine_id, shift, date,
  fabric_type, rolls:[{weight_kg}]}, by)` inserts each weight as a **CLOSED**
  greige roll (`status='CLOSED'`, `warehouse_status='IN_STOCK'`,
  `quarantine_status='NONE'`, `source='MANUAL'`), roll id
  `${prefix}-${machine_id}${fabricPart}-${datePart}-${shift}-M${seq}`.
  `recent({limit})` lists `source='MANUAL'` rolls.
- `backend/src/routes/production-entry.routes.js` — `/api/production-entry`:
  `POST /` + `GET /recent` (both `requireRole('OPERATOR')`).
- `frontend/src/pages/ShiftProductionEntry.jsx` — weights-only entry UI.

**Gaps vs. M107 requirements:** no operator selection, no Item-Master fabric
selection, **no approval lifecycle**, **no server-side validation** (machine
active / item valid / operator valid / duplicate / fabric-vs-assignment), and
**it never writes `production_records`** — so manual production is invisible to
`/daily`, `/shift` and the dashboard shift/daily KPIs. Closing that gap is the
core of M107.

### 1.3 Reusable masters & conventions

- **Machines** — `machines(machine_id varchar PK, active boolean, fabric,
  fabric_code, …)`; running fabric is `machine_fabric_assignments` RUNNING,
  surfaced by `GET /api/machines` as `running_item_id/code/name`.
- **Item Master (fabric)** — `items(item_id PK, item_code, item_name,
  category_id, status 'ACTIVE', is_active boolean, …)`; listed by
  `GET /api/erp/items?category=&status=&q=`.
- **Operators** — `operators(operator_id int PK, operator_code, operator_name,
  status)`; `GET /api/operators` returns active operators.
- **Shifts** — `src/lib/shift.js` → `detectCurrentShift()` returns `D` / `N`
  (2-shift) or `D` / `N` / `C` (3-shift). **Canonical shift codes are `D/N/C`.**
  (The legacy `ShiftProductionEntry.jsx` uses `A/B`, which never matched the
  `production_records.shift` the dashboards query — M107 standardises on `D/N/C`.)
- **Auth** — `verifyToken` + `requireRole(minRole)`; ranks OPERATOR=2,
  SUPERVISOR=3, ADMIN=4, SUPER_ADMIN=5. **No new permission system is introduced.**
- **Audit** — `audit_logs(username, action, module, old_value, new_value,
  timestamp)` for cross-module audit.
- **Greige stock** — counted off the `rolls` table. (Two definitions coexist in
  the codebase: the dashboard KPI uses `warehouse_status='IN_STOCK' AND
  quarantine_status='NONE'`; `greige.repository` uses `status='APPROVED' AND
  warehouse_status IN (NULL,'GREIGE')`. This pre-existing inconsistency is **out
  of scope** — M107 does not change accounting/greige definitions. See §5.)

---

## 2. Design decision

### 2.1 One new header table (justified — not a duplicate)

No existing table can carry a manual *production entry with an approval
lifecycle*: `production_records` is a keyed aggregate (one row per
machine/date/shift, no operator/remarks/status), and `rolls` is a per-roll
inventory unit with no submit→approve workflow. A manual production entry is a
**business transaction** (operator records → supervisor approves) distinct from
both. We therefore add exactly **one** header table plus its audit trail:

- **`manual_production_entries`** — the entry header: machine, date, shift,
  fabric `item_id` (FK → `items`), `operator_id` (FK → `operators`),
  `roll_count`, `total_weight_kg`, optional `roll_details` (jsonb per-roll
  weights), optional start/end/duration, remarks, `status`, fabric-override
  flag+reason, correction linkage (`correction_of`, `superseded_by`),
  workflow stamps (submitted/approved/rejected by+at, reject reason),
  posting-idempotency fields (`rolls_posted`, `posted_at`, `posted_roll_ids`,
  `production_posted_kg`), and `created_by/modified_by/…`.
- **`manual_production_entry_audit`** — append-only transition log: `entry_id`,
  `action`, `from_status`, `to_status`, `actor`, `actor_role`, `reason`,
  `before` jsonb, `after` jsonb, `created_at`. This is the correction history.

All reuse of masters is by **stable DB id** (machine_id, item_id, operator_id) —
no free-text relationships. Rolls are **not** duplicated; the entry *references*
the rolls it materialises by id.

### 2.2 Lifecycle

```
                 submit                approve
 DRAFT ────────────────▶ SUBMITTED ─────────────▶ APPROVED ──(correct)──▶ SUPERSEDED
   ▲                        │  │                       (locked)              │
   │ update                 │  │ reject                                      │ creates
   │                        │  ▼                                             ▼
CORRECTION_REQUESTED ◀──────┘ REJECTED (terminal)                    new linked DRAFT/SUBMITTED
   (operator edits, resubmits)
```

- **OPERATOR** (rank ≥ 2) creates/updates/submits; editing allowed only in
  `DRAFT` or `CORRECTION_REQUESTED`.
- **SUPERVISOR** (rank ≥ 3) approves / rejects / requests-correction. Reject and
  request-correction **require a reason**.
- **APPROVED is immutable.** It is never silently edited. A change to an approved
  entry goes through `correct`: the original is **preserved** and marked
  `SUPERSEDED`, its postings are **reversed**, and a new linked entry
  (`correction_of = original.id`) is created. Every transition is written to
  `manual_production_entry_audit` with actor + timestamp (+ a row in
  `audit_logs`).

### 2.3 Inventory / production posting (Phase 4 + 8)

On **APPROVE only**, inside one transaction:

1. **Materialise rolls** exactly as the legacy manual path does
   (`status='CLOSED'`, `warehouse_status='IN_STOCK'`, `source='MANUAL'`, same
   roll-id format) — reusing a shared `roll-materialize.js` helper so there is a
   single roll-id implementation. Roll ids are recorded in
   `posted_roll_ids`.
2. **Increment `production_records` once** by `total_weight_kg` using the
   canonical `ON CONFLICT` statement above; `production_posted_kg` stores the
   exact amount posted for precise reversal.
3. Set `rolls_posted=true`, `posted_at=now()`. The step is **idempotent** —
   if `rolls_posted` is already true it is a no-op, so a double approve/re-run
   cannot double-post.

**No double counting:** the two stores feed disjoint views — `production_records`
feeds `/daily` + `/shift` + shift/daily KPIs; `rolls` feeds the roll table +
greige KPI. No single metric sums both. This is precisely the relationship roll
approval already maintains (it creates a roll **and** increments
`production_records`).

**Reversal** (correction of an approved entry): mark the posted rolls
`CANCELLED`, decrement `production_records` by `production_posted_kg`
(floored at 0), clear `rolls_posted`. Audited.

**Ledger / costing / BUSY are untouched this milestone.** The legacy manual path
posts greige rolls `IN_STOCK` *without* a ledger entry (only live roll approval
posts to the ledger), and M107 keeps that behaviour to avoid changing accounting
in a manual-entry milestone. The dependency (whether manual greige should post to
the financial ledger) is documented, not actioned — see doc 122.

### 2.4 APIs (extend `/api/production-entry`; reporting under it)

Lifecycle: `POST /` (create), `GET /` (list+filters), `GET /:id` (detail+audit),
`PUT /:id` (edit draft), `POST /:id/submit`, `POST /:id/approve` (SUPERVISOR),
`POST /:id/reject` (SUPERVISOR), `POST /:id/request-correction` (SUPERVISOR),
`POST /:id/correct` (SUPERVISOR). Reporting: `GET /report?group_by=&from=&to=&…`.
The legacy `POST /` + `GET /recent` remain for backward compatibility.

### 2.5 UI (Phase 9) — extend, don't duplicate

The existing read-only `frontend/src/pages/Production.jsx` gains a manual-entry
panel + an entries table with filters, status pills, approval/correction
actions, and a correction-history drill. No new route/module is added.

---

## 3. What is reused (no duplication)

- Masters: `machines`, `items` (+ `/api/erp/items`), `operators`
  (`/api/operators`), shift helpers (`shift.js`).
- Canonical `production_records` posting statement (from `rolls.routes`).
- Roll-id format + greige-roll shape (from `production-entry.js`), via a shared
  `roll-materialize.js`.
- Auth: `verifyToken` + `requireRole` + existing role ranks.
- Audit: `audit_logs`.
- Canonical machine status: **not duplicated** — `fleet-status.js` remains the
  single status source; a production entry is a manual transaction, not telemetry.

## 4. What is new

- Tables `manual_production_entries`, `manual_production_entry_audit`
  (migration `0003-manual-production-entries.js`, additive/idempotent).
- `backend/src/lib/manual-production.js` (lifecycle + validation + reporting) and
  `backend/src/lib/roll-materialize.js` (shared roll builder).
- Extended `production-entry.routes.js`.
- Extended `Production.jsx`.

## 5. Out of scope / documented dependencies

- No change to ledger/costing/BUSY or the greige-definition inconsistency (§1.3).
- No ESP32 / collector changes (Phase 10): manual entry never depends on
  telemetry, and existing collector code is untouched.
- Vendor-cloud ingestion remains future work needing real vendor docs.
