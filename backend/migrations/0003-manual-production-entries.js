// 0003-manual-production-entries.js
//
// Milestone 107 — Manual Production Management & Tracking.
//
// ADDITIVE, NON-DESTRUCTIVE schema only. This migration adds exactly ONE new
// business-transaction header table and its append-only audit trail. It does NOT
// touch production_records, rolls, items, operators, machines or any accounting
// table — those are reused by foreign key and by the existing posting path.
//
//   1. `manual_production_entries` — one row per manual production entry (a
//      business transaction with an approval lifecycle). FKs to machines/items/
//      operators by stable id. Posting-idempotency columns (rolls_posted /
//      posted_at / posted_roll_ids / production_posted_kg) let approval post to
//      rolls + production_records exactly once and reverse exactly.
//   2. `manual_production_entry_audit` — append-only transition log (the
//      correction history): every DRAFT→SUBMITTED→APPROVED/REJECTED/… move with
//      actor, reason, and before/after snapshots.
//   3. Supporting indexes for the reporting filters (date / machine / shift /
//      operator / item / status).
//
// Every statement is IF NOT EXISTS, so re-running is a no-op. No column dropped,
// no row rewritten. Runs inside the migration runner's own transaction.

module.exports = {
  async up(client) {
    // ── 1. Header table ──────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS manual_production_entries (
        id                    SERIAL PRIMARY KEY,
        entry_no              VARCHAR(40) UNIQUE,
        machine_id            VARCHAR(20) NOT NULL REFERENCES machines(machine_id),
        record_date           DATE        NOT NULL,
        shift                 VARCHAR(2)  NOT NULL,
        item_id               INTEGER     REFERENCES items(item_id),
        operator_id           INTEGER     REFERENCES operators(operator_id),
        roll_count            INTEGER     NOT NULL DEFAULT 0 CHECK (roll_count >= 0),
        total_weight_kg       NUMERIC(12,3) NOT NULL CHECK (total_weight_kg > 0),
        roll_details          JSONB,
        start_time            TIMESTAMP,
        end_time              TIMESTAMP,
        duration_minutes      NUMERIC(10,2),
        remarks               TEXT,
        status                VARCHAR(24) NOT NULL DEFAULT 'DRAFT'
                              CHECK (status IN ('DRAFT','SUBMITTED','APPROVED',
                                                'REJECTED','CORRECTION_REQUESTED','SUPERSEDED')),
        fabric_override       BOOLEAN     NOT NULL DEFAULT FALSE,
        override_reason       TEXT,
        correction_of         INTEGER     REFERENCES manual_production_entries(id),
        superseded_by         INTEGER     REFERENCES manual_production_entries(id),
        submitted_by          VARCHAR(80),
        submitted_at          TIMESTAMP,
        approved_by           VARCHAR(80),
        approved_at           TIMESTAMP,
        rejected_by           VARCHAR(80),
        rejected_at           TIMESTAMP,
        reject_reason         TEXT,
        rolls_posted          BOOLEAN     NOT NULL DEFAULT FALSE,
        posted_at             TIMESTAMP,
        posted_roll_ids       TEXT[],
        production_posted_kg  NUMERIC(12,3),
        created_by            VARCHAR(80),
        created_at            TIMESTAMP   NOT NULL DEFAULT NOW(),
        modified_by           VARCHAR(80),
        updated_at            TIMESTAMP   NOT NULL DEFAULT NOW()
      )`);

    // ── 2. Append-only audit / correction-history trail ──────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS manual_production_entry_audit (
        id          BIGSERIAL PRIMARY KEY,
        entry_id    INTEGER NOT NULL REFERENCES manual_production_entries(id),
        action      VARCHAR(40) NOT NULL,
        from_status VARCHAR(24),
        to_status   VARCHAR(24),
        actor       VARCHAR(80),
        actor_role  VARCHAR(20),
        reason      TEXT,
        before      JSONB,
        after       JSONB,
        created_at  TIMESTAMP NOT NULL DEFAULT NOW()
      )`);

    // ── 3. Reporting / lookup indexes ────────────────────────────────────────
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mpe_date      ON manual_production_entries(record_date)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mpe_machine   ON manual_production_entries(machine_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mpe_shift     ON manual_production_entries(shift)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mpe_operator  ON manual_production_entries(operator_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mpe_item      ON manual_production_entries(item_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mpe_status    ON manual_production_entries(status)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mpe_audit_eid ON manual_production_entry_audit(entry_id)`);
  },

  // Intentionally a no-op. This migration only ADDS tables/indexes; the
  // framework's documented rollback is a backup restore (migrations/README.md),
  // not an untested destructive down().
  async down() {},
};
