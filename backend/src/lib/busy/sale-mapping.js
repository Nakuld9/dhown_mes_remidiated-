// MES Dispatch → BigNext DocBridge "sale" (document_type 'sale', transaction_type 9).
// Direction: MES → BUSY (approved). Pure, no I/O.
//
// This maps a FULL MES dispatch (header + line items) onto the DocBridge send
// envelope documented at https://www.bignext.in/docs.html. It is NAME-BASED:
// party_name / item_name / location_name are resolved to the exact BUSY ledger
// names via an injected resolver (never guessed from free text). Accounting-
// critical fields that MES does not carry (transaction_tax_type,
// transaction_series_name, receiver) are NOT invented — they must be supplied in
// `config`; if absent, mapping fails (→ the connector routes to MANUAL_REVIEW and
// makes NO API call).
//
// Response semantics (accepted vs created vs posted) and idempotency are handled
// by the connector, not here.

function num(v) { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; }
function isDate(v) { return !!v && Number.isFinite(new Date(v).getTime()); }

// resolver: { party(dispatch)->busyName|null, item(line)->busyName|null, location(dispatch)->busyName|null }
// config:   { receiver, transaction_tax_type, transaction_series_name }
function mapDispatchToSale(dispatch, resolver = {}, config = {}) {
  const errors = [];     // structural/accounting problems → permanent (no API call)
  const unmapped = [];    // name resolution failures → permanent (no API call)
  const d = dispatch || {};

  // ---- config / accounting-critical constants (never invented) ----
  if (!config.receiver) errors.push('MISSING_RECEIVER');                       // documented fixed UUID — must be configured
  if (!config.transaction_tax_type) errors.push('MISSING_TRANSACTION_TAX_TYPE'); // e.g. Central-ItemWise (GST classification)
  if (!config.transaction_series_name) errors.push('MISSING_TRANSACTION_SERIES');

  // ---- header ----
  if (!d.dispatch_number) errors.push('MISSING_TRANSACTION_NUMBER');
  if (!isDate(d.dispatch_date)) errors.push('INVALID_OR_MISSING_DATE');

  const partyName = resolver.party ? resolver.party(d) : null;
  if (!partyName) unmapped.push('UNMAPPED_CUSTOMER');

  const locationName = resolver.location ? resolver.location(d) : null;
  if (!locationName) unmapped.push('UNMAPPED_LOCATION');   // BUSY requires a location/material-centre name

  // ---- lines ----
  const lines = Array.isArray(d.lines) ? d.lines : [];
  if (lines.length === 0) errors.push('NO_ITEM_LINES');
  const item_entries = [];
  lines.forEach((L, i) => {
    const sn = i + 1;
    const qty = num(L.weight_kg);        // dispatch quantity is weight in KG (no explicit unit field in the API)
    const listPrice = num(L.rate_per_kg);
    const netAmount = num(L.taxable_value);
    const taxRate = num(L.gst_rate);
    const taxAmount = num(L.gst_amount);
    const lineErr = [];
    const itemName = resolver.item ? resolver.item(L) : null;
    if (!itemName) unmapped.push(`UNMAPPED_ITEM:line${sn}`);
    if (qty === null || qty <= 0) lineErr.push('INVALID_QUANTITY');
    if (listPrice === null || listPrice < 0) lineErr.push('INVALID_PRICE');
    if (netAmount === null || netAmount < 0) lineErr.push('INVALID_NET_AMOUNT');
    if (taxRate === null || taxRate < 0) lineErr.push('INVALID_TAX_RATE');       // accounting-critical — never defaulted
    if (taxAmount === null || taxAmount < 0) lineErr.push('INVALID_TAX_AMOUNT'); // accounting-critical — never defaulted
    if (lineErr.length) errors.push(`LINE_${sn}:${lineErr.join(',')}`);
    item_entries.push({
      serial_no: sn,
      item_name: itemName,
      quantity: qty,
      list_price: listPrice,
      discount_percent: num(L.discount_percent) || 0,  // MES dispatch has no per-line discount → 0 (non-accounting-critical default)
      net_price: num(L.net_price) != null ? num(L.net_price) : listPrice, // MES has no separate net_price → list_price when undiscounted
      net_amount: netAmount,
      tax_rate: taxRate,
      tax_amount: taxAmount,
      description: L.item_description || null,
    });
  });

  const ok = errors.length === 0 && unmapped.length === 0;
  const envelope = {
    document_type: 'sale',
    receiver: config.receiver || null,
    payload: {
      remarks: d.notes || null,
      party_name: partyName,
      item_entries,
      location_name: locationName,
      transaction_date: d.dispatch_date || null,
      transaction_type: 9,
      transaction_number: d.dispatch_number || null,   // MES voucher number — carried unchanged
      transaction_tax_type: config.transaction_tax_type || null,
      transaction_series_name: config.transaction_series_name || null,
    },
  };
  return { ok, errors, unmapped, envelope };
}

module.exports = { mapDispatchToSale };
