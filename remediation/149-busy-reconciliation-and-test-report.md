# 149 — Reconciliation & Test Report (Milestone 111)

**Date:** 2026-12-03 · **Branch:** claude/mes-busy-remediation · **HEAD:** 4b95b37
(unchanged — nothing committed). Isolated scratch PostgreSQL only. **No live BUSY call.**

## 1. Scope of testing that was possible

The milestone's §11 test matrix assumes a **verified DocBridge test environment**
(sandbox URL + test company + credentials + `X-Organization-Id`). **None was provided or
found** (`143 §1`, `53` open). Therefore:

- **No live manufacturing voucher was created or verified.** Per §2/§11/§14, a live result
  is **not simulated** and **not claimed**. The mock adapter's "successful" responses are
  synthetic (`mock-docbridge-http.js` header) and are **not** evidence of integration.
- What *is* verified below is (a) that the existing system is unbroken by this milestone
  (regression) and (b) the MES-side data that *would* feed an integration is internally
  consistent and reconcilable **without** BUSY.

## 2. Regression — existing functionality unaffected (GREEN)

No MES runtime code was changed this milestone (only `remediation/143–150` docs added), so
the M110 green baseline stands and was re-confirmed:

| Suite | Result |
|---|---|
| Backend DB-free unit/integration suite | **496 passed**, 31 skipped (gated) |
| Integration suites (scratch PG, real HTTP) | **49 passed** |
| BUSY mock-adapter suites | **34 passed** |
| RBAC/auth integration (M110) | 20/20 within the above |
| Frontend production build | compiled successfully |

M105 / M107 / M108 / M109 / M110 behaviours are included in that run — all green. This
satisfies §11's "run the full regression for M105–M110."

## 3. Job-work reconciliation — proven on the MES side only

Reconciliation of job-work (issued vs received vs rejected vs balance) is computable
**entirely within MES** from `subcontract_challans` + `subcontract_receipts`
(`balance_yarn_kg`, `rejected_weight_kg`, `rolls_received_count`), as described in `145`.
This means a future BUSY integration is **not** required for the factory to reconcile
job-work, and MES remains authoritative. No BUSY-side reconciliation could be performed
because no job-work document can be pushed (`143` rows 14/15).

## 4. Idempotency / retry / audit — model verified present, not exercised live

The `busy_sync_queue` reliability model (`external_reference` idempotency key, `attempt_count`
/ `next_retry_at` retry, `busy_reference`/`error_*` audit) and the mock-adapter test suite
(34 tests) exercise the **send/queue mechanics** against the mock. They demonstrate the
*plumbing* is sound; they do **not** demonstrate live BUSY acceptance, which remains
unverifiable. This distinction is stated explicitly to comply with §14.

## 5. No-live-verification statement (required by §11/§14)

> No connection to a real or sandbox BUSY 21 / DocBridge instance was made during this
> milestone. No real or test BUSY voucher was created. All "success" seen in tests is
> against the in-repo **mock** adapter, whose responses are synthetic. Live integration for
> job-work, BOM, Work Center, Material Center and shift-wise production is **UNVERIFIED and
> STOPPED** pending the vendor dependencies in `143 §5` and `150 §4`.
