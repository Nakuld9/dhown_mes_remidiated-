import { Link } from "react-router-dom";
import React, { useEffect, useState, useCallback } from "react";
import AskAIButton from "../components/AskAIButton";

const MSTATUS = { RUNNING: "var(--green)", DOWNTIME: "var(--crit)", STOPPED: "var(--crit)", OFFLINE: "var(--gold)", NO_DATA: "var(--faint)" };
const RSTATUS = { OPEN: "var(--gold)", CLOSED: "var(--green)", APPROVED: "var(--green)", CANCELLED: "var(--crit)" };
// Manual-entry lifecycle status colours.
const ESTATUS = { DRAFT: "var(--muted)", SUBMITTED: "var(--gold)", APPROVED: "var(--green)", REJECTED: "var(--crit)", CORRECTION_REQUESTED: "var(--mnt)", SUPERSEDED: "var(--faint)" };

const ROLE_RANK = { VIEWER: 1, AUDITOR: 1, OPERATOR: 2, SALES: 2, ACCOUNTS: 2, QC: 2, SUPERVISOR: 3, ADMIN: 4, SUPER_ADMIN: 5 };
const myRole = (() => { try { return JSON.parse(localStorage.getItem("dhown_current_user") || "{}").role || "VIEWER"; } catch { return "VIEWER"; } })();
const rank = ROLE_RANK[myRole] || 1;
const canApprove = rank >= 3; // SUPERVISOR+

const th = { fontFamily: "var(--mono)", fontSize: 10, letterSpacing: ".1em", textTransform: "uppercase", color: "var(--muted)", textAlign: "left", padding: "11px 13px", borderBottom: "1px solid var(--border)", whiteSpace: "nowrap" };
const td = { padding: "11px 13px", borderBottom: "1px solid var(--border-soft)", fontSize: 13, whiteSpace: "nowrap" };
const pill = (c) => ({ fontFamily: "var(--mono)", fontSize: 10, fontWeight: 700, letterSpacing: ".05em", textTransform: "uppercase", padding: "3px 9px", borderRadius: 99, background: `${c}1f`, color: c, border: `1px solid ${c}33`, display: "inline-flex", alignItems: "center", gap: 5 });
const input = { padding: "8px 10px", background: "var(--bg, var(--surface))", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 13, width: "100%", boxSizing: "border-box" };
const lbl = { fontFamily: "var(--mono)", fontSize: 10, letterSpacing: ".08em", textTransform: "uppercase", color: "var(--muted)", display: "block", marginBottom: 5 };
const btn = (bg, fg) => ({ background: bg, color: fg, border: "none", borderRadius: 6, padding: "8px 14px", fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "var(--mono)", letterSpacing: ".04em", textTransform: "uppercase" });
const miniBtn = (c) => ({ background: `${c}1f`, color: c, border: `1px solid ${c}44`, borderRadius: 5, padding: "4px 9px", fontSize: 11, fontWeight: 700, cursor: "pointer", fontFamily: "var(--mono)", textTransform: "uppercase", letterSpacing: ".03em" });

const today = () => new Date().toISOString().slice(0, 10);
const dmy = (d) => (d ? new Date(d).toLocaleDateString("en-GB").split("/").join("-") : "—");
const dt = (d) => (d ? new Date(d).toLocaleString("en-GB") : "—");

const StatTile = ({ label, value, unit, rail, tone, lead }) => (
  <div style={{ background: lead ? "linear-gradient(150deg,var(--surface),var(--surface) 62%)" : "var(--surface)", border: `1px solid ${lead ? "var(--gold-dim)" : "var(--border)"}`, borderRadius: 9, padding: "13px 14px", position: "relative", overflow: "hidden", flex: 1, minWidth: 130 }}>
    <span style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 3, background: rail }} />
    <div style={{ fontFamily: "var(--mono)", fontSize: 9.5, letterSpacing: ".13em", textTransform: "uppercase", color: "var(--muted)" }}>{label}</div>
    <div style={{ fontFamily: "var(--mono)", fontSize: 24, fontWeight: 700, fontVariantNumeric: "tabular-nums", letterSpacing: "-.02em", marginTop: 8, lineHeight: 1, color: lead ? "var(--yellow)" : (tone || "var(--text)") }}>
      {value}{unit && <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 500 }}> {unit}</span>}
    </div>
  </div>
);

const Panel = ({ title, right, children }) => (
  <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 9, overflow: "hidden" }}>
    <div style={{ display: "flex", alignItems: "center", padding: "12px 15px", borderBottom: "1px solid var(--border)" }}>
      <h3 style={{ margin: 0, fontFamily: "var(--mono)", fontSize: 12, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase" }}>{title}</h3>
      {right && <span style={{ marginLeft: "auto", fontFamily: "var(--mono)", fontSize: 11, color: "var(--faint)" }}>{right}</span>}
    </div>
    <div style={{ overflowX: "auto", WebkitOverflowScrolling: "touch" }}>{children}</div>
  </div>
);

const Production = () => {
  const [machines, setMachines] = useState([]);
  const [rolls, setRolls] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Manual-production masters + lifecycle state.
  const [items, setItems] = useState([]);
  const [operators, setOperators] = useState([]);
  const [entries, setEntries] = useState([]);
  const [entriesLoading, setEntriesLoading] = useState(true);
  const [entriesErr, setEntriesErr] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [formErr, setFormErr] = useState("");
  const [detail, setDetail] = useState(null); // { entry, history, rolls }

  const blankForm = { id: null, record_date: today(), shift: "D", machine_id: "", item_id: "", operator_id: "", mode: "rolls", weights: [""], total_weight_kg: "", roll_count: "", start_time: "", end_time: "", remarks: "", fabric_override: false, override_reason: "" };
  const [form, setForm] = useState(blankForm);
  const [machineQuery, setMachineQuery] = useState("");
  const [filters, setFilters] = useState({ from: "", to: "", machine_id: "", shift: "", status: "" });

  const flash = (m) => { setMsg(m); setTimeout(() => setMsg(""), 6000); };

  // ── Live data (unchanged behaviour) ────────────────────────────────────────
  const loadData = useCallback(async () => {
    try {
      const [machineRes, rollsRes] = await Promise.all([fetch("/api/machines"), fetch("/api/rolls")]);
      if (!machineRes.ok) throw new Error("Failed to load machine data");
      if (!rollsRes.ok) throw new Error("Failed to load rolls data");
      const [machineData, rollsData] = await Promise.all([machineRes.json(), rollsRes.json()]);
      setMachines(Array.isArray(machineData) ? machineData : []);
      setRolls(Array.isArray(rollsData) ? rollsData : []);
      setError(null);
    } catch (err) { console.error(err); setError("Failed to load production data. Retrying…"); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    loadData();
    const interval = setInterval(loadData, 5000);
    return () => clearInterval(interval);
  }, [loadData]);

  // Masters for the entry form (loaded once).
  useEffect(() => {
    (async () => {
      try { const r = await fetch("/api/erp/items?status=ACTIVE&limit=500"); const j = await r.json(); setItems(Array.isArray(j?.data) ? j.data : (Array.isArray(j) ? j : [])); } catch {}
      try { const r = await fetch("/api/operators"); const j = await r.json(); setOperators(Array.isArray(j) ? j : []); } catch {}
    })();
  }, []);

  const loadEntries = useCallback(async () => {
    setEntriesLoading(true);
    try {
      const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
      const r = await fetch(`/api/production-entry/entries${qs ? `?${qs}` : ""}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Failed to load entries");
      setEntries(Array.isArray(j.entries) ? j.entries : []); setEntriesErr(null);
    } catch (e) { setEntriesErr(e.message); }
    finally { setEntriesLoading(false); }
  }, [filters]);
  useEffect(() => { loadEntries(); }, [loadEntries]);

  // ── Derived live KPIs (unchanged) ──────────────────────────────────────────
  const running = machines.filter((m) => m.live_status === "RUNNING").length;
  const stopped = machines.length - running;
  const openRolls = rolls.filter((r) => r.status === "OPEN").length;
  const todayKg = machines.reduce((s, m) => s + Number(m.today_production_kg || 0), 0);
  const shiftKg = machines.reduce((s, m) => s + Number(m.shift_production_kg || 0), 0);
  const util = machines.length > 0 ? Math.round((running / machines.length) * 100) : 0;

  // ── Form helpers ───────────────────────────────────────────────────────────
  const selMachine = machines.find((m) => m.machine_id === form.machine_id);
  const assignedItemId = selMachine?.running_item_id || null;
  const setW = (i, v) => setForm((f) => ({ ...f, weights: f.weights.map((x, j) => (j === i ? v : x)) }));
  const addW = () => setForm((f) => ({ ...f, weights: [...f.weights, ""] }));
  const rmW = (i) => setForm((f) => ({ ...f, weights: f.weights.filter((_, j) => j !== i) }));

  // When a machine is picked, default the fabric to its running assignment.
  const pickMachine = (mid) => setForm((f) => {
    const m = machines.find((x) => x.machine_id === mid);
    return { ...f, machine_id: mid, item_id: f.item_id || (m?.running_item_id ? String(m.running_item_id) : "") };
  });

  const mismatch = form.item_id && assignedItemId && Number(form.item_id) !== Number(assignedItemId);

  const buildBody = () => {
    const body = {
      record_date: form.record_date, shift: form.shift, machine_id: form.machine_id,
      item_id: form.item_id ? Number(form.item_id) : null,
      operator_id: form.operator_id ? Number(form.operator_id) : null,
      start_time: form.start_time || undefined, end_time: form.end_time || undefined,
      remarks: form.remarks || undefined,
      fabric_override: !!form.fabric_override, override_reason: form.override_reason || undefined,
    };
    if (form.mode === "rolls") {
      body.roll_details = form.weights.map(Number).filter((n) => n > 0).map((w) => ({ weight_kg: w }));
    } else {
      body.total_weight_kg = Number(form.total_weight_kg) || 0;
      if (form.roll_count) body.roll_count = Number(form.roll_count);
    }
    return body;
  };

  const resetForm = () => { setForm(blankForm); setMachineQuery(""); setFormErr(""); };

  const save = async (submit) => {
    setFormErr(""); setBusy(true);
    try {
      const body = buildBody();
      const editing = !!form.id;
      const url = editing ? `/api/production-entry/entries/${form.id}` : "/api/production-entry/entries";
      const method = editing ? "PUT" : "POST";
      const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, submit }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `Failed (${r.status})`);
      flash(editing ? `Entry ${j.entry?.entry_no || form.id} updated.` : `Entry ${j.entry?.entry_no || ""} ${submit ? "submitted" : "saved as draft"}.`);
      resetForm(); setShowForm(false); loadEntries();
    } catch (e) { setFormErr(e.message); }
    finally { setBusy(false); }
  };

  const act = async (id, action, extra) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/production-entry/entries/${id}/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(extra || {}) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `Failed (${r.status})`);
      flash(`Entry ${id}: ${action.replace(/-/g, " ")} done.`);
      loadEntries(); loadData(); if (detail?.entry?.id === id) openDetail(id);
    } catch (e) { flash(`✕ ${e.message}`); }
    finally { setBusy(false); }
  };

  const approve = (id) => act(id, "approve");
  const reject = (id) => { const reason = window.prompt("Reason for rejection (required):"); if (reason) act(id, "reject", { reason }); };
  const requestCorrection = (id) => { const reason = window.prompt("What needs correcting? (required):"); if (reason) act(id, "request-correction", { reason }); };
  const correct = (id) => {
    const reason = window.prompt("Reason for correcting this approved entry (required):"); if (!reason) return;
    const nt = window.prompt("New total weight (kg) — leave blank to keep original:");
    const extra = { reason, submit: true }; if (nt && Number(nt) > 0) extra.total_weight_kg = Number(nt);
    act(id, "correct", extra);
  };
  const submit = (id) => act(id, "submit");

  const edit = async (id) => {
    try {
      const r = await fetch(`/api/production-entry/entries/${id}`); const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      const e = j.entry;
      setForm({
        id: e.id, record_date: (e.record_date || "").slice(0, 10) || today(), shift: e.shift || "D",
        machine_id: e.machine_id || "", item_id: e.item_id ? String(e.item_id) : "", operator_id: e.operator_id ? String(e.operator_id) : "",
        mode: Array.isArray(e.roll_details) && e.roll_details.length ? "rolls" : "total",
        weights: Array.isArray(e.roll_details) && e.roll_details.length ? e.roll_details.map((x) => String(x.weight_kg)) : [""],
        total_weight_kg: e.total_weight_kg || "", roll_count: e.roll_count || "",
        start_time: "", end_time: "", remarks: e.remarks || "", fabric_override: !!e.fabric_override, override_reason: e.override_reason || "",
      });
      setShowForm(true); setDetail(null);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) { flash(`✕ ${e.message}`); }
  };

  const openDetail = async (id) => {
    try { const r = await fetch(`/api/production-entry/entries/${id}`); const j = await r.json(); if (r.ok) setDetail(j); }
    catch {}
  };

  const machineOpts = machines.filter((m) => !machineQuery || m.machine_id.toLowerCase().includes(machineQuery.toLowerCase()) || (m.machine_name || "").toLowerCase().includes(machineQuery.toLowerCase()));
  const totalPreview = form.mode === "rolls" ? form.weights.map(Number).filter((n) => n > 0).reduce((s, n) => s + n, 0) : Number(form.total_weight_kg) || 0;
  const rollsPreview = form.mode === "rolls" ? form.weights.map(Number).filter((n) => n > 0).length : (Number(form.roll_count) || 0);

  return (
    <div style={{ padding: 20, color: "var(--text)", minHeight: "100vh" }}>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 14, marginBottom: 18, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontFamily: "var(--mono)", fontSize: 10.5, color: "var(--faint)", letterSpacing: ".16em", textTransform: "uppercase", marginBottom: 7 }}>Operate · Live</div>
          <h1 style={{ margin: 0, fontFamily: "var(--mono)", fontWeight: 800, fontSize: 24, letterSpacing: ".02em", textTransform: "uppercase" }}>Production</h1>
        </div>
        <div style={{ marginLeft: "auto" }}><AskAIButton question="Why is production below target today, and which machines are holding it back?" /></div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontFamily: "var(--mono)", fontSize: 11, color: error ? "var(--crit)" : "var(--green)", textTransform: "uppercase", letterSpacing: ".08em" }}>
          <span style={{ width: 7, height: 7, borderRadius: "50%", background: error ? "var(--crit)" : "var(--green)", boxShadow: `0 0 9px ${error ? "var(--crit)" : "var(--green)"}` }} />
          {error ? "Reconnecting" : "Live"}
        </div>
      </div>

      {/* KPI strip */}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 16 }}>
        <StatTile label="Today's Production" value={todayKg.toFixed(1)} unit="kg" rail="var(--yellow)" lead />
        <StatTile label="This Shift" value={shiftKg.toFixed(1)} unit="kg" rail="var(--mnt)" />
        <StatTile label="Running" value={running} rail="var(--green)" tone="var(--green)" />
        <StatTile label="Stopped" value={stopped} rail={stopped > 0 ? "var(--crit)" : "var(--green)"} tone={stopped > 0 ? "var(--crit)" : "var(--text)"} />
        <StatTile label="Open Rolls" value={openRolls} rail="var(--gold)" />
        <StatTile label="Utilization" value={util} unit="%" rail="var(--yellow)" />
      </div>

      {error && <div style={{ background: "var(--crit-dim)", border: "1px solid var(--crit-dim)", borderRadius: 8, color: "var(--crit-edge)", padding: "10px 14px", marginBottom: 14, fontSize: 13 }}>{error}</div>}
      {msg && <div style={{ background: msg.startsWith("✕") ? "var(--crit-dim)" : "var(--green-dim)", border: `1px solid ${msg.startsWith("✕") ? "var(--crit-dim)" : "var(--green-dim)"}`, borderRadius: 8, color: msg.startsWith("✕") ? "var(--crit)" : "var(--green)", padding: "10px 14px", marginBottom: 14, fontSize: 13 }}>{msg}</div>}

      {/* ── Manual production entry ─────────────────────────────────────────── */}
      <div style={{ marginBottom: 16 }}>
        <Panel title="Manual Production Entry" right={
          <button style={btn(showForm ? "var(--surface)" : "var(--yellow)", showForm ? "var(--text)" : "#000")} onClick={() => { if (showForm) resetForm(); setShowForm((s) => !s); }}>
            {showForm ? "Close" : (form.id ? "Edit entry" : "+ New entry")}
          </button>
        }>
          {showForm && (
            <div style={{ padding: 15 }}>
              {formErr && <div style={{ background: "var(--crit-dim)", border: "1px solid var(--crit-dim)", borderRadius: 7, color: "var(--crit)", padding: "9px 12px", marginBottom: 12, fontSize: 13 }}>{formErr}</div>}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 12 }}>
                <div><label style={lbl}>Date</label><input type="date" max={today()} style={input} value={form.record_date} onChange={(e) => setForm((f) => ({ ...f, record_date: e.target.value }))} /></div>
                <div><label style={lbl}>Shift</label>
                  <select style={input} value={form.shift} onChange={(e) => setForm((f) => ({ ...f, shift: e.target.value }))}>
                    <option value="D">D · Day</option><option value="N">N · Night</option><option value="C">C · Third</option>
                  </select>
                </div>
                <div><label style={lbl}>Machine</label>
                  <input style={{ ...input, marginBottom: 5 }} placeholder="Search machine…" value={machineQuery} onChange={(e) => setMachineQuery(e.target.value)} />
                  <select style={input} value={form.machine_id} onChange={(e) => pickMachine(e.target.value)}>
                    <option value="">Select…</option>
                    {machineOpts.map((m) => <option key={m.machine_id} value={m.machine_id}>{m.machine_id}{m.machine_name && m.machine_name !== m.machine_id ? ` · ${m.machine_name}` : ""}{m.active === false ? " (inactive)" : ""}</option>)}
                  </select>
                </div>
                <div><label style={lbl}>Fabric (Item Master){assignedItemId ? <span style={{ color: "var(--green)" }}> · assigned: {selMachine?.running_item_name || assignedItemId}</span> : ""}</label>
                  <select style={input} value={form.item_id} onChange={(e) => setForm((f) => ({ ...f, item_id: e.target.value }))}>
                    <option value="">{assignedItemId ? "Use assigned fabric" : "Select fabric…"}</option>
                    {items.map((it) => <option key={it.item_id} value={it.item_id}>{it.item_code} · {it.item_name}</option>)}
                  </select>
                </div>
                <div><label style={lbl}>Operator</label>
                  <select style={input} value={form.operator_id} onChange={(e) => setForm((f) => ({ ...f, operator_id: e.target.value }))}>
                    <option value="">Select…</option>
                    {operators.map((o) => <option key={o.operator_id} value={o.operator_id}>{o.operator_code ? `${o.operator_code} · ` : ""}{o.operator_name}</option>)}
                  </select>
                </div>
                <div><label style={lbl}>Start time (optional)</label><input type="datetime-local" style={input} value={form.start_time} onChange={(e) => setForm((f) => ({ ...f, start_time: e.target.value }))} /></div>
                <div><label style={lbl}>End time (optional)</label><input type="datetime-local" style={input} value={form.end_time} onChange={(e) => setForm((f) => ({ ...f, end_time: e.target.value }))} /></div>
              </div>

              {mismatch && (
                <div style={{ marginTop: 12, padding: "10px 12px", border: "1px solid var(--gold-dim)", borderRadius: 7, background: "var(--gold)0f" }}>
                  <label style={{ fontSize: 13, display: "flex", gap: 8, alignItems: "center", color: "var(--gold)" }}>
                    <input type="checkbox" checked={form.fabric_override} onChange={(e) => setForm((f) => ({ ...f, fabric_override: e.target.checked }))} />
                    This fabric differs from the machine's assigned fabric — supervisor override
                  </label>
                  {form.fabric_override && <input style={{ ...input, marginTop: 8 }} placeholder="Override reason (required)" value={form.override_reason} onChange={(e) => setForm((f) => ({ ...f, override_reason: e.target.value }))} />}
                </div>
              )}

              {/* roll quantities */}
              <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
                <div style={{ display: "flex", gap: 14, marginBottom: 10, fontSize: 13 }}>
                  <label style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}><input type="radio" checked={form.mode === "rolls"} onChange={() => setForm((f) => ({ ...f, mode: "rolls" }))} /> Per-roll weights</label>
                  <label style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}><input type="radio" checked={form.mode === "total"} onChange={() => setForm((f) => ({ ...f, mode: "total" }))} /> Total only</label>
                </div>
                {form.mode === "rolls" ? (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    {form.weights.map((w, i) => (
                      <div key={i} style={{ display: "flex", alignItems: "center", gap: 4 }}>
                        <input style={{ ...input, width: 92 }} type="number" step="0.01" placeholder={`#${i + 1} kg`} value={w} onChange={(e) => setW(i, e.target.value)} />
                        {form.weights.length > 1 && <button onClick={() => rmW(i)} style={miniBtn("var(--crit)")}>✕</button>}
                      </div>
                    ))}
                    <button style={miniBtn("var(--mnt)")} onClick={addW}>+ roll</button>
                  </div>
                ) : (
                  <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                    <div><label style={lbl}>Total weight (kg)</label><input style={{ ...input, width: 140 }} type="number" step="0.01" value={form.total_weight_kg} onChange={(e) => setForm((f) => ({ ...f, total_weight_kg: e.target.value }))} /></div>
                    <div><label style={lbl}>Roll count</label><input style={{ ...input, width: 110 }} type="number" value={form.roll_count} onChange={(e) => setForm((f) => ({ ...f, roll_count: e.target.value }))} /></div>
                  </div>
                )}
              </div>

              <div style={{ marginTop: 12 }}><label style={lbl}>Remarks (optional)</label><input style={input} value={form.remarks} onChange={(e) => setForm((f) => ({ ...f, remarks: e.target.value }))} /></div>

              <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 14, flexWrap: "wrap" }}>
                <div style={{ fontSize: 13, color: "var(--text)" }}><b>{rollsPreview}</b> rolls · <b>{(Math.round(totalPreview * 100) / 100)}</b> kg</div>
                <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
                  <button disabled={busy} style={{ ...btn("var(--surface)", "var(--text)"), opacity: busy ? 0.5 : 1 }} onClick={() => save(false)}>{form.id ? "Save changes" : "Save draft"}</button>
                  <button disabled={busy} style={{ ...btn("var(--yellow)", "#000"), opacity: busy ? 0.5 : 1 }} onClick={() => save(true)}>{busy ? "Saving…" : "Save & submit"}</button>
                </div>
              </div>
            </div>
          )}
        </Panel>
      </div>

      {/* ── Manual production records + approvals ───────────────────────────── */}
      <div style={{ marginBottom: 16 }}>
        <Panel title="Manual Production Records" right={`${entries.length} entries`}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", padding: "10px 13px", borderBottom: "1px solid var(--border-soft)" }}>
            <input type="date" style={{ ...input, width: 150 }} value={filters.from} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} title="From date" />
            <input type="date" style={{ ...input, width: 150 }} value={filters.to} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} title="To date" />
            <select style={{ ...input, width: 130 }} value={filters.machine_id} onChange={(e) => setFilters((f) => ({ ...f, machine_id: e.target.value }))}><option value="">All machines</option>{machines.map((m) => <option key={m.machine_id} value={m.machine_id}>{m.machine_id}</option>)}</select>
            <select style={{ ...input, width: 110 }} value={filters.shift} onChange={(e) => setFilters((f) => ({ ...f, shift: e.target.value }))}><option value="">All shifts</option><option value="D">D</option><option value="N">N</option><option value="C">C</option></select>
            <select style={{ ...input, width: 170 }} value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}><option value="">All statuses</option>{Object.keys(ESTATUS).map((s) => <option key={s} value={s}>{s}</option>)}</select>
            {(filters.from || filters.to || filters.machine_id || filters.shift || filters.status) && <button style={miniBtn("var(--muted)")} onClick={() => setFilters({ from: "", to: "", machine_id: "", shift: "", status: "" })}>Clear</button>}
          </div>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 820 }}>
            <thead><tr>
              <th style={th}>Entry</th><th style={th}>Date</th><th style={th}>Machine</th><th style={th}>Shift</th>
              <th style={th}>Fabric</th><th style={th}>Operator</th><th style={{ ...th, textAlign: "right" }}>Rolls</th>
              <th style={{ ...th, textAlign: "right" }}>kg</th><th style={th}>Status</th><th style={th}>Actions</th>
            </tr></thead>
            <tbody>
              {entriesErr && <tr><td colSpan={10} style={{ ...td, color: "var(--crit)", textAlign: "center", padding: 24 }}>{entriesErr}</td></tr>}
              {!entriesErr && entries.length === 0 && <tr><td colSpan={10} style={{ ...td, color: "var(--muted)", textAlign: "center", padding: 30 }}>{entriesLoading ? "Loading…" : "No manual production entries match these filters."}</td></tr>}
              {entries.map((e) => {
                const c = ESTATUS[e.status] || "var(--muted)";
                return (
                  <tr key={e.id}>
                    <td style={{ ...td, fontFamily: "var(--mono)", fontSize: 11 }}><button onClick={() => openDetail(e.id)} style={{ background: "none", border: "none", color: "var(--yellow)", cursor: "pointer", fontFamily: "var(--mono)", fontSize: 11, padding: 0 }}>{e.entry_no || e.id}</button></td>
                    <td style={td}>{dmy(e.record_date)}</td>
                    <td style={{ ...td, fontFamily: "var(--mono)" }}>{e.machine_id}</td>
                    <td style={{ ...td, fontFamily: "var(--mono)" }}>{e.shift}</td>
                    <td style={{ ...td, color: "var(--muted)" }}>{e.item_name || "—"}{e.fabric_override ? <span title="supervisor fabric override" style={{ color: "var(--gold)" }}> ⚑</span> : ""}</td>
                    <td style={{ ...td, color: "var(--muted)" }}>{e.operator_name || "—"}</td>
                    <td style={{ ...td, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{e.roll_count}</td>
                    <td style={{ ...td, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{Number(e.total_weight_kg).toFixed(2)}</td>
                    <td style={td}><span style={pill(c)}>{e.status}{e.correction_of ? " ↻" : ""}</span></td>
                    <td style={td}>
                      <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                        {(e.status === "DRAFT" || e.status === "CORRECTION_REQUESTED") && <>
                          <button style={miniBtn("var(--mnt)")} onClick={() => edit(e.id)}>Edit</button>
                          <button style={miniBtn("var(--yellow)")} onClick={() => submit(e.id)}>Submit</button>
                        </>}
                        {canApprove && e.status === "SUBMITTED" && <>
                          <button style={miniBtn("var(--green)")} onClick={() => approve(e.id)}>Approve</button>
                          <button style={miniBtn("var(--crit)")} onClick={() => reject(e.id)}>Reject</button>
                          <button style={miniBtn("var(--gold)")} onClick={() => requestCorrection(e.id)}>Correction</button>
                        </>}
                        {canApprove && e.status === "APPROVED" && <button style={miniBtn("var(--gold)")} onClick={() => correct(e.id)}>Correct</button>}
                        {e.status === "SUBMITTED" && !canApprove && <span style={{ color: "var(--faint)", fontSize: 11 }}>awaiting supervisor</span>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Panel>
      </div>

      {/* Detail / audit drawer */}
      {detail && (
        <div onClick={() => setDetail(null)} style={{ position: "fixed", inset: 0, background: "#0008", zIndex: 50, display: "flex", justifyContent: "flex-end" }}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: "min(460px,100%)", background: "var(--surface)", borderLeft: "1px solid var(--border)", height: "100%", overflowY: "auto", padding: 18 }}>
            <div style={{ display: "flex", alignItems: "center", marginBottom: 14 }}>
              <h3 style={{ margin: 0, fontFamily: "var(--mono)", fontSize: 14 }}>{detail.entry.entry_no || detail.entry.id}</h3>
              <span style={{ marginLeft: 10, ...pill(ESTATUS[detail.entry.status] || "var(--muted)") }}>{detail.entry.status}</span>
              <button style={{ ...miniBtn("var(--muted)"), marginLeft: "auto" }} onClick={() => setDetail(null)}>Close</button>
            </div>
            <div style={{ fontSize: 13, lineHeight: 1.9, marginBottom: 14 }}>
              <div><span style={{ color: "var(--muted)" }}>Machine:</span> {detail.entry.machine_id} · {detail.entry.machine_name || ""}</div>
              <div><span style={{ color: "var(--muted)" }}>Date / Shift:</span> {dmy(detail.entry.record_date)} · {detail.entry.shift}</div>
              <div><span style={{ color: "var(--muted)" }}>Fabric:</span> {detail.entry.item_name || "—"} {detail.entry.fabric_override ? <span style={{ color: "var(--gold)" }}>(override: {detail.entry.override_reason || "—"})</span> : ""}</div>
              <div><span style={{ color: "var(--muted)" }}>Operator:</span> {detail.entry.operator_name || "—"}</div>
              <div><span style={{ color: "var(--muted)" }}>Rolls / Weight:</span> {detail.entry.roll_count} · {Number(detail.entry.total_weight_kg).toFixed(2)} kg</div>
              {detail.entry.remarks && <div><span style={{ color: "var(--muted)" }}>Remarks:</span> {detail.entry.remarks}</div>}
              {detail.entry.correction_of && <div style={{ color: "var(--mnt)" }}>↻ Correction of entry #{detail.entry.correction_of}</div>}
              {detail.entry.superseded_by && <div style={{ color: "var(--faint)" }}>Superseded by entry #{detail.entry.superseded_by}</div>}
              {detail.entry.reject_reason && <div style={{ color: "var(--crit)" }}>Rejected: {detail.entry.reject_reason}</div>}
            </div>
            {detail.rolls?.length > 0 && <div style={{ marginBottom: 14 }}>
              <div style={lbl}>Posted rolls</div>
              {detail.rolls.map((r) => <div key={r.roll_id} style={{ fontFamily: "var(--mono)", fontSize: 11, color: r.warehouse_status === "CANCELLED" ? "var(--crit)" : "var(--text)" }}>{r.roll_id} · {r.weight_kg}kg · {r.warehouse_status}</div>)}
            </div>}
            <div style={lbl}>Audit / correction history</div>
            <div style={{ borderLeft: "2px solid var(--border)", paddingLeft: 12, marginTop: 6 }}>
              {(detail.history || []).map((h, i) => (
                <div key={i} style={{ marginBottom: 10, fontSize: 12 }}>
                  <div style={{ fontFamily: "var(--mono)", color: "var(--yellow)" }}>{h.action} {h.to_status ? `→ ${h.to_status}` : ""}</div>
                  <div style={{ color: "var(--muted)" }}>{h.actor || "—"}{h.actor_role ? ` (${h.actor_role})` : ""} · {dt(h.created_at)}</div>
                  {h.reason && <div style={{ color: "var(--text)" }}>“{h.reason}”</div>}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Machine production (live, unchanged) */}
      <div style={{ marginBottom: 16 }}>
        <Panel title="Machine Production" right={`${machines.length} machines · updates 5s`}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 640 }}>
            <thead><tr>
              <th style={th}>Machine</th><th style={th}>Operator</th><th style={th}>Current Roll</th><th style={th}>Fabric</th>
              <th style={{ ...th, textAlign: "right" }}>Target</th><th style={{ ...th, textAlign: "right" }}>Live RPM</th>
              <th style={{ ...th, textAlign: "right" }}>Efficiency</th><th style={th}>Status</th>
            </tr></thead>
            <tbody>
              {machines.length === 0 && <tr><td style={{ ...td, textAlign: "center", color: "var(--muted)", padding: 40 }} colSpan={8}>{loading ? "Loading…" : "No machines."}</td></tr>}
              {machines.map((machine) => {
                const noData = machine.live_status === "NO_DATA";
                const liveRPM = noData ? null : (machine.rpm || 0);
                const targetRPM = machine.rpm_target || 0;
                const effNum = noData || targetRPM === 0 ? null : Math.round((liveRPM / targetRPM) * 100);
                const effColor = effNum == null ? "var(--muted)" : effNum >= 90 ? "var(--green)" : effNum >= 75 ? "var(--gold)" : "var(--crit)";
                const currentRoll = rolls.find((r) => r.machine_id === machine.machine_id && r.status === "OPEN");
                const sc = MSTATUS[machine.live_status] || "var(--faint)";
                const sLabel = (machine.live_status === "NO_DATA" || machine.live_status === "OFFLINE") ? "Collector Off" : (machine.live_status || "--");
                return (
                  <tr key={machine.machine_id}
                    onMouseEnter={e => e.currentTarget.style.background = "var(--surface)"}
                    onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                    <td style={td}><Link to={`/machine/${machine.machine_id}`} style={{ fontFamily: "var(--mono)", color: "var(--yellow)", textDecoration: "none", fontWeight: 700 }}>{machine.machine_id}</Link></td>
                    <td style={{ ...td, color: (noData || !machine.operator_name) ? "var(--faint)" : "var(--text)" }}>{noData ? "—" : (machine.operator_name || "—")}</td>
                    <td style={{ ...td, fontFamily: "var(--mono)", color: currentRoll ? "var(--text)" : "var(--faint)" }}>{currentRoll?.roll_id || "—"}</td>
                    <td style={{ ...td, color: "var(--muted)" }}>{machine.fabric || "—"}</td>
                    <td style={{ ...td, fontFamily: "var(--mono)", textAlign: "right", color: "var(--muted)" }}>{targetRPM || "--"}</td>
                    <td style={{ ...td, fontFamily: "var(--mono)", textAlign: "right" }}>{noData ? "--" : liveRPM}</td>
                    <td style={{ ...td, fontFamily: "var(--mono)", textAlign: "right", color: effColor, fontWeight: 700 }}>{effNum == null ? "--" : effNum + "%"}</td>
                    <td style={td}><span style={pill(sc)}><span style={{ width: 6, height: 6, borderRadius: "50%", background: sc }} />{sLabel}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Panel>
      </div>

      {/* Roll production (live, unchanged) */}
      <Panel title="Roll Production" right={`${rolls.length} rolls`}>
        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 520 }}>
          <thead><tr>
            <th style={th}>Roll ID</th><th style={th}>Machine</th><th style={th}>Fabric</th>
            <th style={th}>Shift</th><th style={{ ...th, textAlign: "right" }}>Weight</th><th style={th}>Status</th>
          </tr></thead>
          <tbody>
            {rolls.length === 0 && <tr><td style={{ ...td, textAlign: "center", color: "var(--muted)", padding: 40 }} colSpan={6}>{loading ? "Loading…" : "No rolls."}</td></tr>}
            {rolls.map((roll) => {
              const rc = RSTATUS[roll.status] || "var(--muted)";
              return (
                <tr key={roll.roll_id}
                  onMouseEnter={e => e.currentTarget.style.background = "var(--surface)"}
                  onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                  <td style={{ ...td, fontFamily: "var(--mono)", color: "var(--text)" }}>{roll.roll_id}</td>
                  <td style={{ ...td, fontFamily: "var(--mono)" }}>{roll.machine_id}</td>
                  <td style={{ ...td, color: "var(--muted)" }}>{roll.fabric_type || "—"}</td>
                  <td style={{ ...td, fontFamily: "var(--mono)", color: "var(--muted)" }}>{roll.shift || "—"}</td>
                  <td style={{ ...td, fontFamily: "var(--mono)", textAlign: "right" }}>{roll.actual_weight_kg || roll.roll_weight_kg || 0}<span style={{ color: "var(--muted)" }}> kg</span></td>
                  <td style={td}><span style={pill(rc)}><span style={{ width: 6, height: 6, borderRadius: "50%", background: rc }} />{roll.status}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Panel>
    </div>
  );
};

export default Production;
