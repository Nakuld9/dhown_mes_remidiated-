// Read-only full-dispatch loader for the Sales/Dispatch → BigNext DocBridge sale.
//
// loadDispatchForSale(dispatch_number) assembles the complete dispatch (header +
// lines + the reachable master relationships) that sale-mapping.js consumes, and
// returns a STRUCTURED validation result. It is strictly READ-ONLY: every query
// is a parameterized SELECT; it writes nothing, changes no stock/status/ledger/
// voucher, and makes no API call. It never invents customer/item/unit/tax/
// warehouse mappings — unresolved values are reported with field-level reasons.
//
// It requires an injected db with `.query(sql, params)` (a pg pool or a test
// fake), so it is DB-free testable.

const { mapDispatchToSale } = require('./sale-mapping');

function createDispatchLoader(db) {
  if (!db || typeof db.query !== 'function') throw new Error('dispatch-loader requires a db with .query(sql, params)');

  async function loadDispatchForSale(dispatch_number) {
    const reasons = [];
    if (!dispatch_number) return { status: 'INVALID', dispatch_number: dispatch_number || null, reasons: [{ field: 'dispatch_number', code: 'MISSING_DISPATCH_NUMBER', detail: 'no dispatch_number supplied' }], dispatch: null };

    // --- header (parameterized) ---
    const h = await db.query('SELECT * FROM dispatch_challans WHERE dispatch_number = $1', [dispatch_number]);
    if (!h.rows || h.rows.length === 0) {
      return { status: 'INVALID', dispatch_number, reasons: [{ field: 'dispatch_number', code: 'UNKNOWN_DISPATCH', detail: `no dispatch_challans row for '${dispatch_number}'` }], dispatch: null };
    }
    if (h.rows.length > 1) {
      // Duplicate protection: dispatch_number is UNIQUE in schema, but guard anyway.
      return { status: 'INVALID', dispatch_number, reasons: [{ field: 'dispatch_number', code: 'DUPLICATE_DISPATCH_NUMBER', detail: `${h.rows.length} rows share this dispatch_number` }], dispatch: null };
    }
    const dc = h.rows[0];

    // --- lines, joined to the reachable masters (roll→fabric_item→items; finished_goods) ---
    const li = await db.query(
      `SELECT di.*, fg.location AS fg_location, fg.fabric_type AS fg_fabric,
              r.fabric_item_id, it.item_code, it.item_name
         FROM dispatch_items di
         LEFT JOIN finished_goods fg ON fg.fg_id = di.fg_id
         LEFT JOIN rolls r          ON r.roll_id = di.roll_id
         LEFT JOIN items it         ON it.item_id = r.fabric_item_id
        WHERE di.dispatch_id = $1
        ORDER BY di.item_id`, [dc.dispatch_id]);
    if (!li.rows || li.rows.length === 0) {
      return { status: 'INVALID', dispatch_number, reasons: [{ field: 'lines', code: 'NO_ITEM_LINES', detail: 'dispatch has no line items' }], dispatch: null };
    }

    // --- originating warehouse / material centre (dispatch OUT is from FG-STORE) ---
    const wh = await db.query("SELECT warehouse_id, code, name FROM warehouses WHERE code = $1 LIMIT 1", ['FG-STORE']);
    const fgStore = (wh.rows && wh.rows[0]) || null;
    if (!fgStore) reasons.push({ field: 'location', code: 'MISSING_FG_STORE_WAREHOUSE', detail: "warehouses.code='FG-STORE' not found" });

    // --- customer identity: must NOT be inferred from free-text customer_name ---
    let customer = null;
    if (dc.partner_id) {
      const p = await db.query('SELECT partner_id, company_name FROM partners WHERE partner_id = $1', [dc.partner_id]);
      customer = (p.rows && p.rows[0]) || null;
      if (!customer) reasons.push({ field: 'party', code: 'CUSTOMER_PARTNER_NOT_FOUND', detail: `partner_id ${dc.partner_id} has no partners row` });
    } else {
      reasons.push({ field: 'party', code: 'UNRESOLVED_CUSTOMER_IDENTITY', detail: 'partner_id is not set; free-text customer_name is not a reliable identity' });
    }

    // --- lines: resolve item identity only through a reliable path ---
    const lines = li.rows.map((row, idx) => {
      const sn = idx + 1;
      let source; let resolved_item_name = null;
      if (row.roll_id && row.fabric_item_id && row.item_name) {
        source = 'ROLL'; resolved_item_name = row.item_name;          // reliable: roll → fabric_item_id → items
      } else if (row.fg_id) {
        source = 'FG';
        reasons.push({ field: `line[${sn}].item`, code: 'UNRESOLVED_ITEM_IDENTITY', detail: 'FG line has no reliable item-master link (finished_goods has no item_id)' });
      } else {
        source = 'ADHOC';
        reasons.push({ field: `line[${sn}].item`, code: 'UNRESOLVED_ITEM_IDENTITY', detail: 'ad-hoc line without fg_id/roll item link' });
      }
      return {
        serial_no: sn,
        weight_kg: row.weight_kg,          // quantity, unit KG (verified)
        unit: 'KG',
        rate_per_kg: row.rate_per_kg,
        taxable_value: row.taxable_value,
        gst_rate: row.gst_rate,
        gst_amount: row.gst_amount,
        item_description: row.item_description,
        resolved_item_name,                 // null when not reliably resolvable
        item_ref: { source, roll_id: row.roll_id || null, fg_id: row.fg_id || null, fabric_item_id: row.fabric_item_id || null, item_code: row.item_code || null },
        fg_location: row.fg_location || null,
      };
    });

    // --- status: INVALID only for structural problems; else MANUAL_REVIEW if any
    //     field is unresolved; else READY (MES-side complete & reliable). ---
    const status = reasons.length === 0 ? 'READY' : 'MANUAL_REVIEW';

    const dispatch = {
      dispatch_number: dc.dispatch_number,     // preserved EXACTLY
      dispatch_date: dc.dispatch_date,
      customer_name: dc.customer_name,
      partner_id: dc.partner_id || null,
      notes: dc.notes || null,
      customer,                                 // {partner_id, company_name} or null
      location_ref: fgStore ? fgStore.code : null,      // 'FG-STORE'
      location_name_mes: fgStore ? fgStore.name : null, // MES warehouse name (not yet a BUSY MC name)
      lines,
    };
    return { status, dispatch_number: dc.dispatch_number, reasons, dispatch };
  }

  // Integration helper: a READY loaded dispatch → DocBridge sale envelope via the
  // existing sale-mapping.js (unchanged). A non-READY load is blocked BEFORE any
  // mapping/API — it can never produce a submittable envelope.
  async function toSaleEnvelope(dispatch_number, resolver, config) {
    const loaded = await loadDispatchForSale(dispatch_number);
    if (loaded.status !== 'READY') {
      return { ok: false, status: loaded.status, reasons: loaded.reasons, envelope: null };
    }
    const m = mapDispatchToSale(loaded.dispatch, resolver, config);
    return { ok: m.ok, status: m.ok ? 'MAPPED' : 'MANUAL_REVIEW', reasons: [...m.errors, ...m.unmapped], envelope: m.ok ? m.envelope : null };
  }

  return { loadDispatchForSale, toSaleEnvelope };
}

module.exports = { createDispatchLoader };
