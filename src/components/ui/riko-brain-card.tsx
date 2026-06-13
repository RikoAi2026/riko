"use client";

/* ═══════════════════════════════════════════════════════════════
   RikoBrainCard — the live-answer widget for chat.

   Renders one riko-brain run as a chat message: progress → answer
   (deterministic tables or guarded synthesis) → "Why this answer"
   trace disclosure (tools called, KB hits per scope, validator).
   Self-managing like ChatProcedureLaunch: the message only carries
   the question; this card runs the pipeline on mount.
   ═══════════════════════════════════════════════════════════════ */

import { Fragment, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Database, BookOpen, ShieldCheck, ShieldAlert, Sparkles, PanelRight } from "lucide-react";
import { askRikoBrain, type BrainAnswer } from "@/lib/riko-brain";
import { getActiveId } from "@/lib/use-chat-history";
import { publishBrainResult, BrainVisualStack } from "@/components/ui/brain-visuals";
import { InsightList } from "@/components/ui/brain-result-panel";

/* ---------- mini-markdown (exactly the subset riko-brain emits) ----------
   **bold**, _italic_, ### headings, - lists, | tables |, --- separators,
   [KB: title] citation chips. Deterministic, no library. */

function InlineMd({ text }: { text: string }) {
  // split on **bold**, _italic_, [KB: ...] citations
  const parts = text.split(/(\*\*[^*]+\*\*|_[^_]+_|\[KB:[^\]]+\]|\[[^\]]*note[^\]]*\])/gi);
  return (
    <>
      {parts.map((p, i) => {
        if (/^\*\*[^*]+\*\*$/.test(p)) return <strong key={i}>{p.slice(2, -2)}</strong>;
        if (/^_[^_]+_$/.test(p) && p.length > 2) return <em key={i}>{p.slice(1, -1)}</em>;
        if (/^\[(KB:|[^\]]*note)/i.test(p) && p.endsWith("]")) {
          return (
            <span
              key={i}
              className="inline-flex items-center gap-1 align-middle mx-0.5 px-1.5 py-px rounded-full text-[10px] font-semibold"
              style={{ background: "color-mix(in srgb, var(--green) 12%, var(--bg-surface))", color: "var(--green)", border: "1px solid color-mix(in srgb, var(--green) 25%, transparent)" }}
            >
              <BookOpen size={9} />
              {p.slice(1, -1)}
            </span>
          );
        }
        return <Fragment key={i}>{p}</Fragment>;
      })}
    </>
  );
}

function MdTable({ lines }: { lines: string[] }) {
  const rows = lines
    .filter((l) => !/^\|[\s:-]+\|/.test(l.replace(/\|/g, "|").trim()) || !/^[\s|:-]+$/.test(l))
    .filter((l) => !/^[\s|:-]+$/.test(l))
    .map((l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
  if (!rows.length) return null;
  const [head, ...body] = rows;
  return (
    <div className="overflow-x-auto my-2 rounded-lg" style={{ border: "1px solid var(--border)" }}>
      <table className="w-full text-[12px]" style={{ borderCollapse: "collapse" }}>
        <thead>
          <tr style={{ background: "var(--bg-surface)" }}>
            {head.map((h, i) => (
              <th key={i} className="text-left px-2.5 py-1.5 font-semibold whitespace-nowrap capitalize" style={{ color: "var(--text-2)", borderBottom: "1px solid var(--border)" }}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((r, i) => (
            <tr key={i} style={{ borderBottom: i < body.length - 1 ? "1px solid var(--border)" : "none" }}>
              {r.map((c, j) => (
                <td key={j} className={`px-2.5 py-1.5 ${/^[-₹\d]/.test(c) ? "whitespace-nowrap tabular-nums" : ""}`} style={{ color: "var(--text-1)" }}>
                  <InlineMd text={c} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function BrainMarkdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim().startsWith("|")) {
      const tbl: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        tbl.push(lines[i]);
        i++;
      }
      blocks.push(<MdTable key={key++} lines={tbl} />);
      continue;
    }
    if (/^---+$/.test(line.trim())) {
      blocks.push(<div key={key++} className="my-3 h-px" style={{ background: "var(--border)" }} />);
      i++;
      continue;
    }
    if (/^#{2,4}\s/.test(line.trim())) {
      blocks.push(
        <p key={key++} className="text-[13px] font-bold mt-3 mb-1" style={{ color: "var(--text-1)" }}>
          <InlineMd text={line.trim().replace(/^#{2,4}\s/, "")} />
        </p>,
      );
      i++;
      continue;
    }
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={key++} className="my-1.5 space-y-1 pl-4" style={{ listStyle: "disc" }}>
          {items.map((it, j) => (
            <li key={j} className="text-[13px] leading-relaxed" style={{ color: "var(--text-1)" }}>
              <InlineMd text={it} />
            </li>
          ))}
        </ul>,
      );
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        <ol key={key++} className="my-1.5 space-y-1 pl-4" style={{ listStyle: "decimal" }}>
          {items.map((it, j) => (
            <li key={j} className="text-[13px] leading-relaxed" style={{ color: "var(--text-1)" }}>
              <InlineMd text={it} />
            </li>
          ))}
        </ol>,
      );
      continue;
    }
    if (line.trim() === "") {
      i++;
      continue;
    }
    // paragraph: accumulate until blank
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() !== "" && !lines[i].trim().startsWith("|") && !/^#{2,4}\s|^---+$|^\s*[-*•]\s+|^\s*\d+\.\s+/.test(lines[i].trim())) {
      para.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={key++} className="text-[13px] leading-relaxed my-1.5" style={{ color: "var(--text-1)" }}>
        <InlineMd text={para.join(" ")} />
      </p>,
    );
  }
  return <div>{blocks}</div>;
}

/* ---------- the card ---------- */

const PROGRESS_STEPS = [
  "Reading your question…",
  "Pulling from your Tally data…",
  "Checking the knowledge base…",
  "Verifying every figure…",
];

export default function RikoBrainCard({ question }: { question: string }) {
  const [result, setResult] = useState<BrainAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [showTrace, setShowTrace] = useState(false);
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const tick = setInterval(() => setStep((s) => Math.min(s + 1, PROGRESS_STEPS.length - 1)), 1700);
    // conversationId lets the brain see this thread's prior turns, so
    // follow-ups ("and last month?") resolve against earlier questions.
    askRikoBrain(question, { conversationId: getActiveId() ?? undefined })
      .then((r) => {
        setResult(r);
        // Publish to the desktop canvas (BrainResultPanel) + canvas-gating
        // in chat.tsx. Caches the result so the panel — which mounts only
        // after this fires — can seed from it. hasVisuals opens the canvas.
        publishBrainResult({
          question,
          answer: r.answer,
          insights: r.insights,
          visuals: r.visuals,
          deterministic: r.deterministic,
        });
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Something went wrong"))
      .finally(() => clearInterval(tick));
    return () => clearInterval(tick);
  }, [question]);

  if (error) {
    return (
      <div className="rounded-xl px-4 py-3" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
        <p className="text-[13px]" style={{ color: "var(--text-2)" }}>
          I couldn't reach your live data just now ({error}). Try again in a moment.
        </p>
      </div>
    );
  }

  if (!result) {
    return (
      <div className="rounded-xl px-4 py-3 flex items-center gap-2.5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
        <span className="inline-block w-3.5 h-3.5 rounded-full border-2 border-t-transparent animate-spin" style={{ borderColor: "var(--green)", borderTopColor: "transparent" }} />
        <p className="text-[12px] font-medium" style={{ color: "var(--text-2)" }}>
          {PROGRESS_STEPS[step]}
        </p>
      </div>
    );
  }

  const t = result.trace;
  const okTools = t.toolRuns.filter((r) => r.ok);
  const kbCount = t.kbStatic.length + t.kbCustomer.length;
  const guard = t.validator;

  return (
    <div className="rounded-xl overflow-hidden" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      {/* provenance strip */}
      <div className="flex items-center gap-2 px-4 pt-3 flex-wrap">
        <span
          className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full"
          style={
            result.deterministic
              ? { background: "color-mix(in srgb, var(--green) 14%, transparent)", color: "var(--green)" }
              : { background: "color-mix(in srgb, #d97706 14%, transparent)", color: "#b45309" }
          }
        >
          <Sparkles size={10} />
          {result.deterministic ? "Straight from your data" : "AI summary · figures verified"}
        </span>
        {okTools.length > 0 && (
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold" style={{ color: "var(--text-3)" }}>
            <Database size={10} />
            {okTools.length} source{okTools.length === 1 ? "" : "s"}
          </span>
        )}
        {kbCount > 0 && (
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold" style={{ color: "var(--text-3)" }}>
            <BookOpen size={10} />
            {kbCount} knowledge note{kbCount === 1 ? "" : "s"}
          </span>
        )}
        {guard.unprovenFigures.length === 0 ? (
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold" style={{ color: "var(--green)" }}>
            <ShieldCheck size={10} />
            every figure traced
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold" style={{ color: "#b45309" }}>
            <ShieldAlert size={10} />
            {guard.replaced ? "summary replaced with verified data" : `${guard.unprovenFigures.length} figure(s) flagged`}
          </span>
        )}
      </div>

      {/* answer */}
      <div className="px-4 py-3">
        <BrainMarkdown text={result.answer} />
      </div>

      {/* insights — code-computed, shown inline on every viewport */}
      {result.insights.length > 0 && (
        <div className="px-4 pb-3">
          <InsightList insights={result.insights} />
        </div>
      )}

      {/* visuals: inline on mobile (no canvas there); on desktop they
          render in the right-hand panel, so show a pointer instead. */}
      {result.visuals.length > 0 && (
        <>
          <div className="px-4 pb-3 md:hidden">
            <BrainVisualStack visuals={result.visuals} />
          </div>
          <div
            className="hidden md:flex items-center gap-1.5 mx-4 mb-3 px-3 py-1.5 rounded-lg text-[11px] font-semibold"
            style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-3)" }}
          >
            <PanelRight size={12} style={{ color: "var(--green)" }} />
            {result.visuals.length} chart{result.visuals.length === 1 ? "" : "s"} in the side panel — export or share from there
          </div>
        </>
      )}

      {/* why this answer */}
      <button
        onClick={() => setShowTrace(!showTrace)}
        className="w-full flex items-center gap-1.5 px-4 py-2 text-[11px] font-semibold cursor-pointer"
        style={{ color: "var(--text-3)", borderTop: "1px solid var(--border)", background: "var(--bg-primary)" }}
      >
        {showTrace ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        Why this answer · {t.totalMs < 1000 ? `${t.totalMs}ms` : `${(t.totalMs / 1000).toFixed(1)}s`}
      </button>
      {showTrace && (
        <div className="px-4 pb-3 pt-1 space-y-2" style={{ background: "var(--bg-primary)" }}>
          {t.toolRuns.length > 0 && (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide mb-1" style={{ color: "var(--text-3)" }}>
                Data pulled (read-only from Tally)
              </p>
              {t.toolRuns.map((r) => (
                <p key={r.tool} className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                  {r.ok ? "✓" : "✗"} <code className="text-[10px]">{r.fn}</code> · {r.rowCount} row{r.rowCount === 1 ? "" : "s"} · {r.ms}ms
                  {r.error ? ` · ${r.error}` : ""}
                </p>
              ))}
            </div>
          )}
          {(t.kbStatic.length > 0 || t.kbCustomer.length > 0) && (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide mb-1" style={{ color: "var(--text-3)" }}>
                Knowledge consulted (kept separate from your figures)
              </p>
              {t.kbStatic.map((h, i) => (
                <p key={`s${i}`} className="text-[11px]" style={{ color: "var(--text-2)" }}>
                  📘 Accounting canon · {h.title} · {(h.similarity * 100).toFixed(0)}% match
                </p>
              ))}
              {t.kbCustomer.map((h, i) => (
                <p key={`c${i}`} className="text-[11px]" style={{ color: "var(--text-2)" }}>
                  🗂 Your notes · {h.title} · {(h.similarity * 100).toFixed(0)}% match
                </p>
              ))}
            </div>
          )}
          <p className="text-[10px]" style={{ color: "var(--text-3)" }}>
            Planner: {t.planner} · {t.synthesis.used ? `synthesis: ${t.synthesis.model} (${t.synthesis.ms}ms)` : "no AI synthesis — rendered directly from tool results"} ·
            guard checked {guard.provenanceCount} values
          </p>
        </div>
      )}
    </div>
  );
}
