"use client";

/* Admin › Tools — CRUD over ai_tool_definitions (the functions the AI planner can
   call). Reads/writes go through the admin_* RPCs (SECURITY DEFINER + has_role gated;
   the proxy also staff-gates any admin_* RPC). "Refresh chat now" regenerates the S3
   planner catalog on demand instead of waiting for the nightly run. */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Wrench, Search, Plus, RefreshCw, Loader2, Pencil, X, Eye, EyeOff } from "lucide-react";
import {
  listAdminTools, upsertAdminTool, setToolActive, regenerateChatTools,
  type AdminToolDef,
} from "@/lib/admin-live";

function Badge({ label, tone }: { label: string; tone: "green" | "neutral" }) {
  const map = {
    green: { bg: "color-mix(in srgb, var(--green) 15%, transparent)", fg: "var(--green)" },
    neutral: { bg: "color-mix(in srgb, var(--text-1) 8%, transparent)", fg: "var(--text-3)" },
  };
  return (
    <span className="text-[11.5px] font-semibold px-1.5 py-0.5 rounded capitalize"
      style={{ background: map[tone].bg, color: map[tone].fg }}>{label}</span>
  );
}

export function ToolsPanel() {
  const [tools, setTools] = useState<AdminToolDef[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<AdminToolDef | "new" | null>(null);
  const [busy, setBusy] = useState("");        // tool_name currently toggling
  const [refreshMsg, setRefreshMsg] = useState("");

  async function load() {
    setError(null);
    const r = await listAdminTools();
    if (r.ok && r.data) setTools(r.data);
    else { setTools([]); setError(r.error ?? "Could not load tools"); }
  }
  useEffect(() => { void load(); }, []);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = tools ?? [];
    if (!s) return list;
    return list.filter((t) =>
      t.tool_name.toLowerCase().includes(s) ||
      (t.rpc_function_name ?? "").toLowerCase().includes(s) ||
      t.description.toLowerCase().includes(s));
  }, [tools, q]);

  async function toggle(t: AdminToolDef) {
    setBusy(t.tool_name);
    const r = await setToolActive(t.tool_name, !t.is_active);
    setBusy("");
    if (!r.ok) { setError(r.error ?? "Toggle failed"); return; }
    await load();
  }

  async function refreshChat() {
    setRefreshMsg("Regenerating…");
    const r = await regenerateChatTools();
    setRefreshMsg(r.ok
      ? `Refreshed — ${(r.data?.count as number) ?? "?"} tools (source: ${(r.data?.source as string) ?? "?"})`
      : `Failed: ${r.error}`);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex-1 min-w-[220px]">
          <h2 className="text-[15px] font-bold flex items-center gap-1.5" style={{ color: "var(--text-1)" }}>
            <Wrench size={16} /> Chat tools
          </h2>
          <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
            The functions the AI planner can call. Registrable functions must be read-only + company-scoped.
          </p>
        </div>
        <button onClick={refreshChat} className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12.5px] font-semibold"
          style={{ background: "color-mix(in srgb, var(--blue) 12%, transparent)", color: "var(--blue)" }}>
          <RefreshCw size={13} /> Refresh chat now
        </button>
        <button onClick={() => setEditing("new")} className="riko-btn-primary flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12.5px] font-semibold">
          <Plus size={13} /> New tool
        </button>
      </div>

      {refreshMsg && <p className="text-[12px]" style={{ color: "var(--text-3)" }}>{refreshMsg}</p>}
      {error && <p className="text-[12px]" style={{ color: "var(--red, #d33)" }}>{error}</p>}

      <div className="relative">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-4)" }} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tools…"
          className="w-full pl-9 pr-3 py-2 rounded-md text-[13px] outline-none"
          style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-1)" }} />
      </div>

      {tools === null ? (
        <div className="py-10 text-center text-[13px]" style={{ color: "var(--text-4)" }}>
          <Loader2 size={16} className="animate-spin inline mr-1.5" /> Loading tools…
        </div>
      ) : (
        <div className="rounded-lg overflow-x-auto" style={{ border: "1px solid var(--border)" }}>
          <table className="w-full text-[12.5px]" style={{ borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ background: "var(--bg-secondary)" }}>
                {["Tool", "Function", "Source", "Status", ""].map((h) => (
                  <th key={h} className="text-left font-semibold px-3 py-2 text-[11.5px] uppercase tracking-wide" style={{ color: "var(--text-3)" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((t) => (
                <tr key={t.tool_name} style={{ borderTop: "1px solid var(--border)", background: "var(--bg-surface)" }}>
                  <td className="px-3 py-2.5">
                    <div className="font-semibold" style={{ color: "var(--text-1)" }}>{t.tool_name}</div>
                    <div className="truncate max-w-[340px]" style={{ color: "var(--text-4)" }}>{t.description}</div>
                  </td>
                  <td className="px-3 py-2.5" style={{ color: "var(--text-2)" }}>{t.rpc_function_name ?? "—"}</td>
                  <td className="px-3 py-2.5"><Badge label={t.source ?? "builtin"} tone="neutral" /></td>
                  <td className="px-3 py-2.5"><Badge label={t.is_active ? "active" : "hidden"} tone={t.is_active ? "green" : "neutral"} /></td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    <button onClick={() => setEditing(t)} title="Edit" className="p-1.5 rounded" style={{ color: "var(--text-3)" }}>
                      <Pencil size={13} />
                    </button>
                    <button onClick={() => toggle(t)} disabled={busy === t.tool_name}
                      title={t.is_active ? "Active — click to hide from chat" : "Hidden — click to show in chat"}
                      className="p-1.5 rounded" style={{ color: t.is_active ? "var(--green)" : "var(--text-4)" }}>
                      {busy === t.tool_name ? <Loader2 size={13} className="animate-spin" /> : t.is_active ? <Eye size={13} /> : <EyeOff size={13} />}
                    </button>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr><td colSpan={5} className="px-3 py-6 text-center" style={{ color: "var(--text-4)" }}>No tools.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <ToolEditor
          tool={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await load(); }}
        />
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <label className="text-[11.5px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-3)" }}>{label}</label>
      {children}
    </div>
  );
}

function ToolEditor({ tool, onClose, onSaved }: { tool: AdminToolDef | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const isNew = tool === null;
  const [toolName, setToolName] = useState(tool?.tool_name ?? "");
  const [fn, setFn] = useState(tool?.rpc_function_name ?? "");
  const [description, setDescription] = useState(tool?.description ?? "");
  const [schema, setSchema] = useState(JSON.stringify(tool?.input_schema ?? { type: "object", properties: {} }, null, 2));
  const [notes, setNotes] = useState(tool?.execution_notes ?? "");
  const [active, setActive] = useState(tool?.is_active ?? true);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    setErr(null);
    let parsed: Record<string, unknown>;
    try { parsed = JSON.parse(schema) as Record<string, unknown>; }
    catch { setErr("input_schema is not valid JSON"); return; }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) { setErr("input_schema must be a JSON object"); return; }
    setSaving(true);
    const r = await upsertAdminTool({
      tool_name: toolName.trim(),
      rpc_function_name: fn.trim(),
      description: description.trim(),
      input_schema: parsed,
      execution_notes: notes.trim() || null,
      is_active: active,
    });
    setSaving(false);
    if (!r.ok) { setErr(r.error ?? "Save failed"); return; }
    await onSaved();
  }

  const inputStyle = { border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-1)" } as const;

  return (
    <>
      <div onClick={onClose} className="fixed inset-0 z-[80]" style={{ background: "rgba(0,0,0,0.45)" }} />
      <div className="fixed inset-y-0 right-0 z-[90] w-full max-w-md overflow-y-auto p-5 space-y-3"
        style={{ background: "var(--bg-secondary)", borderLeft: "1px solid var(--border)" }}>
        <div className="flex items-center justify-between">
          <h3 className="text-[15px] font-bold" style={{ color: "var(--text-1)" }}>{isNew ? "New tool" : "Edit tool"}</h3>
          <button onClick={onClose} className="p-1" style={{ color: "var(--text-3)" }}><X size={16} /></button>
        </div>

        <Field label="Tool name">
          <input value={toolName} onChange={(e) => setToolName(e.target.value)} disabled={!isNew}
            placeholder="get_balance_sheet" className="w-full px-2.5 py-1.5 rounded-md text-[13px] outline-none"
            style={{ ...inputStyle, background: isNew ? "var(--bg-surface)" : "var(--bg-secondary)" }} />
        </Field>
        <Field label="RPC function name">
          <input value={fn} onChange={(e) => setFn(e.target.value)} placeholder="get_balance_sheet"
            className="w-full px-2.5 py-1.5 rounded-md text-[13px] outline-none" style={inputStyle} />
        </Field>
        <Field label="Description">
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3}
            className="w-full px-2.5 py-1.5 rounded-md text-[13px] outline-none resize-y" style={inputStyle} />
        </Field>
        <Field label="Input schema (JSON)">
          <textarea value={schema} onChange={(e) => setSchema(e.target.value)} rows={8} spellCheck={false}
            className="w-full px-2.5 py-1.5 rounded-md text-[12px] font-mono outline-none resize-y" style={inputStyle} />
        </Field>
        <Field label="Execution notes (optional)">
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2}
            className="w-full px-2.5 py-1.5 rounded-md text-[13px] outline-none resize-y" style={inputStyle} />
        </Field>
        <label className="flex items-center gap-2 text-[13px]" style={{ color: "var(--text-2)" }}>
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active (visible in chat)
        </label>

        <p className="text-[11.5px]" style={{ color: "var(--text-4)" }}>
          The function must already exist on the DB, be read-only (STABLE/IMMUTABLE), and take p_company_id.
          This form never creates or alters functions.
        </p>
        {err && <p className="text-[12px]" style={{ color: "var(--red, #d33)" }}>{err}</p>}

        <div className="flex gap-2 pt-1">
          <button onClick={save} disabled={saving} className="riko-btn-primary flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12.5px] font-semibold">
            {saving ? <Loader2 size={13} className="animate-spin" /> : null} Save
          </button>
          <button onClick={onClose} className="px-3 py-1.5 rounded-md text-[12.5px] font-semibold"
            style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}>Cancel</button>
        </div>
      </div>
    </>
  );
}
