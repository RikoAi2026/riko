"use client";

/* ═══════════════════════════════════════════════════════════════
   AgentChatCard — the agentic answer card for the real chat (behind the
   NEXT_PUBLIC_AGENT_CHAT flag). Replaces RikoBrainCard when enabled.

   THEMED to the app (CSS vars, lucide, rounded-xl) — not the standalone dark
   /debug/agent card. Self-running like RikoBrainCard: given a question it creates a
   run via /api/agent/runs, streams the journal (A9 SSE), and renders:
     • a live reasoning trail (thoughts as headlines; tools tucked into a detail),
       which collapses to "How I worked this out" once the answer lands (I4);
     • the answer (themed markdown) + a verified badge & plain provenance (I6);
     • charts + full tables pushed to the EXISTING canvas via publishBrainResult (I5).

   Step-2 scope = parity + reasoning trail + provenance + canvas. The magic layer
   (live numbers strip, figure portals, observation, follow-ups, stop) is step 3;
   the run already emits all of it, so those slot in without a service change.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useRef, useState } from "react";
import { Sparkles, Database, BookOpen, ChevronRight, ChevronDown, Check, Loader2, ShieldCheck, HelpCircle, PanelRight, AlertTriangle } from "lucide-react";
import { publishBrainResult, BRAIN_OPEN_PANEL_EVENT, type BrainResultDetail } from "@/components/ui/brain-visuals";
import { IS_CLIENT_MODE } from "@/lib/feature-flags";
import { getActiveId } from "@/lib/use-chat-history";

/* ── the cached result shape (parity with RikoBrainCard's initialResult/onResult) ── */
export interface AgentCardResult {
  answer: string;
  detail: BrainResultDetail;       // what to (re)publish to the canvas on reopen
  figures: Figure[];
  guarded: string[];
  steps: TimelineItem[];           // the reasoning trail, for the collapsed replay
  observation?: string;
  followUps?: string[];
}

interface Figure { id: string; value: number; unit: string; label: string; source?: Record<string, unknown> }
interface ToolStep { kind: "tool"; label: string; summary?: string; detail?: unknown; open?: boolean }
interface IntentStep { kind: "intent"; text: string }
interface KbStep { kind: "kb"; titles: string[] }
type TimelineItem = ToolStep | IntentStep | KbStep;
type Status = "starting" | "running" | "awaiting_user" | "done" | "failed";

const inr = (v: number) => "₹" + Math.round(v).toLocaleString("en-IN");
const fmtFig = (f: Figure) =>
  f.unit === "ratio" ? f.value.toFixed(2) : f.unit === "percent" ? f.value.toFixed(1) + "%" : f.unit === "currency" ? inr(f.value) : String(f.value);

export function AgentChatCard({
  question, initialResult, onResult,
}: {
  question: string;
  initialResult?: AgentCardResult | null;
  onResult?: (r: AgentCardResult) => void;
}) {
  const [status, setStatus] = useState<Status>(initialResult ? "done" : "starting");
  const [items, setItems] = useState<TimelineItem[]>(initialResult?.steps ?? []);
  const [answer, setAnswer] = useState(initialResult?.answer ?? "");
  const [figures, setFigures] = useState<Figure[]>(initialResult?.figures ?? []);
  const [guarded, setGuarded] = useState<string[]>(initialResult?.guarded ?? []);
  const [clarify, setClarify] = useState<{ question: string; options?: string[] } | null>(null);
  const [trailOpen, setTrailOpen] = useState(false);
  const [provOpen, setProvOpen] = useState(false);
  const [error, setError] = useState("");
  const detailRef = useRef<BrainResultDetail | null>(initialResult?.detail ?? null);
  const replyRef = useRef("");
  const startedRef = useRef(false);

  // tool-result rows accumulate here → become the canvas's full tables
  const tablesRef = useRef<{ title: string; columns: string[]; rows: string[][] }[]>([]);
  const chartsRef = useRef<unknown[]>([]);

  useEffect(() => {
    // cached run — re-publish to the canvas, don't re-run.
    if (initialResult) { if (detailRef.current) publishBrainResult(detailRef.current); return; }
    if (startedRef.current) return;
    startedRef.current = true;
    let es: EventSource | null = null;

    (async () => {
      try {
        const r = await fetch("/api/agent/runs", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question, threadId: getActiveId() }),
        });
        if (!r.ok) { setError("Couldn't reach your live data just now. Please try again."); setStatus("failed"); return; }
        const { runToken, eventsUrl, replyUrl } = await r.json();
        replyRef.current = `${replyUrl}?token=${encodeURIComponent(runToken)}`;
        setStatus("running");
        es = new EventSource(`${eventsUrl}?token=${encodeURIComponent(runToken)}`);
        const on = (t: string, fn: (d: any) => void) =>
          es!.addEventListener(t, (e) => { try { fn(JSON.parse((e as MessageEvent).data)); } catch { /* ignore */ } });

        on("step_intent", (d) => push({ kind: "intent", text: d.text }));
        on("tool_call", (d) => push({ kind: "tool", label: d.label }));
        on("tool_result", (d) => {
          attachResult(d.summary, d.detail);
          if (Array.isArray(d.detail) && d.detail.length) tablesRef.current.push(toTable(d));
        });
        on("kb_retrieval", (d) => push({ kind: "kb", titles: d.doc_titles ?? [] }));
        on("clarification", (d) => { setClarify({ question: d.question, options: d.options ?? undefined }); setStatus("awaiting_user"); });
        on("answer_delta", (d) => setAnswer(d.markdown ?? ""));
        on("run_completed", (d) => {
          const figs: Figure[] = (d.figures ?? []).map((f: any) => ({ id: f.id, value: f.value, unit: f.unit, label: f.label, source: f.source }));
          chartsRef.current = d.charts ?? [];
          setFigures(figs); setGuarded(d.guarded ?? []); setStatus("done"); es?.close();
          finalize(figs, d);
        });
        on("run_failed", (d) => { setError(friendlyFail(d.reason)); setStatus("failed"); es?.close(); });
      } catch (e) { setError((e as Error).message); setStatus("failed"); }
    })();
    return () => { es?.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function push(it: TimelineItem) { setItems((p) => [...p, it]); }
  function attachResult(summary: string, detail: unknown) {
    setItems((p) => {
      const n = [...p];
      for (let i = n.length - 1; i >= 0; i--) { const it = n[i]; if (it.kind === "tool" && it.summary === undefined) { n[i] = { ...it, summary, detail }; break; } }
      return n;
    });
  }

  function finalize(figs: Figure[], d: any) {
    const detail: BrainResultDetail = {
      question,
      answer: d.narrative ?? answer,
      insights: [],
      visuals: (chartsRef.current as BrainResultDetail["visuals"]) ?? [],
      tables: tablesRef.current,
      deterministic: true,
    };
    detailRef.current = detail;
    publishBrainResult(detail); // charts + full tables render in the existing canvas
    setItems((steps) => {
      onResult?.({
        answer: d.narrative ?? answer, detail, figures: figs, guarded: d.guarded ?? [],
        steps, observation: d.observation, followUps: d.follow_ups,
      });
      return steps;
    });
  }

  async function sendReply(text: string) {
    setClarify(null); setStatus("running");
    try { await fetch(replyRef.current, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answer: text }) }); } catch { /* SSE surfaces the resume */ }
  }

  const hasCanvas = (detailRef.current?.visuals.length ?? 0) > 0 || (detailRef.current?.tables.length ?? 0) > 0;
  const working = status === "starting" || status === "running";

  return (
    <div className="rounded-xl p-4 text-[13px]" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-1)" }}>
      {/* reasoning trail: live while working, collapsed after */}
      {working ? (
        <Trail items={items} live />
      ) : items.length > 0 ? (
        <button onClick={() => setTrailOpen((o) => !o)} className="flex items-center gap-1 text-[12px] mb-2" style={{ color: "var(--text-3)" }}>
          {trailOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />} How I worked this out ({items.filter((i) => i.kind !== "intent").length} steps)
        </button>
      ) : null}
      {trailOpen && !working && <div className="mb-3"><Trail items={items} /></div>}

      {clarify && <Clarify clarify={clarify} onSend={sendReply} />}

      {/* answer + provenance */}
      {answer && (
        <>
          <div className="flex items-center gap-3 mb-2 text-[11px]">
            <span className="inline-flex items-center gap-1 px-2 py-[2px] rounded-full" style={{ color: "var(--green)", background: "color-mix(in srgb, var(--green) 14%, transparent)" }}>
              <ShieldCheck size={12} /> Figures verified from your data
            </span>
            {figures.length > 0 && <span className="inline-flex items-center gap-1" style={{ color: "var(--text-3)" }}><Database size={12} /> {figures.length} figure{figures.length > 1 ? "s" : ""}</span>}
          </div>
          <Markdown text={answer} />
          {guarded.length > 0 && (
            <div className="mt-2 text-[11px]" style={{ color: "var(--text-3)" }}>{guarded.length} unverified figure{guarded.length > 1 ? "s" : ""} removed by the grounding guard.</div>
          )}
          {hasCanvas && (
            <button onClick={() => detailRef.current && window.dispatchEvent(new CustomEvent(BRAIN_OPEN_PANEL_EVENT, { detail: detailRef.current }))}
              className="mt-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px]" style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}>
              <PanelRight size={13} /> {(detailRef.current?.visuals.length ?? 0)} chart{(detailRef.current?.visuals.length ?? 0) === 1 ? "" : "s"} + full table in the side panel
            </button>
          )}
          {/* provenance (all users) */}
          {figures.length > 0 && (
            <div className="mt-3">
              <button onClick={() => setProvOpen((o) => !o)} className="flex items-center gap-1 text-[12px]" style={{ color: "var(--text-3)" }}>
                {provOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Why this answer — {figures.length} grounded figure{figures.length > 1 ? "s" : ""}
              </button>
              {provOpen && (
                <table className="mt-2 w-full text-[12px]" style={{ borderCollapse: "collapse" }}>
                  <tbody>
                    {figures.map((f) => (
                      <tr key={f.id}>
                        <td className="py-[3px] pr-2" style={{ borderTop: "1px solid var(--border)" }}>{f.label}</td>
                        <td className="py-[3px] pr-2 text-right tabular-nums" style={{ borderTop: "1px solid var(--border)" }}>{fmtFig(f)}</td>
                        {!IS_CLIENT_MODE && <td className="py-[3px]" style={{ borderTop: "1px solid var(--border)", color: "var(--text-4)" }}>{f.id}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </>
      )}

      {error && <div className="flex items-center gap-1.5 text-[12px]" style={{ color: "var(--red)" }}><AlertTriangle size={14} /> {error}</div>}
    </div>
  );
}

/* ── reasoning trail ── */
function Trail({ items, live }: { items: TimelineItem[]; live?: boolean }) {
  return (
    <div className="flex flex-col gap-1">
      {items.map((it, i) => {
        if (it.kind === "intent") return <div key={i} className="text-[12.5px] italic py-[2px]" style={{ color: "var(--text-2)" }}>{it.text}</div>;
        if (it.kind === "kb") return <div key={i} className="flex items-center gap-1.5 text-[12px] py-[2px]" style={{ color: "var(--text-3)" }}><BookOpen size={13} /> {it.titles.length ? `Consulted knowledge: ${it.titles.slice(0, 2).join(", ")}` : "Consulted knowledge"}</div>;
        const done = it.summary !== undefined;
        return (
          <div key={i} className="flex items-center gap-1.5 text-[12px] py-[2px]" style={{ color: "var(--text-3)" }}>
            {done ? <Check size={13} style={{ color: "var(--green)" }} /> : <Loader2 size={13} className="animate-spin" />}
            <Database size={12} /> <span style={{ color: "var(--text-2)" }}>{it.label}</span>
            {done && it.summary && <span className="truncate" style={{ color: "var(--text-4)" }}>· {it.summary}</span>}
          </div>
        );
      })}
      {live && <div className="flex items-center gap-1.5 text-[12px] py-[2px]" style={{ color: "var(--text-4)" }}><Loader2 size={13} className="animate-spin" /> thinking…</div>}
    </div>
  );
}

function Clarify({ clarify, onSend }: { clarify: { question: string; options?: string[] }; onSend: (t: string) => void }) {
  const [v, setV] = useState("");
  return (
    <div className="rounded-lg p-2.5 mb-2" style={{ border: "1px solid color-mix(in srgb, var(--orange,#d97706) 40%, transparent)", background: "color-mix(in srgb, var(--orange,#d97706) 8%, transparent)" }}>
      <div className="flex items-center gap-1.5 mb-1.5 text-[12.5px] font-medium"><HelpCircle size={14} style={{ color: "var(--orange,#d97706)" }} /> {clarify.question}</div>
      {clarify.options?.length ? (
        <div className="flex gap-1.5 flex-wrap">{clarify.options.map((o) => <button key={o} onClick={() => onSend(o)} className="px-2.5 py-1 rounded-md text-[12px]" style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}>{o}</button>)}</div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) onSend(v.trim()); }} className="flex gap-1.5">
          <input value={v} onChange={(e) => setV(e.target.value)} placeholder="Type your answer…" className="flex-1 px-2 py-1 rounded-md text-[12.5px]" style={{ border: "1px solid var(--border)", background: "var(--bg-primary)", color: "var(--text-1)" }} />
          <button type="submit" className="px-2.5 py-1 rounded-md text-[12px]" style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}>Send</button>
        </form>
      )}
    </div>
  );
}

/* ── helpers ── */
// friendly table titles instead of raw tool names ("get_voucher" → "Vouchers").
const TABLE_TITLE: Record<string, string> = {
  get_voucher: "Vouchers", get_nature: "Ledger balances", get_group: "Parties",
  get_ledger: "Account activity", get_stock: "Stock",
};
function toTable(d: { tool?: string; detail: unknown }): { title: string; columns: string[]; rows: string[][] } {
  const rows = (d.detail as Record<string, unknown>[]).slice(0, 200);
  const cols = rows.length ? Object.keys(rows[0]).filter((c) => c !== "detail") : [];
  const label = (c: string) => c.replace(/^p_/, "").replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
  const cell = (v: unknown) => (v == null ? "" : typeof v === "number" ? (Number.isInteger(v) ? v.toLocaleString("en-IN") : v.toFixed(2)) : typeof v === "object" ? "" : String(v));
  return { title: TABLE_TITLE[d.tool ?? ""] ?? (d.tool ?? "Data").replace(/_/g, " "), columns: cols.map(label), rows: rows.map((r) => cols.map((c) => cell(r[c]))) };
}
function friendlyFail(reason?: string): string {
  if (reason && /interrupted|restarted/i.test(reason)) return "That answer was interrupted — please ask again.";
  return "Something went wrong reaching your live data. Please try again.";
}

/* ── themed mini-markdown (## headings, **bold**, - lists, | tables |, --- rule) ── */
function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const out: React.ReactNode[] = [];
  let i = 0;
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, k) => (p.startsWith("**") && p.endsWith("**") ? <strong key={k}>{p.slice(2, -2)}</strong> : <span key={k}>{p}</span>));
  while (i < lines.length) {
    const l = lines[i];
    if (/^\s*$/.test(l)) { i++; continue; }
    if (/^#{1,4}\s/.test(l)) { const lvl = l.match(/^#+/)![0].length; out.push(<div key={i} className="font-semibold mt-2.5 mb-1" style={{ fontSize: lvl <= 2 ? 14 : 13 }}>{inline(l.replace(/^#+\s/, ""))}</div>); i++; continue; }
    if (/^\s*---+\s*$/.test(l)) { out.push(<hr key={i} className="my-2" style={{ border: 0, borderTop: "1px solid var(--border)" }} />); i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(l)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { const c = lines[i].trim().replace(/^\||\|$/g, "").split("|").map((x) => x.trim()); if (!c.every((x) => /^:?-+:?$/.test(x))) rows.push(c); i++; }
      out.push(
        <table key={i} className="my-1.5 w-full text-[12.5px]" style={{ borderCollapse: "collapse" }}>
          <tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((c, ci) => ri === 0
            ? <th key={ci} className="text-left py-1 px-2 font-semibold" style={{ borderBottom: "1px solid var(--border)" }}>{inline(c)}</th>
            : <td key={ci} className="py-1 px-2" style={{ borderBottom: "1px solid color-mix(in srgb, var(--border) 60%, transparent)" }}>{inline(c)}</td>)}</tr>)}</tbody>
        </table>,
      );
      continue;
    }
    if (/^\s*[-*]\s/.test(l)) { const lis: string[] = []; while (i < lines.length && /^\s*[-*]\s/.test(lines[i])) { lis.push(lines[i].replace(/^\s*[-*]\s/, "")); i++; } out.push(<ul key={i} className="my-1 pl-4 list-disc">{lis.map((li, k) => <li key={k}>{inline(li)}</li>)}</ul>); continue; }
    out.push(<p key={i} className="my-1.5 leading-relaxed">{inline(l)}</p>); i++;
  }
  return <>{out}</>;
}

export default AgentChatCard;
