// Inbound Purchase ingestion pipeline (Stage A). BUSY Purchase → MES.
//
//   read → validate → map masters → transform → check duplicate → persist
//        → audit → reconciliation result
//
// Properties:
//   * Direction is ALWAYS BUSY_TO_MES and document_origin is ALWAYS 'BUSY'.
//     The pipeline has NO outbound push path, so a BUSY-originated purchase can
//     never be sent back to BUSY (circular-sync prevention by construction).
//   * Idempotent: a repeated external_reference is a no-op (DUPLICATE).
//   * Unmapped masters or invalid/missing data → MANUAL_REVIEW (persisted with
//     reasons), never silently discarded and never mis-mapped.
//   * Dependency-injected (store, resolver, now) so it runs DB-free in tests;
//     a DB-backed store (store-db.js) persists into busy_sync_queue in production.
//   * Feature-flagged OFF by default (see ./flags) — nothing runs automatically.

const { makeExternalReference } = require('../identity');
const { mapPurchase } = require('./purchase-mapping');

function createMemoryStore() {
  const rows = new Map(); const audits = []; const recon = [];
  return {
    async getByRef(ref) { return rows.get(ref) || null; },
    async insert(rec) { if (rows.has(rec.external_reference)) return { inserted: false }; rows.set(rec.external_reference, rec); return { inserted: true }; },
    async audit(e) { audits.push(e); },
    async reconcile(r) { recon.push(r); },
    _rows: () => [...rows.values()], _audits: () => audits.slice(), _recon: () => recon.slice(),
  };
}

function createPurchaseIngest(deps = {}) {
  const store = deps.store || createMemoryStore();
  const resolver = deps.resolver || {};
  const now = deps.now || (() => new Date().toISOString());
  // explicit guard: this pipeline must never be handed an outbound pusher
  if (deps.pushDocument || deps.enqueueOutbound) {
    throw new Error('purchase-ingest is inbound-only (BUSY→MES); an outbound push dependency is not allowed');
  }

  async function ingestOne(busy) {
    const m = await mapPurchase(busy, resolver);
    const reference = m.reference;
    const external_reference = reference
      ? makeExternalReference({ document_origin: 'BUSY', entity_type: 'TRANSACTION', dhown_entity_id: reference, operation: 'PURCHASE' })
      : `BUSY:TRANSACTION:UNREF-${now()}:PURCHASE`;

    // duplicate check (idempotent) — only meaningful when we have a stable reference
    if (reference) {
      const existing = await store.getByRef(external_reference);
      if (existing) {
        await store.audit({ at: now(), external_reference, kind: 'DUPLICATE', status: existing.status });
        return { status: 'DUPLICATE', external_reference, reference };
      }
    }

    const reasons = [...m.errors, ...m.unmapped];
    const status = m.ok ? 'INGESTED' : 'MANUAL_REVIEW';
    const record = {
      external_reference,
      entity_type: 'TRANSACTION',
      dhown_entity_id: reference || null,
      operation: 'PURCHASE',
      document_origin: 'BUSY',     // ← never re-pushed to BUSY
      direction: 'BUSY_TO_MES',    // ← inbound only
      status,
      payload: m.mes,
      reasons,
      created_at: now(),
    };
    const { inserted } = await store.insert(record);
    if (!inserted) {
      await store.audit({ at: now(), external_reference, kind: 'DUPLICATE', status: 'EXISTING' });
      return { status: 'DUPLICATE', external_reference, reference };
    }
    await store.audit({ at: now(), external_reference, dhown_entity_id: reference, kind: status, reasons });
    const reconciliation = m.ok ? 'MATCH' : 'MISMATCH';   // matches busy_reconciliation.result CHECK
    if (store.reconcile) await store.reconcile({ external_reference, result: reconciliation, reasons });
    return { status, external_reference, reference, reasons, mes: m.mes, reconciliation };
  }

  // Pull from an inbound read connector with pagination + bounded retry on
  // transient (retryable) errors. Permanent errors (e.g. AUTH_FAILED) stop and report.
  async function ingestFromConnector(connector, { since = null, pageSize = 2, maxRetries = 3 } = {}) {
    const results = []; let cursor = 0; let pages = 0;
    for (;;) {
      let page; let attempt = 0;
      for (;;) {
        try { page = await connector.readPurchases({ since, cursor, pageSize }); break; }
        catch (e) {
          if (e && e.retryable && attempt < maxRetries) { attempt += 1; continue; }
          return { ok: false, error_code: e && e.code, error_message: e && e.message, results, pages };
        }
      }
      for (const p of page.purchases) results.push(await ingestOne(p));
      pages += 1;
      if (page.nextCursor == null) break;
      cursor = page.nextCursor;
    }
    return { ok: true, pages, results };
  }

  return { ingestOne, ingestFromConnector, store };
}

module.exports = { createPurchaseIngest, createMemoryStore };
