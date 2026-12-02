// DB-backed store for inbound Purchase ingestion (production wiring).
//
// Persists the inbound Purchase mirror into the EXISTING, verified BUSY bridge
// tables — NO schema change:
//   * busy_sync_queue   (document_origin='BUSY', direction='BUSY_TO_MES', the
//                        UNIQUE(external_reference) gives idempotency)
//   * busy_audit_log    (append-only; best-effort)
//   * busy_reconciliation (result ∈ MATCH/MISMATCH/…)
//
// It does NOT write any MES purchase_orders rows yet: the field-level mapping to
// purchase_orders has unresolved BUSY mandatory fields (docs 40/41), so Stage A
// records the operational Purchase reference in the bridge queue and routes
// anything unmapped/invalid to MANUAL_REVIEW. Promoting the mirror into
// purchase_orders is a later, separately-approved step.
//
// NOTE: this store is exercised only behind the OFF-by-default flag against the
// ISOLATED test database (dhown_mes_local) — it is NOT used by the DB-free unit
// tests, which use the in-memory store.

function createDbStore(pool) {
  return {
    async getByRef(ref) {
      const r = await pool.query('SELECT id, status FROM busy_sync_queue WHERE external_reference=$1', [ref]);
      return r.rows[0] || null;
    },
    async insert(rec) {
      const r = await pool.query(
        `INSERT INTO busy_sync_queue
           (entity_type, dhown_entity_id, operation, document_origin, direction,
            payload, external_reference, status, error_message, error_details, created_by)
         VALUES ($1,$2,$3,'BUSY','BUSY_TO_MES',$4,$5,$6,$7,$8,'INBOUND_PURCHASE')
         ON CONFLICT (external_reference) DO NOTHING
         RETURNING id`,
        [rec.entity_type, rec.dhown_entity_id, rec.operation,
         JSON.stringify(rec.payload || {}), rec.external_reference, rec.status,
         rec.reasons && rec.reasons.length ? rec.reasons.join('; ') : null,
         rec.reasons && rec.reasons.length ? JSON.stringify({ reasons: rec.reasons }) : null]);
      return { inserted: r.rowCount > 0 };
    },
    async audit(e) {
      // append-only, best-effort (mirrors queue.js audit behaviour)
      await pool.query(
        `INSERT INTO busy_audit_log
           (entity_type, dhown_entity_id, external_reference, operation, final_status, actor)
         VALUES ('TRANSACTION', $1, $2, 'PURCHASE', $3, 'inbound-purchase')`,
        [String(e.dhown_entity_id || e.external_reference || '-'), e.external_reference || null,
         String(e.kind || e.status || 'INFO')]).catch(() => {});
    },
    async reconcile(r) {
      const result = ['MATCH', 'MISMATCH', 'MISSING_IN_BUSY', 'MISSING_IN_MES', 'DUPLICATE'].includes(r.result) ? r.result : 'MISMATCH';
      await pool.query(
        `INSERT INTO busy_reconciliation (run_id, entity_type, external_reference, result, differences)
         VALUES ($1,'TRANSACTION',$2,$3,$4)`,
        [`inbound-purchase-${new Date().toISOString().slice(0, 10)}`, r.external_reference, result,
         r.reasons && r.reasons.length ? JSON.stringify({ reasons: r.reasons }) : null]).catch(() => {});
    },
  };
}

module.exports = { createDbStore };
