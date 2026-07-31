"use client";

/* ═══════════════════════════════════════════════════════════════
   Admin → Agent → Recipes — the deterministic metric catalogue, editable.

   A recipe is the only registry kind that is EXECUTABLE rather than descriptive: it decides what
   a figure MEANS. Get one wrong and the agent does not error — it reports a plausible wrong
   number, confidently, with a citation. golden-co77.test.ts pins the recipes defined in CODE, and
   the moment a recipe can be edited in the database that test protects nothing (no CI runs on a
   DB row). So this editor is built around the two things that replace it:

     1. VALIDATE — structural checks (recipes/validate.ts), run here, again on save, and again on
        every boot. A row that fails is rejected, never silently skipped.
     2. PREVIEW  — compute the candidate against REAL data and show it next to the current value.
        This is the half that catches a change which is structurally perfect and financially
        wrong. "0.61 → 1.64" is a question an admin can answer; a JSON diff is not.

   Hence Save is gated on a successful preview OF THE EXACT TEXT IN THE BOX. Edit the JSON after
   previewing and the gate closes again — otherwise the preview would vouch for a version that is
   no longer what gets stored, which is worse than no preview at all.

   Provenance is badged, never inferred: `code` = as shipped, `edited` = a registry row that
   diverges from code (the golden snapshot no longer covers it), `registry` = exists only here.
   ═══════════════════════════════════════════════════════════════ */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle, Check, ChevronDown, ChevronRight, Copy, FlaskConical,
  History, Loader2, Pencil, Plus, RotateCcw, Save, ShieldCheck, X,
} from "lucide-react";
import { getValidIdToken } from "@/lib/auth-context";

interface Term { tool: string; window: string; fixedArgs: Record<string, unknown>; extract: Record<string, unknown> }
interface Recipe {
  source: "code" | "edited" | "registry";
  name: string; label: string; family: string; description: string;
  unit: string; additive: boolean; minWindowDays: number | null; guarded: number | boolean;
  terms: Record<string, Term>; refs: Record<string, string> | null;
  reduce: unknown; notComputable: unknown;
  /** The exact object the engine evaluates — what the editor round-trips. */
  json: Record<string, unknown>;
  /** The shipped version, for "revert to code". */
  codeJson: Record<string, unknown> | null;
  revertable: boolean;
  /** Evidence that a person checked this recipe against real books here. null = never. */
  lastValidated: { actor: string | null; at: string; after: Record<string, unknown> } | null;
}

interface AuditRow {
  action: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  actor: string | null;
  created_at: string;
}

/** A deactivated registry recipe. Not live — listed so it can be brought back. */
interface InactiveRecipe {
  name: string; label: string; family: string; unit: string;
  shadowsCode: boolean;
  updatedBy: string | null; updatedAt: string; notes: string | null;
  json: Record<string, unknown>;
}

interface ValidateResult {
  name: string; label: string; family: string; unit: string; source: string;
  value?: number; notComputable?: string; error?: string; terms: Record<string, number>;
  termUnits?: Record<string, string>;
}
interface ValidateReport {
  companyId: number; period: { from: string; to: string };
  results: ValidateResult[];
  invariants: { checked: number; skipped: string[]; violations: Array<{ invariant: string; why: string; detail: string }> };
  violationsByRecipe: Record<string, string[]>;
  recorded: number;
  counts: { total: number; computed: number; notComputable: number; errored: number };
}

interface Evaluated {
  value?: number; notComputable?: string; unit: string;
  terms: Record<string, number>;
  termUnits?: Record<string, string>;
}
interface Preview {
  ok: boolean; errors: string[];
  companyId?: number; period?: { from: string; to: string };
  candidate?: Evaluated; current?: Evaluated | null;
}

/** Render the expression tree the way a person reads a formula, not as JSON. */
function formula(e: unknown): string {
  if (e == null || typeof e !== "object") return String(e);
  const o = e as Record<string, unknown>;
  if ("term" in o) return String(o.term);
  if ("const" in o) return String(o.const);
  if ("period" in o) return `${o.period} in period`;
  if ("op" in o) {
    const parts = ((o.args as unknown[]) ?? []).map(formula);
    const sym: Record<string, string> = { add: " + ", subtract: " − ", multiply: " × ", divide: " ÷ " };
    if (o.op === "negate") return `−(${parts[0]})`;
    return parts.length > 1 ? `(${parts.join(sym[String(o.op)] ?? `, ${o.op} `)})` : parts[0] ?? "";
  }
  return JSON.stringify(o);
}

/** "bs_side_group('Current Assets')" — the extract, readably. */
function extractLabel(x: Record<string, unknown>): string {
  const kind = String(x.kind ?? "?");
  const arg = x.group ?? x.nature ?? (Array.isArray(x.groups) ? (x.groups as string[]).join(", ") : undefined);
  return arg ? `${kind}(${arg})` : kind;
}

/** Unit-aware formatting — a ratio shown with ₹ reads as nonsense and hides real changes. */
function fmt(v: number | undefined, unit: string): string {
  if (v === undefined || !Number.isFinite(v)) return "—";
  if (unit === "currency") return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (unit === "percent") return `${v.toFixed(2)}%`;
  if (unit === "days") return `${Math.round(v)} days`;
  if (unit === "count") return String(Math.round(v));
  return v.toFixed(2);
}

function showValue(e: Evaluated | null | undefined): string {
  if (!e) return "—";
  return e.notComputable ? "not computable" : fmt(e.value, e.unit);
}

/** A minimal recipe that VALIDATES, so a new one starts from something real rather than {}. */
const BLANK: Record<string, unknown> = {
  name: "my_new_metric",
  label: "My New Metric",
  family: "custom",
  description: "What this measures and when the model should choose it (at least 15 characters).",
  output: { unit: "currency", additive: true },
  terms: {
    total: { tool: "trial_balance", window: "period", fixedArgs: {}, extract: { kind: "sum_closing" } },
  },
  reduce: { term: "total" },
};

async function authHeaders(): Promise<Record<string, string>> {
  const t = await getValidIdToken().catch(() => null);
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (t) h["x-riko-token"] = t;
  return h;
}

const SOURCE_STYLE: Record<Recipe["source"], { bg: string; fg: string; title: string }> = {
  code: { bg: "var(--bg-secondary)", fg: "var(--text-4)", title: "As shipped — covered by the golden snapshot test" },
  edited: { bg: "color-mix(in srgb, var(--amber, #d97706) 16%, transparent)", fg: "var(--amber, #d97706)", title: "Edited here, diverges from code — the golden snapshot no longer covers this recipe" },
  registry: { bg: "color-mix(in srgb, var(--blue, #2563eb) 14%, transparent)", fg: "var(--blue, #2563eb)", title: "Added here — exists only in the registry, no code version" },
};

export function AgentRecipes() {
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [inactive, setInactive] = useState<InactiveRecipe[]>([]);
  /** Which deactivated recipe is expanded (read-only breakdown) or open in the editor. */
  const [openInactive, setOpenInactive] = useState<string | null>(null);
  const [inspecting, setInspecting] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  // ── editor state ──
  const [editing, setEditing] = useState<string | null>(null);  // recipe name, or "__new__"
  const [draft, setDraft] = useState("");
  // No default company, deliberately. Ids are per-environment (Bandra Soap is 77 on dev, 3 on
  // prod), so a prefilled id would mean "whatever company holds that id here" — and the admin
  // would validate against the wrong books without noticing.
  const [companyId, setCompanyId] = useState("");
  // Optional period. Blank = the service default (trailing 12 months). Exposed because the
  // default window can make a period-sensitive recipe look broken: cash_runway previews as
  // "no burn rate" on a window where cash happens not to move.
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  /** The draft text the current preview vouches for. Save is gated on this matching `draft`. */
  const [vouchedFor, setVouchedFor] = useState<string | null>(null);
  const [busy, setBusy] = useState<"" | "preview" | "save" | "revert" | "validate">("");
  const [report, setReport] = useState<ValidateReport | null>(null);
  const [history, setHistory] = useState<{ name: string; rows: AuditRow[] } | null>(null);

  const load = useCallback(async () => {
    const headers = await authHeaders();
    setLoading(true); setError("");
    try {
      const r = await fetch("/api/admin/agent/recipes", { cache: "no-store", headers });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error ?? `HTTP ${r.status}`);
      setRecipes(d.recipes ?? []);
      setInactive(d.inactive ?? []);
    } catch (e) {
      setError((e as Error).message);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void (async () => { await load(); })(); }, [load]);

  const closeEditor = () => {
    setEditing(null); setDraft(""); setPreview(null); setVouchedFor(null); setError(""); setInspecting(null);
  };

  const startEdit = (r: Recipe) => {
    setEditing(r.name);
    setDraft(JSON.stringify(r.json, null, 2));
    setPreview(null); setVouchedFor(null); setError(""); setNotice("");
    setOpen(r.name);
  };

  const startClone = (r: Recipe) => {
    const copy = { ...r.json, name: `${r.name}_v2`, label: `${r.label} (copy)` };
    setEditing("__new__");
    setDraft(JSON.stringify(copy, null, 2));
    setPreview(null); setVouchedFor(null); setError(""); setNotice("");
  };

  /**
   * Inspect a DEACTIVATED recipe in the editor.
   *
   * Same editor as an active one, deliberately: it is the only place that renders the formula,
   * validates, and previews against real books. And because Save goes through `upsert`, which sets
   * is_active = true, verifying a deactivated recipe and saving it IS the safe way to bring it
   * back — you cannot reactivate it through this path without a successful preview first.
   */
  const startInspect = (r: InactiveRecipe) => {
    setEditing(r.name);
    setDraft(JSON.stringify(r.json, null, 2));
    setPreview(null); setVouchedFor(null); setError(""); setNotice("");
    setOpen(null);
    setInspecting(r.name);
  };

  const startNew = () => {
    setEditing("__new__");
    setDraft(JSON.stringify(BLANK, null, 2));
    setPreview(null); setVouchedFor(null); setError(""); setNotice("");
  };

  /** Parse + the one rule the server cannot infer: an edit must not silently rename. */
  const parsed = useMemo((): { recipe?: Record<string, unknown>; err?: string } => {
    if (!draft.trim()) return { err: "empty" };
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(draft) as Record<string, unknown>;
    } catch (e) {
      return { err: `not valid JSON — ${(e as Error).message}` };
    }
    if (editing && editing !== "__new__" && obj.name !== editing) {
      return { err: `you changed \`name\` to "${String(obj.name)}". Renaming here would leave "${editing}" in place and create a second recipe — use Clone instead, then deactivate the old one.` };
    }
    return { recipe: obj };
  }, [draft, editing]);

  const post = async (body: Record<string, unknown>) => {
    const r = await fetch("/api/admin/agent/recipes", {
      method: "POST", headers: await authHeaders(), body: JSON.stringify(body),
    });
    return { status: r.status, data: (await r.json()) as Preview & { name?: string; live?: number; overridden?: boolean; error?: string } };
  };

  const companyOk = Number.isFinite(Number(companyId)) && Number(companyId) > 0;

  /** What both preview and save evaluate against. Blank dates are omitted, not sent empty. */
  const evalArgs = () => ({
    companyId: Number(companyId),
    ...(from.trim() ? { from: from.trim() } : {}),
    ...(to.trim() ? { to: to.trim() } : {}),
  });

  const runPreview = async () => {
    if (!parsed.recipe) { setError(parsed.err ?? "invalid"); return; }
    if (!companyOk) { setError("Enter the company id you are validating against — there is no default."); return; }
    setBusy("preview"); setError(""); setNotice(""); setPreview(null); setVouchedFor(null);
    try {
      const { data } = await post({ preview: true, recipe: parsed.recipe, ...evalArgs() });
      if (data.error) throw new Error(data.error);
      setPreview(data);
      // Only a SUCCESSFUL evaluation vouches for the text. Errors leave the gate shut.
      if (data.ok) setVouchedFor(draft);
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(""); }
  };

  const save = async () => {
    if (!parsed.recipe) { setError(parsed.err ?? "invalid"); return; }
    if (!companyOk) { setError("Enter the company id you are validating against — there is no default."); return; }
    setBusy("save"); setError(""); setNotice("");
    try {
      const { data } = await post({ recipe: parsed.recipe, ...evalArgs() });
      if (data.error) throw new Error(data.error);
      if (!data.ok) { setError((data.errors ?? ["save refused"]).join(" · ")); return; }
      // Saving a DEACTIVATED recipe reactivates it (upsert sets is_active = true), which is a
      // bigger change than an ordinary edit — say so rather than leaving it to be inferred.
      setNotice(
        inspecting === data.name
          ? `Saved ${data.name} and brought it back live (${data.live} recipes). It passed a preview against company ${companyId}, so it is verified, not just enabled.`
          : `Saved ${data.name}. ${data.live} recipes live${data.overridden ? " — this one now overrides code" : ""}. Applies to new runs.`,
      );
      closeEditor();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(""); }
  };

  /**
   * Change history for one recipe.
   *
   * Every other registry kind already had this; recipes — the one kind where a change silently
   * alters a customer-facing FIGURE rather than some steering prose — did not. The service filters
   * `validate` rows out of this view, so a validation pass over 28 recipes cannot flush the edits.
   */
  const loadHistory = async (name: string) => {
    if (history?.name === name) { setHistory(null); return; }   // toggle closed
    setError("");
    try {
      const r = await fetch(`/api/admin/agent/registry?audit=1&kind=recipe&key=${encodeURIComponent(name)}`,
        { cache: "no-store", headers: await authHeaders() });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error ?? `HTTP ${r.status}`);
      setHistory({ name, rows: (d.audit ?? []) as AuditRow[] });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  /**
   * Compute EVERY live recipe against one real company and record that it was done.
   *
   * This is the correctness check the CI snapshot cannot be: the snapshot pins behaviour against
   * synthetic books, which catches drift but can never tell a right number from a wrong one. Only
   * a person comparing figures to Tally can, so the values are laid out for exactly that, the
   * company-independent invariants run alongside, and the pass is recorded per recipe.
   */
  const runValidate = async () => {
    if (!companyOk) { setError("Enter the company id whose books you are validating against."); return; }
    setBusy("validate"); setError(""); setNotice(""); setReport(null);
    try {
      const r = await fetch("/api/admin/agent/recipes", {
        method: "POST", headers: await authHeaders(),
        body: JSON.stringify({ validate: true, ...evalArgs() }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error ?? (d?.errors ?? []).join(" · ") ?? `HTTP ${r.status}`);
      setReport(d as ValidateReport);
      await load();   // refresh the per-recipe "last validated" badges
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(""); }
  };

  /** Deactivate the registry row: an `edited` recipe falls back to code, a `registry`-only one
   *  disappears from the model's metric list entirely. */
  const revert = async (r: Recipe) => {
    const msg = r.source === "registry"
      ? `Deactivate "${r.name}"? It exists only here, so the agent loses this metric entirely until you reactivate it. It will move to the "Deactivated" list at the bottom of this tab.`
      : `Revert "${r.name}" to the shipped code version? Your edit is deactivated (kept in the audit log) and can be reactivated from the "Deactivated" list at the bottom of this tab.`;
    if (!window.confirm(msg)) return;
    setBusy("revert"); setError(""); setNotice("");
    try {
      const res = await fetch("/api/admin/agent/registry", {
        method: "POST", headers: await authHeaders(),
        body: JSON.stringify({ kind: "recipe", key: r.name, active: false }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d?.error ?? `HTTP ${res.status}`);
      setNotice(r.source === "registry" ? `${r.name} deactivated.` : `${r.name} reverted to the code version.`);
      closeEditor();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(""); }
  };

  /** Bring a deactivated recipe back. The counterpart to Deactivate, which used to be a one-way
   *  door: the live list is built from active rows + code, so a deactivated registry-only recipe
   *  disappeared from this tab entirely and could only be revived with a hand-written SQL update. */
  const reactivate = async (name: string) => {
    setBusy("revert"); setError(""); setNotice("");
    try {
      const res = await fetch("/api/admin/agent/registry", {
        method: "POST", headers: await authHeaders(),
        body: JSON.stringify({ kind: "recipe", key: name, active: true }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d?.error ?? `HTTP ${res.status}`);
      setNotice(`${name} is live again. Validate it against a real company before trusting it.`);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(""); }
  };

  const families = [...new Set(recipes.map((r) => r.family))];
  const editedCount = recipes.filter((r) => r.source === "edited").length;
  const staleGate = vouchedFor !== null && vouchedFor !== draft;

  return (
    <div className="space-y-3">
      {/* Why the flow is validate → preview → save, stated where the admin is about to act. */}
      <div className="rounded-lg px-3 py-2 text-[12px] flex items-start gap-2" style={{ border: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
        <FlaskConical size={13} style={{ color: "var(--text-4)", marginTop: 1 }} />
        <span style={{ color: "var(--text-3)" }}>
          <strong style={{ color: "var(--text-2)" }}>Editable, with a gate.</strong> A wrong recipe
          does not error — it returns a confident wrong number. So every change must be{" "}
          <em>previewed against real data</em> before it can be saved, and editing the JSON after a
          preview re-locks Save. Changes apply to new runs; no redeploy.
        </span>
      </div>

      {editedCount > 0 && (
        <div className="rounded-lg px-3 py-2 text-[12px] flex items-start gap-2" style={{ border: "1px solid var(--amber, #d97706)", background: "color-mix(in srgb, var(--amber, #d97706) 8%, transparent)" }}>
          <AlertTriangle size={13} style={{ color: "var(--amber, #d97706)", marginTop: 1 }} />
          <span style={{ color: "var(--text-2)" }}>
            {editedCount} recipe{editedCount > 1 ? "s" : ""} diverge from the shipped code and are
            no longer covered by the golden snapshot test. Re-check them after any release.
          </span>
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
        <div className="py-10 text-center text-[13px]" style={{ color: "var(--text-4)" }}>Loading recipes…</div>
      ) : (
        <>
          {/* One place to choose the company + period. Everything that touches real books —
              validating all recipes, and previewing a single edit — uses this. */}
          <div className="rounded-lg p-2.5 space-y-2" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11.5px] font-semibold" style={{ color: "var(--text-2)" }}>Check against real books</span>
              <label className="text-[11.5px]" style={{ color: "var(--text-4)" }}>company</label>
              <input value={companyId} onChange={(e) => setCompanyId(e.target.value)} inputMode="numeric" placeholder="id"
                className="w-16 rounded-md px-1.5 py-0.5 text-[11.5px] font-mono"
                style={{
                  background: "var(--bg-primary)", color: "var(--text-1)",
                  border: `1px solid ${companyOk ? "var(--border)" : "var(--amber, #d97706)"}`,
                }} />
              <input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="from"
                className="w-24 rounded-md px-1.5 py-0.5 text-[11.5px] font-mono"
                style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-1)" }} />
              <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="to"
                className="w-24 rounded-md px-1.5 py-0.5 text-[11.5px] font-mono"
                style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-1)" }} />
              <button onClick={() => void runValidate()} disabled={busy !== "" || !companyOk}
                title={companyOk ? `Compute all ${recipes.length} recipes for this company and record the result` : "Enter a company id — there is no default, because ids differ per environment"}
                className="text-[11.5px] px-2 py-1 rounded-md flex items-center gap-1"
                style={{ border: "1px solid var(--border)", color: "var(--text-2)", opacity: busy || !companyOk ? 0.6 : 1 }}>
                {busy === "validate" ? <Loader2 size={12} className="animate-spin" /> : <ShieldCheck size={12} />}
                Validate all {recipes.length}
              </button>
            </div>
            <p className="text-[11px]" style={{ color: "var(--text-4)" }}>
              No default company: ids differ per environment (the same business is 77 on dev, 3 on
              prod), so a default would quietly check the wrong books. Dates are YYYY-MM-DD; blank =
              trailing 12 months.
            </p>
          </div>

          {report && <ValidateReportView report={report} />}

          <div className="flex items-center justify-between gap-2">
            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
              {recipes.length} metrics across {families.length} families
            </p>
            <button onClick={startNew} className="text-[11.5px] px-2 py-1 rounded-md flex items-center gap-1"
              style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}>
              <Plus size={12} /> New recipe
            </button>
          </div>

          {editing === "__new__" && (
            <Editor
              title="New recipe"
              draft={draft} setDraft={setDraft}
              companyId={companyId} setCompanyId={setCompanyId}
              from={from} setFrom={setFrom} to={to} setTo={setTo}
              parseErr={parsed.err && parsed.err !== "empty" ? parsed.err : ""}
              preview={preview} busy={busy} staleGate={staleGate}
              canSave={Boolean(parsed.recipe) && companyOk && vouchedFor === draft}
              companyOk={companyOk}
              onPreview={runPreview} onSave={save} onCancel={closeEditor}
            />
          )}

          {families.map((fam) => (
            <div key={fam}>
              <p className="text-[11.5px] font-semibold uppercase tracking-wide mb-1" style={{ color: "var(--text-4)" }}>{fam}</p>
              <div className="space-y-1">
                {recipes.filter((r) => r.family === fam).map((r) => {
                  const isOpen = open === r.name;
                  const isEditing = editing === r.name;
                  const src = SOURCE_STYLE[r.source];
                  return (
                    <div key={r.name} className="rounded-lg" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
                      <button onClick={() => setOpen(isOpen ? null : r.name)} className="w-full text-left p-2.5 flex items-start gap-2">
                        {isOpen ? <ChevronDown size={13} style={{ color: "var(--text-4)", marginTop: 2 }} /> : <ChevronRight size={13} style={{ color: "var(--text-4)", marginTop: 2 }} />}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <code className="text-[12.5px] font-semibold" style={{ color: "var(--text-1)" }}>{r.name}</code>
                            <span className="text-[11.5px]" style={{ color: "var(--text-3)" }}>{r.label}</span>
                            <span className="text-[10.5px] px-1.5 rounded-full" style={{ background: "var(--bg-secondary)", color: "var(--text-4)" }}>{r.unit}</span>
                            <span className="text-[10.5px] px-1.5 rounded-full" title={src.title} style={{ background: src.bg, color: src.fg }}>{r.source}</span>
                            {Boolean(r.guarded) && <span className="text-[10.5px] px-1.5 rounded-full" style={{ background: "color-mix(in srgb, var(--green) 14%, transparent)", color: "var(--green)" }} title="Declares when the metric is undefined instead of returning a misleading 0">guarded</span>}
                            {r.minWindowDays && <span className="text-[10.5px] px-1.5 rounded-full" style={{ background: "var(--bg-secondary)", color: "var(--text-4)" }}>rate · min {r.minWindowDays}d</span>}
                            <ValidationBadge v={r.lastValidated} />
                          </div>
                          <p className="text-[11.5px] mt-0.5 font-mono" style={{ color: "var(--text-2)" }}>= {formula(r.reduce)}</p>
                        </div>
                      </button>

                      {isOpen && (
                        <div className="px-2.5 pb-2.5 space-y-2">
                          <p className="text-[11.5px]" style={{ color: "var(--text-3)" }}>{r.description}</p>
                          <div className="rounded-md p-2 text-[11.5px] font-mono" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}>
                            {Object.entries(r.terms).map(([k, t]) => (
                              <div key={k} style={{ color: "var(--text-3)" }}>
                                <span style={{ color: "var(--text-1)" }}>{k}</span>
                                {" = "}{t.tool}({Object.entries(t.fixedArgs).map(([a, v]) => `${a}: ${JSON.stringify(v)}`).join(", ")})
                                {" → "}{extractLabel(t.extract)}
                                <span style={{ color: "var(--text-4)" }}>{"  ["}{t.window}{"]"}</span>
                              </div>
                            ))}
                            {r.refs && Object.entries(r.refs).map(([k, v]) => (
                              <div key={k} style={{ color: "var(--text-3)" }}>
                                <span style={{ color: "var(--text-1)" }}>{k}</span> = recipe <em>{v}</em>
                                <span style={{ color: "var(--text-4)" }}>{"  [same period]"}</span>
                              </div>
                            ))}
                          </div>

                          {!isEditing && (
                            <div className="flex items-center gap-2">
                              <button onClick={() => startEdit(r)} className="text-[11.5px] px-2 py-1 rounded-md flex items-center gap-1"
                                style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}>
                                <Pencil size={12} /> Edit
                              </button>
                              <button onClick={() => startClone(r)} className="text-[11.5px] px-2 py-1 rounded-md flex items-center gap-1"
                                style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}
                                title="Start a NEW recipe from this one — the safe way to add a variant">
                                <Copy size={12} /> Clone
                              </button>
                              <button onClick={() => void loadHistory(r.name)} className="text-[11.5px] px-2 py-1 rounded-md flex items-center gap-1"
                                style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}
                                title="Who changed this recipe, when, and what the arithmetic was before">
                                <History size={12} /> History
                              </button>
                              {r.revertable && r.source !== "code" && (
                                <button onClick={() => void revert(r)} disabled={busy !== ""} className="text-[11.5px] px-2 py-1 rounded-md flex items-center gap-1"
                                  style={{ border: "1px solid var(--border)", color: "var(--text-3)" }}>
                                  <RotateCcw size={12} /> {r.source === "registry" ? "Deactivate" : "Revert to code"}
                                </button>
                              )}
                            </div>
                          )}

                          {history?.name === r.name && <RecipeHistory rows={history.rows} />}

                          {isEditing && (
                            <Editor
                              title={`Editing ${r.name}`}
                              draft={draft} setDraft={setDraft}
                              companyId={companyId} setCompanyId={setCompanyId}
              from={from} setFrom={setFrom} to={to} setTo={setTo}
                              parseErr={parsed.err && parsed.err !== "empty" ? parsed.err : ""}
                              preview={preview} busy={busy} staleGate={staleGate}
                              canSave={Boolean(parsed.recipe) && companyOk && vouchedFor === draft}
              companyOk={companyOk}
                              onPreview={runPreview} onSave={save} onCancel={closeEditor}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          {inactive.length > 0 && (
            <div>
              <p className="text-[11.5px] font-semibold uppercase tracking-wide mb-1" style={{ color: "var(--text-4)" }}>
                Deactivated · not live
              </p>
              <p className="text-[11px] mb-1.5" style={{ color: "var(--text-4)" }}>
                Kept in the registry and excluded from the agent&apos;s metric list. Listed here so
                deactivating is reversible — it used to remove a recipe from this tab entirely.
              </p>
              <div className="space-y-1">
                {inactive.map((r) => {
                  const isOpen = openInactive === r.name;
                  const j = r.json as { description?: string; reduce?: unknown; terms?: Record<string, Term>; refs?: Record<string, string>; notComputable?: unknown[] };
                  return (
                  <div key={r.name} className="rounded-lg"
                    style={{ border: "1px dashed var(--border)", background: "var(--bg-surface)" }}>
                  <div className="p-2.5 flex items-start gap-2 flex-wrap">
                    <button onClick={() => setOpenInactive(isOpen ? null : r.name)} className="mt-0.5" style={{ color: "var(--text-4)" }}
                      title="Show the formula and terms">
                      {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </button>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <code className="text-[12.5px] font-semibold" style={{ color: "var(--text-2)" }}>{r.name}</code>
                        <span className="text-[11.5px]" style={{ color: "var(--text-4)" }}>{r.label}</span>
                        <span className="text-[10.5px] px-1.5 rounded-full" style={{ background: "var(--bg-secondary)", color: "var(--text-4)" }}>{r.unit}</span>
                        {r.shadowsCode ? (
                          <span className="text-[10.5px] px-1.5 rounded-full" title="A code recipe of this name is live instead — reactivating makes this edit override it again"
                            style={{ background: "var(--bg-secondary)", color: "var(--text-4)" }}>code version is live</span>
                        ) : (
                          <span className="text-[10.5px] px-1.5 rounded-full" title="No code recipe of this name — while deactivated, the agent has no such metric at all"
                            style={{ background: "color-mix(in srgb, var(--amber, #d97706) 14%, transparent)", color: "var(--amber, #d97706)" }}>no code fallback</span>
                        )}
                      </div>
                      <p className="text-[11px] mt-0.5" style={{ color: "var(--text-4)" }}>
                        {r.family} · deactivated by {r.updatedBy ?? "unknown"} on {String(r.updatedAt).slice(0, 10)}
                        {r.notes ? ` · ${r.notes}` : ""}
                      </p>
                    </div>
                    <button onClick={() => startInspect(r)}
                      className="text-[11.5px] px-2 py-1 rounded-md flex items-center gap-1"
                      style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}
                      title="Open in the editor to read the formula and compute it against real books before making it live">
                      <FlaskConical size={12} /> Inspect &amp; preview
                    </button>
                    <button onClick={() => void reactivate(r.name)} disabled={busy !== ""}
                      className="text-[11.5px] px-2 py-1 rounded-md flex items-center gap-1"
                      style={{ border: "1px solid var(--border)", color: "var(--text-3)", opacity: busy ? 0.6 : 1 }}
                      title="Put it back in the agent's metric list WITHOUT computing it first — prefer Inspect & preview">
                      <RotateCcw size={12} /> Reactivate as-is
                    </button>
                  </div>

                  {isOpen && (
                    <div className="px-2.5 pb-2.5 space-y-2" style={{ marginLeft: 21 }}>
                      {j.description && <p className="text-[11.5px]" style={{ color: "var(--text-3)" }}>{j.description}</p>}
                      <p className="text-[11.5px] font-mono" style={{ color: "var(--text-2)" }}>= {formula(j.reduce)}</p>
                      <div className="rounded-md p-2 text-[11.5px] font-mono" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}>
                        {Object.entries(j.terms ?? {}).map(([k, t]) => (
                          <div key={k} style={{ color: "var(--text-3)" }}>
                            <span style={{ color: "var(--text-1)" }}>{k}</span>
                            {" = "}{t.tool}({Object.entries(t.fixedArgs ?? {}).map(([a, v]) => `${a}: ${JSON.stringify(v)}`).join(", ")})
                            {" → "}{extractLabel(t.extract ?? {})}
                            <span style={{ color: "var(--text-4)" }}>{"  ["}{t.window}{"]"}</span>
                          </div>
                        ))}
                        {Object.entries(j.refs ?? {}).map(([k, v]) => (
                          <div key={k} style={{ color: "var(--text-3)" }}>
                            <span style={{ color: "var(--text-1)" }}>{k}</span> = recipe <em>{v}</em>
                            <span style={{ color: "var(--text-4)" }}>{"  [same period]"}</span>
                          </div>
                        ))}
                        {!Object.keys(j.terms ?? {}).length && !Object.keys(j.refs ?? {}).length && (
                          <span style={{ color: "var(--text-4)" }}>no terms or refs declared</span>
                        )}
                      </div>
                      <p className="text-[11px]" style={{ color: "var(--text-4)" }}>
                        {Array.isArray(j.notComputable) && j.notComputable.length
                          ? `${j.notComputable.length} guard rule(s) — declares when this metric is undefined rather than returning a misleading 0.`
                          : "No guard rules declared."}
                        {" Nothing has computed this against real books while it has been deactivated — use Inspect & preview before trusting it."}
                      </p>
                      <details>
                        <summary className="text-[11px] cursor-pointer" style={{ color: "var(--text-4)" }}>Raw JSON</summary>
                        <pre className="mt-1 rounded-md p-2 text-[11px] overflow-x-auto" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-2)" }}>
{JSON.stringify(r.json, null, 2)}</pre>
                      </details>
                    </div>
                  )}

                  {inspecting === r.name && editing === r.name && (
                    <div className="px-2.5 pb-2.5">
                      <Editor
                        title={`Inspecting ${r.name} — deactivated. A successful preview + Save brings it back live.`}
                        draft={draft} setDraft={setDraft}
                        companyId={companyId} setCompanyId={setCompanyId}
                        from={from} setFrom={setFrom} to={to} setTo={setTo}
                        parseErr={parsed.err && parsed.err !== "empty" ? parsed.err : ""}
                        preview={preview} busy={busy} staleGate={staleGate}
                        canSave={Boolean(parsed.recipe) && companyOk && vouchedFor === draft}
                        companyOk={companyOk}
                        onPreview={runPreview} onSave={save} onCancel={closeEditor}
                      />
                    </div>
                  )}
                  </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ── the editor ──────────────────────────────────────────────────────────────
   Raw JSON on purpose. A form would have to model the whole ExtractSpec/Expr union, and every
   field it failed to cover would be silently unreachable — worse than an honest text area next to
   a validator that names the offending path (`reduce.divide[1]: references 'cl', which is not a
   declared term`). The guide tab documents the shape. */
function Editor(props: {
  title: string;
  draft: string; setDraft: (s: string) => void;
  companyId: string; setCompanyId: (s: string) => void;
  from: string; setFrom: (s: string) => void;
  to: string; setTo: (s: string) => void;
  parseErr: string;
  preview: Preview | null;
  busy: "" | "preview" | "save" | "revert" | "validate";
  staleGate: boolean;
  canSave: boolean;
  companyOk: boolean;
  onPreview: () => void; onSave: () => void; onCancel: () => void;
}) {
  const { draft, preview, busy } = props;
  const cand = preview?.candidate;
  const cur = preview?.current;
  const changed = cand && cur && showValue(cand) !== showValue(cur);

  return (
    <div className="rounded-lg p-2.5 space-y-2" style={{ border: "1px solid var(--accent, var(--border))", background: "var(--bg-primary)" }}>
      <div className="flex items-center justify-between">
        <p className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>{props.title}</p>
        <button onClick={props.onCancel} className="p-1 rounded" style={{ color: "var(--text-4)" }} title="Cancel">
          <X size={13} />
        </button>
      </div>

      <textarea
        value={draft}
        onChange={(e) => props.setDraft(e.target.value)}
        spellCheck={false}
        rows={Math.min(30, Math.max(12, draft.split("\n").length + 1))}
        className="w-full rounded-md p-2 text-[11.5px] font-mono"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", color: "var(--text-1)", resize: "vertical" }}
      />

      {props.parseErr && (
        <p className="text-[11.5px]" style={{ color: "var(--red)" }}>{props.parseErr}</p>
      )}

      <div className="flex items-center gap-2 flex-wrap">
        {/* Company + period live in the toolbar at the top of the tab — one control, so a preview
            and a full validation can never silently disagree about which books they used. */}
        <span className="text-[11.5px]" style={{ color: "var(--text-4)" }}>
          Previews against{" "}
          <strong style={{ color: props.companyOk ? "var(--text-2)" : "var(--amber, #d97706)" }}>
            {props.companyOk ? `company ${props.companyId}` : "no company chosen"}
          </strong>
          {props.from || props.to ? `, ${props.from || "…"} → ${props.to || "…"}` : ", trailing 12 months"}
          {" — change it above."}
        </span>
        <button onClick={props.onPreview} disabled={busy !== "" || Boolean(props.parseErr) || !props.companyOk}
          title={props.companyOk ? "Compute this recipe against that company's real books" : "Enter the company id you are validating against — there is no default"}
          className="text-[11.5px] px-2 py-1 rounded-md flex items-center gap-1"
          style={{ border: "1px solid var(--border)", color: "var(--text-2)", opacity: busy || props.parseErr || !props.companyOk ? 0.6 : 1 }}>
          {busy === "preview" ? <Loader2 size={12} className="animate-spin" /> : <FlaskConical size={12} />}
          Check &amp; preview
        </button>
        <button onClick={props.onSave} disabled={!props.canSave || busy !== ""}
          className="text-[11.5px] px-2 py-1 rounded-md flex items-center gap-1"
          style={{
            border: "1px solid var(--border)",
            background: props.canSave ? "var(--green)" : "transparent",
            color: props.canSave ? "#fff" : "var(--text-4)",
            opacity: busy ? 0.6 : 1,
          }}
          title={props.canSave ? "Store this recipe — applies to new runs" : "Run a successful preview of this exact JSON first"}>
          {busy === "save" ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
          Save
        </button>
        {props.staleGate && (
          <span className="text-[11px]" style={{ color: "var(--amber, #d97706)" }}>
            JSON changed since the preview — re-check before saving.
          </span>
        )}
      </div>

      {/* ── validator output: the exact paths that failed ── */}
      {preview && !preview.ok && (
        <div className="rounded-md p-2 space-y-1" style={{ border: "1px solid var(--red)", background: "color-mix(in srgb, var(--red) 6%, transparent)" }}>
          <p className="text-[11.5px] font-semibold" style={{ color: "var(--red)" }}>Rejected — not saveable:</p>
          {(preview.errors ?? []).map((e, i) => (
            <p key={i} className="text-[11.5px] font-mono" style={{ color: "var(--text-2)" }}>• {e}</p>
          ))}
        </div>
      )}

      {/* ── the before/after: the whole point of the preview ── */}
      {preview?.ok && cand && (
        <div className="rounded-md p-2 space-y-1.5" style={{ border: "1px solid var(--green)", background: "color-mix(in srgb, var(--green) 6%, transparent)" }}>
          <p className="text-[11px]" style={{ color: "var(--text-4)" }}>
            Company {preview.companyId} · {preview.period?.from} → {preview.period?.to}
          </p>
          <div className="flex items-baseline gap-2 flex-wrap">
            {cur ? (
              <>
                <span className="text-[13px] font-mono" style={{ color: "var(--text-3)", textDecoration: changed ? "line-through" : "none" }}>{showValue(cur)}</span>
                <span style={{ color: "var(--text-4)" }}>→</span>
              </>
            ) : (
              <span className="text-[11.5px]" style={{ color: "var(--text-4)" }}>new metric ·</span>
            )}
            <span className="text-[15px] font-mono font-semibold" style={{ color: changed ? "var(--amber, #d97706)" : "var(--text-1)" }}>{showValue(cand)}</span>
            {cur && !changed && <span className="text-[11px]" style={{ color: "var(--text-4)" }}>(unchanged on this company — try another period or company before trusting that)</span>}
          </div>
          {cand.notComputable && (
            <p className="text-[11.5px]" style={{ color: "var(--text-3)" }}>
              Guard fired: <em>{cand.notComputable}</em>
            </p>
          )}
          <div className="text-[11px] font-mono" style={{ color: "var(--text-3)" }}>
            {Object.entries(cand.terms).map(([k, v]) => (
              <span key={k} className="mr-3">{k} = {fmt(v, cand.termUnits?.[k] ?? "")}</span>
            ))}
          </div>
          <p className="text-[11px]" style={{ color: "var(--text-4)" }}>
            Read the term values, not just the result — a term that came back 0 usually means the
            extract or the group name does not match this company&apos;s chart of accounts.
          </p>
        </div>
      )}
    </div>
  );
}

/** "validated 3 days ago on co 3" / "never validated here" — the honest state, always shown. */
function ValidationBadge({ v }: { v: Recipe["lastValidated"] }) {
  if (!v) {
    return (
      <span className="text-[10.5px] px-1.5 rounded-full"
        title="No one has computed this recipe against real books in this environment. It may still be correct — but nothing here says so."
        style={{ background: "color-mix(in srgb, var(--amber, #d97706) 14%, transparent)", color: "var(--amber, #d97706)" }}>
        never validated
      </span>
    );
  }
  const co = (v.after?.companyId as number | undefined) ?? "?";
  const clean = v.after?.clean !== false;
  const when = String(v.at).slice(0, 10);
  return (
    <span className="text-[10.5px] px-1.5 rounded-full"
      title={`Computed against company ${co} for ${JSON.stringify(v.after?.period ?? {})} by ${v.actor ?? "unknown"} on ${when}. Value seen: ${String(v.after?.value ?? v.after?.notComputable)}`}
      style={{
        background: clean ? "color-mix(in srgb, var(--green) 12%, transparent)" : "color-mix(in srgb, var(--red) 12%, transparent)",
        color: clean ? "var(--green)" : "var(--red)",
      }}>
      {clean ? "✓" : "⚠"} co {co} · {when}
    </span>
  );
}

/* The result of a full validation pass.
   Ordered by what an admin has to act on: invariant violations first (a machine already knows
   these are wrong), then errors, then the values laid out for comparison against Tally. */
function ValidateReportView({ report }: { report: ValidateReport }) {
  const { counts, invariants } = report;
  const bad = invariants.violations.length > 0;
  const errored = report.results.filter((r) => r.error);

  return (
    <div className="rounded-lg p-2.5 space-y-2"
      style={{ border: `1px solid ${bad ? "var(--red)" : "var(--green)"}`, background: bad ? "color-mix(in srgb, var(--red) 5%, transparent)" : "color-mix(in srgb, var(--green) 5%, transparent)" }}>
      <div className="flex items-baseline gap-2 flex-wrap">
        <span className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>
          Company {report.companyId} · {report.period.from} → {report.period.to}
        </span>
        <span className="text-[11.5px]" style={{ color: "var(--text-3)" }}>
          {counts.computed} computed · {counts.notComputable} not computable
          {counts.errored > 0 && <> · <strong style={{ color: "var(--red)" }}>{counts.errored} errored</strong></>}
        </span>
        <span className="text-[11.5px]" style={{ color: bad ? "var(--red)" : "var(--green)" }}>
          {invariants.checked} invariants checked, {invariants.violations.length} violated
        </span>
        <span className="text-[11px]" style={{ color: "var(--text-4)" }}>recorded on {report.recorded} recipes</span>
      </div>

      {bad && (
        <div className="space-y-1.5">
          {invariants.violations.map((v, i) => (
            <div key={i} className="rounded-md p-2" style={{ border: "1px solid var(--red)" }}>
              <p className="text-[11.5px] font-mono font-semibold" style={{ color: "var(--red)" }}>{v.invariant}</p>
              <p className="text-[11.5px] font-mono" style={{ color: "var(--text-2)" }}>{v.detail}</p>
              <p className="text-[11px] mt-0.5" style={{ color: "var(--text-3)" }}>{v.why}</p>
            </div>
          ))}
        </div>
      )}

      {errored.length > 0 && (
        <div className="rounded-md p-2" style={{ border: "1px solid var(--red)" }}>
          <p className="text-[11.5px] font-semibold" style={{ color: "var(--red)" }}>Failed to evaluate on these books:</p>
          {errored.map((r) => (
            <p key={r.name} className="text-[11px] font-mono" style={{ color: "var(--text-2)" }}>{r.name}: {r.error}</p>
          ))}
        </div>
      )}

      {invariants.skipped.length > 0 && (
        <details>
          <summary className="text-[11px] cursor-pointer" style={{ color: "var(--text-4)" }}>
            {invariants.skipped.length} invariant(s) skipped — a metric they need is not computable on these books (not a defect)
          </summary>
          <div className="mt-1">
            {invariants.skipped.map((sk, i) => (
              <p key={i} className="text-[11px] font-mono" style={{ color: "var(--text-4)" }}>{sk}</p>
            ))}
          </div>
        </details>
      )}

      {/* The values themselves. This is the part a human compares against Tally — nothing
          automated can do it, which is why the numbers are laid out rather than summarised. */}
      <details open={!bad}>
        <summary className="text-[11.5px] cursor-pointer" style={{ color: "var(--text-2)" }}>
          All {report.results.length} values — compare these against Tally for this company
        </summary>
        <div className="mt-1.5 overflow-x-auto">
          <table className="w-full text-[11.5px]" style={{ borderCollapse: "collapse" }}>
            <tbody>
              {report.results.map((r) => {
                const viol = report.violationsByRecipe[r.name] ?? [];
                return (
                  <tr key={r.name} style={{ borderTop: "1px solid var(--border)" }}>
                    <td className="py-0.5 pr-2 font-mono" style={{ color: "var(--text-1)", whiteSpace: "nowrap" }}>{r.name}</td>
                    <td className="py-0.5 pr-2" style={{ color: "var(--text-4)" }}>{r.label}</td>
                    <td className="py-0.5 pr-2 font-mono text-right" style={{ color: viol.length ? "var(--red)" : "var(--text-1)", whiteSpace: "nowrap" }}>
                      {r.error ? "error" : r.notComputable ? "not computable" : fmt(r.value, r.unit)}
                    </td>
                    <td className="py-0.5 text-[11px]" style={{ color: "var(--text-4)" }}>
                      {viol.length ? <span style={{ color: "var(--red)" }}>{viol.join("; ")}</span> : r.notComputable ?? ""}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/* Change history for one recipe.
   Shows the ARITHMETIC before and after, not a raw JSON blob — "was `(ca ÷ cl)`, now `(cl ÷ ca)`"
   is the sentence that makes an inverted-operand mistake obvious at a glance, and a JSON diff of
   two nested expression trees is not. */
function RecipeHistory({ rows }: { rows: AuditRow[] }) {
  if (!rows.length) {
    return (
      <p className="text-[11.5px] rounded-md p-2" style={{ color: "var(--text-4)", background: "var(--bg-primary)", border: "1px solid var(--border)" }}>
        No changes recorded — this recipe is as it shipped.
      </p>
    );
  }
  const ACTION_COLOUR: Record<string, string> = {
    update: "var(--amber, #d97706)", create: "var(--blue, #2563eb)",
    deactivate: "var(--red)", activate: "var(--green)", seed: "var(--text-4)",
  };
  return (
    <div className="rounded-md p-2 space-y-1.5" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}>
      {rows.map((h, i) => {
        const before = h.before?.reduce as unknown;
        const after = h.after?.reduce as unknown;
        const arithmeticChanged = before !== undefined && after !== undefined && formula(before) !== formula(after);
        return (
          <div key={i} className="text-[11.5px]" style={{ borderTop: i ? "1px solid var(--border)" : undefined, paddingTop: i ? 6 : 0 }}>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold" style={{ color: ACTION_COLOUR[h.action] ?? "var(--text-2)" }}>{h.action}</span>
              <span style={{ color: "var(--text-3)" }}>{h.actor ?? "unknown"}</span>
              <span style={{ color: "var(--text-4)" }}>{String(h.created_at).slice(0, 19).replace("T", " ")}</span>
              {arithmeticChanged && (
                <span className="text-[10.5px] px-1.5 rounded-full"
                  title="The formula itself changed — this is the kind of edit that alters a customer-facing figure"
                  style={{ background: "color-mix(in srgb, var(--red) 14%, transparent)", color: "var(--red)" }}>
                  arithmetic changed
                </span>
              )}
            </div>
            {arithmeticChanged && (
              <p className="font-mono mt-0.5" style={{ color: "var(--text-2)" }}>
                <span style={{ color: "var(--text-4)", textDecoration: "line-through" }}>{formula(before)}</span>
                {"  →  "}
                <span style={{ color: "var(--text-1)" }}>{formula(after)}</span>
              </p>
            )}
            {!arithmeticChanged && h.action === "update" && (
              <p className="mt-0.5" style={{ color: "var(--text-4)" }}>
                Metadata only — the formula is unchanged.
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
