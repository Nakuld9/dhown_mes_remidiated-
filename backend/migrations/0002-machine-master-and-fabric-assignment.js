// 0002-machine-master-and-fabric-assignment.js
//
// Milestone 105 — Machine Management & Production Monitoring.
//
// ADDITIVE, NON-DESTRUCTIVE schema only. This migration:
//   1. Adds the extended Machine-Master columns that do NOT already exist on
//      `machines` (manufacturer/model/serial_number/needles_count/
//      cylinder_diameter/rpm_target/kg_per_counter already exist — NOT re-added).
//   2. Widens `machine_downtime.source` (20 → 40) so a 'VENDOR_CLOUD:<vendor>'
//      label fits — a lossless widening, like 0001's roll_id change. Adds the
//      richer downtime capture columns (category/technician/remarks/
//      maintenance_ref/resolution_status/external_ref), all nullable.
//   3. Creates `machine_fabric_assignments` (item-linked running-fabric history)
//      with FKs to machines/items and a partial unique index guaranteeing at
//      most one RUNNING assignment per machine. Fresh empty table — safe.
//   4. Adds `machines.fabric_item_id` (the canonical item link for the current
//      running fabric; the free-text `fabric` column is kept as a display label).
//
// Every statement is IF NOT EXISTS / ADD COLUMN IF NOT EXISTS, so re-running is a
// no-op. No column is dropped, no data rewritten, no row deleted. No unique
// constraint is placed on existing machine data (duplicate serials are prevented
// in the application layer so pre-existing rows can never make boot fail).
// Runs in the migration runner's own transaction (src/db/migrate.js).

module.exports = {
  async up(client) {
    // ── 1. Extended Machine-Master columns (only the genuinely new ones) ──────
    const newMachineCols = [
      ['machine_code', 'varchar(50)'],
      ['vendor', 'varchar(100)'],
      ['machine_category', 'varchar(50)'],
      ['production_section', 'varchar(50)'],
      ['machine_location', 'varchar(100)'],
      ['commissioning_date', 'date'],
      ['vendor_cloud_device_id', 'varchar(100)'],
      ['data_collection_method', 'varchar(30)'],
      ['communication_status', 'varchar(20)'],
      ['last_telemetry_at', 'timestamptz'],
      ['maintenance_notes', 'text'],
      ['fabric_item_id', 'integer'],
    ];
    for (const [col, type] of newMachineCols) {
      await client.query(`ALTER TABLE machines ADD COLUMN IF NOT EXISTS ${col} ${type}`);
    }
    // Index to make serial-number duplicate checks + device-id lookups fast.
    // NON-unique on purpose: existing data may contain duplicate/blank serials,
    // and uniqueness is enforced in the create handler, not by a constraint that
    // could fail to build on legacy rows.
    await client.query(`CREATE INDEX IF NOT EXISTS idx_machines_serial ON machines(serial_number) WHERE serial_number IS NOT NULL`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_machines_vendor_device ON machines(vendor_cloud_device_id) WHERE vendor_cloud_device_id IS NOT NULL`);

    // ── 2. Downtime: widen source + richer capture columns ───────────────────
    const srcCol = await client.query(`
      SELECT data_type, character_maximum_length
        FROM information_schema.columns
       WHERE table_schema='public' AND table_name='machine_downtime' AND column_name='source'`);
    if (srcCol.rows.length && Number(srcCol.rows[0].character_maximum_length) < 40) {
      // Lossless widening (varchar(20) → varchar(40)); existing values preserved.
      await client.query(`ALTER TABLE machine_downtime ALTER COLUMN source TYPE varchar(40)`);
    }
    const newDowntimeCols = [
      ['category', 'varchar(40)'],
      ['vendor_reason', 'varchar(200)'],
      ['technician', 'varchar(100)'],
      ['remarks', 'text'],
      ['maintenance_ref', 'varchar(100)'],
      ['resolution_status', 'varchar(20)'],
      ['external_ref', 'varchar(150)'],
    ];
    for (const [col, type] of newDowntimeCols) {
      await client.query(`ALTER TABLE machine_downtime ADD COLUMN IF NOT EXISTS ${col} ${type}`);
    }
    // Vendor/collector dedup: at most one row per (source, external_ref) when a
    // ref is present. Partial index — manual rows (external_ref IS NULL) are
    // unaffected and never blocked. Safe: no existing rows carry external_ref.
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_downtime_source_extref
      ON machine_downtime(source, external_ref) WHERE external_ref IS NOT NULL`);

    // ── 3. machine_fabric_assignments (item-linked, history-preserving) ──────
    await client.query(`
      CREATE TABLE IF NOT EXISTS machine_fabric_assignments (
        assignment_id          BIGSERIAL     PRIMARY KEY,
        machine_id             VARCHAR(20)   NOT NULL REFERENCES machines(machine_id),
        item_id                INTEGER       NOT NULL REFERENCES items(item_id),
        item_code              VARCHAR(50),
        item_name              VARCHAR(200),
        operator_id            INTEGER,
        operator_name          VARCHAR(100),
        assigned_by            VARCHAR(80),
        production_ref         VARCHAR(100),
        expected_qty_kg        NUMERIC(12,3),
        status                 VARCHAR(12)   NOT NULL DEFAULT 'RUNNING',
        started_at             TIMESTAMPTZ   NOT NULL DEFAULT now(),
        ended_at               TIMESTAMPTZ,
        previous_assignment_id BIGINT,
        notes                  TEXT,
        created_at             TIMESTAMPTZ   NOT NULL DEFAULT now(),
        CONSTRAINT chk_mfa_status CHECK (status IN ('RUNNING','STOPPED','COMPLETED','CHANGED'))
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mfa_machine_status ON machine_fabric_assignments(machine_id, status)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mfa_item ON machine_fabric_assignments(item_id)`);
    // At most one RUNNING assignment per machine (the core lifecycle invariant).
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_mfa_one_running
      ON machine_fabric_assignments(machine_id) WHERE status='RUNNING'`);

    // ── 4. FK for the denormalised current-fabric link ───────────────────────
    // machines.fabric_item_id → items.item_id. Added as NOT VALID-free simple FK
    // on the new (all-NULL) column; existing NULLs satisfy it immediately.
    const fk = await client.query(`
      SELECT 1 FROM pg_constraint WHERE conname='fk_machines_fabric_item'`);
    if (fk.rows.length === 0) {
      await client.query(`
        ALTER TABLE machines
          ADD CONSTRAINT fk_machines_fabric_item
          FOREIGN KEY (fabric_item_id) REFERENCES items(item_id)`);
    }
  },

  // Intentionally a no-op. This migration only ADDS columns/tables/indexes; the
  // framework's documented rollback is a backup restore (migrations/README.md,
  // docs/DISASTER_RECOVERY.md), not an untested destructive down().
  async down() {},
};
