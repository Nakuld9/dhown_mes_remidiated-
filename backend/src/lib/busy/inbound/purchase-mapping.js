// Inbound BUSY Purchase → MES mapping + validation (Stage A). Pure, no I/O.
//
// Maps ONLY fields supported by the actual MES schema and verified BUSY export
// evidence (docs 38/40). Unknown/unconfirmed BUSY import requirements are NOT
// invented — unresolved masters and missing mandatory data are reported, never
// guessed. Master identity is resolved through busy_master_mapping via an
// injected resolver (BUSY id → MES dhown_id); it is never inferred from names.
//
// Preserved per approved rules: BUSY voucher number (VchNo/AutoVchNo), BUSY
// external reference (OriginalID), party identity, item identity, quantities &
// units, material centre, and the original document reference.

function isValidDate(v) {
  if (!v) return false;
  const t = new Date(v).getTime();
  return Number.isFinite(t);
}
function num(v) { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; }

// resolver: { party(busyId), item(busyId), warehouse(busyMc) } → MES dhown_id or null (sync or async)
async function mapPurchase(busy, resolver = {}) {
  const errors = [];     // structural / mandatory problems → MANUAL_REVIEW
  const unmapped = [];    // master not mapped → MANUAL_REVIEW
  const b = busy || {};

  // ---- reference (BUSY is the source of truth for the voucher number) ----
  const reference = b.OriginalID || b.VchNo || null;
  if (!reference) errors.push('MISSING_REFERENCE');          // need a stable id to dedup/correlate
  if (!isValidDate(b.Date)) errors.push('INVALID_OR_MISSING_DATE');
  if (!b.party || !b.party.busy_id) errors.push('MISSING_PARTY');
  if (!b.material_centre || !b.material_centre.busy_mc) errors.push('MISSING_MATERIAL_CENTRE');
  if (!Array.isArray(b.lines) || b.lines.length === 0) errors.push('NO_ITEM_LINES');

  // ---- master resolution (BUSY id → MES id) ----
  let mesParty = null, mesWarehouse = null;
  if (b.party && b.party.busy_id) {
    mesParty = await resolver.party?.(b.party.busy_id);
    if (!mesParty) unmapped.push(`UNKNOWN_PARTY:${b.party.busy_id}`);
  }
  if (b.material_centre && b.material_centre.busy_mc) {
    mesWarehouse = await resolver.warehouse?.(b.material_centre.busy_mc);
    if (!mesWarehouse) unmapped.push(`UNKNOWN_MATERIAL_CENTRE:${b.material_centre.busy_mc}`);
  }

  const lines = [];
  for (let i = 0; i < (b.lines || []).length; i++) {
    const L = b.lines[i] || {};
    const qty = num(L.qty);
    const lineErr = [];
    if (!L.busy_item_id) lineErr.push('MISSING_ITEM');
    if (qty === null || qty <= 0) lineErr.push('INVALID_QUANTITY');
    if (!L.unit) lineErr.push('MISSING_UNIT');
    let mesItem = null;
    if (L.busy_item_id) {
      mesItem = await resolver.item?.(L.busy_item_id);
      if (!mesItem) unmapped.push(`UNKNOWN_ITEM:${L.busy_item_id}`);
    }
    if (lineErr.length) errors.push(`LINE_${i + 1}:${lineErr.join(',')}`);
    lines.push({
      busy_item_id: L.busy_item_id || null,
      mes_item_id: mesItem || null,
      item_name: L.item_name || null,
      qty, unit: L.unit || null,
      alt_qty: num(L.alt_qty), conv_factor: num(L.conv_factor),
      amount: num(L.amount),           // value is BUSY-owned; carried for reference only
      hsn: L.hsn || null,
    });
  }

  const ok = errors.length === 0 && unmapped.length === 0;
  const mes = {
    document_origin: 'BUSY',
    operation: 'PURCHASE',
    busy_voucher_no: b.VchNo || null,
    busy_auto_voucher_no: b.AutoVchNo || null,
    original_reference: b.OriginalID || null,   // preserved BUSY external reference
    reference,
    date: b.Date || null,
    party: { busy_id: b.party?.busy_id || null, mes_partner_id: mesParty },
    material_centre: { busy_mc: b.material_centre?.busy_mc || null, mes_warehouse_id: mesWarehouse },
    lines,
  };
  return { ok, reference, errors, unmapped, mes };
}

module.exports = { mapPurchase, isValidDate };
