# 147 — Work Center & Material Center Mapping

**Milestone:** 111 §6 & §7 · **Date:** 2026-12-03. **BUSY side BLOCKED/UNVERIFIED** —
DocBridge exposes **no Work Center** concept and **only a free-text `location_name`** string,
not a Material Center master (`143` rows 10/11). No structure invented. **STOP per §6/§7/§13.**

## 1. MES side (verified) — ready to map once BUSY semantics are confirmed

- **`machines`** `(machine_id, machine_name, machine_type, production_section,
  machine_location, fabric_item_id, machine_status, active, …)`. The 18 circular-knitting
  machines are the natural **Work Centers**; `production_section` and `machine_location`
  already group them. Canonical machine sort order **SJ → RB → IL → TV** (CLAUDE.md) is
  preserved in any mapping/report.
- Material locations in MES are the fabric-lifecycle warehouses/stages (greige store,
  process, finished) — candidate **Material Centers**.

So MES has stable ids (`machine_id`) and names to map **from**; the mapping table
`busy_master_mapping` (entity_type can namespace `work_center` / `material_center`) is
already the right home for the correspondence. **Nothing to rebuild on the MES side.**

## 2. The BUSY blocker

| Concept | DocBridge reality | Consequence |
|---|---|---|
| **Work Center** | No work-center field, master, or document anywhere in the contract. `location_name` is a warehouse/location **name string** on a commercial payload, not a production work center. | A machine→work-center push has **no destination**. UNSUPPORTED. |
| **Material Center** | Only `location_name` (free text, name-based, no id, no master API). Whether it corresponds to a BUSY "material center" and how BUSY resolves it is **undocumented**. | Mapping is **UNVERIFIED**; a name-only value risks BUSY creating/mismatching a location silently. |

The milestone's §13 stop-condition — "Work Center or Material Center semantics cannot be
verified against BUSY" — **is met**. We therefore do not push, and we do not assume
`location_name` equals a Material Center.

## 3. What must NOT be done

- Do **not** invent a Work Center master or push machines as some unsupported entity.
- Do **not** assume `location_name` is a Material Center and start sending machine/section
  names in it — that is an unverified semantic mapping and could pollute BUSY locations.
- Do **not** claim WC/MC mapping is "done" from mock output.

## 4. Path to unblock

1. Vendor states whether BUSY has a Work Center concept reachable via DocBridge and, if so,
   its exact contract. (Expected: no.)
2. Vendor defines what `location_name` resolves to in BUSY (existing-only? auto-create?),
   so a **Material Center** mapping can be built with an **unmapped-location guard** (never
   send an unrecognised location). Until then, no WC/MC data leaves MES.

---

## PERMANENT PENDING REQUIREMENTS — BIGNEXT DOCBRIDGE MANUFACTURING INTEGRATION

> **These requirements are NOT cancelled.** M111 stopped on a temporary external blocker.
> They remain mandatory future DHOWN MES integration requirements. **Work Center and
> Material Center are different concepts and must never be treated as interchangeable.**

### R3 — Machine ID → BUSY Work Center

- **Business requirement:** every relevant MES machine maps to a BUSY Work Center, carrying:
  MES Machine ID; machine name; department; manufacturing process; BUSY Work Center ID; BUSY
  Work Center name; active/inactive status. Example: `M001 → Work Center M001`,
  `M002 → M002`, `M003 → M003`. **Prevent duplicate mappings**; **preserve historical
  production references.**
- **Current MES readiness:** READY to map from — `machines (machine_id, machine_name,
  machine_type, production_section, machine_location, machine_status, active)`. Mapping home
  is `busy_master_mapping` with `entity_type='work_center'`. Machine sort order SJ→RB→IL→TV
  preserved.
- **Current DocBridge blocker:** no Work Center concept anywhere in the contract (`143`
  row 10).
- **External dependency (BigNext):** confirmation that BUSY Work Centers are reachable via
  DocBridge and the exact contract.
- **Evidence needed to unblock:** Work Center API documentation; sandbox + credentials;
  sample successful response.
- **Future implementation & acceptance criteria:** populate `busy_master_mapping` WC rows
  (MES id ↔ BUSY WC id) under human review; **accept when** each machine maps 1:1 to a WC id
  (no duplicate), production references resolve to the correct WC, and historical production
  keeps its original WC reference.

### R4 — MES inventory location → BUSY Material Center

- **Business requirement:** a **separate** mapping between MES inventory locations and BUSY
  Material Centers, for: yarn/raw material; greige fabric; processing locations; finished
  goods; and job-worker locations if supported.
- **Current MES readiness:** READY to map from — fabric-lifecycle locations; mapping home is
  `busy_master_mapping` with `entity_type='material_center'`.
- **Current DocBridge blocker:** only a free-text `location_name` string exists; no Material
  Center master/id and no API — semantics UNVERIFIED (`143` row 11).
- **External dependency (BigNext):** definition of what `location_name` resolves to in BUSY
  (existing-only vs auto-create) and/or a Material Center master API.
- **Evidence needed to unblock:** Material Center documentation; sandbox + credentials;
  sample response showing resolution behaviour.
- **Future implementation & acceptance criteria:** build MC mapping with an
  **unmapped-location guard** (never send an unrecognised location); **accept when** every
  pushed location resolves to a known BUSY Material Center, WC and MC are kept distinct, and
  no location is silently auto-created.
