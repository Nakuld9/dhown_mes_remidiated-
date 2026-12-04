import React, { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";

const API = "";

const STATUS_COLORS = {
  RUNNING: "var(--green)",
  OFFLINE: "var(--crit)",
  STOPPED: "var(--gold)",
  DOWNTIME: "var(--crit)",
  IDLE: "var(--gold)",
  NO_DATA: "var(--muted)",
};

// Role gate mirrors the backend ladder (src/middleware/auth.js). The server is
// authoritative; this only decides which controls to render.
const ROLE_RANK = { VIEWER: 1, AUDITOR: 1, OPERATOR: 2, SALES: 2, ACCOUNTS: 2, QC: 2, SUPERVISOR: 3, ADMIN: 4, SUPER_ADMIN: 5 };
const myRole = (() => { try { return JSON.parse(localStorage.getItem("dhown_current_user") || "{}").role || "VIEWER"; } catch { return "VIEWER"; } })();
const can = (min) => (ROLE_RANK[myRole] || 0) >= (ROLE_RANK[min] || 99);

const DATA_METHODS = ["", "ESP32_HTTP", "VENDOR_CLOUD", "MANUAL", "RS485", "WIFI"];

const inputStyle = { width: "100%", padding: "8px", borderRadius: "6px", border: "1px solid rgba(255,255,255,0.15)", background: "var(--bg)", color: "var(--text)", boxSizing: "border-box" };
const labelStyle = { display: "block", fontSize: 12, color: "var(--muted)", marginBottom: 4, marginTop: 10 };
const btn = (bg) => ({ background: bg, color: "#fff", border: "none", padding: "6px 12px", borderRadius: 6, cursor: "pointer", fontSize: 13, fontWeight: "bold" });

function Modal({ title, onClose, children, width = 560 }) {
  // Close on Escape (D4). Bound while the modal is mounted; cleaned up on unmount.
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", display: "flex", alignItems: "flex-start", justifyContent: "center", zIndex: 1000, overflowY: "auto", padding: "40px 16px" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "var(--surface)", borderRadius: 12, padding: 24, width, maxWidth: "100%", color: "var(--text)", border: "1px solid rgba(255,255,255,0.1)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h3 style={{ margin: 0, color: "var(--yellow)" }}>{title}</h3>
          <button onClick={onClose} style={{ background: "none", border: "none", color: "var(--muted)", fontSize: 22, cursor: "pointer" }}>×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

const EMPTY = { machine_id: "", machine_name: "", machine_type: "", manufacturer: "", vendor: "", model: "", serial_number: "", machine_category: "", production_section: "", machine_location: "", gauge: "", diameter: "", feeders: "", needles_count: "", rpm_target: "", kg_per_counter: "", data_collection_method: "", vendor_cloud_device_id: "", dc_id: "", commissioning_date: "", installation_date: "", maintenance_notes: "", active: true };

function MachineForm({ initial, isEdit, onSaved, onClose }) {
  const [f, setF] = useState({ ...EMPTY, ...initial });
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });

  const submit = async () => {
    setErr(null); setSaving(true);
    // strip empty strings so the server treats them as "not provided"
    const body = {};
    Object.keys(f).forEach((k) => { if (f[k] !== "" && f[k] !== null) body[k] = f[k]; });
    try {
      const url = isEdit ? `${API}/api/machines/${encodeURIComponent(initial.machine_id)}` : `${API}/api/machines`;
      const res = await fetch(url, { method: isEdit ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setErr((j.reasons && j.reasons.join(", ")) || j.error || "Save failed"); setSaving(false); return; }
      onSaved();
    } catch (e) { setErr(e.message); setSaving(false); }
  };

  const Field = ({ k, label, type = "text", disabled }) => (
    <div><label style={labelStyle}>{label}</label>
      <input style={{ ...inputStyle, opacity: disabled ? 0.6 : 1 }} type={type} value={f[k] ?? ""} onChange={set(k)} disabled={disabled} /></div>
  );

  return (
    <div>
      {err && <div style={{ background: "rgba(220,38,38,0.15)", border: "1px solid var(--crit)", color: "var(--crit)", padding: 8, borderRadius: 6, marginBottom: 8, fontSize: 13 }}>{err}</div>}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <Field k="machine_id" label="Machine ID *" disabled={isEdit} />
        <Field k="machine_name" label="Machine Name *" />
        <Field k="machine_type" label="Type (SJ/RB/IL/TV)" />
        <Field k="machine_category" label="Category" />
        <Field k="manufacturer" label="Manufacturer" />
        <Field k="vendor" label="Vendor" />
        <Field k="model" label="Model" />
        <Field k="serial_number" label="Serial Number" />
        <Field k="production_section" label="Production Section" />
        <Field k="machine_location" label="Location" />
        <Field k="gauge" label="Gauge" type="number" />
        <Field k="diameter" label="Diameter (in)" type="number" />
        <Field k="feeders" label="Feeders" type="number" />
        <Field k="needles_count" label="Needle Count" type="number" />
        <Field k="rpm_target" label="Target RPM" type="number" />
        <Field k="kg_per_counter" label="KG per Counter" type="number" />
        <div><label style={labelStyle}>Data Collection Method</label>
          <select style={inputStyle} value={f.data_collection_method} onChange={set("data_collection_method")}>
            {DATA_METHODS.map((m) => <option key={m} value={m}>{m || "—"}</option>)}
          </select></div>
        <Field k="vendor_cloud_device_id" label="Vendor Cloud Device ID" />
        <Field k="dc_id" label="Data Collector (dc_id)" />
        <Field k="commissioning_date" label="Commissioning Date" type="date" />
        <Field k="installation_date" label="Installation Date" type="date" />
      </div>
      <label style={labelStyle}>Maintenance Notes</label>
      <textarea style={{ ...inputStyle, minHeight: 50 }} value={f.maintenance_notes} onChange={set("maintenance_notes")} />
      <label style={{ ...labelStyle, display: "flex", alignItems: "center", gap: 8, marginTop: 12 }}>
        <input type="checkbox" checked={!!f.active} onChange={set("active")} /> Active
      </label>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
        <button onClick={onClose} style={btn("var(--muted)")}>Cancel</button>
        <button onClick={submit} disabled={saving} style={btn("var(--green)")}>{saving ? "Saving…" : (isEdit ? "Save Changes" : "Create Machine")}</button>
      </div>
    </div>
  );
}

// A fabric item is one whose category code/name identifies it as fabric
// (FINISHED_FABRIC / GREIGE_FABRIC / FABRIC). The running fabric on a knitting
// machine is always a fabric Item Master — yarn/spares/finished-goods are not
// valid here, so the picker filters them out (D2).
const isFabricItem = (it) => {
  const hay = `${it.category_code || ""} ${it.category_name || ""}`.toUpperCase();
  return hay.includes("FABRIC");
};

function FabricAssignModal({ machine, onSaved, onClose }) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState([]);
  const [sel, setSel] = useState(null);
  const [operators, setOperators] = useState([]);
  const [operatorId, setOperatorId] = useState("");
  const [expectedQty, setExpectedQty] = useState("");
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);

  const search = useCallback(async (term) => {
    try {
      const res = await fetch(`${API}/api/erp/items?status=ACTIVE&limit=100${term ? `&q=${encodeURIComponent(term)}` : ""}`);
      const j = await res.json().catch(() => ({}));
      const all = Array.isArray(j.data) ? j.data : (Array.isArray(j) ? j : []);
      setItems(all.filter(isFabricItem)); // D2 — fabric Item Masters only
    } catch { setItems([]); }
  }, []);
  useEffect(() => { search(""); }, [search]);

  // Operators for the optional assignment (D3). GET /api/operators is open.
  useEffect(() => {
    fetch(`${API}/api/operators`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => setOperators(Array.isArray(rows) ? rows.filter((o) => (o.status || "ACTIVE") !== "INACTIVE") : []))
      .catch(() => setOperators([]));
  }, []);

  const assign = async () => {
    if (!sel) return;
    // Validate expected qty client-side so the operator gets an inline message
    // instead of a server round-trip (server still re-validates → 400).
    if (expectedQty !== "" && (!(Number(expectedQty) >= 0) || Number.isNaN(Number(expectedQty)))) {
      setErr("Expected quantity must be a non-negative number."); return;
    }
    setBusy(true); setErr(null);
    try {
      const body = { item_id: sel.item_id };
      if (operatorId !== "") body.operator_id = Number(operatorId);
      if (expectedQty !== "") body.expected_qty_kg = Number(expectedQty);
      const res = await fetch(`${API}/api/machines/${encodeURIComponent(machine.machine_id)}/fabric`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setErr((j.reasons && j.reasons.join(", ")) || j.error || "Assign failed"); setBusy(false); return; }
      onSaved();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal title={`Assign Fabric — ${machine.machine_name || machine.machine_id}`} onClose={onClose} width={620}>
      {err && <div style={{ color: "var(--crit)", marginBottom: 8, fontSize: 13 }}>{err}</div>}
      <p style={{ color: "var(--muted)", fontSize: 13, marginTop: 0 }}>Select a fabric from the <strong>Item Master</strong>. The machine is linked to the item by its ID.</p>
      <input style={inputStyle} placeholder="Search fabric code or name…" value={q}
        onChange={(e) => { setQ(e.target.value); search(e.target.value); }} />
      <div style={{ maxHeight: 240, overflowY: "auto", marginTop: 10, border: "1px solid rgba(255,255,255,0.1)", borderRadius: 6 }}>
        {items.length === 0 && <div style={{ padding: 12, color: "var(--muted)" }}>No fabric items found.</div>}
        {items.map((it) => (
          <div key={it.item_id} onClick={() => setSel(it)}
            style={{ padding: "8px 12px", cursor: "pointer", borderBottom: "1px solid rgba(255,255,255,0.06)", background: sel && sel.item_id === it.item_id ? "rgba(244,174,31,0.15)" : "transparent" }}>
            <strong style={{ color: "var(--yellow)" }}>{it.item_code}</strong> — {it.item_name}
            <span style={{ color: "var(--muted)", fontSize: 12 }}> {it.category_name ? `· ${it.category_name}` : ""}</span>
          </div>
        ))}
      </div>

      {/* Optional operator + expected quantity (D3) */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <div>
          <label style={labelStyle}>Operator (optional)</label>
          <select style={inputStyle} value={operatorId} onChange={(e) => setOperatorId(e.target.value)}>
            <option value="">— None —</option>
            {operators.map((o) => (
              <option key={o.operator_id} value={o.operator_id}>
                {o.operator_name || o.operator_code || `#${o.operator_id}`}{o.operator_code ? ` (${o.operator_code})` : ""}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label style={labelStyle}>Expected qty (kg, optional)</label>
          <input style={inputStyle} type="number" min="0" step="0.001" placeholder="e.g. 120" value={expectedQty}
            onChange={(e) => setExpectedQty(e.target.value)} />
        </div>
      </div>

      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
        <button onClick={onClose} style={btn("var(--muted)")}>Cancel</button>
        <button onClick={assign} disabled={!sel || busy} style={{ ...btn("var(--green)"), opacity: !sel ? 0.5 : 1 }}>{busy ? "Assigning…" : "Assign Fabric"}</button>
      </div>
    </Modal>
  );
}

const sendWhatsAppAlert = async (machine, supervisorMobile) => {
  const status = machine.live_status || machine.machine_status || "OFFLINE";
  try {
    const res = await fetch(`${API}/api/alerts/send`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ machine_id: machine.machine_id, machine_name: machine.machine_name || machine.work_center, status, mobile: supervisorMobile || undefined }),
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok && j.ok && j.sent > 0) window.alert(`WhatsApp alert sent to ${j.sent} recipient(s).`);
    else window.alert(`Alert not delivered: ${j.error || "the recipient may not be a WhatsApp test number, or the app isn't published yet"}.`);
  } catch (err) { window.alert(`Failed to send alert: ${err.message}`); }
};

const Machines = () => {
  const [machines, setMachines] = useState([]);
  const [loading, setLoading] = useState(true);
  const [supervisorMobile, setSupervisorMobile] = useState("8727048169");
  const [query, setQuery] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [modal, setModal] = useState(null); // { kind:'add'|'edit'|'fabric', machine? }

  const load = useCallback(() => {
    setLoading(true);
    fetch(`${API}/api/machines`).then((r) => r.json()).then((data) => {
      setMachines(Array.isArray(data) ? data : []); setLoading(false);
    }).catch(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
    const token = localStorage.getItem("dhown_token");
    fetch(`${API}/api/users`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((users) => { if (Array.isArray(users)) { const sup = users.find((u) => u.role === "SUPERVISOR" && u.mobile); if (sup) setSupervisorMobile(sup.mobile); } })
      .catch(() => {});
  }, [load]);

  const deactivate = async (m) => {
    if (!window.confirm(`Deactivate ${m.machine_name || m.machine_id}? It will be hidden from active lists (not deleted).`)) return;
    await fetch(`${API}/api/machines/${encodeURIComponent(m.machine_id)}/deactivate`, { method: "POST" });
    load();
  };
  const activate = async (m) => { await fetch(`${API}/api/machines/${encodeURIComponent(m.machine_id)}/activate`, { method: "POST" }); load(); };

  const term = query.trim().toLowerCase();
  const filtered = machines.filter((m) => {
    if (!showInactive && m.active === false) return false;
    if (!term) return true;
    return [m.machine_id, m.machine_name, m.machine_type, m.manufacturer, m.running_item_name, m.fabric]
      .some((v) => (v || "").toString().toLowerCase().includes(term));
  });

  if (loading) return <div style={{ padding: 40, color: "var(--muted)" }}>Loading machines…</div>;

  return (
    <div style={{ padding: 20, color: "white" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
        <h2 style={{ color: "var(--text)", fontFamily: "var(--mono)", fontWeight: 800, letterSpacing: ".02em", textTransform: "uppercase", margin: 0 }}>MACHINE MASTER</h2>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <Link to="/" style={{ ...btn("var(--surface)"), textDecoration: "none", border: "1px solid rgba(255,255,255,0.15)" }}>🖥️ Fleet Status</Link>
          {can("SUPERVISOR") && <button onClick={() => setModal({ kind: "add" })} style={btn("var(--green)")}>＋ ADD MACHINE</button>}
        </div>
      </div>

      <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 12, flexWrap: "wrap" }}>
        <input placeholder="Search machine / type / fabric…" value={query} onChange={(e) => setQuery(e.target.value)}
          style={{ ...inputStyle, maxWidth: 320 }} />
        <label style={{ color: "var(--muted)", fontSize: 13, display: "flex", gap: 6, alignItems: "center" }}>
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show inactive
        </label>
      </div>

      <div style={{ overflowX: "auto" }}>
        <table width="100%" style={{ borderCollapse: "collapse", background: "var(--surface)", borderRadius: 12, overflow: "hidden" }}>
          <thead>
            <tr style={{ background: "var(--surface)", color: "var(--yellow)" }}>
              {["Machine", "Type", "Dia", "Gauge", "Feeders", "Running Fabric", "DC ID", "RPM Target", "Operator", "Status", "Actions"].map((h) => (
                <th key={h} style={{ padding: "10px 8px", textAlign: "left", whiteSpace: "nowrap" }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map((m) => (
              <tr key={m.machine_id} style={{ borderBottom: "1px solid rgba(255,255,255,0.08)", opacity: m.active === false ? 0.5 : 1 }}>
                <td style={{ padding: "10px 8px", fontWeight: "bold", color: "var(--yellow)" }}>
                  <Link to={`/machine/${m.machine_id}`} style={{ color: "var(--yellow)", textDecoration: "none" }}>{m.machine_name || m.machine_id}</Link>
                  <div style={{ color: "var(--muted)", fontSize: 11 }}>{m.machine_id}</div>
                </td>
                <td style={{ padding: "10px 8px", color: "var(--muted)" }}>{m.machine_type}</td>
                <td style={{ padding: "10px 8px" }}>{m.diameter ? `${m.diameter}"` : "—"}</td>
                <td style={{ padding: "10px 8px" }}>{m.gauge || "—"}</td>
                <td style={{ padding: "10px 8px" }}>{m.feeders || "—"}</td>
                <td style={{ padding: "10px 8px" }}>
                  {m.running_item_name
                    ? <span style={{ color: "var(--green)" }}>{m.running_item_code ? `${m.running_item_code} · ` : ""}{m.running_item_name}</span>
                    : <span style={{ color: "var(--muted)" }}>{m.fabric_name || m.fabric || "—"}</span>}
                </td>
                <td style={{ padding: "10px 8px" }}><span style={{ background: "var(--bg)", color: "var(--muted)", padding: "3px 8px", borderRadius: 4, fontSize: 13 }}>{m.dc_id || "—"}</span></td>
                <td style={{ padding: "10px 8px" }}>{m.rpm_target || "—"}</td>
                <td style={{ padding: "10px 8px" }}>{m.assigned_operator ? <span style={{ color: "var(--green)", fontSize: 13 }}>{m.assigned_operator}</span> : <span style={{ color: "var(--muted)", fontSize: 13 }}>—</span>}</td>
                <td style={{ padding: "10px 8px" }}>
                  <span style={{ padding: "4px 12px", borderRadius: 20, color: "var(--text)", fontWeight: "bold", fontSize: 13, background: STATUS_COLORS[m.live_status || m.machine_status] || "var(--muted)" }}>
                    {m.live_status || m.machine_status || "OFFLINE"}
                  </span>
                </td>
                <td style={{ padding: "10px 8px", whiteSpace: "nowrap" }}>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {can("OPERATOR") && <button onClick={() => setModal({ kind: "fabric", machine: m })} style={btn("#2563eb")}>Assign Fabric</button>}
                    {can("SUPERVISOR") && <button onClick={() => setModal({ kind: "edit", machine: m })} style={btn("var(--gold)")}>Edit</button>}
                    {can("SUPERVISOR") && (m.active === false
                      ? <button onClick={() => activate(m)} style={btn("var(--green)")}>Activate</button>
                      : <button onClick={() => deactivate(m)} style={btn("var(--crit)")}>Deactivate</button>)}
                    {["STOPPED", "OFFLINE", "DOWNTIME"].includes(m.live_status || m.machine_status) &&
                      <button onClick={() => sendWhatsAppAlert(m, supervisorMobile)} title={`Alert supervisor (${supervisorMobile})`} style={btn("var(--green)")}>📲</button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{ marginTop: 14, color: "var(--muted)", fontSize: 14 }}>
        {filtered.length} of {machines.length} machines — sorted SJ → RB → IL → TV
        {!can("SUPERVISOR") && <span> &nbsp;|&nbsp; You have view/assign access; machine configuration needs a Supervisor.</span>}
      </div>

      {modal && modal.kind === "add" && (
        <Modal title="Add Machine" onClose={() => setModal(null)}>
          <MachineForm isEdit={false} onSaved={() => { setModal(null); load(); }} onClose={() => setModal(null)} />
        </Modal>
      )}
      {modal && modal.kind === "edit" && (
        <Modal title={`Edit — ${modal.machine.machine_name || modal.machine.machine_id}`} onClose={() => setModal(null)}>
          <MachineForm isEdit initial={modal.machine} onSaved={() => { setModal(null); load(); }} onClose={() => setModal(null)} />
        </Modal>
      )}
      {modal && modal.kind === "fabric" && (
        <FabricAssignModal machine={modal.machine} onSaved={() => { setModal(null); load(); }} onClose={() => setModal(null)} />
      )}
    </div>
  );
};

export default Machines;
