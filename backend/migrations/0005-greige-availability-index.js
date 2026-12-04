// 0005-greige-availability-index.js
//
// Milestone 110 (database-integrity audit). Additive, non-destructive.
//
// Every greige view, the dispatch/subcontract picker, the dashboard KPI and the
// stock-valuation path filter rolls by (status, warehouse_status) — the canonical
// greige-available predicate `status='APPROVED' AND warehouse_status IN
// (NULL,'GREIGE')` established in Milestone 109 (remediation/131). There was no
// index supporting it; the planner fell back to a sequential scan.
//
// This adds a composite index on (status, warehouse_status). It is CREATE INDEX
// IF NOT EXISTS, creates no data, drops nothing, and is safe to run on a fresh or
// an existing database. On the current factory scale (18 machines) the table is
// small, so this is a forward-looking operational index rather than a fix for a
// correctness defect.

module.exports = {
  async up(client) {
    await client.query(
      `CREATE INDEX IF NOT EXISTS idx_rolls_status_warehouse ON rolls (status, warehouse_status)`);
  },
  // Reversible: dropping an index loses no data.
  async down(client) {
    await client.query(`DROP INDEX IF EXISTS idx_rolls_status_warehouse`);
  },
};
