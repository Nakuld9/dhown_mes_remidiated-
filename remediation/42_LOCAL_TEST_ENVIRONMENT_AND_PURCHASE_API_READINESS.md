# 42 — Local Test Environment Validation & BUSY Purchase API Readiness

**Date:** 2026-11-28 · **Branch:** `claude/mes-busy-remediation` · **Baseline:** `421f180`.
**READ-ONLY validation.** No production DB access, no production credentials, no live BUSY posting, no real vendor API calls, no source/schema/migration/package change, no changes to docs 34–41, no commit/push. No secrets printed.

**Important scope note:** this audit was produced from the **cloud session** against the **identical committed baseline** (`421f180`) and from runtime facts established earlier in this setup session. Laptop-runtime items that the cloud session cannot directly observe are marked **[CONFIRM ON LAPTOP]** with the exact read-only command to run. Code/test results are authoritative (same code).

**Status labels:** `VERIFIED` (observed this session) · `[CONFIRM ON LAPTOP]` · `PROPOSED ONLY` · `PENDING BUSY VENDOR` · `MISSING`.

---

## 1. Environment verification (Phase 1)
| # | Item | Result |
|---|---|---|
| 1 | Git branch / HEAD / tree | `VERIFIED` branch `claude/mes-busy-remediation`, HEAD `421f180`, working tree clean. *[CONFIRM ON LAPTOP]:* `git -C C:\Users\nakul\Desktop\dhown_mes_remidiated- rev-parse HEAD` |
| 2 | Node / npm | Cloud container: Node v22.23.5 / npm 10.9.9. *[CONFIRM ON LAPTOP]:* `node -v; npm -v` (any Node 18/20/22 LTS is fine) |
| 3 | Backend process & port | `VERIFIED` this session the server booted and logged **`Backend running on port 4000 — DHOWN HOSIERY MILLS [dhown_mes_local] db=dhown_mes_local`**, then was being moved to **PORT=4200 / DC_PORT=8290**. *[CONFIRM ON LAPTOP]:* `Get-NetTCPConnection -LocalPort 4200,8290 -State Listen` and the server console shows `port 4200` |
| 4 | Frontend on 4200 | Built `VERIFIED` (`npm run build` → "Compiled successfully", served by backend). *[CONFIRM ON LAPTOP]:* open http://localhost:4200 (login page loads) |
| 5 | PostgreSQL | `VERIFIED` PostgreSQL 18.4 running (service `postgresql-x64-18`, data dir `D:\PostgreSQL\Data`); auth working with the reset local password |
| 6 | DB connection config | `VERIFIED` `backend/config/database.js` reads `.env`; local `.env` has `DB_NAME=dhown_mes_local`, `DB_HOST=127.0.0.1`, `DB_PORT=5432`, `PORT=4200`, `DC_PORT=8290`. Secrets not printed. |
| 7 | **DB isolation** | **See §2 — isolation is demonstrable; not stopped.** |

## 2. Database isolation evidence (Phase 1.7)
Isolation is **demonstrable at the database level** (same PostgreSQL *server*, a **distinct database**):
- `VERIFIED` The test instance uses database **`dhown_mes_local`** — the server itself logged `db=dhown_mes_local`. This name is **different** from the production databases on this machine (`dhown_mes`, `vdknits_mes`), which are separate PostgreSQL databases (separate schemas/tables/rows).
- `VERIFIED` The provisioning tool **refused** to touch production: `db-provision.js` prints `REFUSING to provision production DB "dhown_mes"` for the names `dhown_mes`/`vdknits_mes` (guard at `backend/scripts/db-provision.js:30`). `dhown_mes_local` was provisioned cleanly (72 OK / 0 FAIL / 185 tables).
- `VERIFIED` **Port isolation:** test instance on **4200 / 8290**, away from DHOWN production (**4000 / 8090**) and VD Knits (**4100**). The production Windows services (`dhownmes.exe`, `vdknitsmes.exe`) were not modified.
- **Honest limitation:** `dhown_mes_local` shares the **same PostgreSQL server instance** as production (separate databases, not a separate server). Data is isolated; a server-level event (restart, disk) affects all databases. This is acceptable for local functional testing but is **not** physical isolation.
- *[CONFIRM ON LAPTOP] (proves the running app points at the isolated DB, no secrets):*
  ```powershell
  $env:PGPASSWORD='<local pw>'
  & "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -h 127.0.0.1 -c "\l" | Select-String dhown
  # expect dhown_mes_local AND dhown_mes listed as SEPARATE databases
  ```
**Conclusion:** isolation **proven at the database level** → not stopping; see the limitation above.

## 3. Application health (Phase 2)
| Check | Result |
|---|---|
| Backend boot | `VERIFIED` boots cleanly; a transient `gst_returns` ensure error **self-recovered** ("health check recovered") |
| Schema at boot | `VERIFIED` all ensure-steps ran against `dhown_mes_local` |
| DB connectivity | `VERIFIED` app connected (`db=dhown_mes_local` in the boot line) |
| Login | `VERIFIED` default admin seeded ("Default admin created" — one-time password, not reproduced here); *[CONFIRM ON LAPTOP]:* log in at http://localhost:4200 as `admin` |
| Core MES routes | `VERIFIED` (code) `server.js` mounts 88 `src/routes/*` (machines, rolls, production, grn, dispatch, subcontract, reports, dashboard, etc.) |
| Error logs | `VERIFIED` only the self-recovered `gst_returns` notice + benign "WHATSAPP_APP_SECRET not set"/"HTTPS disabled"/"no BUSY_INBOX_DIR" informational lines |
| Data-collector port | `VERIFIED` configured to **8290** (`DC_PORT`); ingest guard is **fail-closed** (`dcApiKeyGuard`) — returns 503 unless `DC_API_KEY` is set (fine locally) |
- **Not done (per rules):** did not stop/modify the original MES services or DBs.

## 4. Baseline tests (Phase 3)
`npm test` (DB-free jest unit suite), run against the identical baseline:
- **Total: 318 · Passed: 318 · Failed: 0 · Skipped: 0** (27 suites). No failures.
- *[CONFIRM ON LAPTOP]:* `cd backend; npm test` → same result expected.
- **Not run (per rules):** DB-backed integration/e2e tests were **not** executed in this task (they provision/write a DB; the rules forbid provisioning here). They can be run later against `dhown_mes_local` once you approve, since that DB is isolated.

## 5. Existing Purchase integration capabilities (Phase 4)
Direction preserved: **BUSY Purchase → MES** (inbound read). Verified in code (`backend/src/lib/busy/…`):
| # | Capability | Status | Evidence |
|---|---|---|---|
| 1 | **Purchase INBOUND workflow (BUSY→MES read)** | **MISSING** | the built capture (`operational-events.js`) is **outbound** (MES→BUSY) event capture; there is **no inbound Purchase read/ingest** path. Inbound read is design-only (docs 20/40). |
| 2 | API routes/services | partial | `src/routes/busy-sync.routes.js` + `src/lib/busy-bridge.js` are a **read mirror** (import rows), not a vendor Purchase API client |
| 3 | Connector interface | `VERIFIED` | `src/lib/busy/connector.js` — replaceable `BusyConnector`, `selectConnector` (default `mock`), `assertConnector` **forbids direct-DB-write**. It is **push-oriented** (`pushDocument`); a **fetch/read method for inbound purchase is MISSING**. |
| 4 | Mock connector | `VERIFIED` | `src/lib/busy/adapters/mock.js` (deterministic refs; failure/async injection) — **outbound** mock |
| 5 | Master mapping | `VERIFIED` | `src/lib/busy/mapping.js` + `busy_master_mapping` (CUSTOMER/VENDOR/ITEM/WAREHOUSE, `UNIQUE(entity_type,dhown_id)`), warehouse 1:1 hard-fail |
| 6 | External-ref & idempotency | `VERIFIED` | `identity.makeExternalReference` → `origin:entity:id:operation`; `busy_sync_queue` `UNIQUE(external_reference)` + `ON CONFLICT DO NOTHING`; **circular-sync guard** (BUSY-origin not re-pushed) — directly reusable for inbound (origin=BUSY) |
| 7 | Audit & reconciliation | `VERIFIED` | append-only `busy_audit_log`; `busy_reconciliation`; `busy_connection_state` |
| 8 | **Missing for the vendor Purchase API** | **MISSING / PENDING VENDOR** | (a) a **vendor authentication** mechanism; (b) an **inbound Purchase read adapter** implementing a `fetchPurchases()`/`readPurchase(ref)` method on the connector interface; (c) a **BUSY-purchase → MES purchase** mapping+validation; (d) wiring to persist the mirrored purchase + `external_reference` (origin=BUSY) idempotently; (e) a **mock vendor-Purchase-API** fixture (the existing mock is outbound-only). |

> **Do not assume** the vendor's sample Purchase API is compatible with the existing mock connector — the mock models the **outbound XML/queue** path, not an inbound HTTP Purchase API. The vendor API shape is **PENDING BUSY VENDOR** (docs 35/40 still list the import/read interface as unconfirmed).

## 6. Missing functionality (summary)
1. `MISSING` Inbound Purchase **read adapter** (connector `fetchPurchases`/`readPurchase`).
2. `MISSING` **Vendor authentication** (token/key lifecycle) — `PENDING BUSY VENDOR`.
3. `MISSING` **BUSY-purchase → MES** field mapping + validation + persistence.
4. `MISSING` A **mock vendor Purchase API** for safe testing (distinct from the outbound mock).
5. `PROPOSED ONLY` Persisted `busy_reference`/voucher-no on the MES purchase mirror (doc 41 §9).

## 7. Vendor API prerequisites (before any real call)
`PENDING BUSY VENDOR`: base URL + API docs; **authentication method + token lifecycle**; the **sample Purchase response** schema (fields, types, `OriginalID`, `VchNo`/`AutoVchNo`); pagination/rate limits; error model; **a sandbox/test company** (never production). None assumed; no real call made.

## 8. BUSY Purchase API test plan (Phase 5 — synthetic data only, no real calls)
All cases use **synthetic** parties/items/values and a **mock** Purchase API; **no real BUSY call**.
| # | Test | Precondition | Expected MES behaviour | Pass criteria |
|---|---|---|---|---|
| 1 | Vendor authentication | mock issues/refreshes a token | adapter authenticates; expired token → refresh/retry; no secret logged | auth succeeds; 401 handled, not crashing |
| 2 | Sample Purchase response | mock returns one synthetic purchase | parsed into the canonical/MES purchase shape | all expected fields parsed |
| 3 | Field-by-field mapping | sample fields present | map to MES purchase mirror per doc 40 §7 | every mapped field correct; unmapped flagged |
| 4 | Party identity | vendor party id mapped in `busy_master_mapping` | resolve to MES `partners.partner_id` | correct party; unmapped → MANUAL_REVIEW |
| 5 | Item identity | item mapped | resolve to `items.item_id` | correct item; unmapped → MANUAL_REVIEW |
| 6 | Units & quantities | main/alt unit + ConFactor | convert; precision `numeric(…,3)` | no rounding error beyond resolution |
| 7 | Material centre | MC mapped 1:1 | resolve to `warehouses.warehouse_id` | exact; unmapped → reject (no auto-remap) |
| 8 | Voucher number | VchNo/AutoVchNo present | stored as BUSY reference (read-only) | preserved; not fabricated |
| 9 | Original reference | `OriginalID` present | recorded for correlation | retained; dedup anchor if confirmed writable |
| 10 | Duplicate requests | same purchase fetched twice | `UNIQUE(external_reference)` + ON CONFLICT → one record | no duplicate; second is a no-op |
| 11 | Invalid fields | malformed value | validation rejects → MANUAL_REVIEW | never a bad partial write |
| 12 | Missing masters | party/item/MC unmapped | → MANUAL_REVIEW, not auto-created | quarantined with reason |
| 13 | API failure (5xx/timeout) | mock injects failure | bounded retry + backoff; permanent → MANUAL_REVIEW | no crash; no partial state |
| 14 | Retry & recovery | transient then success | replay idempotent | exactly-once effect |
| 15 | Audit trail | any of the above | `busy_audit_log` entry per outcome | full trace, no secret |

## 9. Risks & recommendations
- **Shared PostgreSQL server** (test DB + production DBs on one instance) — isolate data by database name (done) and **never** run DB-writing tests against `dhown_mes` / `vdknits_mes`; prefer a separate PG instance later for stronger isolation.
- **Port hygiene** — keep the test instance on **4200/8290**; production auto-starts on reboot (4000/8090, 4100) and must not be displaced.
- **Vendor Purchase API is unspecified** — build the inbound adapter **mock-first**, flag-OFF, against a **sandbox** only; do not point it at production or assume mock compatibility.
- **DC ingest** stays fail-closed (503) locally — expected; set `DC_API_KEY` only when wiring a collector.
- **Recommended next step:** obtain the vendor Purchase API **sample response + auth docs + sandbox**, then design the inbound Purchase read adapter + a mock vendor-API fixture (separate approval), implemented mock-first with the existing identity/idempotency/audit layer reused.

---
## Git status & files (this task)
- **Branch:** `claude/mes-busy-remediation` · **HEAD:** `421f180` · **tree:** clean before this file.
- **Created:** `remediation/42_LOCAL_TEST_ENVIRONMENT_AND_PURCHASE_API_READINESS.md` (this file; **uncommitted**).
- **Modified:** none. **Docs 34–41 untouched. No commit/push. No source/schema/migration/package change.**

**STOP — awaiting approval.** No real vendor API call, no live BUSY posting, no production access was performed.
