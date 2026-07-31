"use client";

/* ═══════════════════════════════════════════════════════════════
   Admin → Agent → Reports.

   WHAT THIS TAB IS FOR, stated plainly because it is easy to mistake: a report spec decides the
   SHAPE of a statement — which primitive it reads, which columns the model may choose from, how the
   opening / totals / closing rows are built. It does NOT decide any value. Values come from the
   primitive and are assembled by the interpreter, which is why a column choice can never move a
   total (docs/REPORTS-ARCHITECTURE.md R1/R4).

   So the two things this screen has to make obvious are:
     • what the MODEL is allowed to vary per request  — the offerable columns, period, target, title
     • what is FIXED by the spec and not up for negotiation — formats, totals, the pseudo-rows

   The column catalogue is served alongside the specs and rendered in full, including the fields a
   report does NOT offer. Without that, the editor is a JSON box with no way to discover the 19
   fields that exist — which is the single most useful thing here.
   ═══════════════════════════════════════════════════════════════ */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle, Check, ChevronDown, ChevronRight, Copy, FlaskConical,
  Loader2, Lock, Pencil, Plus, RotateCcw, Save, Sparkles, Table2, X,
} from "lucide-react";
import { getValidIdToken } from "@/lib/auth-context";

interface CatalogueField {
  field: string; label: string; format: string; align: string;
  describe: string; internal: boolean;
}
interface SummarySpec { label: string; from: string; format: string }

interface ReportRow {
  source: "code" | "edited" | "registry";
  name: string; label: string; description: string;
  tool: string; params: string[];
  offerable: string[]; default: string[]; notOffered: string[];
  hasOpening: boolean; hasTotals: boolean; hasClosing: boolean;
  summary: SummarySpec[];
  sectionName: string; note: string | null;
  json: Record<string, unknown>;
  codeJson: Record<string, unknown> | null;
  revertable: boolean;
  lastValidated: { actor: string | null; at: string; after: Record<string, unknown> } | null;
}
interface InactiveReport {
  name: string; label: string; tool: string; shadowsCode: boolean;
  updatedBy: string | null; updatedAt: string; notes: string | null;
  json: Record<string, unknown>;
}

/** The built document, exactly as the exporters and the chat side panel will receive it. */
interface ReportDoc {
  id: string; title: string; company: string; periodLabel: string; generatedAt: string;
  summary: { label: string; value: string }[];
  sections: { name: string; columns: string[]; rows: (string | number)[][]; note?: string }[];
}
interface PreviewResult {
  ok: boolean; errors: string[];
  companyId?: number; period?: { from: string; to: string };
  columns?: string[]; rowsFromTool?: number; figureCount?: number;
  doc?: ReportDoc;
}

async function authHeaders(): Promise<Record<string, string>> {
  const t = await getValidIdToken().catch(() => null);
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (t) h["x-riko-token"] = t;
  return h;
}

const SOURCE_STYLE: Record<ReportRow["source"], { bg: string; fg: string; title: string }> = {
  code: { bg: "var(--bg-secondary)", fg: "var(--text-4)", title: "As shipped" },
  edited: { bg: "color-mix(in srgb, var(--amber, #d97706) 16%, transparent)", fg: "var(--amber, #d97706)", title: "Edited here — diverges from the shipped spec" },
  registry: { bg: "color-mix(in srgb, var(--blue, #2563eb) 14%, transparent)", fg: "var(--blue, #2563eb)", title: "Added here — exists only in the registry" },
};

export function AgentReports() {
  const [reports, setReports] = useState<ReportRow[]>([]);
  const [inactive, setInactive] = useState<InactiveReport[]>([]);
  const [catalogue, setCatalogue] = useState<Record<string, CatalogueField[]>>({});
  const [invalid, setInvalid] = useState<Array<{ name: string; errors: string[] }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  // ── editor / preview state ──
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [companyId, setCompanyId] = useState("");     // no default: ids differ per environment
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [param, setParam] = useState("");             // the report's first declared param
  const [tryColumns, setTryColumns] = useState<string[] | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [vouchedFor, setVouchedFor] = useState<string | null>(null);
  const [busy, setBusy] = useState<"" | "preview" | "save" | "revert">("");

  const load = useCallback(async () => {
    const headers = await authHeaders();
    setLoading(true); setError("");
    try {
      const r = await fetch("/api/admin/agent/reports", { cache: "no-store", headers });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error ?? `HTTP ${r.status}`);
      setReports(d.reports ?? []);
      setInactive(d.inactive ?? []);
      setCatalogue(d.catalogue ?? {});
      setInvalid(d.invalid ?? []);
    } catch (e) {
      setError((e as Error).message);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void (async () => { await load(); })(); }, [load]);

  const companyOk = Number.isFinite(Number(companyId)) && Number(companyId) > 0;
  const staleGate = vouchedFor !== null && vouchedFor !== draft;

  const parsed = useMemo((): { spec?: Record<string, unknown>; err?: string } => {
    if (!draft.trim()) return { err: "empty" };
    let obj: Record<string, unknown>;
    try { obj = JSON.parse(draft) as Record<string, unknown>; }
    catch (e) { return { err: `not valid JSON — ${(e as Error).message}` }; }
    if (editing && editing !== "__new__" && obj.name !== editing) {
      return { err: `you changed \`name\` to "${String(obj.name)}". Renaming leaves "${editing}" in place and creates a second report — clone instead.` };
    }
    return { spec: obj };
  }, [draft, editing]);

  const closeEditor = () => {
    setEditing(null); setDraft(""); setPreview(null); setVouchedFor(null); setError(""); setTryColumns(null);
  };

  const startEdit = (r: ReportRow) => {
    setEditing(r.name); setDraft(JSON.stringify(r.json, null, 2));
    setPreview(null); setVouchedFor(null); setError(""); setNotice("");
    setTryColumns(r.default); setOpen(r.name);
  };
  const startClone = (r: ReportRow) => {
    setEditing("__new__");
    setDraft(JSON.stringify({ ...r.json, name: `${r.name}_v2`, label: `${r.label} (copy)` }, null, 2));
    setPreview(null); setVouchedFor(null); setError(""); setNotice(""); setTryColumns(r.default);
  };

  const post = async (body: Record<string, unknown>) => {
    const r = await fetch("/api/admin/agent/reports", {
      method: "POST", headers: await authHeaders(), body: JSON.stringify(body),
    });
    return { status: r.status, data: (await r.json()) as PreviewResult & { name?: string; live?: number; overridden?: boolean; error?: string } };
  };

  const evalArgs = () => {
    const spec = parsed.spec as { params?: string[] } | undefined;
    const first = spec?.params?.[0];
    return {
      companyId: Number(companyId),
      ...(from.trim() ? { from: from.trim() } : {}),
      ...(to.trim() ? { to: to.trim() } : {}),
      ...(tryColumns?.length ? { columns: tryColumns } : {}),
      ...(first && param.trim() ? { params: { [first]: param.trim() } } : {}),
    };
  };

  const runPreview = async () => {
    if (!parsed.spec) { setError(parsed.err ?? "invalid"); return; }
    if (!companyOk) { setError("Enter the company id you are building against — there is no default."); return; }
    setBusy("preview"); setError(""); setNotice(""); setPreview(null); setVouchedFor(null);
    try {
      const { data } = await post({ preview: true, spec: parsed.spec, ...evalArgs() });
      if (data.error) throw new Error(data.error);
      setPreview(data);
      if (data.ok) setVouchedFor(draft);
    } catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  };

  const save = async () => {
    if (!parsed.spec) { setError(parsed.err ?? "invalid"); return; }
    if (!companyOk) { setError("Enter the company id you are building against — there is no default."); return; }
    setBusy("save"); setError(""); setNotice("");
    try {
      const { data } = await post({ spec: parsed.spec, ...evalArgs() });
      if (data.error) throw new Error(data.error);
      if (!data.ok) { setError((data.errors ?? ["save refused"]).join(" · ")); return; }
      setNotice(`Saved ${data.name}. ${data.live} report(s) live${data.overridden ? " — this one now overrides the shipped spec" : ""}.`);
      closeEditor(); await load();
    } catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  };

  const setActive = async (name: string, active: boolean) => {
    setBusy("revert"); setError(""); setNotice("");
    try {
      const res = await fetch("/api/admin/agent/registry", {
        method: "POST", headers: await authHeaders(),
        body: JSON.stringify({ kind: "report", key: name, active }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d?.error ?? `HTTP ${res.status}`);
      setNotice(active ? `${name} is live again.` : `${name} deactivated — the agent can no longer build it.`);
      closeEditor(); await load();
    } catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  };

  return (
    <div className="space-y-3">
      {/* What is configurable and what is not — the question this tab exists to answer. */}
      <div className="rounded-lg px-3 py-2 text-[12px] flex items-start gap-2" style={{ border: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
        <Sparkles size={13} style={{ color: "var(--text-4)", marginTop: 1 }} />
        <span style={{ color: "var(--text-3)" }}>
          <strong style={{ color: "var(--text-2)" }}>A spec decides the shape, never a value.</strong>{" "}
          The model picks which of the offerable columns to show, the period, the target and the
          title — from the user&apos;s question. Everything else here is fixed by the spec, and the
          figures are assembled by code from the primitive, so{" "}
          <em>choosing a column can never change a total</em>.
        </span>
      </div>

      {invalid.length > 0 && (
        <div className="rounded-lg px-3 py-2 text-[12px]" style={{ border: "1px solid var(--red)", background: "color-mix(in srgb, var(--red) 6%, transparent)" }}>
          <p className="font-semibold" style={{ color: "var(--red)" }}>
            {invalid.length} report spec(s) in the registry are INVALID and were skipped:
          </p>
          {invalid.map((x) => (
            <p key={x.name} className="text-[11.5px] font-mono" style={{ color: "var(--text-2)" }}>
              {x.name}: {x.errors.join("; ")}
            </p>
          ))}
        </div>
      )}

      {error && (
        <div className="rounded-lg px-3 py-2 text-[12px] flex items-start gap-2" style={{ border: "1px solid var(--red)", color: "var(--red)" }}>
          <AlertTriangle size={14} style={{ marginTop: 1, flexShrink: 0 }} /> <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="rounded-lg px-3 py-2 text-[12px] flex items-start gap-2" style={{ border: "1px solid var(--green)", color: "var(--green)" }}>
          <Check size={14} style={{ marginTop: 1, flexShrink: 0 }} /> <span>{notice}</span>
        </div>
      )}

      {loading ? (
        <div className="py-10 text-center text-[13px]" style={{ color: "var(--text-4)" }}>Loading reports…</div>
      ) : (
        <>
          {/* One place to choose the books everything is built against. */}
          <div className="rounded-lg p-2.5 space-y-2" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11.5px] font-semibold" style={{ color: "var(--text-2)" }}>Build against real books</span>
              <label className="text-[11.5px]" style={{ color: "var(--text-4)" }}>company</label>
              <input value={companyId} onChange={(e) => setCompanyId(e.target.value)} inputMode="numeric" placeholder="id"
                className="w-16 rounded-md px-1.5 py-0.5 text-[11.5px] font-mono"
                style={{ background: "var(--bg-primary)", color: "var(--text-1)", border: `1px solid ${companyOk ? "var(--border)" : "var(--amber, #d97706)"}` }} />
              <input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="from"
                className="w-24 rounded-md px-1.5 py-0.5 text-[11.5px] font-mono"
                style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-1)" }} />
              <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="to"
                className="w-24 rounded-md px-1.5 py-0.5 text-[11.5px] font-mono"
                style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-1)" }} />
              <input value={param} onChange={(e) => setParam(e.target.value)} placeholder="ledger / group"
                className="flex-1 min-w-[160px] rounded-md px-1.5 py-0.5 text-[11.5px]"
                style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-1)" }} />
            </div>
            <p className="text-[11px]" style={{ color: "var(--text-4)" }}>
              No default company: ids differ per environment (the same business is 77 on dev, 3 on
              prod). Dates are YYYY-MM-DD; blank = trailing 12 months. The last box fills the
              report&apos;s first declared param, e.g. the ledger name.
            </p>
          </div>

          <div className="flex items-center justify-between gap-2">
            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
              {reports.length} report{reports.length === 1 ? "" : "s"} live
            </p>
            {reports[0] && (
              <button onClick={() => startClone(reports[0])} className="text-[11.5px] px-2 py-1 rounded-md flex items-center gap-1"
                style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}
                title="Start a new report from an existing one — the safe way to add one">
                <Plus size={12} /> New from existing
              </button>
            )}
          </div>

          {editing === "__new__" && (
            <Editor {...{ title: "New report", draft, setDraft, parseErr: parsed.err && parsed.err !== "empty" ? parsed.err : "",
              preview, busy, staleGate, companyOk, companyId, from, to,
              canSave: Boolean(parsed.spec) && companyOk && vouchedFor === draft,
              onPreview: runPreview, onSave: save, onCancel: closeEditor }} />
          )}

          {reports.map((r) => {
            const isOpen = open === r.name;
            const src = SOURCE_STYLE[r.source];
            const fields = catalogue[r.tool] ?? [];
            return (
              <div key={r.name} className="rounded-lg" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
                <button onClick={() => setOpen(isOpen ? null : r.name)} className="w-full text-left p-2.5 flex items-start gap-2">
                  {isOpen ? <ChevronDown size={13} style={{ color: "var(--text-4)", marginTop: 2 }} /> : <ChevronRight size={13} style={{ color: "var(--text-4)", marginTop: 2 }} />}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <code className="text-[12.5px] font-semibold" style={{ color: "var(--text-1)" }}>{r.name}</code>
                      <span className="text-[11.5px]" style={{ color: "var(--text-3)" }}>{r.label}</span>
                      <span className="text-[10.5px] px-1.5 rounded-full font-mono" style={{ background: "var(--bg-secondary)", color: "var(--text-4)" }}>{r.tool}</span>
                      <span className="text-[10.5px] px-1.5 rounded-full" title={src.title} style={{ background: src.bg, color: src.fg }}>{r.source}</span>
                      {!r.lastValidated && (
                        <span className="text-[10.5px] px-1.5 rounded-full" title="Nobody has built this against real books in this environment"
                          style={{ background: "color-mix(in srgb, var(--amber, #d97706) 14%, transparent)", color: "var(--amber, #d97706)" }}>never built here</span>
                      )}
                    </div>
                    <p className="text-[11.5px] mt-0.5" style={{ color: "var(--text-4)" }}>
                      model may choose <strong style={{ color: "var(--text-3)" }}>{r.offerable.length}</strong> of{" "}
                      {r.offerable.length + r.notOffered.length} columns · {r.default.length} shown by default
                      {r.hasOpening && " · opening row"}{r.hasTotals && " · totals"}{r.hasClosing && " · closing row"}
                    </p>
                  </div>
                </button>

                {isOpen && (
                  <div className="px-2.5 pb-2.5 space-y-2.5">
                    <p className="text-[11.5px]" style={{ color: "var(--text-3)" }}>{r.description}</p>

                    {/* The catalogue, in full. Offerable / default / withheld all visible, because
                        the useful question is "what COULD this report show that it doesn't?" */}
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wide mb-1" style={{ color: "var(--text-4)" }}>
                        Columns the model may pick from
                      </p>
                      <div className="rounded-md" style={{ border: "1px solid var(--border)", background: "var(--bg-primary)" }}>
                        {fields.filter((f) => !f.internal).map((f) => {
                          const offered = r.offerable.includes(f.field);
                          const isDefault = r.default.includes(f.field);
                          return (
                            <div key={f.field} className="px-2 py-1 flex items-start gap-2 text-[11.5px]" style={{ borderTop: "1px solid var(--border)", opacity: offered ? 1 : 0.5 }}>
                              <code style={{ color: offered ? "var(--text-1)" : "var(--text-4)", minWidth: 110 }}>{f.field}</code>
                              <span style={{ color: "var(--text-4)", minWidth: 90 }}>{f.label}</span>
                              <span className="font-mono text-[10.5px]" style={{ color: "var(--text-4)", minWidth: 42 }}>{f.format}</span>
                              {isDefault ? (
                                <span className="text-[10px] px-1.5 rounded-full" style={{ background: "color-mix(in srgb, var(--green) 14%, transparent)", color: "var(--green)" }}>default</span>
                              ) : offered ? (
                                <span className="text-[10px] px-1.5 rounded-full" style={{ background: "var(--bg-secondary)", color: "var(--text-4)" }}>offerable</span>
                              ) : (
                                <span className="text-[10px] px-1.5 rounded-full" title="Declared in the catalogue but withheld from this report" style={{ background: "var(--bg-secondary)", color: "var(--text-4)" }}>withheld</span>
                              )}
                              <span className="flex-1 text-[11px]" style={{ color: "var(--text-4)" }}>{f.describe}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Fixed by the spec — deliberately shown as read-only facts, not controls. */}
                    <div className="rounded-md p-2 text-[11.5px] space-y-0.5" style={{ border: "1px solid var(--border)", background: "var(--bg-primary)" }}>
                      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide" style={{ color: "var(--text-4)" }}>
                        <Lock size={11} /> fixed by the spec — the model cannot vary these
                      </p>
                      <p style={{ color: "var(--text-3)" }}>summary band: {r.summary.map((s) => `${s.label} (${s.from})`).join(" · ") || "none"}</p>
                      <p style={{ color: "var(--text-3)" }}>section: {r.sectionName} · params the model may set: {r.params.join(", ")}</p>
                      {r.note && <p style={{ color: "var(--text-4)" }}>footnote: {r.note}</p>}
                    </div>

                    {editing !== r.name && (
                      <div className="flex items-center gap-2 flex-wrap">
                        <button onClick={() => startEdit(r)} className="text-[11.5px] px-2 py-1 rounded-md flex items-center gap-1"
                          style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}>
                          <Pencil size={12} /> Edit
                        </button>
                        <button onClick={() => startClone(r)} className="text-[11.5px] px-2 py-1 rounded-md flex items-center gap-1"
                          style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}>
                          <Copy size={12} /> Clone
                        </button>
                        {r.revertable && r.source !== "code" && (
                          <button onClick={() => void setActive(r.name, false)} disabled={busy !== ""} className="text-[11.5px] px-2 py-1 rounded-md flex items-center gap-1"
                            style={{ border: "1px solid var(--border)", color: "var(--text-3)" }}>
                            <RotateCcw size={12} /> {r.source === "registry" ? "Deactivate" : "Revert to shipped"}
                          </button>
                        )}
                      </div>
                    )}

                    {editing === r.name && (
                      <>
                        {/* Try the model's job: pick columns, then build. */}
                        <ColumnPicker fields={fields.filter((f) => !f.internal && r.offerable.includes(f.field))}
                          chosen={tryColumns ?? r.default} onChange={setTryColumns} />
                        <Editor {...{ title: `Editing ${r.name}`, draft, setDraft,
                          parseErr: parsed.err && parsed.err !== "empty" ? parsed.err : "",
                          preview, busy, staleGate, companyOk, companyId, from, to,
                          canSave: Boolean(parsed.spec) && companyOk && vouchedFor === draft,
                          onPreview: runPreview, onSave: save, onCancel: closeEditor }} />
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {inactive.length > 0 && (
            <div>
              <p className="text-[11.5px] font-semibold uppercase tracking-wide mb-1" style={{ color: "var(--text-4)" }}>Deactivated · not live</p>
              <div className="space-y-1">
                {inactive.map((r) => (
                  <div key={r.name} className="rounded-lg p-2.5 flex items-start gap-2 flex-wrap" style={{ border: "1px dashed var(--border)", background: "var(--bg-surface)" }}>
                    <div className="flex-1 min-w-0">
                      <code className="text-[12.5px] font-semibold" style={{ color: "var(--text-2)" }}>{r.name}</code>
                      <span className="text-[11.5px] ml-2" style={{ color: "var(--text-4)" }}>{r.label} · {r.tool}</span>
                      <p className="text-[11px] mt-0.5" style={{ color: "var(--text-4)" }}>
                        {r.shadowsCode ? "the shipped spec is live instead" : "no shipped fallback — the agent cannot build this report at all"}
                        {" · by "}{r.updatedBy ?? "unknown"}{" on "}{String(r.updatedAt).slice(0, 10)}
                      </p>
                    </div>
                    <button onClick={() => void setActive(r.name, true)} disabled={busy !== ""} className="text-[11.5px] px-2 py-1 rounded-md flex items-center gap-1"
                      style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}>
                      <RotateCcw size={12} /> Reactivate
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Tick the columns the model might pick, then build — so the admin can see what a request-shaped
 *  report looks like without waiting for a model to ask for one. */
function ColumnPicker(props: { fields: CatalogueField[]; chosen: string[]; onChange: (c: string[]) => void }) {
  const toggle = (f: string) =>
    props.onChange(props.chosen.includes(f) ? props.chosen.filter((x) => x !== f) : [...props.chosen, f]);
  return (
    <div className="rounded-md p-2" style={{ border: "1px solid var(--border)", background: "var(--bg-primary)" }}>
      <p className="text-[11px] font-semibold uppercase tracking-wide mb-1.5" style={{ color: "var(--text-4)" }}>
        Preview as the model would — pick columns
      </p>
      <div className="flex flex-wrap gap-1">
        {props.fields.map((f) => {
          const on = props.chosen.includes(f.field);
          return (
            <button key={f.field} onClick={() => toggle(f.field)} title={f.describe}
              className="text-[11px] px-1.5 py-0.5 rounded-md font-mono"
              style={{
                border: `1px solid ${on ? "var(--green)" : "var(--border)"}`,
                background: on ? "color-mix(in srgb, var(--green) 12%, transparent)" : "transparent",
                color: on ? "var(--green)" : "var(--text-3)",
              }}>
              {f.field}
            </button>
          );
        })}
      </div>
      <p className="text-[11px] mt-1.5" style={{ color: "var(--text-4)" }}>
        Order follows the order you tick. The summary band must stay identical whatever you choose —
        if it moves, that is a bug in the spec, not a feature.
      </p>
    </div>
  );
}

function Editor(props: {
  title: string;
  draft: string; setDraft: (s: string) => void;
  parseErr: string;
  preview: PreviewResult | null;
  busy: "" | "preview" | "save" | "revert";
  staleGate: boolean; canSave: boolean; companyOk: boolean;
  companyId: string; from: string; to: string;
  onPreview: () => void; onSave: () => void; onCancel: () => void;
}) {
  const { draft, preview, busy } = props;
  return (
    <div className="rounded-lg p-2.5 space-y-2" style={{ border: "1px solid var(--accent, var(--border))", background: "var(--bg-primary)" }}>
      <div className="flex items-center justify-between">
        <p className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>{props.title}</p>
        <button onClick={props.onCancel} className="p-1 rounded" style={{ color: "var(--text-4)" }}><X size={13} /></button>
      </div>

      <textarea value={draft} onChange={(e) => props.setDraft(e.target.value)} spellCheck={false}
        rows={Math.min(30, Math.max(12, draft.split("\n").length + 1))}
        className="w-full rounded-md p-2 text-[11.5px] font-mono"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", color: "var(--text-1)", resize: "vertical" }} />

      {props.parseErr && <p className="text-[11.5px]" style={{ color: "var(--red)" }}>{props.parseErr}</p>}

      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[11.5px]" style={{ color: "var(--text-4)" }}>
          Builds against{" "}
          <strong style={{ color: props.companyOk ? "var(--text-2)" : "var(--amber, #d97706)" }}>
            {props.companyOk ? `company ${props.companyId}` : "no company chosen"}
          </strong>
          {props.from || props.to ? `, ${props.from || "…"} → ${props.to || "…"}` : ", trailing 12 months"}
          {" — change it above."}
        </span>
        <button onClick={props.onPreview} disabled={busy !== "" || Boolean(props.parseErr) || !props.companyOk}
          className="text-[11.5px] px-2 py-1 rounded-md flex items-center gap-1"
          style={{ border: "1px solid var(--border)", color: "var(--text-2)", opacity: busy || props.parseErr || !props.companyOk ? 0.6 : 1 }}>
          {busy === "preview" ? <Loader2 size={12} className="animate-spin" /> : <FlaskConical size={12} />} Build &amp; preview
        </button>
        <button onClick={props.onSave} disabled={!props.canSave || busy !== ""}
          className="text-[11.5px] px-2 py-1 rounded-md flex items-center gap-1"
          style={{
            border: "1px solid var(--border)",
            background: props.canSave ? "var(--green)" : "transparent",
            color: props.canSave ? "#fff" : "var(--text-4)", opacity: busy ? 0.6 : 1,
          }}
          title={props.canSave ? "Store this spec" : "Build this exact JSON successfully first"}>
          {busy === "save" ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} Save
        </button>
        {props.staleGate && (
          <span className="text-[11px]" style={{ color: "var(--amber, #d97706)" }}>JSON changed since the build — re-check before saving.</span>
        )}
      </div>

      {preview && !preview.ok && (
        <div className="rounded-md p-2 space-y-1" style={{ border: "1px solid var(--red)", background: "color-mix(in srgb, var(--red) 6%, transparent)" }}>
          <p className="text-[11.5px] font-semibold" style={{ color: "var(--red)" }}>Rejected — not saveable:</p>
          {(preview.errors ?? []).map((e, i) => (
            <p key={i} className="text-[11.5px] font-mono" style={{ color: "var(--text-2)" }}>• {e}</p>
          ))}
        </div>
      )}

      {preview?.ok && preview.doc && <DocView doc={preview.doc} meta={preview} />}
    </div>
  );
}

/** The built document, rendered the way the chat side panel and the PDF will show it — so what the
 *  admin approves is what a customer receives, not a JSON approximation of it. */
function DocView({ doc, meta }: { doc: ReportDoc; meta: PreviewResult }) {
  const sec = doc.sections[0];
  return (
    <div className="rounded-md p-2 space-y-2" style={{ border: "1px solid var(--green)", background: "color-mix(in srgb, var(--green) 5%, transparent)" }}>
      <div className="flex items-baseline gap-2 flex-wrap">
        <span className="text-[12.5px] font-semibold" style={{ color: "var(--text-1)" }}>{doc.title}</span>
        <span className="text-[11px]" style={{ color: "var(--text-4)" }}>
          {doc.company} · {doc.periodLabel} · {meta.rowsFromTool} rows from the tool · {meta.figureCount} figures harvested
        </span>
      </div>

      <div className="flex gap-4 flex-wrap rounded-md px-2 py-1.5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
        {doc.summary.map((k) => (
          <div key={k.label}>
            <p className="text-[10.5px]" style={{ color: "var(--text-4)" }}>{k.label}</p>
            <p className="text-[12.5px] font-mono" style={{ color: "var(--text-1)" }}>{k.value}</p>
          </div>
        ))}
      </div>

      <div>
        <p className="text-[11.5px] font-semibold flex items-center gap-1.5" style={{ color: "var(--text-3)" }}>
          <Table2 size={12} /> {sec.name}
        </p>
        <div className="overflow-x-auto mt-1" style={{ maxHeight: 340 }}>
          <table className="w-full text-[11.5px]" style={{ borderCollapse: "collapse" }}>
            <thead>
              <tr>{sec.columns.map((c, i) => (
                <th key={c} className="px-1.5 py-1 sticky top-0" style={{ background: "var(--bg-secondary)", color: "var(--text-3)", textAlign: i === 0 ? "left" : "right", whiteSpace: "nowrap" }}>{c}</th>
              ))}</tr>
            </thead>
            <tbody>
              {sec.rows.map((row, ri) => {
                const pseudo = typeof row[0] === "string" && /^(Opening Balance|Totals|Closing Balance)$/.test(row[0]);
                return (
                  <tr key={ri} style={{ borderTop: "1px solid var(--border)", background: pseudo ? "var(--bg-secondary)" : undefined }}>
                    {row.map((cell, ci) => (
                      <td key={ci} className="px-1.5 py-0.5 font-mono"
                        style={{ color: pseudo ? "var(--text-1)" : "var(--text-2)", textAlign: ci === 0 ? "left" : "right", whiteSpace: "nowrap", fontWeight: pseudo ? 600 : 400 }}>
                        {cell}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {sec.note && <p className="text-[11px] mt-1" style={{ color: "var(--text-4)" }}>{sec.note}</p>}
      </div>
    </div>
  );
}
