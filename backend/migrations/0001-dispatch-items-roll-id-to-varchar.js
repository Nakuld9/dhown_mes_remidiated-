// 0001-dispatch-items-roll-id-to-varchar.js
//
// Fix a type defect: dispatch_items.roll_id was declared INTEGER, but it holds
// the alphanumeric rolls.roll_id (varchar(50), the rolls PK — a printed roll
// number, not a serial). With the column as integer, a GREIGE dispatch cannot
// store its roll id and the rolls join (dispatch.repository.js, dispatch-loader.js)
// is a varchar=integer type error.
//
// This widens the one column to varchar(50) with a lossless conversion
// (integer::varchar never truncates; NULLs stay NULL). It mirrors the already
// proven sales_return_items conversion in src/db/schema.js:
//     ALTER TABLE sales_return_items ALTER COLUMN roll_id TYPE VARCHAR(40) USING roll_id::varchar;
//
// Scope guards (per approved plan, report 48): ONLY the column type changes.
// No foreign key is added. No index is added. No data values are rewritten.
// Runs in the migration runner's own transaction (src/db/migrate.js), so a thrown
// error rolls the whole change back.

module.exports = {
  async up(client) {
    // Pre-check: only act while the column is still integer; abort if it is missing.
    const col = await client.query(`
      SELECT data_type
        FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name   = 'dispatch_items'
         AND column_name  = 'roll_id'`);
    if (col.rows.length === 0) {
      throw new Error('dispatch_items.roll_id not found — aborting migration');
    }
    if (col.rows[0].data_type === 'character varying') {
      // Already corrected in this environment — idempotent no-op.
      return;
    }

    // The change. USING roll_id::varchar is the explicit, lossless conversion.
    await client.query(
      `ALTER TABLE dispatch_items ALTER COLUMN roll_id TYPE varchar(50) USING roll_id::varchar`);

    // Post-check: confirm the new type; throwing here rolls the transaction back.
    const after = await client.query(`
      SELECT data_type, character_maximum_length
        FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name   = 'dispatch_items'
         AND column_name  = 'roll_id'`);
    const r = after.rows[0] || {};
    if (r.data_type !== 'character varying' || Number(r.character_maximum_length) !== 50) {
      throw new Error(`post-check failed: dispatch_items.roll_id is ${r.data_type}(${r.character_maximum_length}), expected character varying(50)`);
    }
  },

  // Intentionally a no-op. Reverting varchar -> integer is destructive once any
  // alphanumeric roll id has been written ('DHM-...'::integer errors) and would
  // lose data. Rollback is by backup restore (docs/DISASTER_RECOVERY.md), per the
  // migration framework's documented convention (migrations/README.md).
  async down() {},
};
