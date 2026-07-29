"use client";

/* ═══════════════════════════════════════════════════════════════
   Admin → Agent — edit what the agentic chat says and how it behaves, WITHOUT a redeploy.

   Backed by agent.registry (fresh `agent.*` tables; deliberately not the legacy
   ai_tool_definitions). Four kinds:
     • Prompt  — the whole system prompt. Editing this changes the agent's persona and rules.
     • Tools   — the steering text per tool. This is what most often needs tuning, and it is
                 the highest-leverage thing on this screen.
     • Pricing — USD per 1M tokens, per model. Wrong rates make the cost line silently wrong.
     • Config  — loop tunables, each with bounds enforced before save.

   Input SCHEMAS are NOT here on purpose: they mirror deployed SQL signatures, so a wrong
   value would mean failed runs rather than a bad label. Same for the residency lint.

   Every save is audited (who / when / before / after) and the trail is one click away.
   ═══════════════════════════════════════════════════════════════ */

import { useCallback, useEffect, useState } from "react";
import { Bot, Wrench, Coins, SlidersHorizontal, FileText, RefreshCw, History, AlertTriangle, Check, X, Activity, Calculator, FileBarChart } from "lucide-react";
import { AgentRuns } from "@/components/admin/agent-runs";
import { AgentGuide } from "@/components/admin/agent-guides";
import { AgentRecipes } from "@/components/admin/agent-recipes";
import { getValidIdToken } from "@/lib/auth-context";

/* "runs" is a read-only VIEW, not a registry kind — it shares the sub-tab strip because
   seeing what the agent did and changing what made it do that belong side by side. */
type Kind = "prompt" | "tool" | "pricing" | "config";
type View = Kind | "runs" | "recipe" | "report";

interface Item {
  kind: Kind;
  key: string;
  value: Record<string, unknown>;
  is_active: boolean;
  version: number;
  notes: string | null;
  updated_by: string | null;
  updated_at: string;
}
interface AuditRow { action: string; before: unknown; after: unknown; actor: string | null; created_at: string }

const KINDS: { id: View; label: string; icon: typeof Bot; blurb: string }[] = [
  { id: "runs", label: "Runs", icon: Activity, blurb: "What the agent actually did. Start here when something looks wrong — the trajectory shows every tool call and verdict." },
  { id: "tool", label: "Tool steering", icon: Wrench, blurb: "What the model is told about each tool. The highest-leverage text here." },
  { id: "prompt", label: "System prompt", icon: FileText, blurb: "The agent's persona and rules. {{today}} / {{fiscalLine}} / {{booksLine}} are filled in per run." },
  { id: "pricing", label: "Model pricing", icon: Coins, blurb: "USD per 1M tokens, ap-south-1 on-demand. A stale rate makes the cost line silently wrong." },
  { id: "config", label: "Tunables", icon: SlidersHorizontal, blurb: "Loop budgets and caps. Bounds are enforced on save." },
  { id: "recipe", label: "Recipes", icon: Calculator, blurb: "The deterministic metric catalogue — what each figure is actually made of. Editable, but every change must compute against real data before it can be saved." },
  { id: "report", label: "Reports", icon: FileBarChart, blurb: "Structured statements composed from recipes and primitives. Not built yet." },
];

async function authHeaders(): Promise<Record<string, string>> {
  const t = await getValidIdToken().catch(() => null);
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (t) h["x-riko-token"] = t;
  return h;
}

export function AgentPanel() {
  const [kind, setKind] = useState<View>("runs");
  const [items, setItems] = useState<Item[]>([]);
  const [meta, setMeta] = useState<{ generatedAt?: string; stale?: string | null }>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [audit, setAudit] = useState<{ key: string; rows: AuditRow[] } | null>(null);

  const load = useCallback(async (k: Kind) => {
    // Resolve the token BEFORE touching state: the mount effect calls this, and a setState
    // run synchronously inside an effect body triggers cascading renders
    // (react-hooks/set-state-in-effect). Awaiting first moves it off that tick.
    const headers = await authHeaders();
    setLoading(true); setError("");
    try {
      const r = await fetch(`/api/admin/agent/registry?kind=${k}`, { cache: "no-store", headers });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error ?? `HTTP ${r.status}`);
      setItems(d.items ?? []);
      setMeta({ generatedAt: d.generatedAt, stale: d.stale });
    } catch (e) {
      setError((e as Error).message);
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  // Nested async IIFE, matching tools-panel: the state updates happen inside the closure
  // rather than synchronously in the effect body (react-hooks/set-state-in-effect).
  useEffect(() => {
    if (kind === "runs" || kind === "recipe" || kind === "report") return; // not registry kinds
    void (async () => { await load(kind as Kind); })();
  }, [kind, load]);

  /** The single editable string (or number) per kind. */
  const fieldOf = (it: Item): string => {
    if (it.kind === "tool") return String(it.value.description ?? "");
    if (it.kind === "prompt") return String(it.value.text ?? "");
    if (it.kind === "pricing") return JSON.stringify({ input: it.value.input, output: it.value.output }, null, 2);
    return String(it.value.value ?? "");
  };

  const save = async (it: Item) => {
    setSaving(true); setError("");
    try {
      let value: Record<string, unknown>;
      if (it.kind === "tool") value = { ...it.value, description: draft };
      else if (it.kind === "prompt") value = { ...it.value, text: draft };
      else if (it.kind === "pricing") {
        const p = JSON.parse(draft) as { input: number; output: number };
        if (!Number.isFinite(p.input) || !Number.isFinite(p.output)) throw new Error("input and output must be numbers");
        value = { ...it.value, input: p.input, output: p.output };
      } else {
        const n = Number(draft);
        const min = Number(it.value.min), max = Number(it.value.max);
        if (!Number.isFinite(n)) throw new Error("must be a number");
        // Bounds come from the registry row itself, so the guard travels with the value.
        if (Number.isFinite(min) && n < min) throw new Error(`must be ≥ ${min}`);
        if (Number.isFinite(max) && n > max) throw new Error(`must be ≤ ${max}`);
        value = { ...it.value, value: n };
      }
      const r = await fetch("/api/admin/agent/registry", {
        method: "POST", headers: await authHeaders(),
        body: JSON.stringify({ kind: it.kind, key: it.key, value }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error ?? `HTTP ${r.status}`);
      setEditing(null);
      await load(it.kind);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const applyNow = async () => {
    setSaving(true); setError("");
    try {
      const r = await fetch("/api/admin/agent/registry", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ reload: true }) });
      const d = await r.json();
      if (!r.ok || d?.ok === false) throw new Error(d?.error ?? `HTTP ${r.status}`);
      // The Apply-now button is not rendered on the read-only Runs view, so this is a Kind.
      if (kind !== "runs" && kind !== "recipe" && kind !== "report") await load(kind);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const showAudit = async (it: Item) => {
    try {
      const r = await fetch(`/api/admin/agent/registry?audit=1&kind=${it.kind}&key=${encodeURIComponent(it.key)}`, { cache: "no-store", headers: await authHeaders() });
      const d = await r.json();
      setAudit({ key: it.key, rows: d.audit ?? [] });
    } catch (e) { setError((e as Error).message); }
  };

  const active = KINDS.find((k) => k.id === kind)!;

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="flex-shrink-0 w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: "color-mix(in srgb, var(--green) 12%, transparent)", color: "var(--green)" }}>
          <Bot size={16} />
        </span>
        <div className="flex-1">
          <h2 className="text-[15px] font-bold" style={{ color: "var(--text-1)" }}>Agentic chat</h2>
          <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}>
            Edit the agent&apos;s steering, prompt, pricing and limits. Changes apply to new runs — no redeploy.
          </p>
        </div>
        {kind !== "runs" && kind !== "recipe" && kind !== "report" && (
        <button onClick={applyNow} disabled={saving}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] whitespace-nowrap"
          style={{ border: "1px solid var(--border)", color: "var(--text-2)", opacity: saving ? 0.6 : 1 }}
          title="Force the service to re-read the registry now instead of waiting for its refresh">
          <RefreshCw size={13} /> Apply now
        </button>
        )}
      </div>

      {/* A registry that stopped refreshing is the exact failure this design exists to avoid,
          so it is shown loudly rather than logged quietly. */}
      {meta.stale && (
        <div className="rounded-lg px-3 py-2 text-[12px] flex items-start gap-2" style={{ border: "1px solid var(--red)", background: "color-mix(in srgb, var(--red) 8%, transparent)", color: "var(--text-1)" }}>
          <AlertTriangle size={14} style={{ color: "var(--red)", marginTop: 1 }} />
          <span><strong>Registry is stale.</strong> {meta.stale} — the service is running on its last good snapshot.</span>
        </div>
      )}
      {error && (
        <div className="rounded-lg px-3 py-2 text-[12px] flex items-center gap-2" style={{ border: "1px solid var(--red)", color: "var(--red)" }}>
          <AlertTriangle size={14} /> {error}
        </div>
      )}

      <div className="flex gap-1 p-1 rounded-lg w-fit overflow-x-auto" style={{ background: "var(--bg-secondary)" }}>
        {KINDS.map(({ id, label, icon: Icon }) => (
          <button key={id} onClick={() => { setKind(id); setEditing(null); setAudit(null); }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12.5px] font-medium whitespace-nowrap"
            style={{ background: kind === id ? "var(--bg-surface)" : "transparent", color: kind === id ? "var(--text-1)" : "var(--text-3)" }}>
            <Icon size={13} /> {label}
          </button>
        ))}
      </div>

      <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
        {active.blurb}
        {kind !== "runs" && kind !== "recipe" && kind !== "report" && meta.generatedAt && <> · last change <span style={{ color: "var(--text-3)" }}>{meta.generatedAt.slice(0, 19).replace("T", " ")}</span></>}
      </p>

      {/* Guidance sits ABOVE the editor, not behind a help link — the warning has to be in
          front of the person who is about to change what a CFO-facing model says. */}
      {kind !== "runs" && <AgentGuide kind={kind} />}

      {kind === "runs" ? <AgentRuns /> : kind === "recipe" ? <AgentRecipes /> : kind === "report" ? (
        /* Deliberately an empty state, not a disabled editor. There is nothing in agent.registry
           to manage yet: reports need the service-side IR, builder and tool to exist before a
           registry of them means anything. Saying so — and saying what lands first — is more use
           to an admin than a greyed-out form that implies the feature is one toggle away. */
        <div className="rounded-lg p-6" style={{ border: "1px dashed var(--border)" }}>
          <p className="text-[13px] text-center" style={{ color: "var(--text-3)" }}>Reports aren&apos;t built yet.</p>
          <p className="text-[12px] mt-1 text-center" style={{ color: "var(--text-4)" }}>
            Today the agent can only emit an ad-hoc row dump; a Tally-grade statement has no
            representation. The design is settled (<code>docs/REPORTS-ARCHITECTURE.md</code>): one
            typed <code>ReportModel</code>, one <code>build_report</code> tool, one renderer — so
            adding a report later is one file, not a UI project.
          </p>
          <div className="mt-3 mx-auto text-[11.5px]" style={{ color: "var(--text-4)", maxWidth: 460 }}>
            {[
              ["1", "ReportModel IR + renderer; existing tables retrofitted onto it", "no backend"],
              ["2", "reports registry + build_report tool; Ledger Account as reference", "service"],
              ["3", "P&L, Balance Sheet, Ageing, GST — one builder each", "service"],
              ["4", "CSV / print export, columnar ledger, report picker", "mixed"],
            ].map(([n, what, where]) => (
              <div key={n} className="flex gap-2 py-0.5">
                <span style={{ color: "var(--text-3)", minWidth: 14 }}>{n}.</span>
                <span className="flex-1">{what}</span>
                <span style={{ color: "var(--text-4)", opacity: 0.7 }}>{where}</span>
              </div>
            ))}
          </div>
          <p className="text-[11.5px] mt-3 text-center" style={{ color: "var(--text-4)" }}>
            This tab becomes useful at stage 2 — that is when there are report specs to manage
            without a redeploy, exactly as recipes are managed now.
          </p>
        </div>
      ) : loading ? (
        <div className="py-10 text-center text-[13px]" style={{ color: "var(--text-4)" }}>Loading…</div>
      ) : items.length === 0 ? (
        <div className="rounded-lg p-6 text-center" style={{ border: "1px dashed var(--border)" }}>
          <p className="text-[13px]" style={{ color: "var(--text-3)" }}>Nothing registered yet.</p>
          <p className="text-[12px] mt-1" style={{ color: "var(--text-4)" }}>
            The service seeds this on boot. If it is empty, migration 008_agent_registry.sql has not run or the service has not restarted.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {items.map((it) => {
            const isEditing = editing === it.key;
            const long = it.kind === "prompt" || it.kind === "tool";
            return (
              <div key={it.key} className="rounded-lg p-3" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
                <div className="flex items-center gap-2 mb-1.5">
                  <code className="text-[12.5px] font-semibold" style={{ color: "var(--text-1)" }}>{it.key}</code>
                  {it.kind === "config" && it.value.label ? <span className="text-[11.5px]" style={{ color: "var(--text-4)" }}>{String(it.value.label)}</span> : null}
                  <span className="text-[11px] px-1.5 rounded-full" style={{ background: "var(--bg-secondary)", color: "var(--text-4)" }}>v{it.version}</span>
                  {!it.is_active && <span className="text-[11px] px-1.5 rounded-full" style={{ background: "color-mix(in srgb, var(--red) 14%, transparent)", color: "var(--red)" }}>inactive</span>}
                  <span className="flex-1" />
                  <button onClick={() => void showAudit(it)} className="text-[11.5px] flex items-center gap-1" style={{ color: "var(--text-4)" }} title="Change history">
                    <History size={12} /> history
                  </button>
                  {!isEditing && (
                    <button onClick={() => { setEditing(it.key); setDraft(fieldOf(it)); setError(""); }}
                      className="text-[11.5px] px-2 py-0.5 rounded-md" style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}>
                      Edit
                    </button>
                  )}
                </div>

                {isEditing ? (
                  <div className="space-y-2">
                    {long ? (
                      <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={it.kind === "prompt" ? 22 : 6}
                        className="w-full rounded-md p-2 text-[12px] font-mono"
                        style={{ border: "1px solid var(--border)", background: "var(--bg-primary)", color: "var(--text-1)", resize: "vertical" }} />
                    ) : (
                      <input value={draft} onChange={(e) => setDraft(e.target.value)}
                        className="w-full rounded-md px-2 py-1.5 text-[12.5px] font-mono"
                        style={{ border: "1px solid var(--border)", background: "var(--bg-primary)", color: "var(--text-1)" }} />
                    )}
                    {it.kind === "config" && (
                      <p className="text-[11.5px]" style={{ color: "var(--text-4)" }}>
                        Allowed {String(it.value.min)}–{String(it.value.max)}. {String(it.value.help ?? "")}
                      </p>
                    )}
                    <div className="flex gap-1.5">
                      <button onClick={() => void save(it)} disabled={saving}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-md text-[12px]"
                        style={{ background: "var(--green)", color: "#fff", opacity: saving ? 0.6 : 1 }}>
                        <Check size={13} /> Save
                      </button>
                      <button onClick={() => { setEditing(null); setError(""); }}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-md text-[12px]" style={{ border: "1px solid var(--border)", color: "var(--text-3)" }}>
                        <X size={13} /> Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-[12px] whitespace-pre-wrap" style={{ color: "var(--text-3)", maxHeight: 96, overflow: "hidden" }}>{fieldOf(it)}</p>
                )}

                {it.updated_by && it.updated_by !== "seed" && (
                  <p className="text-[11px] mt-1.5" style={{ color: "var(--text-4)" }}>
                    last edited by {it.updated_by} · {it.updated_at.slice(0, 19).replace("T", " ")}
                  </p>
                )}

                {audit?.key === it.key && (
                  <div className="mt-2 rounded-md p-2 text-[11.5px]" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}>
                    {audit.rows.length === 0 ? (
                      <span style={{ color: "var(--text-4)" }}>No changes yet — still the seeded value.</span>
                    ) : audit.rows.map((a, n) => (
                      <div key={n} className="py-0.5" style={{ color: "var(--text-3)" }}>
                        <strong>{a.action}</strong> by {a.actor ?? "?"} · {String(a.created_at).slice(0, 19).replace("T", " ")}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
