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
import { ChevronDown, ChevronRight, Database, BookOpen, ShieldCheck, ShieldAlert, Sparkles, PanelRight, Check, ScanSearch, Globe, FileText, HelpCircle } from "lucide-react";
import { askRikoBrain, type BrainAnswer, type BrainAction, type BrainStep, type KbHit } from "@/lib/riko-brain";
import { TraceableValue } from "@/components/work/traceable-value";
import { getActiveId } from "@/lib/use-chat-history";
import { IS_CLIENT_MODE } from "@/lib/feature-flags";
import { publishBrainResult, BrainVisualStack } from "@/components/ui/brain-visuals";
import { InsightList } from "@/components/ui/brain-result-panel";

/* ---------- mini-markdown (exactly the subset riko-brain emits) ----------
   **bold**, _italic_, ### headings, - lists, | tables |, --- separators.
   Deterministic, no library. (Inline KB citations are not rendered — the brain
   strips them from the body; sources live in the "Why this answer" trace.) */

function InlineMd({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|_[^_]+_)/g);
  return (
    <>
      {parts.map((p, i) => {
        if (/^\*\*[^*]+\*\*$/.test(p)) return <strong key={i}>{p.slice(2, -2)}</strong>;
        if (/^_[^_]+_$/.test(p) && p.length > 2) return <em key={i}>{p.slice(1, -1)}</em>;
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

/** Status glyph for a live brain step: spinner (active), green check (done),
 *  muted dot (skipped/not needed). */
function StepGlyph({ status }: { status: BrainStep["status"] }) {
  if (status === "active") {
    return (
      <span
        className="inline-block w-3.5 h-3.5 rounded-full border-2 border-t-transparent animate-spin flex-shrink-0"
        style={{ borderColor: "var(--green)", borderTopColor: "transparent" }}
      />
    );
  }
  if (status === "skipped") {
    return <span className="inline-block w-3.5 h-3.5 flex-shrink-0 text-center" style={{ color: "var(--text-4)" }}>–</span>;
  }
  return <Check size={14} style={{ color: "var(--green)", flexShrink: 0 }} />;
}

/* Contextual follow-up chips, keyed by the brain tool that actually ran on
   this answer. Each chip is itself a question the brain answers live (or
   honestly NAs) — so the chips stay relevant to what was just shown AND
   map from the DB, never mock. A small DEFAULT set backs any answer whose
   tools aren't mapped, so every real answer offers a next step. */
const FOLLOWUPS_BY_TOOL: Record<string, string[]> = {
  payables: ["Who's overdue past 90 days?", "What's my cash runway?"],
  receivables: ["Who's overdue past 90 days?", "Revenue trend this year"],
  overdue_bills: ["Who do I owe?", "What's my cash runway?"],
  top_customers: ["Which customers might churn?", "Revenue trend this year"],
  customer_ltv: ["Top customers by revenue", "Returns by channel"],
  monthly_sales: ["Top customers by revenue", "Expense breakdown"],
  sales_total: ["Revenue trend this year", "Top customers by revenue"],
  cash_position: ["What's my cash runway?", "Who do I owe?"],
  monthly_cashflow: ["Revenue trend this year", "Who owes me money?"],
  expenses: ["Revenue trend this year", "What's my cash runway?"],
  credit_notes: ["Top customers by revenue", "Revenue trend this year"],
  profit_loss: ["Expense breakdown", "Revenue trend this year"],
};
const DEFAULT_FOLLOWUPS = [
  "Revenue trend this year",
  "Who owes me money?",
  "What's my cash runway?",
];

/* Render a tool run's RPC arguments as compact key=value chips for the "Why
   this answer" trace. Drops the always-present company id (internal noise) and
   null/empty params, and strips the p_ prefix so the reader sees
   `start_date 2024-04-01` rather than `p_start_date`. Objects (rare) stringify. */
function formatArgs(args: Record<string, unknown>): { k: string; v: string }[] {
  return Object.entries(args)
    .filter(([k, v]) => k !== "p_company_id" && v !== null && v !== undefined && v !== "")
    .map(([k, v]) => ({
      k: k.replace(/^p_/, ""),
      v: typeof v === "object" ? JSON.stringify(v) : String(v),
    }));
}

export default function RikoBrainCard({
  question,
  initialResult = null,
  onResult,
  onAction,
  dataOnly = false,
}: {
  question: string;
  /** cached answer from a restored conversation — when present the card renders
   *  it and does NOT re-run the brain (no repeat LLM/RPC calls or credit spend) */
  initialResult?: BrainAnswer | null;
  /** fired once when a fresh run finishes, so chat can cache the result on the message */
  onResult?: (r: BrainAnswer) => void;
  /** when the router recognises a report/workflow request, the card hands it
   *  back so chat can launch the real procedure instead of showing a data answer */
  onAction?: (a: BrainAction) => void;
  /** force a DATA answer, skipping the router's action routing — used by chat's
   *  "Just answer in chat" so a run-command resolves to data instead of stalling */
  dataOnly?: boolean;
}) {
  const [result, setResult] = useState<BrainAnswer | null>(initialResult);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [steps, setSteps] = useState<BrainStep[]>([]);
  const [showTrace, setShowTrace] = useState(false);
  const ran = useRef(false);
  // keep the latest callbacks without re-running the one-shot effect
  const onActionRef = useRef(onAction);
  const onResultRef = useRef(onResult);
  useEffect(() => {
    onActionRef.current = onAction;
    onResultRef.current = onResult;
  });

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    // Restored from a cached conversation → render the saved answer; never re-run
    // the brain (that would repeat LLM/RPC calls + credit spend). Re-publish to the
    // canvas, but do NOT replay an action (it would relaunch a procedure on reopen).
    if (initialResult) {
      if (!initialResult.action) {
        publishBrainResult({
          question,
          answer: initialResult.answer,
          insights: initialResult.insights,
          visuals: initialResult.visuals,
          deterministic: initialResult.deterministic,
        });
      }
      return;
    }
    const tick = setInterval(() => setStep((s) => Math.min(s + 1, PROGRESS_STEPS.length - 1)), 1700);
    // Live step-log: the brain emits each analysis step as its phase completes,
    // so the user watches the real work (plan → compute → check rules → write →
    // verify) instead of a generic spinner. Update each step in place by id.
    const onStep = (s: BrainStep) =>
      setSteps((prev) => {
        const i = prev.findIndex((p) => p.id === s.id);
        if (i === -1) return [...prev, s];
        const next = prev.slice();
        next[i] = s;
        return next;
      });
    // conversationId lets the brain see this thread's prior turns, so
    // follow-ups ("and last month?") resolve against earlier questions.
    askRikoBrain(question, { conversationId: getActiveId() ?? undefined, onStep, dataOnly })
      .then((r) => {
        // Graceful fallback: if the router decides this is a skill/workflow, DON'T
        // hand off to a hanging "Starting…" card. Skills launch from the classifier
        // offer / Library — never from a chat answer. Re-run the same question in
        // data-only mode so the user always gets a real answer in chat instead of
        // a stall. (onAction kept for callers that still want the signal.)
        if (r.action) {
          onActionRef.current?.(r.action);
          // Keep the live step-log running on the fallback re-run too — without
          // onStep the whole second brain pass emits nothing and the card sits on
          // the first run's frozen checks. Same ids re-emit and update in place.
          askRikoBrain(question, { conversationId: getActiveId() ?? undefined, onStep, dataOnly: true })
            .then((r2) => {
              setResult(r2);
              onResultRef.current?.(r2);
              if (!r2.action) {
                publishBrainResult({
                  question,
                  answer: r2.answer,
                  insights: r2.insights,
                  visuals: r2.visuals,
                  deterministic: r2.deterministic,
                });
              }
            })
            .catch((e) => setError(e instanceof Error ? e.message : "Something went wrong"));
          return;
        }
        setResult(r);
        onResultRef.current?.(r); // cache on the chat message so reopening doesn't re-run
        // Publish to the desktop canvas (BrainResultPanel) + canvas-gating in chat.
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
    // Reveal the real analysis steps as each phase completes; until the first
    // step arrives, fall back to the generic opener so the card never sits blank.
    return (
      <div className="rounded-xl px-4 py-3" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
        {steps.length === 0 ? (
          <div className="flex items-center gap-2.5">
            <span className="inline-block w-3.5 h-3.5 rounded-full border-2 border-t-transparent animate-spin" style={{ borderColor: "var(--green)", borderTopColor: "transparent" }} />
            <p className="text-[12px] font-medium" style={{ color: "var(--text-2)" }}>
              {PROGRESS_STEPS[step]}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {steps.map((s) => (
              <div key={s.id} className="flex items-center gap-2.5">
                <StepGlyph status={s.status} />
                <p
                  className="text-[12px] font-medium"
                  style={{ color: s.status === "active" ? "var(--text-1)" : "var(--text-3)" }}
                >
                  {s.label}
                </p>
              </div>
            ))}
            {/* Bridge the gaps between phases: the brain does real async work
               (companion-tool selection after planning, chart+synthesis prep
               after the tools run) during which NO step is active, so the list
               of settled checks looks frozen. Whenever the answer isn't ready
               and nothing is active, show a live spinner so the card always
               reads as "still working", never stuck. Label reflects where we
               are: tools not chosen yet → getting the data ready; tools done →
               analysing what came back. */}
            {!steps.some((s) => s.status === "active") && (
              <div className="flex items-center gap-2.5">
                <span
                  className="inline-block w-3.5 h-3.5 rounded-full border-2 border-t-transparent animate-spin flex-shrink-0"
                  style={{ borderColor: "var(--green)", borderTopColor: "transparent" }}
                />
                <p className="text-[12px] font-medium" style={{ color: "var(--text-1)" }}>
                  {steps.some((s) => s.id.startsWith("compute:")) ? "Analyzing the results…" : "Getting the data ready…"}
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // The brain needs one more detail before it can answer (A3). Show the question
  // as a clean prompt — no provenance strip / follow-up chips, which would read
  // oddly on a question. The user's next message resumes the original ask (the
  // brain pairs it with the pending plan by conversation id).
  if (result.clarify) {
    return (
      <div className="rounded-xl px-4 py-3 flex items-start gap-2.5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
        <HelpCircle size={14} style={{ color: "var(--green)", marginTop: 2, flexShrink: 0 }} />
        <div className="flex flex-col gap-1">
          <BrainMarkdown text={result.clarify.question} />
          <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
            Reply with the name and I&apos;ll pick up where we left off.
          </p>
        </div>
      </div>
    );
  }

  // Router handed off to a procedure — chat appends the procedure card below;
  // this is just the brief "starting…" acknowledgement.
  if (result.action) {
    return (
      <div className="rounded-xl px-4 py-3 flex items-center gap-2.5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
        <Sparkles size={13} style={{ color: "var(--green)" }} />
        <p className="text-[12px] font-medium" style={{ color: "var(--text-2)" }}>
          Starting {result.action.slug.replace(/-/g, " ")}…
        </p>
      </div>
    );
  }

  const t = result.trace;
  const okTools = t.toolRuns.filter((r) => r.ok);
  const kbCount = t.kbStatic.length + t.kbAdvisory.length + t.kbCustomer.length;
  const guard = t.validator;

  // Contextual follow-up chips, built from the tools that actually ran on
  // this answer. Each routes back through the brain (riko:ask-riko), so the
  // chips stay relevant to what was shown AND resolve live — never mock.
  // Only shown when a real answer came back (okTools > 0); an NA answer
  // offers no chips.
  const followUps = (() => {
    const qn = question.trim().toLowerCase();
    const seen = new Set<string>();
    const out: string[] = [];
    const push = (s: string) => {
      const k = s.trim().toLowerCase();
      if (k && k !== qn && !seen.has(k)) {
        seen.add(k);
        out.push(s);
      }
    };
    for (const r of okTools) for (const f of FOLLOWUPS_BY_TOOL[r.tool] ?? []) push(f);
    for (const f of DEFAULT_FOLLOWUPS) push(f);
    return out.slice(0, 3);
  })();

  return (
    <div className="rounded-xl overflow-hidden" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      {/* provenance strip */}
      <div className="flex items-center gap-2 px-4 pt-3 flex-wrap">
        <span
          className="inline-flex items-center gap-1 text-[12px] font-bold px-2 py-0.5 rounded-full"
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
          <span className="inline-flex items-center gap-1 text-[12px] font-semibold" style={{ color: "var(--text-3)" }}>
            <Database size={10} />
            {okTools.length} source{okTools.length === 1 ? "" : "s"}
          </span>
        )}
        {kbCount > 0 && (
          <span className="inline-flex items-center gap-1 text-[12px] font-semibold" style={{ color: "var(--text-3)" }}>
            <BookOpen size={10} />
            {kbCount} knowledge note{kbCount === 1 ? "" : "s"}
          </span>
        )}
        {guard.unprovenFigures.length === 0 ? (
          <span className="inline-flex items-center gap-1 text-[12px] font-semibold" style={{ color: "var(--green)" }}>
            <ShieldCheck size={10} />
            every figure traced
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-[12px] font-semibold" style={{ color: "#b45309" }}>
            <ShieldAlert size={10} />
            {guard.replaced ? "summary replaced with verified data" : `${guard.unprovenFigures.length} figure(s) flagged`}
          </span>
        )}
      </div>

      {/* answer */}
      <div className="px-4 py-3">
        <BrainMarkdown text={result.answer} />
      </div>

      {/* insights — code-computed, shown inline on every viewport (the answer's
          actual read; light enough to always keep on the card). The right-hand
          panel is charts-only, so these are not duplicated there. */}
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
            className="hidden md:flex items-center gap-1.5 mx-4 mb-3 px-3 py-1.5 rounded-lg text-[12px] font-semibold"
            style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-3)" }}
          >
            <PanelRight size={12} style={{ color: "var(--green)" }} />
            {result.visuals.length} chart{result.visuals.length === 1 ? "" : "s"} in the side panel — export or share from there
          </div>
        </>
      )}

      {/* contextual follow-ups — live (route back through the brain), never
          mock. Derived from the tools that actually answered this question. */}
      {okTools.length > 0 && followUps.length > 0 && (
        <div className="px-4 pb-3 flex flex-wrap items-center gap-1.5">
          <span
            className="text-[12px] font-bold uppercase tracking-wide mr-0.5"
            style={{ color: "var(--text-4)" }}
          >
            Ask next
          </span>
          {followUps.map((q) => (
            <button
              key={q}
              onClick={() =>
                window.dispatchEvent(new CustomEvent("riko:ask-riko", { detail: q }))
              }
              className="text-[12px] font-semibold px-2.5 py-1 rounded-full cursor-pointer transition-opacity hover:opacity-80"
              style={{
                background: "var(--bg-primary)",
                color: "var(--text-2)",
                border: "1px solid var(--border)",
              }}
            >
              {q}
            </button>
          ))}
        </div>
      )}

      {/* why this answer — DEV ONLY. Lists raw RPC fn names + planner/synthesis
          internals; hidden in client mode so we don't expose our functions to
          customers. The top provenance strip stays (sources count +
          every-figure-traced) = trust without the internals. */}
      {!IS_CLIENT_MODE && (<>
      <button
        onClick={() => setShowTrace(!showTrace)}
        className="w-full flex items-center gap-1.5 px-4 py-2 text-[12px] font-semibold cursor-pointer"
        style={{ color: "var(--text-3)", borderTop: "1px solid var(--border)", background: "var(--bg-primary)" }}
      >
        {showTrace ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        Why this answer · {t.totalMs < 1000 ? `${t.totalMs}ms` : `${(t.totalMs / 1000).toFixed(1)}s`}
      </button>
      {showTrace && (
        <div className="px-4 pb-3 pt-1 space-y-2" style={{ background: "var(--bg-primary)" }}>
          {t.derivations && t.derivations.length > 0 && (
            <div>
              <p className="text-[12px] font-bold uppercase tracking-wide mb-1" style={{ color: "var(--text-3)" }}>
                How each figure was derived
              </p>
              <div className="flex flex-col gap-0.5">
                {t.derivations.map((d, i) => (
                  <p key={`d${i}`} className="text-[12px] leading-relaxed flex items-center gap-1.5" style={{ color: "var(--text-2)" }}>
                    <ScanSearch size={11} style={{ color: "var(--text-4)", flexShrink: 0 }} />
                    <span style={{ color: "var(--text-3)" }}>{d.label}:</span>
                    <TraceableValue value={d.value} trace={d} />
                  </p>
                ))}
              </div>
            </div>
          )}
          {t.toolRuns.length > 0 && (
            <div>
              <p className="text-[12px] font-bold uppercase tracking-wide mb-1" style={{ color: "var(--text-3)" }}>
                Data pulled (read-only from Tally)
              </p>
              {t.toolRuns.map((r, i) => {
                const params = formatArgs(r.args);
                // Why this tool ran the way it did — same-tool repeats are the
                // comparison clone / enrichment companion / per-entity fan-out.
                const ctx: string[] = [];
                if (r.isComparison) ctx.push("prior-period comparison");
                else if (r.isCompanion) ctx.push("enrichment companion");
                if (r.forEntity) ctx.push(`scoped to ${r.forEntity}`);
                if (r.coverageShift) ctx.push(`asked ${r.coverageShift.asked} (no data) → showed ${r.coverageShift.shown}`);
                return (
                  <div key={`tr${i}`} className="text-[12px] leading-relaxed mb-1" style={{ color: "var(--text-2)" }}>
                    <p>
                      {r.ok ? "✓" : "✗"} <code className="text-[12px]">{r.fn}</code> · {r.rowCount} row{r.rowCount === 1 ? "" : "s"} · {r.ms}ms
                      {r.error ? ` · ${r.error}` : ""}
                    </p>
                    {params.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-0.5 ml-4">
                        {params.map((p) => (
                          <span
                            key={p.k}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[11px]"
                            style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
                          >
                            <span style={{ color: "var(--text-4)" }}>{p.k}</span>
                            <span style={{ color: "var(--text-2)" }}>{p.v}</span>
                          </span>
                        ))}
                      </div>
                    )}
                    {ctx.length > 0 && (
                      <p className="ml-4 mt-0.5 text-[11px]" style={{ color: "var(--text-4)" }}>
                        {ctx.join(" · ")}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {(t.kbStatic.length > 0 || t.kbAdvisory.length > 0 || t.kbCustomer.length > 0) && (
            <div>
              <p className="text-[12px] font-bold uppercase tracking-wide mb-1" style={{ color: "var(--text-3)" }}>
                Knowledge consulted (kept separate from your figures)
              </p>
              {[...t.kbStatic, ...t.kbAdvisory, ...t.kbCustomer].map((h, i) => {
                const isWeb = h.sourceUri?.startsWith("http") ?? false;
                const Icon = isWeb ? Globe : FileText;
                return (
                  <p key={i} className="text-[12px] flex items-start gap-1.5" style={{ color: "var(--text-2)", wordBreak: "break-word" }}>
                    <Icon size={12} className="shrink-0 mt-[3px]" style={{ color: "var(--text-3)" }} />
                    <span><KbSourceLabel hit={h} /> · {(h.similarity * 100).toFixed(0)}% match</span>
                  </p>
                );
              })}
            </div>
          )}
          <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
            Planner: {t.planner}{t.planCacheHit ? " (cached plan)" : ""}
            {t.repairs && t.repairs.length > 0 ? ` · repaired: ${t.repairs.join(", ")}` : ""}
            {t.replan ? ` · re-planned (${t.replan.stage}): ${t.replan.from.join(", ")} → ${t.replan.to.join(", ")}` : ""} · {t.synthesis.used ? `synthesis: ${t.synthesis.model} (${t.synthesis.ms}ms)` : "no AI synthesis — rendered directly from tool results"} ·
            guard checked {guard.provenanceCount} values
          </p>
          <button
            onClick={() => navigator.clipboard?.writeText(JSON.stringify(t, null, 2))}
            className="text-[11px] font-semibold px-2 py-1 rounded cursor-pointer transition-opacity hover:opacity-80"
            style={{ color: "var(--text-3)", border: "1px solid var(--border)", background: "var(--bg-surface)" }}
          >
            Copy full trace (JSON)
          </button>
        </div>
      )}
      </>)}
    </div>
  );
}

/** A KB hit's title, rendered as a link to the source document when one is
 *  known (presign-redirect for S3 docs, the page URL for web sources), so the
 *  user can open the actual source from "Why this answer". Falls back to plain
 *  text when the source isn't fetchable (e.g. a custom-document note). */
function KbSourceLabel({ hit }: { hit: KbHit }) {
  if (!hit.sourceHref) return <>{hit.title}</>;
  return (
    <a
      href={hit.sourceHref}
      target="_blank"
      rel="noopener noreferrer"
      className="underline cursor-pointer"
      style={{ color: "var(--green)" }}
      title="Open source document"
    >
      {hit.title}
    </a>
  );
}
