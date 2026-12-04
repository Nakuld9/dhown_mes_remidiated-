# 146 — BOM Integration

**Milestone:** 111 §5 · **Date:** 2026-12-03. **BUSY side BLOCKED** — DocBridge has **no BOM
document type** (`143` row 12). No structure invented. **STOP per §5/§13.**

## 1. MES BOM today (verified)

- **`bom_lines`** `(bom_line_id, fabric_item_id, yarn_item_id, percentage, sort_order)` — a
  percentage-based composition linking a fabric item to its yarn components, ordered by
  `sort_order`. This is the live recipe MES uses for consumption/costing.

### Observation — no version/approval columns exist yet

`bom_lines` has **no** `version`, `effective_date`, `approved`, or `approved_by` column. The
milestone asks to transfer **"approved BOM versions only"** and keep them **version
controlled**. That versioning/approval model **does not exist in the MES schema**, so there
is currently no "approved version" to select for transfer.

**This is deliberately not built here**, because building BOM versioning would be
speculative work toward a BUSY target that cannot receive a BOM at all (see §2). Adding a
version/approval workflow is a legitimate **future MES enhancement**, but it is out of scope
until there is a verified destination for the data. (Recorded as a dependency, not a defect.)

## 2. The BUSY blocker

DocBridge publishes six commercial document types and **no bill-of-materials / production
structure document**. A BOM therefore **cannot be transferred to BUSY over DocBridge**, and
no result could be verified (no sandbox/creds). Inventing a BOM document type or XML is
forbidden by the milestone.

If BUSY 21 maintains its own BOM/production module, whether it can ingest one and by what
contract is **UNVERIFIED** and is a vendor question (added to `150` dependencies).

## 3. What must NOT be done

- Do **not** encode a BOM into a `sale`/`purchase` payload's `item_entries[]` to smuggle it
  across — that is inventing a structure and would create bogus commercial line items.
- Do **not** claim BOM sync works from a mock.
- Do **not** add a BOM version/approval schema *solely* to feed a non-existent BUSY endpoint.

## 4. Path to unblock

1. Vendor confirms whether BUSY accepts a BOM and the exact contract (type/payload/response)
   — or confirms it does not (expected).
2. If and only if BUSY can receive an approved BOM, then (a) add BOM versioning + approval
   to MES (`bom_lines` → versioned header + approval columns), and (b) transfer only the
   approved version, keyed for idempotency. Until (1), no transfer path exists.

---

## PERMANENT PENDING REQUIREMENTS — BIGNEXT DOCBRIDGE MANUFACTURING INTEGRATION

> **This requirement is NOT cancelled.** M111 stopped on a temporary external blocker. It
> remains a mandatory future DHOWN MES integration requirement.

### R2 — Approved BOM transfer to BUSY (version-controlled)

- **Business requirement:** push **approved** BOMs to BUSY, carrying: finished item/fabric;
  raw materials & components; consumption quantities; units of measurement; BOM version;
  effective date; approval status; the MES BOM reference; and the BUSY reference. BOM
  revisions must be **version-controlled**, and **historical production must retain its
  original BOM reference**.
- **Current MES readiness:** PARTIAL. `bom_lines (fabric_item_id, yarn_item_id, percentage,
  sort_order)` holds the composition, but there is **no version / effective_date / approval
  column** yet. The versioning + approval model is a **required future MES enhancement** —
  deliberately not built speculatively, because there is no BUSY destination to receive it.
- **Current DocBridge blocker:** no BOM / production-structure document type exists (`143`
  row 12).
- **External dependency (BigNext):** a verified BOM document (type + payload + response), or
  confirmation of the BUSY BOM-ingest method.
- **Evidence needed to unblock:** BOM API documentation; sandbox + credentials; a sample
  successful BOM response.
- **Future implementation & acceptance criteria:** first add versioned BOM header +
  approval columns in MES; then transfer **only the approved version**, keyed idempotently.
  **Accept when:** only approved versions transfer; each revision is a distinct version;
  historical production still points to the BOM version it was made with; re-send never
  duplicates.
