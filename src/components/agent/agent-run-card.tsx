"use client";

/* ═══════════════════════════════════════════════════════════════
   AgentRunCard — the live timeline for one riko-agent run (P3 visibility UX).

   Self-managing like the legacy RikoBrainCard: give it a question, it creates a run
   via /api/agent/runs, opens the SSE stream DIRECTLY on the service (A9), and renders
   the journal as a legible step story — narrated intents, expandable tool steps,
   knowledge lookups, an inline clarification reply, the streamed answer, and a
   provenance panel. Deliberately standalone (no import of the legacy riko-brain /
   brain-visuals modules, which P6 deletes) — its own compact markdown + chart render.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useRef, useState } from "react";
import {
  Sparkles, Database, BookOpen, ChevronRight, ChevronDown, Check,
  ShieldCheck, HelpCircle, Loader2, AlertTriangle,
} from "lucide-react";

type EventType =
  | "run_started" | "step_intent" | "tool_call" | "tool_result" | "kb_retrieval"
  | "clarification" | "verification" | "answer_delta" | "run_completed" | "run_failed";

interface ToolStep {
  kind: "tool";
  tool: string;
  label: string;
  args: Record<string, unknown>;
  summary?: string;
  detail?: unknown;
  open: boolean;
}
interface IntentStep { kind: "intent"; text: string }
interface KbStep { kind: "kb"; query: string; titles: string[] }
type TimelineItem = ToolStep | IntentStep | KbStep;

interface Figure { id: string; value: number; unit: string; label: string }
interface ChartSeries { label: string; value: number }
interface Chart { kind: string; title: string; currency: boolean; series: ChartSeries[] }

type Status = "starting" | "running" | "awaiting_user" | "completed" | "failed";

export function AgentRunCard({ question, companyId }: { question: string; companyId?: number }) {
  const [status, setStatus] = useState<Status>("starting");
  const [items, setItems] = useState<TimelineItem[]>([]);
  const [answer, setAnswer] = useState("");
  const [figures, setFigures] = useState<Figure[]>([]);
  const [charts, setCharts] = useState<Chart[]>([]);
  const [uncovered, setUncovered] = useState<string[]>([]);
  const [guarded, setGuarded] = useState<string[]>([]);
  const [clarify, setClarify] = useState<{ question: string; options?: string[] } | null>(null);
  const [error, setError] = useState("");
  const replyRef = useRef<string>("");
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    let es: EventSource | null = null;

    (async () => {
      try {
        const r = await fetch("/api/agent/runs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question, companyId }),
        });
        if (!r.ok) { setError(`Could not start run (${r.status})`); setStatus("failed"); return; }
        const { runToken, eventsUrl, replyUrl } = await r.json();
        replyRef.current = `${replyUrl}?token=${encodeURIComponent(runToken)}`;
        setStatus("running");

        es = new EventSource(`${eventsUrl}?token=${encodeURIComponent(runToken)}`);
        const on = (t: EventType, fn: (d: any) => void) =>
          es!.addEventListener(t, (e) => { try { fn(JSON.parse((e as MessageEvent).data)); } catch { /* ignore */ } });

        on("step_intent", (d) => push({ kind: "intent", text: d.text }));
        on("tool_call", (d) => push({ kind: "tool", tool: d.tool, label: d.label, args: d.args ?? {}, open: false }));
        on("tool_result", (d) => attachResult(d.summary, d.detail));
        on("kb_retrieval", (d) => push({ kind: "kb", query: d.query, titles: d.doc_titles ?? [] }));
        on("clarification", (d) => { setClarify({ question: d.question, options: d.options ?? undefined }); setStatus("awaiting_user"); });
        on("answer_delta", (d) => setAnswer(d.markdown ?? ""));
        on("run_completed", (d) => {
          setFigures(d.figures ?? []); setCharts(d.charts ?? []);
          setUncovered(d.uncovered ?? []); setGuarded(d.guarded ?? []);
          setStatus("completed"); es?.close();
        });
        on("run_failed", (d) => { setError(d.reason ?? "run failed"); setStatus("failed"); es?.close(); });
        // EventSource auto-reconnects with Last-Event-ID on transient drops; the journal
        // replays the gap, so no manual retry is needed.
        es.onerror = () => { if (status === "completed" || status === "failed") es?.close(); };
      } catch (e) {
        setError((e as Error).message); setStatus("failed");
      }
    })();

    return () => { es?.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function push(item: TimelineItem) { setItems((prev) => [...prev, item]); }
  function attachResult(summary: string, detail: unknown) {
    setItems((prev) => {
      const next = [...prev];
      for (let i = next.length - 1; i >= 0; i--) {
        const it = next[i];
        if (it.kind === "tool" && it.summary === undefined) { next[i] = { ...it, summary, detail }; break; }
      }
      return next;
    });
  }
  function toggle(idx: number) {
    setItems((prev) => prev.map((it, i) => (i === idx && it.kind === "tool" ? { ...it, open: !it.open } : it)));
  }
  async function sendReply(text: string) {
    setClarify(null); setStatus("running");
    try {
      await fetch(replyRef.current, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answer: text }),
      });
    } catch { /* the open SSE will surface any resulting events or failure */ }
  }

  return (
    <div style={S.card}>
      <div style={S.header}>
        <Sparkles size={16} style={{ color: "#6b8afd" }} />
        <span style={S.question}>{question}</span>
        <StatusPill status={status} />
      </div>

      <div style={S.timeline}>
        {items.map((it, i) => (
          <TimelineRow key={i} item={it} onToggle={() => toggle(i)} />
        ))}
        {status === "running" && <LiveDot />}
      </div>

      {clarify && <Clarify clarify={clarify} onSend={sendReply} />}

      {answer && (
        <div style={S.answer}>
          <Markdown text={answer} />
        </div>
      )}

      {charts.length > 0 && (
        <div style={S.charts}>
          {charts.map((c, i) => <MiniChart key={i} chart={c} />)}
        </div>
      )}

      {guarded.length > 0 && (
        <div style={S.guardNote}>
          <ShieldCheck size={13} /> {guarded.length} unverified figure{guarded.length > 1 ? "s" : ""} removed by the grounding guard.
        </div>
      )}

      {uncovered.length > 0 && (
        <div style={S.uncovered}>
          <strong>Not yet quantifiable:</strong>
          <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
            {uncovered.map((u, i) => <li key={i}>{u}</li>)}
          </ul>
        </div>
      )}

      {figures.length > 0 && <Provenance figures={figures} />}

      {error && <div style={S.error}><AlertTriangle size={14} /> {error}</div>}
    </div>
  );
}

/* ── pieces ─────────────────────────────────────────────────────── */

function StatusPill({ status }: { status: Status }) {
  const map: Record<Status, { t: string; c: string }> = {
    starting: { t: "Starting", c: "#8a8f98" },
    running: { t: "Working", c: "#6b8afd" },
    awaiting_user: { t: "Needs input", c: "#e0a53f" },
    completed: { t: "Done", c: "#3fae6b" },
    failed: { t: "Failed", c: "#d0505a" },
  };
  const s = map[status];
  return <span style={{ ...S.pill, color: s.c, borderColor: s.c }}>{s.t}</span>;
}

function TimelineRow({ item, onToggle }: { item: TimelineItem; onToggle: () => void }) {
  if (item.kind === "intent") {
    return <div style={S.intent}>{item.text}</div>;
  }
  if (item.kind === "kb") {
    return (
      <div style={S.step}>
        <BookOpen size={14} style={{ color: "#a08adf", flexShrink: 0 }} />
        <span style={S.stepLabel}>
          Consulted knowledge{item.titles.length ? `: ${item.titles.slice(0, 3).join(", ")}` : " (no matches)"}
        </span>
      </div>
    );
  }
  // tool step
  const done = item.summary !== undefined;
  return (
    <div>
      <button style={S.stepBtn} onClick={onToggle} disabled={!done}>
        {done ? <Check size={13} style={{ color: "#3fae6b", flexShrink: 0 }} /> : <Loader2 size={13} className="animate-spin" style={{ flexShrink: 0 }} />}
        <Database size={13} style={{ color: "#8a8f98", flexShrink: 0 }} />
        <span style={S.stepLabel}>{item.label}</span>
        {done && <span style={S.stepSummary}>{item.summary}</span>}
        {done && (item.open ? <ChevronDown size={13} /> : <ChevronRight size={13} />)}
      </button>
      {item.open && (
        <pre style={S.detail}>{JSON.stringify({ args: item.args, result: item.detail }, null, 2)}</pre>
      )}
    </div>
  );
}

function LiveDot() {
  return <div style={S.intent}><span className="animate-spin" style={{ display: "inline-block" }}><Loader2 size={13} /></span> thinking…</div>;
}

function Clarify({ clarify, onSend }: { clarify: { question: string; options?: string[] }; onSend: (t: string) => void }) {
  const [val, setVal] = useState("");
  return (
    <div style={S.clarify}>
      <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 6 }}>
        <HelpCircle size={14} style={{ color: "#e0a53f" }} /> <strong>{clarify.question}</strong>
      </div>
      {clarify.options?.length ? (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {clarify.options.map((o) => (
            <button key={o} style={S.chip} onClick={() => onSend(o)}>{o}</button>
          ))}
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); if (val.trim()) onSend(val.trim()); }} style={{ display: "flex", gap: 6 }}>
          <input value={val} onChange={(e) => setVal(e.target.value)} style={S.input} placeholder="Type your answer…" />
          <button type="submit" style={S.chip}>Send</button>
        </form>
      )}
    </div>
  );
}

function Provenance({ figures }: { figures: Figure[] }) {
  const [open, setOpen] = useState(false);
  const fmt = (v: number, unit: string) =>
    unit === "ratio" ? v.toFixed(2)
    : unit === "percent" ? v.toFixed(1) + "%"
    : unit === "currency" ? "₹" + Math.round(v).toLocaleString("en-IN")
    : String(v);
  return (
    <div style={S.prov}>
      <button style={S.provBtn} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Why this answer — {figures.length} grounded figure{figures.length > 1 ? "s" : ""}
      </button>
      {open && (
        <table style={S.provTable}>
          <tbody>
            {figures.map((f) => (
              <tr key={f.id}>
                <td style={S.provCell}>{f.label}</td>
                <td style={{ ...S.provCell, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{fmt(f.value, f.unit)}</td>
                <td style={{ ...S.provCell, color: "#8a8f98" }}>{f.id}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/* Compact horizontal-bar chart — standalone, kind-agnostic (bars/line/donut all render
   as a ranked bar list for P3; a richer SVG renderer is a later polish). Values come
   pre-aggregated from the binder (never recomputed here). */
function MiniChart({ chart }: { chart: Chart }) {
  const max = Math.max(...chart.series.map((s) => Math.abs(s.value)), 1);
  const fmt = (v: number) => (chart.currency ? "₹" + Math.round(v).toLocaleString("en-IN") : String(Math.round(v * 100) / 100));
  return (
    <div style={S.chart}>
      <div style={S.chartTitle}>{chart.title}</div>
      {chart.series.map((s, i) => (
        <div key={i} style={S.bar}>
          <span style={S.barLabel}>{s.label}</span>
          <span style={S.barTrack}><span style={{ ...S.barFill, width: `${(Math.abs(s.value) / max) * 100}%` }} /></span>
          <span style={S.barVal}>{fmt(s.value)}</span>
        </div>
      ))}
    </div>
  );
}

/* ── compact markdown (the subset the agent emits: ## headings, **bold**, - lists,
   | tables |, --- rules, paragraphs). No external lib. ─────────────── */
function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const out: React.ReactNode[] = [];
  let i = 0;
  const inline = (s: string) =>
    s.split(/(\*\*[^*]+\*\*)/g).map((p, k) =>
      p.startsWith("**") && p.endsWith("**") ? <strong key={k}>{p.slice(2, -2)}</strong> : <span key={k}>{p}</span>);

  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*$/.test(line)) { i++; continue; }
    if (/^#{1,4}\s/.test(line)) {
      const level = line.match(/^#+/)![0].length;
      out.push(<div key={i} style={{ fontWeight: 700, fontSize: level <= 2 ? 15 : 13.5, margin: "10px 0 4px" }}>{inline(line.replace(/^#+\s/, ""))}</div>);
      i++; continue;
    }
    if (/^\s*---+\s*$/.test(line)) { out.push(<hr key={i} style={{ border: 0, borderTop: "1px solid #2a2d33", margin: "8px 0" }} />); i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        const cells = lines[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        if (!cells.every((c) => /^:?-+:?$/.test(c))) rows.push(cells); // skip |---| separator
        i++;
      }
      out.push(
        <table key={i} style={S.mdTable}>
          <tbody>
            {rows.map((r, ri) => (
              <tr key={ri}>{r.map((c, ci) => (ri === 0
                ? <th key={ci} style={S.mdTh}>{inline(c)}</th>
                : <td key={ci} style={S.mdTd}>{inline(c)}</td>))}</tr>
            ))}
          </tbody>
        </table>,
      );
      continue;
    }
    if (/^\s*[-*]\s/.test(line)) {
      const lis: string[] = [];
      while (i < lines.length && /^\s*[-*]\s/.test(lines[i])) { lis.push(lines[i].replace(/^\s*[-*]\s/, "")); i++; }
      out.push(<ul key={i} style={{ margin: "4px 0", paddingLeft: 18 }}>{lis.map((li, k) => <li key={k}>{inline(li)}</li>)}</ul>);
      continue;
    }
    out.push(<p key={i} style={{ margin: "6px 0", lineHeight: 1.55 }}>{inline(line)}</p>);
    i++;
  }
  return <>{out}</>;
}

/* ── styles (inline + CSS vars, matching the debug aesthetic) ────────── */
const S: Record<string, React.CSSProperties> = {
  card: { border: "1px solid #2a2d33", borderRadius: 12, padding: 16, background: "#16181c", color: "#e6e8eb", fontSize: 13.5, maxWidth: 760 },
  header: { display: "flex", alignItems: "center", gap: 8, marginBottom: 12 },
  question: { fontWeight: 600, flex: 1 },
  pill: { fontSize: 11, padding: "2px 8px", borderRadius: 999, border: "1px solid", fontWeight: 600 },
  timeline: { display: "flex", flexDirection: "column", gap: 4, marginBottom: 8 },
  intent: { fontSize: 12.5, color: "#a8adb5", fontStyle: "italic", padding: "2px 0 2px 2px" },
  step: { display: "flex", alignItems: "center", gap: 6, padding: "3px 0" },
  stepBtn: { display: "flex", alignItems: "center", gap: 6, padding: "3px 0", background: "none", border: "none", color: "inherit", cursor: "pointer", width: "100%", textAlign: "left", font: "inherit" },
  stepLabel: { color: "#e6e8eb", whiteSpace: "nowrap" },
  stepSummary: { color: "#8a8f98", fontSize: 12, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  detail: { background: "#0e0f12", border: "1px solid #2a2d33", borderRadius: 6, padding: 8, fontSize: 11, overflowX: "auto", margin: "2px 0 6px 20px", maxHeight: 260 },
  answer: { marginTop: 8, paddingTop: 10, borderTop: "1px solid #2a2d33" },
  charts: { display: "flex", flexDirection: "column", gap: 12, marginTop: 10 },
  chart: { border: "1px solid #2a2d33", borderRadius: 8, padding: 10 },
  chartTitle: { fontSize: 12.5, fontWeight: 600, marginBottom: 6 },
  bar: { display: "flex", alignItems: "center", gap: 8, margin: "2px 0", fontSize: 12 },
  barLabel: { width: 140, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  barTrack: { flex: 1, height: 10, background: "#0e0f12", borderRadius: 3 },
  barFill: { display: "block", height: 10, background: "#6b8afd", borderRadius: 3 },
  barVal: { width: 96, textAlign: "right", fontVariantNumeric: "tabular-nums", color: "#a8adb5" },
  clarify: { border: "1px solid #e0a53f55", background: "#e0a53f11", borderRadius: 8, padding: 10, margin: "8px 0" },
  chip: { padding: "5px 10px", borderRadius: 6, border: "1px solid #2a2d33", background: "#0e0f12", color: "inherit", cursor: "pointer", fontSize: 12.5 },
  input: { flex: 1, padding: "5px 8px", borderRadius: 6, border: "1px solid #2a2d33", background: "#0e0f12", color: "inherit", fontSize: 12.5 },
  guardNote: { display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "#3fae6b", marginTop: 8 },
  uncovered: { fontSize: 12.5, color: "#a8adb5", marginTop: 8, padding: 8, border: "1px dashed #2a2d33", borderRadius: 6 },
  prov: { marginTop: 10 },
  provBtn: { display: "flex", alignItems: "center", gap: 4, background: "none", border: "none", color: "#8a8f98", cursor: "pointer", fontSize: 12, padding: 0, font: "inherit" },
  provTable: { marginTop: 6, borderCollapse: "collapse", width: "100%", fontSize: 12 },
  provCell: { padding: "3px 8px", borderTop: "1px solid #2a2d33" },
  error: { display: "flex", alignItems: "center", gap: 6, color: "#d0505a", marginTop: 8, fontSize: 12.5 },
  mdTable: { borderCollapse: "collapse", width: "100%", margin: "6px 0", fontSize: 12.5 },
  mdTh: { textAlign: "left", padding: "4px 8px", borderBottom: "1px solid #2a2d33", fontWeight: 600 },
  mdTd: { padding: "4px 8px", borderBottom: "1px solid #1e2126" },
};
