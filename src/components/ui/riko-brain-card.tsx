"use client";

/* ═══════════════════════════════════════════════════════════════
   RikoBrainCard — the live-answer widget for chat.

   Renders one riko-brain run as a chat message: progress → answer
   (deterministic tables or guarded synthesis) → "Why this answer"
   trace disclosure (tools called, KB hits per scope, validator).
   Self-managing like ChatProcedureLaunch: the message only carries
   the question; this card runs the pipeline on mount.
   ═══════════════════════════════════════════════════════════════ */

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Database, BookOpen, ShieldCheck, ShieldAlert, Sparkles, PanelRight, Check, ScanSearch, Globe, FileText, HelpCircle, Copy, Braces, Timer, GitBranch, Compass, Info } from "lucide-react";
import { askRikoBrain, type BrainAnswer, type BrainAction, type BrainStep, type KbHit } from "@/lib/riko-brain";
import { TraceableValue } from "@/components/work/traceable-value";
import { getActiveId, getSessionAttachments } from "@/lib/use-chat-history";
import { IS_CLIENT_MODE } from "@/lib/feature-flags";
import { publishBrainResult, BrainVisualStack, BrainTableStack, BRAIN_OPEN_PANEL_EVENT, type BrainResultDetail } from "@/components/ui/brain-visuals";
import { InsightList } from "@/components/ui/brain-result-panel";
import { downloadTableAsPdf } from "@/components/ui/chart-export";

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

/* ---------- DEV-only trace helpers (never rendered in client mode) ---------- */

/** ms → "820ms" / "1.4s" — matches the toggle button's own formatting. */
function fmtMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

/** Section heading used throughout the trace (uppercase micro-label). */
function TraceHead({ children }: { children: ReactNode }) {
  return (
    <p className="text-[12px] font-bold uppercase tracking-wide mb-1" style={{ color: "var(--text-3)" }}>
      {children}
    </p>
  );
}

/** Copy-to-clipboard button with a transient "Copied" state. */
function CopyBtn({ text, label = "Copy", className = "" }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      onClick={() => {
        navigator.clipboard?.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
      className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded cursor-pointer transition-opacity hover:opacity-80 ${className}`}
      style={{ color: "var(--text-3)", border: "1px solid var(--border)", background: "var(--bg-surface)" }}
    >
      {done ? <Check size={11} /> : <Copy size={11} />}
      {done ? "Copied" : label}
    </button>
  );
}

/** Self-managing collapsible row — keeps its (potentially large) body out of the
 *  DOM until opened, so a multi-KB raw prompt costs nothing until inspected. */
function Disclosure({ label, children, defaultOpen = false }: { label: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <button
        onClick={() => setOpen(!open)}
        className="w-full flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer text-left py-0.5"
        style={{ color: "var(--text-2)" }}
      >
        {open ? <ChevronDown size={11} style={{ flexShrink: 0 }} /> : <ChevronRight size={11} style={{ flexShrink: 0 }} />}
        {label}
      </button>
      {open && <div className="mt-1">{children}</div>}
    </div>
  );
}

/** Render a value as indented JSON, but EXPAND multiline string values into real
 *  line breaks instead of escaped "\n" — the request bodies carry long prompt
 *  strings (`system` / `message`) that are unreadable when escaped. This is a dev
 *  trace, so readability wins over strict re-parseable JSON. Short/one-line
 *  strings stay quoted on their line; scalars/objects/arrays nest normally. */
function expandJson(value: unknown, level = 0): string {
  const pad = "  ".repeat(level);
  const padIn = "  ".repeat(level + 1);
  if (value === null) return "null";
  const kind = typeof value;
  if (kind === "number" || kind === "boolean") return String(value);
  if (kind === "string") {
    const s = value as string;
    if (!s.includes("\n")) return JSON.stringify(s); // single line → normal quoted string
    // multiline → opening quote, raw lines (indented one level), closing quote
    const body = s.split("\n").map((ln) => padIn + ln).join("\n");
    return `"\n${body}\n${pad}"`;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return `[\n${value.map((v) => padIn + expandJson(v, level + 1)).join(",\n")}\n${pad}]`;
  }
  if (kind === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return "{}";
    return `{\n${entries.map(([k, v]) => `${padIn}${JSON.stringify(k)}: ${expandJson(v, level + 1)}`).join(",\n")}\n${pad}}`;
  }
  return JSON.stringify(value ?? null);
}

/** Pretty-print a captured payload for the trace. Objects (the request bodies)
 *  expand directly; a response captured as a STRING may itself be JSON (the
 *  planner returns JSON) — parse then expand it, else show the prose verbatim
 *  (prose already carries real newlines). */
function prettyJson(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") {
    const s = value.trim();
    if (s.startsWith("{") || s.startsWith("[")) {
      try {
        return expandJson(JSON.parse(s));
      } catch {
        /* not clean JSON (code fences / leading prose) — show raw, honestly */
      }
    }
    return value;
  }
  return expandJson(value);
}

/** A raw LLM payload (request/response) — collapsed by default; shows a char
 *  count + copy button; renders pretty-printed JSON/text in a box that scrolls
 *  both axes so long prompts stay readable without stretching the card. */
function RawPayload({ label, value }: { label: string; value: unknown }) {
  if (value === undefined || value === null) return null;
  const text = prettyJson(value);
  return (
    <Disclosure
      label={
        <span className="flex items-center gap-1.5">
          <Braces size={11} style={{ color: "var(--text-4)", flexShrink: 0 }} />
          {label}
          <span style={{ color: "var(--text-4)" }}>· {text.length.toLocaleString()} chars</span>
        </span>
      }
    >
      <div className="flex flex-col gap-1 ml-4">
        <CopyBtn text={text} label="Copy" className="self-start" />
        <pre
          className="text-[11px] leading-relaxed p-2 rounded font-mono"
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border)",
            color: "var(--text-2)",
            maxHeight: 360,
            overflow: "auto",
            whiteSpace: "pre",
            tabSize: 2,
          }}
        >
          {text}
        </pre>
      </div>
    </Disclosure>
  );
}

import type { SessionAttachmentSummary } from "@/lib/use-chat-history";

/* The bridge between a chat card and the right-hand canvas. On desktop it's a
 *  clickable pill that force-opens the panel showing THIS card's charts + full
 *  table (re-published on click, so scrolling back to an old answer restores its
 *  own result). On mobile there is no canvas, so the charts render inline and
 *  the full table sits behind a "View full table" disclosure with its own PDF
 *  download. */
function PanelPointer({ question, result }: { question: string; result: BrainAnswer }) {
  const [showTable, setShowTable] = useState(false);
  const tables = result.tables ?? [];
  const nCharts = result.visuals.length;
  const hasCharts = nCharts > 0;
  const hasTables = tables.length > 0;
  if (!hasCharts && !hasTables) return null;

  const openPanel = () => {
    const detail: BrainResultDetail = {
      question,
      answer: result.answer,
      insights: result.insights,
      visuals: result.visuals,
      tables,
      deterministic: result.deterministic,
    };
    window.dispatchEvent(new CustomEvent(BRAIN_OPEN_PANEL_EVENT, { detail }));
  };

  const pillText = hasCharts && hasTables
    ? `${nCharts} chart${nCharts === 1 ? "" : "s"} + full table in the side panel`
    : hasCharts
      ? `${nCharts} chart${nCharts === 1 ? "" : "s"} in the side panel — export or share from there`
      : "Open the full table in the side panel";

  const downloadTable = async () => {
    await downloadTableAsPdf(tables, `riko-${question.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "table"}-${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  return (
    <>
      {/* mobile: no canvas — render inline */}
      <div className="px-4 pb-3 md:hidden space-y-3">
        {hasCharts && <BrainVisualStack visuals={result.visuals} />}
        {hasTables && (
          <div className="space-y-2">
            <button
              onClick={() => setShowTable((s) => !s)}
              className="flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer"
              style={{ color: "var(--green)" }}
            >
              {showTable ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              {showTable ? "Hide full table" : `View full table (${tables.reduce((n, t) => n + t.rows.length, 0)} rows)`}
            </button>
            {showTable && (
              <>
                <BrainTableStack tables={tables} />
                <button
                  onClick={downloadTable}
                  className="flex items-center gap-1.5 text-[12px] font-semibold px-2.5 py-1.5 rounded-lg cursor-pointer"
                  style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-2)" }}
                >
                  <FileText size={12} style={{ color: "var(--green)" }} />
                  Download full table (PDF)
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* desktop: clickable pill → opens the canvas with this result */}
      <button
        onClick={openPanel}
        className="hidden md:flex items-center gap-1.5 mx-4 mb-3 px-3 py-1.5 rounded-lg text-[12px] font-semibold cursor-pointer transition-opacity hover:opacity-80"
        style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-3)" }}
        title="Show / hide the side panel"
      >
        <PanelRight size={12} style={{ color: "var(--green)" }} />
        {pillText}
        <ChevronRight size={12} style={{ marginLeft: "auto", color: "var(--text-4)" }} />
      </button>
    </>
  );
}

export default function RikoBrainCard({
  question,
  initialResult = null,
  onResult,
  onAction,
  dataOnly = false,
  sessionAttachments: sessionAttachmentsFromProp,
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
  /** Optional: attachments computed by the parent from CURRENT React state.
   *  Chat.tsx passes these to bypass a race with the localStorage module cache
   *  (which is updated by an effect that may lag the state that added the
   *  attachment). When absent, the card falls back to the module cache. */
  sessionAttachments?: SessionAttachmentSummary[];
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
          tables: initialResult.tables ?? [],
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
    askRikoBrain(question, {
      conversationId: getActiveId() ?? undefined,
      onStep,
      dataOnly,
      sessionAttachments: sessionAttachmentsFromProp ?? getSessionAttachments(getActiveId()),
    })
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
          askRikoBrain(question, {
              conversationId: getActiveId() ?? undefined,
              onStep,
              dataOnly: true,
              sessionAttachments: sessionAttachmentsFromProp ?? getSessionAttachments(getActiveId()),
            })
            .then((r2) => {
              setResult(r2);
              onResultRef.current?.(r2);
              if (!r2.action) {
                publishBrainResult({
                  question,
                  answer: r2.answer,
                  insights: r2.insights,
                  visuals: r2.visuals,
                  tables: r2.tables ?? [],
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
          tables: r.tables ?? [],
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

      {/* AI disclaimer — only for ungrounded fallback-API answers (no tool ran,
          no provenance guard), so the user knows to double-check the figures. */}
      {result.fromFallback && (
        <div className="px-4 pb-3">
          <p
            className="flex items-center gap-1.5 text-[12px]"
            style={{ color: "var(--text-3)" }}
          >
            <Info size={12} style={{ flexShrink: 0 }} />
            Riko is AI and can make mistakes. Please double-check the information.
          </p>
        </div>
      )}

      {/* insights — code-computed, shown inline on every viewport (the answer's
          actual read; light enough to always keep on the card). The right-hand
          panel is charts-only, so these are not duplicated there. */}
      {result.insights.length > 0 && (
        <div className="px-4 pb-3">
          <InsightList insights={result.insights} />
        </div>
      )}

      {/* visuals + full table: inline on mobile (no canvas there); on desktop
          they render in the right-hand panel, so show a CLICKABLE opener that
          re-publishes THIS card's result and force-opens the panel (so an older
          card in a long thread can restore its own charts + table). */}
      <PanelPointer question={question} result={result} />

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
          {/* what the planner understood — the raw question, its standalone rewrite
              (multi-turn intent folded in), the tools it chose, and the resolved
              window. The raw plan JSON below carries the full aspect decomposition. */}
          <div>
            <TraceHead>What the planner understood</TraceHead>
            <div className="flex flex-col gap-0.5 text-[12px] leading-relaxed" style={{ color: "var(--text-2)" }}>
              <p className="flex items-start gap-1.5">
                <Compass size={11} style={{ color: "var(--text-4)", flexShrink: 0, marginTop: 3 }} />
                <span><span style={{ color: "var(--text-3)" }}>Asked:</span> {t.question}</span>
              </p>
              {t.standaloneQuestion && t.standaloneQuestion.trim() !== t.question.trim() && (
                <p className="ml-[18px]"><span style={{ color: "var(--text-3)" }}>Read as:</span> {t.standaloneQuestion}</p>
              )}
              <p className="ml-[18px] flex flex-wrap items-center gap-x-1.5">
                <span style={{ color: "var(--text-3)" }}>Planner:</span> {t.planner}
                {t.planCacheHit ? <span style={{ color: "var(--text-4)" }}>· cached plan</span> : null}
                {t.conceptual ? <span style={{ color: "var(--text-4)" }}>· conceptual</span> : null}
                {t.answerPeriod?.label ? <span style={{ color: "var(--text-4)" }}>· window: {t.answerPeriod.label}</span> : null}
              </p>
              {t.plannedTools.length > 0 && (
                <div className="ml-[18px] flex flex-wrap items-center gap-1 mt-0.5">
                  <span style={{ color: "var(--text-3)" }}>Tools chosen:</span>
                  {t.plannedTools.map((tool) => (
                    <code
                      key={tool}
                      className="px-1.5 py-0.5 rounded font-mono text-[11px]"
                      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", color: "var(--text-2)" }}
                    >
                      {tool}
                    </code>
                  ))}
                </div>
              )}
            </div>
          </div>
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
                const body = h.content?.trim() ?? "";
                const label = (
                  <span className="flex items-start gap-1.5" style={{ wordBreak: "break-word" }}>
                    <Icon size={12} className="shrink-0" style={{ color: "var(--text-3)", marginTop: 2 }} />
                    <span><KbSourceLabel hit={h} /> · {(h.similarity * 100).toFixed(0)}% match</span>
                  </span>
                );
                // The full chunk body is in the trace — surface it on demand so the
                // dev can see exactly what text informed (or should have informed) the answer.
                return body ? (
                  <Disclosure key={i} label={label}>
                    <p className="ml-[18px] text-[11px] leading-relaxed whitespace-pre-wrap" style={{ color: "var(--text-3)", wordBreak: "break-word" }}>
                      {body}
                    </p>
                  </Disclosure>
                ) : (
                  <p key={i} className="text-[12px] py-0.5" style={{ color: "var(--text-2)" }}>{label}</p>
                );
              })}
            </div>
          )}
          {/* plan adjustments — only shown when the planner corrected itself or
              the one bounded re-plan hop fired (otherwise omitted, no noise). */}
          {((t.repairs && t.repairs.length > 0) || t.replan) && (
            <div>
              <TraceHead>Plan adjustments</TraceHead>
              {t.repairs && t.repairs.length > 0 && (
                <p className="text-[12px] flex items-start gap-1.5" style={{ color: "var(--text-2)" }}>
                  <GitBranch size={11} style={{ color: "var(--text-4)", flexShrink: 0, marginTop: 3 }} />
                  <span><span style={{ color: "var(--text-3)" }}>Repaired:</span> {t.repairs.join(", ")}</span>
                </p>
              )}
              {t.replan && (
                <p className="text-[12px] flex items-start gap-1.5" style={{ color: "var(--text-2)" }}>
                  <GitBranch size={11} style={{ color: "var(--text-4)", flexShrink: 0, marginTop: 3 }} />
                  <span>
                    <span style={{ color: "var(--text-3)" }}>Re-planned ({t.replan.stage}):</span>{" "}
                    {t.replan.from.join(", ") || "—"} → {t.replan.to.join(", ") || "—"}
                    {t.replan.reason ? <span style={{ color: "var(--text-4)" }}> · {t.replan.reason}</span> : null}
                  </span>
                </p>
              )}
            </div>
          )}
          {/* figure guard — what the provenance validator checked and withheld. */}
          <div>
            <TraceHead>Figure guard</TraceHead>
            <p className="text-[12px]" style={{ color: "var(--text-2)" }}>
              Checked {guard.provenanceCount} traceable value{guard.provenanceCount === 1 ? "" : "s"} against the answer.
              {guard.repaired ? " Dropped sentences with untraceable figures; kept the grounded ones." : ""}
              {guard.replaced ? " Withheld the AI summary and fell back to verified data." : ""}
              {!guard.repaired && !guard.replaced && guard.unprovenFigures.length === 0 ? " Every figure traced to source." : ""}
            </p>
            {guard.unprovenFigures.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 mt-0.5">
                <span className="text-[11px]" style={{ color: "var(--text-4)" }}>flagged:</span>
                {guard.unprovenFigures.map((f, i) => (
                  <span
                    key={`uf${i}`}
                    className="px-1.5 py-0.5 rounded font-mono text-[11px]"
                    style={{ background: "color-mix(in srgb, #d97706 12%, transparent)", color: "#b45309", border: "1px solid color-mix(in srgb, #d97706 30%, transparent)" }}
                  >
                    {f}
                  </span>
                ))}
              </div>
            )}
          </div>
          {/* timing breakdown — per-stage wall-clock, proportional to the total. */}
          {(() => {
            const toolsMs = t.toolRuns.reduce((s, r) => s + r.ms, 0);
            const stages = [
              { k: "plan", ms: t.planMs ?? 0 },
              { k: "tools", ms: toolsMs },
              { k: "knowledge", ms: t.kbMs },
              { k: "synthesis", ms: t.synthesis.ms ?? 0 },
              { k: "guard", ms: t.guardMs ?? 0 },
            ].filter((s) => s.ms > 0);
            if (stages.length === 0) return null;
            return (
              <div>
                <TraceHead>Timing</TraceHead>
                <div className="flex flex-col gap-0.5">
                  {stages.map((s) => (
                    <div key={s.k} className="flex items-center gap-2 text-[11px]" style={{ color: "var(--text-2)" }}>
                      <span className="w-16 shrink-0" style={{ color: "var(--text-3)" }}>{s.k}</span>
                      <div className="flex-1 h-1.5 rounded overflow-hidden" style={{ background: "var(--bg-surface)" }}>
                        <div className="h-full rounded" style={{ width: `${Math.min(100, (s.ms / Math.max(1, t.totalMs)) * 100)}%`, background: "var(--text-4)" }} />
                      </div>
                      <span className="w-12 text-right tabular-nums" style={{ color: "var(--text-3)" }}>{fmtMs(s.ms)}</span>
                    </div>
                  ))}
                  <div className="flex items-center gap-2 text-[11px] font-semibold mt-0.5" style={{ color: "var(--text-2)" }}>
                    <span className="w-16 shrink-0 flex items-center gap-1"><Timer size={11} style={{ color: "var(--text-4)" }} />total</span>
                    <div className="flex-1" />
                    <span className="w-12 text-right tabular-nums">{fmtMs(t.totalMs)}</span>
                  </div>
                </div>
              </div>
            );
          })()}
          <p className="text-[11px]" style={{ color: "var(--text-4)" }}>
            {t.synthesis.used
              ? `Synthesis: ${t.synthesis.model ?? "—"}${t.synthesis.ms != null ? ` · ${fmtMs(t.synthesis.ms)}` : ""}`
              : "No AI synthesis — rendered directly from tool results."}
          </p>
          {/* raw LLM payloads — the exact request bodies + raw replies for the
              planner and synthesis calls. Collapsed by default (the plan system
              prompt is multi-KB). DEV-ONLY: contains the proprietary planner guide
              and, in synthesis, customer KB text — never rendered in client mode. */}
          {(t.llmCalls?.plan || t.llmCalls?.synthesis) && (
            <div>
              <TraceHead>Raw LLM payloads</TraceHead>
              <div className="flex flex-col gap-1">
                <RawPayload label="Plan request" value={t.llmCalls?.plan?.request} />
                <RawPayload label="Plan response" value={t.llmCalls?.plan?.response} />
                <RawPayload label="Synthesis request" value={t.llmCalls?.synthesis?.request} />
                <RawPayload label="Synthesis response" value={t.llmCalls?.synthesis?.response} />
              </div>
              <p className="text-[11px] mt-1" style={{ color: "var(--text-4)" }}>
                Token counts / cache hits aren&apos;t returned by the chat proxy yet — model + latency only.
              </p>
            </div>
          )}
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
