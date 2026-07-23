/* ═══════════════════════════════════════════════════════════════
   riko-brain — the live chat orchestrator, modelled on the production
   chat system (CHAT_SYSTEM.md). One question in, one grounded answer
   out, with a full trace.

   Pipeline:  registry → plan → execute → auto-render →
              deterministic bypass | synthesis → provenance guard → trace

   The non-negotiable principle is Tool Result Fidelity: the LLM never
   computes a business figure. Every ₹ amount in an answer comes
   byte-for-byte from a tool result (or from deterministic code in this
   file — sums and tables are computed HERE, never by the model). The
   model only formats. A provenance validator scans the final text and
   flags or replaces anything it cannot trace to a tool value.

   Knowledge is two SEPARATE layers, combined only at answer time:
   - static KB  (Indian accounting / GST / TDS / Tally canon, Bedrock
     RAG over pgvector, scope='static')
   - customer KB (this tenant's own notes, scope='customer:{id}')
   Live financial numbers NEVER come from RAG — only from the gateway
   RPCs. RAG supplies rules, deadlines and context, with citations.
   ═══════════════════════════════════════════════════════════════ */

import { extractPlannerOutput, type PlannerAspect, type PlannerToolPick } from "./brain-planner";
import { extractChartSpecs, bindChartSpec, earnsSupportingChart, type ChartSpec } from "./brain-chart-spec";
import { rpc, num, iso, scalarOf, resolveLiveCompany } from "./founder-briefing-live";
import { MANUAL_CHAT_TOOLS, type ManualChatTool, type ToolParamSchema } from "./chat-tools.generated";
import { modelsForRole, type ModelRole, type ModelKey } from "./ai/model-config";
import { buildDerivations } from "./ai/derivation-trace";
import type { ProvenanceTrace } from "./provenance";

/* Manual tools keyed by their rpc function name. The schema-driven planner and
 * the generic arg builder look up each function's real IN-arg names + JSON Schema
 * here, so ANY rpc parameter (direction / metric / limit / stock_group / …) is
 * reachable without per-tool code. */
const MANUAL_BY_FN = new Map<string, ManualChatTool>();
for (const mt of MANUAL_CHAT_TOOLS) if (!MANUAL_BY_FN.has(mt.fn)) MANUAL_BY_FN.set(mt.fn, mt);

/* Committed ai_tool_definitions param schemas, keyed by fn — an immutable floor.
 * MANUAL_BY_FN is rebuilt from the LIVE gateway catalog on every refresh
 * (rebuildCatalog); if a live snapshot ever omits a tool's input_schema, this
 * baseline keeps the planner prompt's param hints from silently disappearing. */
const BASELINE_PARAMS_BY_FN = new Map<string, ToolParamSchema>();
for (const mt of MANUAL_CHAT_TOOLS) if (mt.inputSchema && !BASELINE_PARAMS_BY_FN.has(mt.fn)) BASELINE_PARAMS_BY_FN.set(mt.fn, mt.inputSchema);

/* The planner prompt's param hints come from ai_tool_definitions, looked up by fn —
 * NOT from anything hand-attached to BRAIN_TOOLS. Live catalog first, committed
 * baseline as the floor. This is the single source of a tool's params in the prompt. */
function paramsSchemaFor(fn: string): ToolParamSchema | undefined {
  return MANUAL_BY_FN.get(fn)?.inputSchema ?? BASELINE_PARAMS_BY_FN.get(fn);
}

/* ---------- public types ---------- */

export interface CanonicalValue {
  label: string;      // "Total Sales (May 2026)"
  source: string;     // "get_sales_total.total_sales"
  value: number;      // base units (rupees / count / percent)
  formatted: string;  // "₹78,36,540.00" — EXACT, copy VERBATIM in synthesis
  kind: "currency" | "count" | "percent";
  /** Semantic role used by the generic cross-tool insight deriver. */
  role?: "total" | "top1" | "top5";
  /** Entity behind a ranked value, e.g. the top customer / ledger name. */
  entity?: string;
  /** Computed-for-math value (e.g. top1/top5 feeding the concentration flag)
   *  that stays in the provenance pool but is NOT rendered as a bullet — the
   *  table + the insight already show it. */
  hidden?: boolean;
}

export interface ToolRun {
  tool: string;
  fn: string;
  args: Record<string, unknown>;
  /** True when this run is an enrichment companion (set from PlanArgs) — the
   *  cross-tool deriver uses it to tell the main total from its breakdown. */
  isCompanion?: boolean;
  /** True for the prior-window clone in a period-over-period comparison. */
  isComparison?: boolean;
  /** Resolved window label (e.g. "FY 2023-24") used to pair comparison runs. */
  periodLabel?: string;
  /** The window this run actually pulled, AFTER any empty-period re-anchor — so
   *  the answer's period can reflect what's shown, not the (empty) asked window. */
  effPeriod?: { label?: string; from?: string; to?: string; allTime?: boolean };
  /** Set when a now-relative ask was re-anchored to the latest period with data;
   *  drives the honest "asked X has no data, showing Y" synthesis directive. */
  coverageShift?: { asked: string; shown: string; grain: string };
  /** Structured digest rows (kept so a multi-hop step can read this run's entities,
   *  and the entity-diff can pair rows across windows). */
  rows?: Record<string, unknown>[];
  /** The entity this run was scoped to in a multi-hop fan-out (A2). */
  forEntity?: string;
  ms: number;
  ok: boolean;
  rowCount: number;
  error?: string;
  title: string;
  renderedTable?: string;
  /** Full, untruncated table (all rows/cols, formatted) for the side panel +
   *  "Download table (PDF)". `renderedTable` above is the inline top-N preview. */
  fullTable?: BrainTable;
  summary?: string;
  canonicals: CanonicalValue[];
  insights?: BrainInsight[];
  visuals?: BrainVisual[];
}

export interface KbHit {
  title: string;
  similarity: number;
  content: string;
  /** Raw provenance of the source doc (`s3://…` or a web `https://…`), if known. */
  sourceUri?: string;
  /** Ready-to-use link target for the UI: a presign-redirect endpoint for
   *  S3-backed docs, or the web URL directly. Absent → render as plain text. */
  sourceHref?: string;
}

export interface BrainTrace {
  question: string;
  companyId: number;
  companyName: string;
  planner: "pattern" | "llm" | "none";
  plannedTools: string[];
  /** DEV-only — the question rewritten to stand alone (multi-turn intent folded
   *  in). Shown in the trace's "what the planner understood" view; equals the raw
   *  question when it already stood alone. Undefined on pre-plan short-circuits. */
  standaloneQuestion?: string;
  /** True when the LLM tool selection came from the in-memory plan cache. */
  planCacheHit?: boolean;
  /** Deterministic post-plan corrections applied by repairPlan (e.g. churn→customer_ltv). */
  repairs?: string[];
  /** E2 — set when the single bounded re-plan hop fired: which stage triggered it,
   *  why, and the tool set before → after (undefined when no re-plan happened). */
  replan?: { stage: "punt" | "miss"; reason?: string; from: string[]; to: string[] };
  conceptual: boolean;
  toolRuns: ToolRun[];
  kbStatic: KbHit[];
  kbAdvisory: KbHit[];
  kbCustomer: KbHit[];
  kbMs: number;
  synthesis: {
    used: boolean;
    model?: string;
    ms?: number;
  };
  validator: {
    provenanceCount: number;
    unprovenFigures: string[];
    repaired: boolean;
    replaced: boolean;
  };
  /** Live derivation traces — one per computed figure (value + formula + input
   *  canonicals), generated from the tool output. Replaces the hardcoded
   *  provenance.ts demo traces for the chat path; rendered click-through in the
   *  trace card via the existing provenance panel. */
  derivations?: ProvenanceTrace[];
  /** The window this answer covered (for period follow-ups). */
  answerPeriod?: TurnPeriod;
  /** C1.5 — the chart specs rendered this turn, carried out so the turn buffer can
   *  store them (value-free) for the next question's cross-turn chart coherence. */
  chartSpecs?: ChartSpec[];
  /** DEV-only raw LLM payloads for the "Why this answer" trace — the request body
   *  actually sent and the raw reply, for the planner and the synthesis calls.
   *  `plan` is undefined on a plan-cache hit; `synthesis` is undefined when no
   *  synthesis call ran (pure deterministic table answer / decline). Hidden in
   *  client mode (the whole trace panel gates on !IS_CLIENT_MODE). */
  llmCalls?: {
    plan?: { request: unknown; response: string; model: string };
    synthesis?: { request: unknown; response: string; model: string };
  };
  /** DEV-only per-stage wall-clock (ms), filling the gaps `kbMs` / `synthesis.ms`
   *  leave: `planMs` = planner LLM call, `guardMs` = provenance-guard block.
   *  0 / undefined on paths where that stage didn't run. */
  planMs?: number;
  guardMs?: number;
  totalMs: number;
}

/** A code-computed observation (never the LLM's) — concentration,
 *  aging, trend direction, an outlier, a recommended action. Its
 *  numeric `value` (when present) is fed to the provenance pool so
 *  the validator accepts it if the synthesis model restates it. */
export interface BrainInsight {
  icon: "trend-up" | "trend-down" | "alert" | "concentration" | "clock" | "target" | "check" | "info";
  text: string;
  tone: "good" | "warn" | "bad" | "neutral";
  value?: number;
  /** Importance for ranking the chips (higher = leads). Defaults from tone when
   *  unset; the derive passes (comparison delta, anomaly, concentration, runway)
   *  set it explicitly so the diagnosis-worthy signals sort to the top. */
  priority?: number;
}

export type BrainVisualKind = "bars" | "donut" | "line" | "waterfall" | "stacked" | "grouped-bars";

/** A chart spec built deterministically from tool rows (NEVER by the
 *  model). Rendered by brain-visuals.tsx into the existing animated
 *  chat-chart components. */
export interface BrainVisual {
  kind: BrainVisualKind;
  title: string;
  subtitle?: string;
  currency?: boolean;
  /** bars / donut / line / stacked */
  series?: { label: string; value: number; color?: string; caption?: string }[];
  /** waterfall stages (bold = running-total marker) */
  stages?: { label: string; value: number; color?: string; bold?: boolean }[];
  /** grouped-bars: each category compared across two series (e.g. FY-A vs FY-B). */
  groups?: { label: string; a: number; b: number }[];
  /** the two series' labels for grouped-bars, e.g. ["FY 2022-23", "FY 2023-24"]. */
  seriesLabels?: [string, string];
  centerValue?: string;
  centerLabel?: string;
  /** S1.1 telemetry: how this chart's SPEC was chosen — `llm` (chart engine) or
   *  `deriver` (chartsFromTable floor). Presentational-neutral (renderer ignores it);
   *  surfaced in the stress `charts:` line to prove the engine fires + falls back. */
  source?: "llm" | "deriver";
}

/** When the planner recognises a workflow/report request (typo-tolerant), it
 *  returns an action instead of a data answer; chat launches the real procedure. */
export interface BrainAction {
  type: "procedure";
  slug: string;
  period?: string;
}

export interface BrainAnswer {
  answer: string;
  deterministic: boolean; // true = zero LLM creativity in the numbers path
  /** true when the answer came verbatim from the external fallback chat API
   *  (planner found no tool). The chat card shows an AI-disclaimer for these,
   *  since the text is ungrounded — no tool, no provenance guard. */
  fromFallback?: boolean;
  insights: BrainInsight[];
  visuals: BrainVisual[];
  /** Full, untruncated tables (one per tool run that produced rows) for the
   *  side panel's scrollable full-table view + "Download table (PDF)". The
   *  inline chat answer keeps only the top-N markdown preview. Absent/empty
   *  when the answer had no tabular tool output (conceptual / refusal turns). */
  tables?: BrainTable[];
  /** set instead of an answer when the user asked to run a procedure/report */
  action?: BrainAction;
  /** Set (A3) when the brain needs a missing entity before it can answer: the
   *  reply IS the question, and the user's next message resumes the original ask.
   *  Serializable only — the plan to resume lives in PENDING_CLARIFY (in-memory). */
  clarify?: { question: string; slot: EntityKey };
  trace: BrainTrace;
}

/* ---------- visible agentic steps (the step-log) ----------
   The brain emits its analysis steps as it runs them, so the chat UI can
   reveal each one as its phase completes (Decision: step visibility, plan §4).
   This is purely presentational — it never changes the answer or the guard. */
export type BrainStepKind = "plan" | "compute" | "retrieve" | "synthesize" | "guard";
export interface BrainStep {
  /** stable within a single run, so the UI can update a step in place. */
  id: string;
  kind: BrainStepKind;
  /** summarized line shown to the user ("Computing cash position"). */
  label: string;
  status: "active" | "done" | "skipped";
}
export type BrainStepHandler = (step: BrainStep) => void;

/* ---------- period extraction (deterministic, code-side) ---------- */

interface Period {
  from: string; // ISO
  to: string;   // ISO
  label: string;
  /** True when the user actually named a period; false for the fallthrough
   *  default (current month). Tools that default to an all-time window —
   *  e.g. top_customers — only re-scope when this is true, so a bare "top
   *  customers" stays an all-time list but "top customers in FY22-23" honours
   *  the asked window instead of returning the empty current month. */
  explicit: boolean;
  /** True when the user named a period RELATIVE to now ("this year", "this month",
   *  "today", "last FY"). On a historical book these can resolve to an empty
   *  future window — when they do, the executor re-anchors to the latest period
   *  WITH data instead of silently showing all-time. NOT set for the bare default
   *  or for absolute periods the user named (FY22-23, March 2024). */
  relativeToNow?: boolean;
  /** Set on the bare default window when the user named NO period AND did not ask
   *  for the whole book ("ever/lifetime/all-time"). Signals the executor to
   *  resolve it — for a tool that takes a date range — to the tenant's latest FY
   *  WITH data (the current FY when books are fresh), rather than scanning the
   *  entire book. Locked decision 2026-07-16: unstated period ≠ whole book.
   *  Ignored by as-of/identity tools (they take no range), so they stay
   *  period-agnostic. */
  deferLatestFy?: boolean;
}

const MONTHS = ["january","february","march","april","may","june","july","august","september","october","november","december"];

/** Does the question ask for the WHOLE book (so an unstated period should stay
 *  all-time, not default to the latest FY)? Deliberately excludes "overall",
 *  which means "holistically" ("how's my business overall"), not "all-time". */
export function wantsLifetimeWindow(question: string): boolean {
  return /\b(ever|lifetime|all[-\s]?time|to[-\s]date|till[-\s]date|so far|historically|of all time)\b/i.test(question);
}

/** Is this tool call an identity / single-record LOOKUP rather than a period
 *  metric? Such calls (a ledger master, an invoice by ref, a specific voucher)
 *  must never have a date window imposed — a window can filter the very record
 *  out. Detected by a non-period mode or the presence of a record key. */
const RECORD_LOOKUP_MODES = new Set(["master", "detail", "billwise", "list", "cost_centre"]);
const RECORD_LOOKUP_KEYS = ["ref", "invoice_number", "voucher_number", "ledger_id"];
export function isRecordLookup(input: Record<string, unknown> | undefined): boolean {
  if (!input) return false;
  const mode = typeof input.mode === "string" ? input.mode.toLowerCase() : "";
  return RECORD_LOOKUP_MODES.has(mode) || RECORD_LOOKUP_KEYS.some((k) => input[k] != null);
}

export function extractBrainPeriod(q: string, now = new Date()): Period {
  const lc = q.toLowerCase();
  const y = now.getFullYear();
  const m = now.getMonth();
  const span = (a: Date, b: Date, label: string, explicit = true, rel = false): Period =>
    ({ from: iso(a), to: iso(b), label, explicit, relativeToNow: rel });
  const monthSpan = (yy: number, mm: number, explicit = true, rel = false): Period =>
    span(new Date(yy, mm, 1), new Date(yy, mm + 1, 0),
      `${MONTHS[mm][0].toUpperCase()}${MONTHS[mm].slice(1, 3)} ${yy}`, explicit, rel);

  if (/\btoday\b|\baaj\b/.test(lc)) return span(now, now, "today", true, true);
  if (/yesterday/.test(lc)) {
    const d = new Date(now); d.setDate(d.getDate() - 1);
    return span(d, d, "yesterday", true, true);
  }
  if (/last\s+month|pichh?la\s+mah?ina/.test(lc)) return monthSpan(m === 0 ? y - 1 : y, m === 0 ? 11 : m - 1, true, true);
  if (/this\s+month|current\s+month|is\s+mah?ine/.test(lc)) return monthSpan(y, m, true, true);
  const lastN = lc.match(/last\s+(\d{1,3})\s+days?/);
  if (lastN) {
    const d = new Date(now); d.setDate(d.getDate() - Number(lastN[1]));
    return span(d, now, `last ${lastN[1]} days`, true, true);
  }
  if (/this\s+(fy|financial\s+year|year)|current\s+fy/.test(lc)) {
    const fyStart = m >= 3 ? new Date(y, 3, 1) : new Date(y - 1, 3, 1);
    return span(fyStart, now, `FY ${fyStart.getFullYear()}-${String((fyStart.getFullYear() + 1) % 100).padStart(2, "0")}`, true, true);
  }
  if (/last\s+(fy|financial\s+year|year)/.test(lc)) {
    const fyStart = m >= 3 ? new Date(y - 1, 3, 1) : new Date(y - 2, 3, 1);
    return span(fyStart, new Date(fyStart.getFullYear() + 1, 2, 31),
      `FY ${fyStart.getFullYear()}-${String((fyStart.getFullYear() + 1) % 100).padStart(2, "0")}`, true, true);
  }
  const named = lc.match(new RegExp(`\\b(${MONTHS.join("|")})\\b(?:\\s+'?(\\d{4}|\\d{2}))?`));
  if (named) {
    const mm = MONTHS.indexOf(named[1]);
    // accept a 2- OR 4-digit year ("march 23" / "march 2023"); 2-digit → 20xx.
    const yy = named[2] ? (Number(named[2]) < 100 ? 2000 + Number(named[2]) : Number(named[2])) : (mm > m ? y - 1 : y);
    return monthSpan(yy, mm);
  }
  const q4 = lc.match(/\bq([1-4])\b(?:\s*(?:fy)?\s*(\d{4}))?/);
  if (q4) {
    // Indian FY quarters: Q1 = Apr-Jun
    const qi = Number(q4[1]) - 1;
    const fyY = q4[2] ? Number(q4[2]) : (m >= 3 ? y : y - 1);
    const start = new Date(fyY, 3 + qi * 3, 1);
    return span(start, new Date(fyY, 3 + qi * 3 + 3, 0), `Q${q4[1]} FY${fyY}`);
  }
  // Indian financial year as a year-pair: "FY 2024-25", "FY24-25", "2024-25",
  // "24-25", "2024-2025" → an Apr 1 → Mar 31 window. This lets a follow-up
  // like "in 24-25?" re-scope the prior query to that year — essential on
  // historical books where the current FY has no data.
  const fyPair =
    lc.match(/\b(?:fy|f\.?y\.?|financial\s+year)\s*'?(\d{4}|\d{2})\s*[-/]\s*'?(\d{4}|\d{2})/) ||
    lc.match(/\b(20\d{2})\s*[-/]\s*(\d{4}|\d{2})\b/) ||
    // A bare "25-26" is an FY ONLY when it stands alone. Inside a larger
    // identifier it is a fragment, not a period: "who is invoice BSPLP/001/25-26"
    // must not silently pin the window to FY 2025-26 (it happens to be right
    // there, and is badly wrong for "INV/2024/07-19" → FY 2007-08 → zero rows).
    lc.match(/(?<![\w/-])(\d{2})\s*-\s*(\d{2})(?![\w/-])/);
  if (fyPair) {
    const norm = (v: number): number => (v < 100 ? 2000 + v : v);
    const a = norm(Number(fyPair[1]));
    const b = norm(Number(fyPair[2]));
    // Only an FY if the two years are consecutive (rules out "12-30" etc.).
    if (b === a + 1 && a >= 2000 && a <= 2100) {
      return span(new Date(a, 3, 1), new Date(a + 1, 2, 31),
        `FY ${a}-${String((a + 1) % 100).padStart(2, "0")}`);
    }
  }
  return monthSpan(y, m, false); // default: current month (NOT user-asked)
}

/* ---------- Indian money formatting ---------- */

/* Two formatters, and the choice between them is load-bearing:
 *
 *   fmtAmount — EXACT, every digit. The default for any figure that reaches the
 *     model, an insight, a canonical value or an answer table.
 *   fmtINR    — COMPACT (₹1.23Cr). Display-only, for space-constrained chart
 *     labels/tooltips/donut centres.
 *
 * Compaction is LOSSY and irreversible: `(a/1e7).toFixed(2)` quantises to ₹1 lakh
 * above a crore (and to ₹1,000 above a lakh). It used to be applied on the way
 * INTO the synthesis prompt, so the exact figure did not exist anywhere the model
 * could reach — "best month of sale" could only ever be answered to 2dp of a
 * crore, and the model was faithfully copying an already-rounded string. Keep
 * exact figures flowing to the model; compact only at a pixel-bound edge. */
export function fmtAmount(n: number): string {
  const sign = n < 0 ? "-" : "";
  return `${sign}₹${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function fmtINR(n: number): string {
  const sign = n < 0 ? "-" : "";
  const a = Math.abs(n);
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(2)}Cr`;
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(2)}L`;
  return `${sign}₹${a.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

/* ---------- auto-renderer: rows → markdown, deterministically ---------- */

const HIDE_COLS = /(^|_)(id|tally_id|total_count|row_count|result_type|requested_|matched_|contact_number|email)($|_)|^(calculation_basis|party_match_note|party_breakdown|active_party_names|active_party_match_count)$/i;
const CURRENCY_COL = /(value|balance|sales|purchase|amount|debit|credit|rate|total|net|profit|income|expense|outstanding|receivable|payable|cash|bank)/i;
// Count columns — explicit count words + plural count-nouns (so `total_invoices`
// reads as a count, not ₹, even though it contains the currency word "total").
const COUNT_COL = /(qty|quantity|count|rank|days?_|months_of|num(?:ber)?_|no_of|invoices|bills|vouchers|orders|txns|transactions|records|entries|deductees)/i;
const COL_PRIORITY = (c: string): number => {
  if (/party|customer|supplier|ledger|name|item|month|label|type/i.test(c)) return 0;
  if (/date/i.test(c)) return 2;
  return 1;
};

interface Rendered {
  table: string;
  summary: string;
  provenance: number[];
  /** Column headers (human-cased) for the full-table view + PDF export. */
  columns: string[];
  /** EVERY row, formatted, untruncated — the side panel renders these in full
   *  and the "Download table (PDF)" export uses them. `table` above is just the
   *  top-`maxRows` markdown preview shown inline in the chat card. */
  allRows: string[][];
}

/** A fully-formatted, untruncated table for the side panel + PDF export. */
export interface BrainTable {
  title: string;
  columns: string[];
  rows: string[][];
}

function renderRows(rows: Record<string, unknown>[], maxRows = 20): Rendered | null {
  if (!rows.length || typeof rows[0] !== "object" || rows[0] === null) return null;

  // Some tools (e.g. get_ledger_report) return SUMMARY rows with the real
  // per-line records nested under a column like `breakdown` — that array IS the
  // detail the user asked for. Detect it from the DATA SHAPE (a column whose
  // values are arrays of multi-field objects) rather than a fixed name, so this
  // works for ANY tool / party / company. Then flatten it into the table (one
  // row per line, tagged with the parent when several matched) instead of a
  // summary whose nested cell can't render. Every value is read straight from
  // the row — nothing is invented, re-computed, or re-ordered.
  const isDetailArray = (v: unknown): v is Record<string, unknown>[] =>
    Array.isArray(v) &&
    v.length > 0 &&
    v.every((x) => x !== null && typeof x === "object" && !Array.isArray(x)) &&
    Object.keys(v[0] as object).length >= 3; // real records, not tiny metadata arrays
  const detailCols = Object.keys(rows[0]).filter((k) => rows.some((r) => isDetailArray(r[k])));
  const PREFERRED_DETAIL = /^(breakdown|lines|transactions|bills|entries|vouchers|voucher_lines|ledger_entries|line_items|movements)$/i;
  const detailKey =
    detailCols.find((k) => PREFERRED_DETAIL.test(k)) ??
    // else the richest array-of-records column (most total lines) = the real detail
    detailCols
      .map((k) => ({ k, n: rows.reduce((s, r) => s + (Array.isArray(r[k]) ? (r[k] as unknown[]).length : 0), 0) }))
      .sort((a, b) => b.n - a.n)[0]?.k;
  if (detailKey) {
    // Attribute each line to its parent via a name-specific, row-distinguishing
    // column (a *_name that differs across rows, NOT a group/type), so lines
    // from different parents stay correctly labelled.
    const strCols = Object.keys(rows[0]).filter((k) => typeof rows[0][k] === "string");
    const distinct = (k: string) => new Set(rows.map((r) => String(r[k] ?? ""))).size;
    const nameCol =
      strCols.find((k) => /(_name$|^name$)/i.test(k) && distinct(k) === rows.length) ??
      strCols.find((k) => /(_name$|^name$)/i.test(k)) ??
      strCols.find((k) => GENERIC_NAME_COL.test(k) && !/group|type|status|basis|note/i.test(k));
    const multi = rows.length > 1;
    // Line columns with no per-line signal (Dr/Cr flag, repeated totals, group /
    // period metadata) — dropped only so the useful columns fit the 7-col budget.
    // Shape-specific names; harmless no-op for other tools' detail rows.
    const DROP_LINE = /^(entry_type|voucher_total|reference|ledger_group|primary_group|result_type|period_start|period_end)$/i;
    const detailRows = rows.flatMap((r) => {
      const tag = nameCol ? String(r[nameCol] ?? "") : "";
      const lines = (r[detailKey] as Record<string, unknown>[] | undefined) ?? [];
      return lines.map((d) => {
        const line: Record<string, unknown> = multi && nameCol ? { ledger: tag } : {};
        for (const [k, v] of Object.entries(d)) {
          if (DROP_LINE.test(k)) continue;
          // Drop a line column that just repeats the parent tag (e.g. party_name
          // == ledger) — generic dedup, independent of the column's name.
          if (multi && nameCol && typeof v === "string" && v === tag) continue;
          line[k] = v;
        }
        return line;
      });
    });
    if (detailRows.length) return renderRows(detailRows, Math.max(maxRows, 60));
  }

  const cols = Object.keys(rows[0])
    .filter((c) => !HIDE_COLS.test(c))
    .filter((c) => rows.some((r) => r[c] !== null && r[c] !== undefined && r[c] !== ""))
    // Skip nested columns (arrays / objects like `breakdown`): they aren't
    // scalar cells and would stringify to "[object Object]". Their detail is
    // drill-in material, not a summary-table column.
    .filter((c) => !rows.some((r) => typeof r[c] === "object" && r[c] !== null))
    .sort((a, b) => COL_PRIORITY(a) - COL_PRIORITY(b))
    .slice(0, 7);
  if (!cols.length) return null;

  const provenance: number[] = [];
  const fmtCell = (c: string, v: unknown): string => {
    if (v === null || v === undefined) return "—";
    // Never emit "[object Object]": arrays collapse to a readable count, plain
    // objects to a dash. (Nested columns are already filtered out above; this
    // is the belt-and-suspenders for a value that's scalar in most rows.)
    if (typeof v === "object") return Array.isArray(v) ? `${v.length} item${v.length === 1 ? "" : "s"}` : "—";
    if (typeof v === "number" || (typeof v === "string" && v !== "" && !isNaN(Number(v)))) {
      const n = Number(v);
      // A count-noun column wins over the currency match (e.g. `total_invoices`
      // matches CURRENCY via "total" but is a count) — UNLESS it also carries an
      // amount/value word (e.g. `orders_value`), which keeps it as currency.
      if (COUNT_COL.test(c) && !/(amount|value)/i.test(c)) {
        provenance.push(n);
        return n.toLocaleString("en-IN");
      }
      if (CURRENCY_COL.test(c)) {
        provenance.push(n);
        return fmtAmount(n);
      }
      provenance.push(n);
      return String(v);
    }
    if (/date/i.test(c) && typeof v === "string") return v.slice(0, 10);
    return String(v).slice(0, 48);
  };

  // fmtCell (above) pushes numbers onto `provenance` as a side effect, so it is
  // only ever called on the SHOWN rows — harvesting provenance from all rows
  // would widen the guard's figure pool. `fmtCellPure` is the same formatter
  // without that side effect, used to build the full-table cells.
  const fmtCellPure = (c: string, v: unknown): string => {
    if (v === null || v === undefined) return "—";
    if (typeof v === "object") return Array.isArray(v) ? `${v.length} item${v.length === 1 ? "" : "s"}` : "—";
    if (typeof v === "number" || (typeof v === "string" && v !== "" && !isNaN(Number(v)))) {
      const n = Number(v);
      if (COUNT_COL.test(c) && !CURRENCY_COL.test(c)) return n.toLocaleString("en-IN");
      if (CURRENCY_COL.test(c)) return fmtAmount(n);
      return String(v);
    }
    if (/date/i.test(c) && typeof v === "string") return v.slice(0, 10);
    return String(v).slice(0, 48);
  };
  const columns = cols.map((c) => c.replace(/^p_/, "").replace(/_/g, " "));
  const allRows = rows.map((r) => cols.map((c) => fmtCellPure(c, r[c])));

  const head = columns.join(" | ");
  const sep = cols.map(() => "---").join(" | ");
  const shown = rows.slice(0, maxRows);
  const body = shown.map((r) => cols.map((c) => fmtCell(c, r[c])).join(" | ")).join("\n");
  const more = rows.length > maxRows ? `\n_…and ${rows.length - maxRows} more rows (showing top ${maxRows})._` : "";
  return {
    table: `| ${head} |\n| ${sep} |\n${body.split("\n").map((l) => `| ${l} |`).join("\n")}${more}`,
    summary: `${rows.length} row${rows.length === 1 ? "" : "s"}`,
    provenance,
    columns,
    allRows,
  };
}

/* ---------- tool registry ---------- */

interface PlanArgs {
  period?: Period;
  party?: string;
  voucherType?: string;
  /** Raw parameter object the schema-driven LLM planner filled, keyed by the
   *  tool's JSON-Schema property names (e.g. {direction:"asc", metric:"quantity_sold",
   *  limit:5}). The generic arg builder maps these onto the function's real DB
   *  params. Empty for pattern-planned / companion calls. */
  input?: Record<string, unknown>;
  /** Churn / at-risk / recency intent. When set, the customer tool leads
   *  with last-order recency (who's gone quiet), not revenue ranking — a
   *  "who might churn" question must never answer "who's biggest" and tell
   *  the founder to double down on the very accounts they fear losing. */
  churn?: boolean;
  /** True for a helper tool attached to a main tool (set by enrichPlan). Lets
   *  derivePeriod ignore companions when labelling the answer's period, and the
   *  run loop tag the run so cross-tool insights know which is the main total. */
  isCompanion?: boolean;
  /** True for the prior-window clone added by expandForComparison (Move 1): the
   *  same metric over the earlier comparison window, paired post-execution. */
  isComparison?: boolean;
  /** Multi-hop dependency: run this tool ONCE PER top-`take` entity produced by the
   *  `from` source tool, binding the entity to param `bind` (default party_name;
   *  "item_name" for reverse nesting). `where` filters the source rows first
   *  (thresholds). Resolved by code AFTER the source runs — no extra LLM call.
   *  `from` references a source by TOOL NAME (chains use distinct tools). */
  forEach?: {
    from: string;
    take?: number;
    bind?: string;
    where?: { field?: string; op: ">" | ">=" | "<" | "<=" | "="; value: number };
  };
  /** Set on a fanned-out dependent run — the entity this instance was scoped to
   *  (a customer/party name), so results group into per-entity sections. */
  forEntity?: string;
}

interface ToolDef {
  tool: string;
  fn: string;
  title: (a: PlanArgs) => string;
  description: string; // shown to the LLM planner
  match?: RegExp;      // (legacy) per-tool fast-path regex — no longer used for routing
  /** Hide this tool from the planner catalog (e.g. a deprecated fn superseded by a
   *  better one). The LLM never sees it, so it can't be mis-picked — the deterministic
   *  replacement for a regex "don't use X" repair. Still executable if referenced. */
  deprecated?: boolean;
  needsParty?: boolean;
  /** Required ENTITY slots the user must name for this tool to answer correctly
   *  (A1). Generalizes needsParty: a tool with needsParty is treated as needing
   *  the party slot. Only entity IDENTITIES belong here (party/bank/godown/item) —
   *  never periods or other defaultable params, which must never trigger a
   *  clarifying question. */
  requiredEntities?: EntitySlot[];
  /** Colocated enrichment registration — the ONLY place the companion wiring
   *  lives. A tool declares which MAIN tools it can break down (`primaryFor`)
   *  and its analytical shape (`lens`). The engine reads these — never tool
   *  names — so adding/changing a companion is a local edit on the tool itself.
   *  `lens:"trend"` is suppressed for single-month asks and ranked last so a
   *  breakdown is preferred as the lone companion. */
  enrich?: { primaryFor?: string[]; lens?: "trend" | "ranking" | "breakdown" | "aging" | "total" };
  /** This tool ignores the asked period and always scans full history. The
   *  engine reads this (not a hardcoded name set) to give it a wide window as a
   *  companion and to skip it when labelling the answer's period. */
  allTime?: boolean;
  args: (cid: number, a: PlanArgs) => Record<string, unknown>;
  /** Turn raw rows into canonicals + optionally override the table,
   *  plus code-computed insights and grounded chart specs. */
  digest: (rows: unknown[], a: PlanArgs) => {
    canonicals: CanonicalValue[];
    rows?: Record<string, unknown>[];
    extraProvenance?: number[];
    insights?: BrainInsight[];
    visuals?: BrainVisual[];
  };
}

/* ---------- required-entity slots (A1 / clarify gate) ---------- */

type EntityKey = "party" | "bank" | "godown" | "item";
interface EntitySlot {
  key: EntityKey;
  /** the tool input param this slot fills (e.g. "party_name"). */
  argName: string;
  /** the plain question asked when this slot is missing (chips come later). */
  prompt: string;
}

/** The party slot, derived for every needsParty tool so A1 needs no per-tool
 *  re-annotation. New tools that need a different entity declare requiredEntities. */
const PARTY_SLOT: EntitySlot = {
  key: "party",
  argName: "party_name",
  prompt:
    "Which customer or party should I look at? Give me the name as it appears in your books.",
};

/** The entity slots a tool requires — explicit requiredEntities plus the implicit
 *  party slot for any needsParty tool. */
function entitySlotsFor(def: ToolDef): EntitySlot[] {
  const slots = def.requiredEntities ? [...def.requiredEntities] : [];
  if (def.needsParty && !slots.some((s) => s.key === "party")) slots.push(PARTY_SLOT);
  return slots;
}

const cur = (
  label: string,
  source: string,
  value: number,
  extra?: { role?: CanonicalValue["role"]; entity?: string; hidden?: boolean },
): CanonicalValue =>
  ({ label, source, value, formatted: fmtAmount(value), kind: "currency", ...extra });
const cnt = (label: string, source: string, value: number): CanonicalValue =>
  ({ label, source, value, formatted: value.toLocaleString("en-IN"), kind: "count" });
const pct = (label: string, source: string, value: number): CanonicalValue =>
  ({ label, source, value, formatted: `${value.toFixed(1)}%`, kind: "percent" });

const asRows = (rows: unknown[]): Record<string, unknown>[] =>
  rows.filter((r): r is Record<string, unknown> => typeof r === "object" && r !== null);

/* ---------- insight + visual helpers (all code-computed) ---------- */

const PALETTE = [
  "var(--green)", "var(--blue)", "var(--purple)", "var(--orange)",
  "var(--teal)", "var(--pink)", "var(--yellow)", "var(--red)",
];

const ins = (
  icon: BrainInsight["icon"],
  tone: BrainInsight["tone"],
  text: string,
  value?: number,
): BrainInsight => ({ icon, tone, text, value });

/** "2025-04" / "April 2025" / "April   25" → "Apr'25". */
function shortMonth(s: string): string {
  const m = String(s).trim();
  const ym = m.match(/^(\d{4})-(\d{1,2})/);
  if (ym) {
    const mon = MONTHS[Number(ym[2]) - 1];
    return `${mon ? mon[0].toUpperCase() + mon.slice(1, 3) : ym[2]}'${ym[1].slice(2)}`;
  }
  const named = m.match(/([A-Za-z]{3,})\.?\s*'?(\d{2,4})/);
  if (named) return `${named[1][0].toUpperCase()}${named[1].slice(1, 3)}'${named[2].slice(-2)}`;
  return m.slice(0, 6);
}

/** A wide window (2000 → today) — the no-period default and trend-companion
 *  window. We can't anchor trailing-12 to "today" — many Tally books are
 *  historical (Bandra Soap ends Apr 2025), so a year-from-now window returns ZERO
 *  rows. It spans ALL history, so the label MUST say "all-time": a summing tool
 *  (P&L, sales total) over this window reports the lifetime figure, and the answer
 *  must never claim a narrower range than the data it shows. (The monthly trend
 *  digest still trims to the last 12 months WITH data and titles its OWN chart
 *  "recent months" — accurate for the chart, independent of this label.) */
function wideWindow(): Period {
  return { from: "2000-01-01", to: iso(new Date()), label: "all-time", explicit: false };
}

/** An empty near-today window on a historical book widens to all-time (see the
 *  retry in runBrain). This guard keeps explicitly historical asks (window ends in
 *  the past — they have their own data) from being widened. */
function endsNearToday(p?: Period): boolean {
  if (!p) return false;
  const to = Date.parse(p.to);
  return !isNaN(to) && to >= Date.now() - 45 * 864e5;
}

/** True when a tool's DIGEST reports no real data for the window: every SHOWN
 *  (non-hidden) canonical is 0, or — when a tool emits no canonicals — it returned no
 *  rows. This is each tool's OWN authoritative "empty window" signal, so a tool that
 *  returns "the catalog at zero" with an incidental non-zero column (stock-on-hand,
 *  rank, id) is still correctly judged empty and re-anchored — unlike a raw
 *  all-cells-zero test, which that one stray column defeats (the stock_ranking bug).
 *  Used to re-anchor such windows to where the data actually is, so a bare query never
 *  shows a misleading ₹0 + an alarmist "audit this" synthesis. */
export function digestIsEmpty(d: { canonicals: CanonicalValue[]; rows?: Record<string, unknown>[] }): boolean {
  const shown = d.canonicals.filter((c) => !c.hidden);
  // Judge emptiness on the VALUE metrics (₹ / %). A count like "5 parties" / "10
  // products" is catalog SIZE, not proof the window has real activity, so it must not
  // mask an all-zero-value window — the essence of the "catalog at zero" bug.
  const values = shown.filter((cn) => cn.kind === "currency" || cn.kind === "percent");
  if (values.length) return values.every((cn) => cn.value === 0);
  // No value canonical (a by-quantity ranking, or a table-only tool) → judge by rows.
  return !(d.rows?.length);
}

/** Sortable month key from a month_year string ("2025-04", "April 2025",
 *  "April   25") so trend points are chronological regardless of RPC order. */
function monthKey(v: unknown): number {
  const s = String(v ?? "").trim();
  const ym = s.match(/^(\d{4})-(\d{1,2})/);
  if (ym) return Date.parse(`${ym[1]}-${String(ym[2]).padStart(2, "0")}-01`) || 0;
  const named = s.match(/([A-Za-z]{3,})\.?\s*'?(\d{2,4})/);
  if (named) {
    const yr = named[2].length === 2 ? `20${named[2]}` : named[2];
    const d = Date.parse(`${named[1]} 1, ${yr}`);
    if (!isNaN(d)) return d;
  }
  const d = Date.parse(s);
  return isNaN(d) ? 0 : d;
}

/** The latest period that actually HAS data, for a company. On historical books
 *  a now-relative ask ("this year") resolves to an empty future window; rather
 *  than silently show all-time, the executor re-anchors to these. One cheap
 *  monthly-sales probe over all history, memoized per company (in-process), so a
 *  session pays it at most once and only when an empty now-relative result fires. */
interface DataWindows { fy: Period; month: Period; }
const DATA_WINDOW_CACHE = new Map<number, Promise<DataWindows | null>>();

function latestDataWindows(companyId: number): Promise<DataWindows | null> {
  const hit = DATA_WINDOW_CACHE.get(companyId);
  if (hit) return hit;
  const probe = (async (): Promise<DataWindows | null> => {
    try {
      const rows = await rpc<Record<string, unknown>>(
        "get_monthly_sales_breakdown",
        { p_company_id: companyId, p_start_date: "2000-01-01", p_end_date: iso(new Date()) },
        20000,
      );
      const keys = asRows(rows)
        .filter((r) => num(r.total_sales) !== 0)
        .map((r) => monthKey(r.month_year ?? r.month ?? r.month_label ?? ""))
        .filter((k) => k > 0);
      if (!keys.length) return null;
      const d = new Date(Math.max(...keys));
      const yy = d.getFullYear(), mm = d.getMonth();
      const month: Period = {
        from: iso(new Date(yy, mm, 1)), to: iso(new Date(yy, mm + 1, 0)),
        label: `${MONTHS[mm][0].toUpperCase()}${MONTHS[mm].slice(1, 3)} ${yy}`, explicit: true,
      };
      const fa = mm >= 3 ? yy : yy - 1; // Indian FY containing the latest month
      const fy: Period = {
        from: iso(new Date(fa, 3, 1)), to: iso(new Date(fa + 1, 2, 31)),
        label: `FY ${fa}-${String((fa + 1) % 100).padStart(2, "0")}`, explicit: true,
      };
      return { fy, month };
    } catch {
      return null;
    }
  })();
  DATA_WINDOW_CACHE.set(companyId, probe);
  return probe;
}

/** Companion tools auto-run alongside a primary to add context/visuals
 *  the primary can't produce alone (a single scalar has no trend; a
 *  party-total list has no aging). window:"all" overrides the asked
 *  period with a wide window so a single-month ask still gets a trend. */
/** The allowed companion tools for a MAIN tool — derived entirely from tools
 *  that self-declared `enrich.primaryFor` for it (no central map). Trends are
 *  ordered last so a breakdown/ranking is the preferred single companion. The
 *  LLM later picks 0–2 from this list; it can never reach a tool that hasn't
 *  registered for this primary. */
function candidatesFor(primary: string): string[] {
  const trendLast = (t: ToolDef) => (t.enrich?.lens === "trend" ? 1 : 0);
  return BRAIN_TOOLS
    .filter((t) => t.enrich?.primaryFor?.includes(primary))
    .sort((a, b) => trendLast(a) - trendLast(b))
    .map((t) => t.tool);
}

export const BRAIN_TOOLS: ToolDef[] = [
  {
    tool: "sales_total",
    fn: "get_sales_total",
    title: (a) => `Sales total (${a.period?.label ?? "period"})`,
    description: "Total sales value and invoice count for a date range.",
    match: /\b(sales|revenue|turnover|bikri)\b/i,
    args: (cid, a) => ({ p_company_id: cid, p_start_date: a.period!.from, p_end_date: a.period!.to }),
    digest: (rows, a) => {
      const r = asRows(rows)[0] ?? {};
      const total = num(r.total_sales);
      const count = num(r.record_count);
      const canonicals = [
        cur(`Total sales (${a.period?.label})`, "get_sales_total.total_sales", total, { role: "total" }),
        cnt(`Invoice count (${a.period?.label})`, "get_sales_total.record_count", count),
      ];
      // Average invoice value — derived from the two proven figures, joins the
      // provenance pool, and reads as a breakdown rather than a bare total.
      if (count > 0) {
        canonicals.push(cur(`Average invoice value (${a.period?.label})`, "get_sales_total.avg_invoice", total / count));
      }
      return { canonicals };
    },
  },
  {
    tool: "tds_summary",
    fn: "get_tds_summary",
    title: (a) => `TDS summary (${a.period?.label ?? "period"})`,
    description: "TDS ledger summary: opening balance, TDS deducted/liability, TDS paid/adjusted, and closing payable for a date range.",
    match: /\btds\b(?=.*\b(paid|payable|liabilit|summary|ledger|balance|deduct(?:ed|ion)?|monthly|month|report|mis|challan|amount|total)\b)/i,
    args: (cid, a) => genericArgsFor("get_tds_summary", cid, a),
    digest: (rows, a) => {
      const rs = asRows(rows);
      const paid = rs.reduce((s, r) => s + num(r.total_debit ?? r.debit ?? r.paid), 0);
      const deducted = rs.reduce((s, r) => s + num(r.total_credit ?? r.credit ?? r.deducted), 0);
      const closing = rs.reduce((s, r) => s + num(r.closing_balance ?? r.balance), 0);
      return {
        canonicals: [
          cur(`TDS paid (${a.period?.label})`, "get_tds_summary.total_debit", paid, { role: "total" }),
          cur(`TDS deducted/liability (${a.period?.label})`, "get_tds_summary.total_credit", deducted),
          cur(`TDS closing payable (${a.period?.label})`, "get_tds_summary.closing_balance", closing),
        ],
        rows: rs.map((r) => ({
          ledger: r.ledger_name ?? r.ledger ?? r.name ?? "TDS",
          opening_balance: num(r.opening_balance),
          tds_deducted_or_liability: num(r.total_credit ?? r.credit ?? r.deducted),
          tds_paid_or_adjusted: num(r.total_debit ?? r.debit ?? r.paid),
          closing_balance: num(r.closing_balance ?? r.balance),
        })),
        insights: paid === 0 && deducted === 0 && closing === 0
          ? [ins("info", "neutral", `No TDS ledger movement found for ${a.period?.label ?? "this period"}.`)]
          : [],
      };
    },
  },
  /* ---- GST bifurcation (B2 — reliable-fn coverage, CFO-BRAIN-PLAN §9) ---- */
  {
    tool: "gst_bifurcation",
    fn: "get_gst_bifurcation",
    title: (a) => `GST bifurcation (${a.period?.label ?? "period"})`,
    description: "GST from the voucher register split into CGST / SGST / IGST, with the combined total and voucher count. Use for 'GST bifurcation', 'GST collected/breakdown', 'CGST/SGST/IGST split', 'how much GST', 'GST for FY'. Optional voucher_type (Sales/Purchase) and party. NOT GST return FILING or 2B reconciliation — those are dedicated procedures (GSTR-1 / GSTR-2B).",
    match: /\b(cgst|sgst|igst)\b|\bgst\b(?!r)(?=[\s\S]*\b(bifurcat|breakdown|split|collected|composition|amount|total|how much|liabilit|paid|for fy|for the)\b)/i,
    args: (cid, a) => {
      const out: Record<string, unknown> = { p_company_id: cid, p_start_date: a.period!.from, p_end_date: a.period!.to };
      if (a.party) out.p_party_name = a.party;
      if (a.voucherType) out.p_voucher_type = a.voucherType;
      return out;
    },
    digest: (rows, a) => {
      const r = asRows(rows)[0] ?? {};
      const cgst = num(r.total_cgst);
      const sgst = num(r.total_sgst);
      const igst = num(r.total_igst);
      const total = num(r.total_gst) || cgst + sgst + igst;
      const count = num(r.voucher_count);
      const scope = a.period?.label ?? "period";
      if (total === 0) {
        return { canonicals: [], insights: [ins("info", "neutral", `No GST found in vouchers for ${scope}.`)] };
      }
      const interstate = (igst / total) * 100;
      const series = [
        { label: "IGST (interstate)", value: igst, color: PALETTE[0] },
        { label: "CGST", value: cgst, color: PALETTE[1] },
        { label: "SGST", value: sgst, color: PALETTE[2] },
      ].filter((s) => s.value !== 0);
      return {
        canonicals: [
          cur(`Total GST (${scope})`, "get_gst_bifurcation.total_gst", total, { role: "total" }),
          cur(`CGST (${scope})`, "get_gst_bifurcation.total_cgst", cgst),
          cur(`SGST (${scope})`, "get_gst_bifurcation.total_sgst", sgst),
          cur(`IGST (${scope})`, "get_gst_bifurcation.total_igst", igst),
        ],
        rows: [
          { component: "IGST (interstate)", amount: igst },
          { component: "CGST", amount: cgst },
          { component: "SGST", amount: sgst },
          { component: "Total GST", amount: total },
        ],
        insights: [
          ins("info", interstate > 60 ? "neutral" : "good",
            `${fmtAmount(total)} GST across ${count.toLocaleString("en-IN")} vouchers — ${fmtAmount(igst)} IGST (interstate, ${interstate.toFixed(0)}%) vs ${fmtAmount(cgst + sgst)} CGST+SGST (intrastate).`, total),
        ],
        visuals: series.length
          ? [{ kind: "donut", title: `GST bifurcation (${scope})`, currency: true, centerValue: fmtINR(total), centerLabel: "GST", series }]
          : [],
      };
    },
  },
  {
    tool: "monthly_sales",
    fn: "get_monthly_sales_breakdown",
    enrich: { primaryFor: ["sales_total", "profit_loss"], lens: "trend" },
    title: (a) => `Monthly sales trend (${a.period?.label ?? "period"})`,
    description: "Month-by-month sales breakdown (value, invoice count, average invoice) for a date range.",
    match: /\b(trend|month(ly| by month| wise)|growth|compare months)\b/i,
    args: (cid, a) => ({ p_company_id: cid, p_start_date: a.period!.from, p_end_date: a.period!.to }),
    digest: (rows) => {
      // Chronological, then keep the most recent 12 months WITH activity
      // (a wide window may return years of history or sparse months).
      const ordered = asRows(rows)
        .map((r) => ({ key: r.month_year ?? r.month ?? r.month_label ?? "", value: num(r.total_sales) }))
        .filter((r) => r.value !== 0)
        .sort((a, b) => monthKey(a.key) - monthKey(b.key));
      const recent = ordered.slice(-12);
      const pts = recent.map((r) => ({ label: shortMonth(String(r.key)), value: r.value }));
      const insights: BrainInsight[] = [];
      const visuals: BrainVisual[] = [];
      if (pts.length >= 2) {
        const last = pts[pts.length - 1];
        const prev = pts[pts.length - 2];
        const mom = prev.value !== 0 ? ((last.value - prev.value) / Math.abs(prev.value)) * 100 : 0;
        insights.push(
          ins(mom >= 0 ? "trend-up" : "trend-down", mom >= 0 ? "good" : "warn",
            `${last.label}: ${fmtAmount(last.value)}, ${mom >= 0 ? "up" : "down"} ${Math.abs(mom).toFixed(0)}% vs ${prev.label}.`,
            last.value),
        );
        const best = pts.reduce((b, p) => (p.value > b.value ? p : b), pts[0]);
        insights.push(ins("target", "neutral", `Best of the last ${pts.length} months: ${best.label} at ${fmtAmount(best.value)}.`, best.value));
        visuals.push({ kind: "line", title: "Sales trend (recent months)", currency: true, series: pts });
      }
      return {
        canonicals: [],
        rows: recent.map((r) => ({ month: shortMonth(String(r.key)), total_sales: r.value })),
        insights, visuals,
      };
    },
  },
  {
    tool: "top_customers",
    fn: "get_top_customers_by_sales",
    enrich: { primaryFor: ["sales_total"], lens: "ranking" },
    title: (a) => a.period?.explicit
      ? `Top customers (${a.period.label})`
      : "Top customers (by total sales)",
    description: "Top customers ranked by total sales (who's BIGGEST). Defaults to an all-time list for a bare 'top/biggest/best customers' question, but honours an explicitly named period ('top customers in FY22-23', 'best customers last month') by ranking within that window. NOT for churn / at-risk / dormant / 'who might leave' / 'who hasn't ordered' — those need recency, use customer_ltv.",
    match: /\b(top|best|biggest|largest)\b.*\b(customers?|clients?|parties|buyers?)\b/i,
    // Honour an explicitly-asked period; otherwise rank all-time. A bare ask
    // must NOT anchor to the default (current, empty) month on historical
    // books — that returned zero customers, which is why the all-time default
    // exists. The asked FY/month flows straight to the date-ranged RPC.
    args: (cid, a) => {
      const limit = Number(a.input?.limit) > 0 ? Math.min(50, Number(a.input?.limit)) : 10;
      return a.period?.explicit
        ? { p_company_id: cid, p_limit: limit, p_start_date: a.period.from, p_end_date: a.period.to }
        : { p_company_id: cid, p_limit: limit, p_start_date: "2000-01-01", p_end_date: iso(new Date()) };
    },
    digest: (rows) => {
      const rs = asRows(rows);
      const total = rs.reduce((s, r) => s + num(r.total_sales), 0);
      const insights: BrainInsight[] = [];
      const canonicals: CanonicalValue[] = [];
      if (rs.length > 0 && total > 0) {
        const top = rs[0];
        const topVal = num(top.total_sales);
        const top5Val = rs.slice(0, 5).reduce((s, r) => s + num(r.total_sales), 0);
        // Role-tagged so the generic cross-tool deriver can divide top1/top5 by a
        // sales total — safe by construction, never a guessed table cell.
        canonicals.push(
          cur("Top customer sales", "get_top_customers_by_sales.top1", topVal, {
            role: "top1", entity: String(top.party_name ?? ""), hidden: true,
          }),
        );
        if (rs.length > 1) {
          canonicals.push(
            cur("Top 5 customer sales", "get_top_customers_by_sales.top5", top5Val, { role: "top5", hidden: true }),
          );
        }
        // Factual only (no "is the biggest"/risk editorial) — the synthesis LLM
        // interprets; the denominator here is the listed top customers, not the
        // full period total (that "% of total" comes from the cross-tool derive).
        const share = (topVal / total) * 100;
        insights.push(ins("concentration", share > 40 ? "warn" : "neutral",
          `Concentration — ${top.party_name} ${fmtAmount(topVal)} (${share.toFixed(0)}% of the top ${rs.length} listed).`,
          topVal));
      }
      const visuals: BrainVisual[] = rs.length
        ? [{ kind: "bars", title: "Top customers by sales", currency: true,
             series: rs.slice(0, 8).map((r) => ({ label: String(r.party_name ?? "—"), value: num(r.total_sales) })) }]
        : [];
      return { canonicals, rows: rs, insights, visuals };
    },
  },
  {
    tool: "party_sales",
    fn: "get_party_wise_sales_paginated",
    title: (a) => `Ledger sales — ${a.party ?? "party"} (${a.period?.label ?? "all-time"})`,
    description: "Ledger-level revenue summary for ONE named customer/party — net amount, sales total, credit notes. NOT item or product breakdown. For 'what did they buy / top items sold to [party]', use stock_ranking with party_name.",
    needsParty: true,
    // Honour the asked window so period / period-over-period questions about a
    // party are real (a hardcoded all-time window made "Amazon FY22-23 vs FY21-22"
    // return the SAME lifetime figure twice). Defaults to all-time when unscoped.
    args: (cid, a) => ({
      p_company_id: cid,
      p_start_date: a.period?.from ?? "2000-01-01",
      p_end_date: a.period?.to ?? iso(new Date()),
      p_search: a.party ?? "", p_limit: 8, p_offset: 0,
    }),
    digest: (rows, a) => {
      const rs = asRows(rows);
      // Collapse the party's ledgers (e.g. "Amazon" + "Amazon - Debtors") into ONE
      // headline total so it's a real figure the comparison deriver + guard can use.
      const total = rs.reduce((s, r) => s + num(r.net_amount), 0);
      return {
        canonicals: rs.length
          ? [cur(`Net sales to ${a.party ?? "party"} (${a.period?.label ?? "all-time"})`,
              "get_party_wise_sales_paginated.net", total, { role: "total", entity: a.party })]
          : [],
        rows: rs,
      };
    },
  },
  {
    tool: "party_items",
    fn: "get_party_wise_sold_stock_items",
    title: (a) => `Items sold to ${a.party ?? "party"}`,
    description: "DEPRECATED — undercounts (drops capital/equipment sales). Superseded by stock_ranking (party-scoped). Hidden from the planner.",
    deprecated: true, // hidden from the catalog so the planner picks stock_ranking instead
    needsParty: true,
    // no `match`: party-scoped, routes via the schema-aware LLM planner (fills party
    // + any item/stock_group/godown filter). Args mapped generically from the schema.
    args: (cid, a) => genericArgsFor("get_party_wise_sold_stock_items", cid, a),
    digest: (rows, a) => {
      const rs = asRows(rows);
      const total = rs.reduce((s, r) => s + num(r.sales_value), 0);
      const top = rs[0];
      const insights: BrainInsight[] = rs.length > 0
        ? [ins("info", "neutral",
            `${rs.length} item${rs.length === 1 ? "" : "s"} sold${a.party ? ` to ${a.party}` : ""}${top ? `. Top: ${String(top.stock_item_name ?? "—")} at ${fmtAmount(num(top.sales_value))}` : ""}.`,
            total)]
        : [];
      return {
        canonicals: total > 0 ? [cur(`Total sold${a.party ? ` to ${a.party}` : ""}`, "get_party_wise_sold_stock_items.total", total)] : [],
        rows: rs,
        insights,
      };
    },
  },
  {
    tool: "party_sold_stock",
    fn: "get_party_wise_sold_stock",
    title: (a) => a.input?.item_name
      ? `Top customers for ${a.input.item_name as string}`
      : a.party ? `Top products sold to ${a.party}` : "Top products by customer",
    description: "Cross-party product ranking — the TOP products each customer bought, server-ranked per party (one row per party+item, carries party_rank + item_rank_in_party). THE tool for nested 'top N products sold to my top/biggest M customers', 'top products per customer', 'what each customer bought', 'product breakdown across customers' — covers ALL parties in ONE call, no named party needed. Set items_per_party = products-per-customer, party_limit = how many customers. Optional party filter narrows to one.",
    args: (cid, a) => genericArgsFor("get_party_wise_sold_stock", cid, a),
    // Pivot: group by party (server party_rank), keep the top customers, list each
    // one's top items — so a nested "top products per top customers" reads as clean
    // grouped sections, not a flat dump.
    digest: (rows, a) => {
      const rs = asRows(rows);
      if (!rs.length) return { canonicals: [], rows: [] };
      // REVERSE mode: filtered to ONE item → rank the CUSTOMERS who bought it
      // ("which customers bought product X" / "top products and their customers").
      // Uses this lighter movement-based RPC, NOT stock_ranking's per-ledger balance
      // mode (which timed out at 20s on high-volume items).
      const itemName = a.input?.item_name as string | undefined;
      if (itemName) {
        const byParty = new Map<string, { name: string; qty: number; sales: number }>();
        for (const r of rs) {
          const p = String(r.party_name ?? "—").trim();
          if (!p || p === "—") continue;
          const g = byParty.get(p) ?? { name: p, qty: 0, sales: 0 };
          g.qty += num(r.quantity_sold); g.sales += num(r.sales_value); byParty.set(p, g);
        }
        const lim = Math.max(1, Math.min(10, Number(a.input?.party_limit) || 5));
        const top = [...byParty.values()].sort((x, y) => y.sales - x.sales).slice(0, lim);
        if (!top.length) return { canonicals: [], rows: [], insights: [ins("info", "neutral", `No customers found for ${itemName}.`)] };
        const tot = top.reduce((s, g) => s + g.sales, 0);
        return {
          canonicals: [cur(`Buyers of ${itemName}`, "get_party_wise_sold_stock.buyers", tot, { hidden: true })],
          rows: top.map((g) => ({ customer: g.name, quantity: g.qty, sales_value: g.sales })),
          insights: [ins("info", "neutral", `Top buyer of ${itemName}: ${top[0].name} (${fmtAmount(top[0].sales)}).`, top[0].sales)],
          visuals: top.length >= 2
            ? [{ kind: "bars", title: `Top customers for ${itemName}`, currency: true, series: top.slice(0, 8).map((g) => ({ label: g.name, value: g.sales })) }]
            : [],
        };
      }
      const partyLimit = Math.max(1, Math.min(10, Number(a.input?.party_limit) || 5));
      const byParty = new Map<string, { rank: number; total: number; items: { name: string; value: number; qty: number; rank: number }[] }>();
      for (const r of rs) {
        const pname = String(r.party_name ?? "—");
        let g = byParty.get(pname);
        if (!g) { g = { rank: num(r.party_rank) || 999, total: num(r.party_total_sales_value), items: [] }; byParty.set(pname, g); }
        g.items.push({ name: String(r.stock_item_name ?? "—"), value: num(r.sales_value), qty: num(r.quantity_sold), rank: num(r.item_rank_in_party) || 999 });
      }
      const parties = [...byParty.entries()].sort((x, y) => x[1].rank - y[1].rank).slice(0, partyLimit);
      const displayRows: Record<string, unknown>[] = [];
      const canonicals: CanonicalValue[] = [];
      const insights: BrainInsight[] = [];
      for (const [pname, g] of parties) {
        const items = g.items.sort((x, y) => x.rank - y.rank);
        for (const it of items) displayRows.push({ customer: pname, product: it.name, sales_value: it.value, quantity: it.qty });
        // Per-customer total → provenance pool (so the prose can cite it), hidden bullet.
        canonicals.push(cur(`Sales to ${pname}`, `get_party_wise_sold_stock.party.${pname}`, g.total, { hidden: true, entity: pname }));
        const top = items[0];
        if (top) insights.push(ins("info", "neutral", `${pname}'s top product: ${top.name} (${fmtAmount(top.value)}).`, top.value));
      }
      if (insights.length > 3) insights.length = 3; // lead with the top customers, not every one
      return { canonicals, rows: displayRows, insights };
    },
  },
  {
    tool: "stock_ranking",
    fn: "get_stock_item_ranking",
    // schema-driven: direction (top/worst), metric (sales/quantity/…), limit, party,
    // stock_group, etc. all come from the LLM via inputSchema. No `match` — routes
    // through the schema-aware planner so "worst 5 by quantity" is honoured.
    title: (a) => {
      if (a.input?.by_party) return `Top customers for ${(a.input?.item_name as string) ?? "product"}`;
      const dir = a.input?.direction === "asc" ? "Worst" : "Top";
      const n = a.input?.limit != null ? Number(a.input?.limit) : 10;
      const by = a.input?.metric === "quantity_sold" ? " by quantity" : "";
      const who = a.party ?? (a.input?.party_name as string | undefined);
      return who ? `${dir} ${n} products sold to ${who}${by}` : `${dir} ${n} products${by}`;
    },
    description: "RANKED top/bottom N products by sales value OR quantity over a period — for 'top/best/highest' or 'worst/bottom/lowest' selling products/items/SKUs ('top 10 products', 'worst 5 by quantity'), honouring the requested count. Also THE tool for products-by-customer ('what did [party] buy', 'top products sold to [party]') via the party_name filter — its values match Tally's Sales column. For the full list of everything ONE customer bought, set a high limit.",
    args: (cid, a) => {
      const out = genericArgsFor("get_stock_item_ranking", cid, a);
      // A customer-scoped ranking: keep ledger-wise rows (the only mode that returns
      // item NAMES — "auto" refuses to group multi-ledger matches and nulls the name),
      // and fetch enough rows so the digest can MERGE the customer's ledgers ("Amazon"
      // + "Amazon - Debtors") by item and re-rank into one true top-N.
      if (out.p_party_name) {
        out.p_party_breakdown = "ledger";
        out.p_limit = Math.max(Number(out.p_limit) || 10, 25);
      }
      // Reverse mode: filtered to ONE item (p_item_name), ranked across parties — for
      // "which customers bought product X". Ledger-wise rows give per-party values.
      if (a.input?.by_party) {
        out.p_party_breakdown = "ledger";
        out.p_limit = Math.max(Number(out.p_limit) || 10, 100);
      }
      return out;
    },
    digest: (rows, a) => {
      const rs = asRows(rows);
      // REVERSE mode: rows are one item across parties → rank the CUSTOMERS who bought
      // it ("which customers bought product X" / "top products and their customers").
      if (a.input?.by_party) {
        const itemName = String(a.input?.item_name ?? "this product");
        const byParty = new Map<string, { name: string; qty: number; sales: number }>();
        for (const r of rs) {
          const p = String(r.party_name ?? "—").trim();
          if (!p || p === "—") continue;
          const g = byParty.get(p) ?? { name: p, qty: 0, sales: 0 };
          g.qty += num(r.quantity_sold ?? r.qty); g.sales += num(r.sales_value ?? r.value); byParty.set(p, g);
        }
        const lim = Number(a.input?.limit) > 0 ? Number(a.input?.limit) : 5;
        const top = [...byParty.values()].sort((x, y) => y.sales - x.sales).slice(0, lim);
        if (!top.length) {
          return { canonicals: [], rows: [], insights: [ins("info", "neutral", `No customers found for ${itemName}.`)] };
        }
        const tot = top.reduce((s, g) => s + g.sales, 0);
        return {
          canonicals: [cur(`Buyers of ${itemName}`, "get_stock_item_ranking.buyers", tot, { hidden: true })],
          rows: top.map((g) => ({ customer: g.name, quantity: g.qty, sales_value: g.sales })),
          insights: [ins("info", "neutral", `Top buyer of ${itemName}: ${top[0].name} (${fmtAmount(top[0].sales)}).`, top[0].sales)],
          visuals: top.length >= 2
            ? [{ kind: "bars", title: `Top customers for ${itemName}`, currency: true, series: top.slice(0, 8).map((g) => ({ label: g.name, value: g.sales })) }]
            : [],
        };
      }
      const metric = String(a.input?.metric ?? "sales_value");
      const isQty = metric !== "sales_value";
      const nameOf = (r: Record<string, unknown>) =>
        String(r.stock_item_name ?? r.item_name ?? r.name ?? "—");
      const qtyOf = (r: Record<string, unknown>) => num(r.quantity_sold ?? r.qty);
      const salesOf = (r: Record<string, unknown>) => num(r.sales_value ?? r.total_sales ?? r.value);
      // MERGE by item across the customer's ledgers (party-scoped rankings return
      // top-N PER ledger → duplicate names), then re-rank. Harmless when unique.
      const merged = new Map<string, { name: string; qty: number; sales: number; group: unknown }>();
      for (const r of rs) {
        const name = nameOf(r);
        if (name === "—") continue;
        const g = merged.get(name) ?? { name, qty: 0, sales: 0, group: r.stock_group_name ?? "—" };
        g.qty += qtyOf(r); g.sales += salesOf(r);
        merged.set(name, g);
      }
      const valOf = (g: { qty: number; sales: number }) => (isQty ? g.qty : g.sales);
      const limit = Number(a.input?.limit) > 0 ? Number(a.input?.limit) : 10;
      const ranked = [...merged.values()]
        .sort((x, y) => (a.input?.direction === "asc" ? valOf(x) - valOf(y) : valOf(y) - valOf(x)))
        .slice(0, limit);
      const dir = a.input?.direction === "asc" ? "Lowest" : "Top";
      const metricLabel = isQty ? "quantity" : "sales value";
      const fmtVal = (n: number) => (isQty ? n.toLocaleString("en-IN") : fmtAmount(n));
      const total = ranked.reduce((s, g) => s + valOf(g), 0);
      // Nothing sold in this scope (e.g. Amazon had no items in FY23-24): the RPC
      // still returns the catalog at zero. Say "no sales" — never a ranking of zeros.
      if (total === 0 || ranked.length === 0) {
        return {
          canonicals: [cur(`Sales${a.party ? ` to ${a.party}` : ""} (${a.period?.label ?? "period"})`, "get_stock_item_ranking.sum", 0)],
          rows: [],
          insights: [ins("info", "neutral",
            `No sales${a.party ? ` to ${a.party}` : ""} in ${a.period?.label ?? "this period"} — every ranked product is zero for this window.`)],
        };
      }
      const series = ranked.slice(0, 8).map((g) => ({ label: g.name, value: valOf(g) }));
      const insights: BrainInsight[] = [ins("info", "neutral",
        `${ranked.length} product${ranked.length === 1 ? "" : "s"} ranked by ${metricLabel}. ${dir}: ${ranked[0].name} at ${fmtVal(valOf(ranked[0]))}.`,
        valOf(ranked[0]))];
      const visuals: BrainVisual[] = series.some((s) => s.value > 0)
        ? [{ kind: "bars", title: `${dir} products by ${metricLabel}`, currency: !isQty, series }]
        : [];
      // Clean table + avg selling price (sales ÷ qty) — answers "with average price".
      const projected = ranked.map((g) => ({
        product: g.name,
        stock_group: g.group,
        quantity_sold: g.qty,
        sales_value: g.sales,
        avg_price: g.qty > 0 ? Math.round(g.sales / g.qty) : 0,
      }));
      // Full itemised total across ALL the party's items (not just the shown top-N) —
      // hidden, so the multi-hop reconciliation can compare it to the customer's known
      // total accurately.
      const allItemised = [...merged.values()].reduce((s, g) => s + g.sales, 0);
      return {
        canonicals: [
          isQty
            ? cnt("Total (ranked products, qty)", "get_stock_item_ranking.sum", total)
            : cur("Total (ranked products)", "get_stock_item_ranking.sum", total),
          ...(a.party ? [cur("Itemised total", "get_stock_item_ranking.itemised_total", allItemised, { hidden: true, entity: a.party })] : []),
        ],
        rows: projected, insights, visuals,
      };
    },
  },
  {
    tool: "receivables",
    fn: "get_receivables_from_ledger",
    title: () => "Receivables by party",
    description: "Who owes the business money — outstanding receivable per party (as of today).",
    match: /\b(receivab|outstanding|owes? (us|me)|collect|udhaar|dues from)\b/i,
    args: (cid) => ({ p_company_id: cid }),
    digest: (rows) => {
      const rs = asRows(rows);
      const total = rs.reduce((s, r) => s + num(r.outstanding_amount), 0);
      const sorted = rs.slice().sort((a, b) => num(b.outstanding_amount) - num(a.outstanding_amount));
      const top3 = sorted.slice(0, 3).reduce((s, r) => s + num(r.outstanding_amount), 0);
      const conc = total > 0 ? (top3 / total) * 100 : 0;
      const insights: BrainInsight[] = [
        ins("info", "neutral", `${fmtAmount(total)} owed across ${rs.length} ${rs.length === 1 ? "party" : "parties"}.`, total),
      ];
      if (rs.length >= 3 && total > 0) {
        insights.push(ins("concentration", conc > 60 ? "warn" : "neutral",
          `Top 3 parties are ${conc.toFixed(0)}% of receivables (${fmtAmount(top3)}) — ${conc > 60 ? "concentration risk if one slips" : "fairly spread"}.`,
          top3));
      }
      const visuals: BrainVisual[] = sorted.length
        ? [{ kind: "bars", title: "Top parties by outstanding", currency: true,
             series: sorted.slice(0, 8).map((r) => ({ label: String(r.party_name ?? "—"), value: num(r.outstanding_amount) })) }]
        : [];
      return {
        canonicals: [
          cur("Total receivables", "get_receivables_from_ledger.sum", total),
          cnt("Parties with dues", "get_receivables_from_ledger.count", rs.length),
        ],
        rows: sorted.map((r) => ({ party_name: r.party_name, outstanding_amount: r.outstanding_amount })),
        insights, visuals,
      };
    },
  },
  {
    tool: "payables",
    fn: "get_payables_from_ledger",
    title: () => "Payables by vendor",
    description: "Who the business owes money to — outstanding payable per vendor (as of today).",
    match: /\b(payab|we owe|owe to|do i owe|i owe|vendor dues|dues to|creditors?)\b/i,
    args: (cid) => ({ p_company_id: cid }),
    digest: (rows) => {
      const rs = asRows(rows);
      const total = rs.reduce((s, r) => s + num(r.outstanding_amount), 0);
      const sorted = rs.slice().sort((a, b) => num(b.outstanding_amount) - num(a.outstanding_amount));
      const insights: BrainInsight[] = [
        ins("info", "neutral", `${fmtAmount(total)} payable across ${rs.length} ${rs.length === 1 ? "vendor" : "vendors"}.`, total),
      ];
      if (sorted.length > 0 && total > 0) {
        const top = sorted[0];
        const share = (num(top.outstanding_amount) / total) * 100;
        insights.push(ins("concentration", share > 50 ? "warn" : "neutral",
          `${top.party_name} alone is ${share.toFixed(0)}% of payables (${fmtAmount(num(top.outstanding_amount))}).`,
          num(top.outstanding_amount)));
      }
      const visuals: BrainVisual[] = sorted.length
        ? [{ kind: "bars", title: "Top vendors by payable", currency: true,
             series: sorted.slice(0, 8).map((r) => ({ label: String(r.party_name ?? "—"), value: num(r.outstanding_amount) })) }]
        : [];
      return {
        canonicals: [
          cur("Total payables", "get_payables_from_ledger.sum", total),
          cnt("Vendors owed", "get_payables_from_ledger.count", rs.length),
        ],
        rows: sorted.map((r) => ({ party_name: r.party_name, outstanding_amount: r.outstanding_amount })),
        insights, visuals,
      };
    },
  },
  {
    tool: "overdue_bills",
    fn: "get_billwise_receivables",
    enrich: { primaryFor: ["receivables"], lens: "aging" },
    title: () => "Open bills (bill-wise, by overdue days)",
    description: "Bill-wise outstanding receivables: every open receivable bill with its outstanding amount, party, and days overdue — one row per invoice, whole book, no party needed, server-bounded. THE tool for 'bill-wise details with outstanding', 'open/outstanding bills', 'outstanding invoices', and any aging/overdue question.",
    match: /\b(overdue|aging|ageing|oldest|days? (late|overdue)|90 days|bill ?wise)\b/i,
    args: (cid) => ({ p_company_id: cid, p_only_open: true, _limit: 40, _offset: 0 }),
    digest: (rows) => {
      const rs = asRows(rows).sort((a, b) => num(b.days_overdue) - num(a.days_overdue));
      const bucketDefs = [
        { label: "0–30d", color: "var(--green)", lo: -1e9, hi: 30 },
        { label: "31–60d", color: "var(--blue)", lo: 31, hi: 60 },
        { label: "61–90d", color: "var(--orange)", lo: 61, hi: 90 },
        { label: "90+ d", color: "var(--red)", lo: 91, hi: 1e9 },
      ];
      const buckets = bucketDefs.map((b) => ({
        label: b.label, color: b.color,
        value: rs
          .filter((r) => { const d = num(r.days_overdue); return d >= b.lo && d <= b.hi; })
          .reduce((s, r) => s + num(r.outstanding_amount), 0),
      }));
      const over90 = buckets[3].value;
      const over90Count = rs.filter((r) => num(r.days_overdue) > 90).length;
      const oldest = rs[0];
      const insights: BrainInsight[] = [];
      if (over90 > 0) {
        insights.push(ins("alert", "bad",
          `${fmtAmount(over90)} is over 90 days overdue across ${over90Count} bill${over90Count === 1 ? "" : "s"} — at real risk of going bad.`,
          over90));
      }
      if (oldest) {
        insights.push(ins("clock", num(oldest.days_overdue) > 365 ? "bad" : "warn",
          `Oldest open bill: ${fmtAmount(num(oldest.outstanding_amount))} from ${oldest.party_name}, ${num(oldest.days_overdue)} days overdue.`,
          num(oldest.outstanding_amount)));
      }
      const open = buckets.reduce((s, b) => s + b.value, 0);
      const filled = buckets.filter((b) => b.value > 0);
      // The aging donut only tells a story when the money is SPREAD across ≥2 buckets.
      // When every open bill sits in ONE bucket (uniformly stale books — the common
      // "nothing's been paid in ages" case, e.g. all bills 800+ days), a one-slice donut
      // is a solid ring that reads as "no chart". Fall back to WHO owes — outstanding by
      // party, the collection list — the more useful cut when aging doesn't differentiate.
      // Deterministic, summed from cells (no LLM), so a chart always lands.
      let visuals: BrainVisual[] = [];
      if (filled.length >= 2) {
        visuals = [{ kind: "donut", title: "Receivables by age", currency: true,
                     centerValue: fmtINR(open), centerLabel: "open", series: filled }];
      } else if (open > 0) {
        const byParty = new Map<string, number>();
        for (const r of rs) {
          const p = String(r.party_name ?? "—");
          byParty.set(p, (byParty.get(p) ?? 0) + num(r.outstanding_amount));
        }
        const top = [...byParty.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 8);
        if (top.length >= 2) {
          // Distinct title from the receivables-ledger chart ("Top parties by outstanding"):
          // this tool is the OPEN/overdue-bill lens, so a "who owes me money" answer that
          // pairs both reads as two different cuts, not two same-named charts that disagree.
          visuals = [{ kind: "bars", title: "Top parties by overdue amount", currency: true,
                       series: top.map(([label, value]) => ({ label, value })) }];
        }
      }
      return { canonicals: [], rows: rs, insights, visuals };
    },
  },
  {
    tool: "cash_position",
    fn: "get_cash_bank_breakdown",
    title: () => "Cash & bank position",
    description: "Current cash-in-hand and bank balances (as of today).",
    match: /\b(cash|bank balance|paise|kitna paisa|liquidity)\b/i,
    args: (cid) => ({ p_company_id: cid }),
    digest: (rows) => {
      const r = asRows(rows)[0] ?? {};
      return {
        canonicals: [
          cur("Total cash & bank", "get_cash_bank_breakdown.total_cash_bank", num(r.total_cash_bank)),
          cur("Cash in hand", "get_cash_bank_breakdown.cash_in_hand", num(r.cash_in_hand)),
        ],
      };
    },
  },
  {
    tool: "cash_flow",
    fn: "get_cash_flow_summary",
    enrich: { primaryFor: ["cash_position"], lens: "total" },
    title: (a) => `Cash flow (${a.period?.label ?? "period"})`,
    description: "Receipts, payments and net cash flow for a date range.",
    match: /\b(cash ?flow|inflow|outflow|receipts? vs payments?)\b/i,
    args: (cid, a) => ({ p_company_id: cid, p_start_date: a.period!.from, p_end_date: a.period!.to }),
    digest: (rows, a) => {
      const r = asRows(rows)[0] ?? {};
      const receipts = num(r.total_receipts);
      const payments = num(r.total_payments);
      const net = num(r.net_cash_flow);
      const insights: BrainInsight[] = [
        ins(net >= 0 ? "trend-up" : "trend-down", net >= 0 ? "good" : "bad",
          net >= 0
            ? `Net positive: ${fmtAmount(net)} more came in than went out this period.`
            : `Net negative: ${fmtAmount(Math.abs(net))} more went out than came in — burning cash.`,
          net),
      ];
      const visuals: BrainVisual[] = [{
        kind: "bars", title: "Cash in vs out", currency: true,
        series: [
          { label: "Receipts", value: receipts, color: "var(--green)" },
          { label: "Payments", value: payments, color: "var(--red)" },
        ],
      }];
      return {
        canonicals: [
          cur(`Receipts (${a.period?.label})`, "get_cash_flow_summary.total_receipts", receipts),
          cur(`Payments (${a.period?.label})`, "get_cash_flow_summary.total_payments", payments),
          cur(`Net cash flow (${a.period?.label})`, "get_cash_flow_summary.net_cash_flow", net),
        ],
        insights, visuals,
      };
    },
  },
  {
    tool: "profit_loss",
    fn: "get_profit_and_loss_statement",
    title: (a) => `Profit & loss (${a.period?.label ?? "period"})`,
    description: "P&L for a date range: revenue, COGS, gross profit, expenses, net profit, margins.",
    match: /\b(profit|p\s*&\s*l|pnl|margin|net income|loss|kamai|munafa)\b/i,
    args: (cid, a) => ({ p_company_id: cid, start_date: a.period!.from, end_date: a.period!.to }),
    digest: (rows, a) => {
      const r = asRows(rows)[0] ?? {};
      const L = a.period?.label;
      const revenue = num(r.total_revenue);
      const cogs = num(r.total_cogs);
      const gross = num(r.gross_profit);
      const indirect = num(r.indirect_expenses);
      const net = num(r.net_profit);
      const nm = num(r.net_margin_percent);
      const insights: BrainInsight[] = [
        ins(net >= 0 ? "check" : "alert", net >= 0 ? "good" : "bad",
          net >= 0
            ? `Profitable: ${fmtAmount(net)} net (${nm.toFixed(1)}% margin) for ${L}.`
            : `Loss-making: ${fmtAmount(net)} net (${nm.toFixed(1)}% margin) for ${L}.`,
          net),
      ];
      if (indirect > 0 || cogs > 0) {
        const bigger = indirect >= cogs ? { n: "indirect expenses", v: indirect } : { n: "cost of goods", v: cogs };
        insights.push(ins("info", "neutral", `Biggest drag on profit: ${bigger.n} at ${fmtAmount(bigger.v)}.`, bigger.v));
      }
      const visuals: BrainVisual[] = (revenue !== 0 || net !== 0)
        ? [{ kind: "waterfall", title: `P&L bridge (${L})`,
             stages: [
               { label: "Revenue", value: revenue },
               { label: "COGS", value: -Math.abs(cogs) },
               { label: "Gross profit", value: gross, bold: true },
               { label: "Indirect exp", value: -Math.abs(indirect) },
               { label: "Net profit", value: net, bold: true, color: net >= 0 ? "var(--green)" : "var(--red)" },
             ] }]
        : [];
      return {
        canonicals: [
          cur(`Revenue (${L})`, "get_profit_and_loss_statement.total_revenue", revenue),
          cur(`Gross profit (${L})`, "get_profit_and_loss_statement.gross_profit", gross),
          pct(`Gross margin (${L})`, "get_profit_and_loss_statement.gross_margin_percent", num(r.gross_margin_percent)),
          cur(`Indirect expenses (${L})`, "get_profit_and_loss_statement.indirect_expenses", indirect),
          cur(`Net profit (${L})`, "get_profit_and_loss_statement.net_profit", net),
          pct(`Net margin (${L})`, "get_profit_and_loss_statement.net_margin_percent", nm),
        ],
        insights, visuals,
      };
    },
  },
  {
    tool: "credit_notes",
    fn: "get_credit_note_total",
    title: (a) => `Credit notes (${a.period?.label ?? "period"})`,
    description: "Total credit-note (sales return) value for a date range.",
    match: /\b(credit notes?|sales returns?|returns? value)\b/i,
    args: (cid, a) => ({ p_company_id: cid, p_start_date: a.period!.from, p_end_date: a.period!.to }),
    digest: (rows, a) => ({
      canonicals: [cur(`Credit notes (${a.period?.label})`, "get_credit_note_total", scalarOf(rows) ?? 0)],
    }),
  },
  {
    tool: "voucher_total",
    fn: "get_voucher_total_amount",
    title: (a) => `${a.voucherType ?? "Voucher"} total (${a.period?.label ?? "period"})`,
    description: "Total value of ONE voucher type (e.g. Payment, Receipt, Purchase, Journal) for a date range. Set voucher_type.",
    args: (cid, a) => ({
      p_company_id: cid, p_voucher_type: a.voucherType ?? "Payment",
      p_start_date: a.period!.from, p_end_date: a.period!.to,
    }),
    digest: (rows, a) => ({
      canonicals: [cur(`${a.voucherType ?? "Voucher"} total (${a.period?.label})`, "get_voucher_total_amount", scalarOf(rows) ?? 0)],
    }),
  },
  {
    tool: "recent_invoices",
    fn: "get_sales_bills_data_paginated",
    enrich: { primaryFor: ["sales_total"], lens: "breakdown" },
    title: (a) => `Sales invoices (${a.period?.label ?? "period"})`,
    description: "Individual sales invoices (party, date, number, amount) for a date range.",
    match: /\b(invoices?|bills?|vouchers?) (list|raised|issued|in|for|of)\b|\blist .*invoices?\b/i,
    args: (cid, a) => ({
      p_company_id: cid, p_start_date: a.period!.from, p_end_date: a.period!.to,
      p_limit: 15, p_offset: 0,
    }),
    digest: (rows) => ({ canonicals: [], rows: asRows(rows) }),
  },
  {
    tool: "reorder_items",
    fn: "get_inventory_forecasting_data",
    title: () => "Reorder recommendations",
    description: "Stock items near/below reorder point with months-of-stock and suggested order quantity.",
    match: /\b(reorder|stock ?out|running (low|out)|order (more|stock)|months? of stock)\b/i,
    args: (cid) => ({ p_company_id: cid, p_months: 3 }),
    digest: (rows) => ({ canonicals: [], rows: asRows(rows) }),
  },
  {
    tool: "stock_items",
    fn: "get_stock_items_paginated",
    title: () => "Stock items",
    // no `match`: "stock/inventory" is too broad and co-fired on ranking asks
    // ("worst 5 products in inventory"). Routes via the planner, which picks this
    // only for a genuine stock-on-hand listing — never for best/worst rankings.
    description: "Plain listing of current stock items with quantity and value (stock on hand). Use ONLY for 'show/list my stock', 'inventory on hand', 'what items do I have'. NOT for best/worst-selling or ranking questions — use stock_ranking for those.",
    args: (cid) => ({ p_company_id: cid, p_limit: 20, p_offset: 0 }),
    digest: (rows) => ({ canonicals: [], rows: asRows(rows) }),
  },
  /* ---- Inventory depth (B3 — reliable-fn coverage, CFO-BRAIN-PLAN §9) ---- */
  {
    tool: "slow_stock",
    fn: "get_slow_moving_stock",
    title: () => "Slow-moving / dead stock",
    description: "Stock items with NO movement (no sales/purchases) for a long time — dead or slow-moving stock sitting on the shelf. Each row: item, quantity on hand, days idle. Use for 'dead stock', 'slow-moving items', 'what's not selling', 'stock not moving', 'obsolete inventory'. Optional inactivity_days / godown / party. NOT for reorder (use reorder_items) or a plain stock list (use stock_items).",
    match: /\b(dead stock|slow[\s-]?moving|obsolete (stock|inventory)|non[\s-]?moving|not (selling|moving)|stuck (stock|inventory)|stale (stock|inventory)|gathering dust)\b/i,
    args: (cid, a) => ({
      p_company_id: cid,
      p_as_of_date: a.period?.explicit ? a.period.to : iso(new Date()),
      p_inactivity_days: Number(a.input?.inactivity_days) > 0 ? Number(a.input?.inactivity_days) : 90,
      p_only_in_stock: true,
      p_limit: Number(a.input?.limit) > 0 ? Math.min(50, Number(a.input?.limit)) : 12,
    }),
    digest: (rows) => {
      const rs = asRows(rows)
        .map((r) => ({
          item: String(r.stock_item_name ?? "—"),
          qty: num(r.quantity_as_of ?? r.closing_qty),
          unit: String(r.unit_name ?? ""),
          idle: num(r.days_since_last_movement ?? r.days_since_last_sale),
          lastMove: r.last_movement_date ?? r.last_sale_date ?? "—",
        }))
        .filter((r) => r.idle > 0 || r.qty > 0)
        .sort((x, y) => y.idle - x.idle);
      if (rs.length === 0) {
        return { canonicals: [], insights: [ins("trend-up", "good", "No slow-moving stock — everything is turning over.")] };
      }
      const worst = rs[0];
      return {
        canonicals: [cnt("Slow-moving items", "get_slow_moving_stock.count", rs.length)],
        rows: rs.slice(0, 12).map((r) => ({ item: r.item, qty_on_hand: r.qty, unit: r.unit, idle_days: Math.round(r.idle), last_movement: r.lastMove })),
        insights: [
          ins("alert", "warn",
            `${rs.length} slow-moving item${rs.length === 1 ? "" : "s"} on the shelf. Oldest: ${worst.item} — ${worst.qty.toLocaleString("en-IN")} ${worst.unit} idle ${Math.round(worst.idle)} days.`, rs.length),
        ],
      };
    },
  },
  {
    tool: "stock_movement",
    fn: "get_stock_movement",
    title: (a) => a.period?.explicit ? `Stock movement (${a.period.label})` : "Stock movement",
    description: "Per-item stock movement over a period: opening, inward, outward, net and closing quantity, plus the value moved. Use for 'stock movement', 'inward/outward of items', 'movement of item X', 'how much of X came in and went out'. Optional item_name / godown filters. NOT for slow/dead stock (use slow_stock) or best/worst sellers (use stock_ranking).",
    match: /\b(stock|item|inventory)\s+(movement|inward|outward)|movement of (the )?(item|stock)|inward.{0,8}outward\b/i,
    args: (cid, a) => {
      const out: Record<string, unknown> = {
        p_company_id: cid,
        p_start_date: a.period!.from,
        p_end_date: a.period!.to,
        p_limit: Number(a.input?.limit) > 0 ? Math.min(50, Number(a.input?.limit)) : 12,
      };
      const item = a.party ?? (typeof a.input?.item_name === "string" ? a.input?.item_name : undefined);
      if (item) out.p_item_name = item;
      return out;
    },
    digest: (rows, a) => {
      const rs = asRows(rows)
        .map((r) => ({
          item: String(r.stock_item_name ?? "—"),
          inward: num(r.inward_qty),
          outward: num(r.outward_qty),
          net: num(r.net_qty),
          closing: num(r.calculated_closing_qty),
          unit: String(r.unit_name ?? ""),
          moveVal: num(r.movement_value),
        }))
        .filter((r) => r.inward !== 0 || r.outward !== 0 || r.net !== 0)
        .sort((x, y) => y.moveVal - x.moveVal);
      if (rs.length === 0) {
        return { canonicals: [], insights: [ins("info", "neutral", `No stock movement found for ${a.period?.label ?? "this period"}.`)] };
      }
      const top = rs.slice(0, 12);
      const big = rs[0];
      return {
        canonicals: [cur(`Top mover by value (${a.period?.label})`, "get_stock_movement.top", big.moveVal, { role: "total", entity: big.item })],
        extraProvenance: top.map((r) => r.moveVal),
        rows: top.map((r) => ({ item: r.item, inward: r.inward, outward: r.outward, net: r.net, closing_qty: r.closing, unit: r.unit })),
        insights: [
          ins("info", "neutral",
            `${rs.length} item${rs.length === 1 ? "" : "s"} moved in ${a.period?.label ?? "the period"}. Biggest by value: ${big.item} — net ${big.net.toLocaleString("en-IN")} ${big.unit}.`, big.moveVal),
        ],
      };
    },
  },
  {
    tool: "money_flow",
    fn: "get_expense_breakdown_by_ledger",
    enrich: { primaryFor: ["profit_loss"], lens: "breakdown" },
    allTime: true,
    title: () => "Where the money goes",
    description: "Expense composition by ledger — where spend goes. Use for money-flow / spend-breakdown / cost-structure questions.",
    match: /\b(money ?flow|where.*(money|cash|spend).*(go|going)|fund ?flow|spend(ing)? breakdown|cost (breakdown|structure)|expense breakdown)\b/i,
    // Honour an explicitly-asked period; otherwise wide (composition across the
    // books — a bare current-month default would be empty on historical data).
    args: (cid, a) => a.period?.explicit
      ? { p_company_id: cid, start_date: a.period.from, end_date: a.period.to }
      : { p_company_id: cid, start_date: "2000-01-01", end_date: iso(new Date()) },
    digest: (rows, a) => {
      // Label every figure with the window we actually pulled (the asked period,
      // or "all-time" for a bare spend question) — never a stale "all-time".
      const scoped = a.period?.explicit === true;
      const scope = scoped ? a.period!.label : "all-time";
      const r = asRows(rows)[0] ?? {};
      const breakdown = (Array.isArray(r.breakdown) ? r.breakdown : []) as Record<string, unknown>[];
      const total = num(r.total_expense) || breakdown.reduce((s, b) => s + num(b.total_amount), 0);
      const sorted = breakdown.slice().sort((a, b) => num(b.total_amount) - num(a.total_amount));
      const top = sorted.slice(0, 8);
      const otherSum = sorted.slice(8).reduce((s, b) => s + num(b.total_amount), 0);
      const series = top.map((b, i) => ({ label: String(b.ledger_name ?? "—"), value: num(b.total_amount), color: PALETTE[i % PALETTE.length] }));
      if (otherSum > 0) series.push({ label: `Other (${sorted.length - 8} ledgers)`, value: otherSum, color: "var(--text-3)" });
      const insights: BrainInsight[] = [];
      if (sorted.length > 0 && total > 0) {
        const big = sorted[0];
        const share = (num(big.total_amount) / total) * 100;
        insights.push(ins("concentration", share > 25 ? "warn" : "neutral",
          `Biggest cost ${scoped ? `in ${scope}` : "across your books"} is ${big.ledger_name} at ${fmtAmount(num(big.total_amount))} — ${share.toFixed(0)}% of ${scope} spend.`,
          num(big.total_amount)));
        const top5 = sorted.slice(0, 5).reduce((s, b) => s + num(b.total_amount), 0);
        insights.push(ins("info", "neutral", `Top 5 ledgers are ${((top5 / total) * 100).toFixed(0)}% of your ${fmtAmount(total)} ${scope} spend across ${sorted.length} ledgers.`, top5));
      }
      const visuals: BrainVisual[] = series.length
        ? [{ kind: "donut", title: `Where the money goes (${scope})`, currency: true, centerValue: fmtINR(total), centerLabel: "spend", series }]
        : [];
      return {
        canonicals: [cur(`Total expenses (${scope})`, "get_expense_breakdown_by_ledger.total_expense", total)],
        rows: top.map((b) => ({ ledger: b.ledger_name, amount: b.total_amount, txns: b.transaction_count })),
        insights, visuals,
      };
    },
  },
  /* ---- Purchases & expense heads (B1 — reliable-fn coverage, CFO-BRAIN-PLAN §9) ---- */
  {
    tool: "purchase_total",
    fn: "get_purchase_total",
    title: (a) => `Total purchases (${a.period?.label ?? "period"})`,
    description: "Total purchase value (vendor spend / goods bought) for a date range — a single number. Use for 'total purchases', 'how much did we buy', 'purchase value', 'vendor outflow'. NOT for a supplier-by-supplier breakdown (use supplier_purchases) and NOT for expense ledgers like rent/salary (use expense_heads or money_flow).",
    match: /\b(total purchases?|how much.*(purchas|bought)|purchase (value|spend|amount)|vendor (spend|outflow)|kharid)\b/i,
    args: (cid, a) => ({ p_company_id: cid, p_start_date: a.period!.from, p_end_date: a.period!.to }),
    digest: (rows, a) => ({
      canonicals: [cur(`Total purchases (${a.period?.label})`, "get_purchase_total", scalarOf(rows) ?? 0, { role: "total" })],
    }),
  },
  {
    tool: "supplier_purchases",
    fn: "get_supplier_purchase_summary",
    // NOT a companion of purchase_total: get_purchase_total counts purchase-voucher
    // amounts while get_supplier_purchase_summary sums per-creditor ledger turnover,
    // so the two figures are on different bases and juxtaposing them misleads
    // (a single supplier's total can exceed the voucher total). Kept standalone.
    title: (a) => a.period?.explicit ? `Top suppliers (${a.period.label})` : "Top suppliers (by purchases)",
    description: "Suppliers/vendors ranked by total purchases, with transaction count and last-purchase recency. Use for 'top suppliers', 'biggest vendors', 'who do we buy the most from', 'supplier concentration', 'vendor spend breakdown'. This is the PURCHASE/PAYABLE side — never use it for customers (that's top_customers).",
    match: /\b(top|biggest|largest|main|major)\b.*\b(suppliers?|vendors?|creditors?)\b|\b(suppliers?|vendors?)\b.*\b(by purchases?|we buy|spend|concentration)\b/i,
    // get_supplier_purchase_summary uses unprefixed start_date/end_date + p_limit.
    args: (cid, a) => ({
      p_company_id: cid,
      start_date: a.period!.from,
      end_date: a.period!.to,
      p_limit: Number(a.input?.limit) > 0 ? Math.min(50, Number(a.input?.limit)) : 10,
    }),
    digest: (rows, a) => {
      const rs = asRows(rows)
        .map((r) => ({
          name: String(r.supplier_name ?? r.party_name ?? "—").replace(/-Creditors?$/i, "").trim(),
          total: num(r.total_purchases ?? r.total_amount),
          txns: num(r.transaction_count),
          last: r.last_purchase_date,
        }))
        .filter((r) => r.total !== 0)
        .sort((x, y) => y.total - x.total);
      if (rs.length === 0) {
        return { canonicals: [], insights: [ins("info", "neutral", `No purchases found for ${a.period?.label ?? "this period"}.`)] };
      }
      const total = rs.reduce((s, r) => s + r.total, 0);
      const top = rs.slice(0, 8);
      const big = rs[0];
      const share = total > 0 ? (big.total / total) * 100 : 0;
      const canonicals = [
        cur(`Top supplier (${a.period?.label})`, "get_supplier_purchase_summary.top", big.total, { role: "total", entity: big.name }),
        cur(`Purchases from top ${rs.length} suppliers (${a.period?.label})`, "get_supplier_purchase_summary.total", total, { hidden: true }),
      ];
      return {
        canonicals,
        extraProvenance: top.map((r) => r.total),
        rows: top.map((r) => ({ supplier: r.name, total_purchases: r.total, transactions: r.txns, last_purchase: r.last })),
        insights: [
          ins("concentration", share > 40 ? "warn" : "neutral",
            `Top supplier is ${big.name} at ${fmtAmount(big.total)} — ${share.toFixed(0)}% of spend across the top ${rs.length} suppliers.`, big.total),
        ],
        visuals: [{
          kind: "bars", title: `Top suppliers by purchases (${a.period?.explicit ? a.period.label : "all-time"})`, currency: true,
          series: top.map((r, i) => ({ label: r.name, value: r.total, color: PALETTE[i % PALETTE.length] })),
        }],
      };
    },
  },
  {
    tool: "expense_heads",
    fn: "get_top_expense_heads",
    title: (a) => `Top expense heads (${a.period?.explicit ? a.period.label : "all-time"})`,
    description: "Top expense LEDGERS/HEADS ranked by total spend (Direct + Indirect expenses) — a ranked list with a bar chart. Use for 'top/biggest/largest expense heads', 'highest spending categories', 'where is most of my money going by head', 'main cost drivers'. money_flow gives the donut composition; this gives the ranked heads. NOT purchases of goods (use purchase_total/supplier_purchases).",
    match: /\b(top|biggest|largest|highest|main|major)\b[\s\w]*\bexpense|expense (heads?|categor|ledgers?|drivers?)|where.*(spend|money).*(go|going).*(head|categor)|cost drivers?\b/i,
    args: (cid, a) => ({
      p_company_id: cid,
      p_start_date: a.period!.from,
      p_end_date: a.period!.to,
      p_limit: Number(a.input?.limit) > 0 ? Math.min(25, Number(a.input?.limit)) : 8,
    }),
    digest: (rows, a) => {
      const rs = asRows(rows)
        .map((r) => ({ head: String(r.expense_head ?? r.ledger_name ?? r.ledger ?? "—"), amount: num(r.total_amount ?? r.amount) }))
        .filter((r) => r.amount !== 0)
        .sort((x, y) => y.amount - x.amount);
      if (rs.length === 0) {
        return { canonicals: [], insights: [ins("info", "neutral", `No expense ledgers found for ${a.period?.label ?? "this period"}.`)] };
      }
      const total = rs.reduce((s, r) => s + r.amount, 0);
      const top = rs.slice(0, 8);
      const big = rs[0];
      const share = total > 0 ? (big.amount / total) * 100 : 0;
      const canonicals = [
        cur(`Biggest expense head (${a.period?.explicit ? a.period.label : "all-time"})`, "get_top_expense_heads.top", big.amount, { role: "total", entity: big.head }),
        cur(`Top ${rs.length} expense heads total (${a.period?.explicit ? a.period.label : "all-time"})`, "get_top_expense_heads.total", total, { hidden: true }),
      ];
      return {
        canonicals,
        extraProvenance: top.map((r) => r.amount),
        rows: top.map((r) => ({ expense_head: r.head, amount: r.amount })),
        insights: [
          ins("concentration", share > 30 ? "warn" : "neutral",
            `Biggest expense head ${a.period?.explicit ? `in ${a.period.label}` : "across your books"} is ${big.head} at ${fmtAmount(big.amount)} — ${share.toFixed(0)}% of the top ${rs.length} heads.`, big.amount),
        ],
        visuals: [{
          kind: "bars", title: `Top expense heads (${a.period?.explicit ? a.period.label : "all-time"})`, currency: true,
          series: top.map((r, i) => ({ label: r.head, value: r.amount, color: PALETTE[i % PALETTE.length] })),
        }],
      };
    },
  },
  {
    tool: "customer_ltv",
    fn: "get_top_customers_by_sales",
    allTime: true,
    title: (a) => (a.churn ? "Customers at risk (by order recency)" : "Customer value & recency"),
    description: "Customers ranked by lifetime value (total sales) with last-order recency. Use for LTV / customer-value / who-to-reactivate AND churn / at-risk / who-might-leave questions — the recency signal answers both.",
    match: /\b(ltv|lifetime value|whales|churn\w*|retention|dormant|inactive|reactivat\w*|laps(?:e|ed|ing)|slipping|at[\s-]?risk|going (?:to leave|cold|quiet)|about to (?:leave|churn)|might (?:leave|churn|go|drop)|stopped (?:buying|ordering)|haven'?t ordered|gone (?:quiet|cold)|customer.*(?:value|recency))\b/i,
    args: (cid) => ({ p_company_id: cid, p_limit: 12, p_start_date: "2000-01-01", p_end_date: iso(new Date()) }),
    digest: (rows, a) => {
      const rs = asRows(rows);
      // Recency is measured against the data's latest sale, not "today"
      // (books may be historical), so stale ≠ just "old data".
      const dates = rs.map((r) => Date.parse(String(r.last_sale_date ?? ""))).filter((d) => !isNaN(d));
      const dataNow = dates.length ? Math.max(...dates) : Date.now();
      const withDays = rs.map((r) => {
        const ls = Date.parse(String(r.last_sale_date ?? ""));
        const days = isNaN(ls) ? null : Math.round((dataNow - ls) / 86400000);
        return { name: String(r.party_name ?? "—"), ltv: num(r.total_sales), days, orders: num(r.invoice_count) };
      });
      const months = (d: number | null) => Math.round((d ?? 0) / 30);
      const haveRecency = withDays.some((c) => c.days !== null);
      const stale = withDays
        .filter((c) => c.days !== null && c.days > 180)
        .sort((x, y) => y.ltv - x.ltv);
      const insights: BrainInsight[] = [];

      if (a.churn) {
        // Churn / at-risk: lead with recency, and be honest that the signal is
        // "no order in 180+ days vs your latest sale" — not a cadence model
        // and not the fn's churn_risk flag. Never suggest doubling down.
        if (!haveRecency) {
          insights.push(ins("info", "neutral",
            "I can rank these customers by value, but last-order dates aren't coming through, so I can't score churn risk from recency yet — NA on churn until those dates land."));
        } else if (stale.length) {
          insights.push(ins("clock", "warn",
            `${stale.length} of your top customers have gone quiet — no order in 180+ days. Biggest at risk: ${stale[0].name} (${fmtAmount(stale[0].ltv)} lifetime, last order ~${months(stale[0].days)} months ago).`,
            stale[0].ltv));
          insights.push(ins("info", "neutral",
            "Churn here is a recency signal — no order in 180+ days vs your data's latest sale. Not a cadence-break or survival model."));
        } else {
          const quietest = [...withDays]
            .filter((c) => c.days !== null)
            .sort((x, y) => (y.days ?? 0) - (x.days ?? 0))[0];
          insights.push(ins("check", "good",
            `No churn signal from recency — all ${withDays.length} top customers ordered within the last 180 days${quietest ? ` (quietest: ${quietest.name}, ~${months(quietest.days)} months ago)` : ""}.`));
        }
      } else if (withDays.length) {
        // Value / recency question — lead with highest LTV, stale as secondary.
        const top = withDays[0];
        insights.push(ins("target", "neutral", `Highest lifetime value: ${top.name} at ${fmtAmount(top.ltv)} over ${top.orders} orders.`, top.ltv));
        if (stale.length) {
          insights.push(ins("clock", "warn",
            `${stale.length} of your top customers haven't ordered in 180+ days — the biggest is ${stale[0].name} (${fmtAmount(stale[0].ltv)} lifetime, last order ${months(stale[0].days)} months ago). Reactivation target.`,
            stale[0].ltv));
        }
      }

      // For churn, order chart + table by who's been quiet longest (the answer
      // to "who might leave"); otherwise by lifetime value (input order).
      const ordered = a.churn
        ? [...withDays].sort((x, y) => (y.days ?? -1) - (x.days ?? -1))
        : withDays;
      const visuals: BrainVisual[] = ordered.length
        ? [{
            kind: "bars",
            title: a.churn ? "Top customers by days since last order" : "Top customers by lifetime value",
            currency: !a.churn,
            series: ordered.slice(0, 8).map((c) => ({
              label: c.name,
              value: a.churn ? (c.days ?? 0) : c.ltv,
              caption: c.days === null ? undefined : c.days > 180 ? `${months(c.days)}mo quiet` : `last order ${months(c.days)}mo ago`,
            })),
          }]
        : [];
      return {
        canonicals: [],
        rows: ordered.slice(0, 10).map((c) => ({ customer: c.name, lifetime_value: c.ltv, orders: c.orders, days_since_last: c.days ?? "—" })),
        insights, visuals,
      };
    },
  },
  {
    // Companion only (no match) — paired with cash_position to compute
    // runway. get_comprehensive_cash_flow returns monthly inflow/outflow.
    tool: "monthly_cashflow",
    fn: "get_comprehensive_cash_flow",
    enrich: { primaryFor: ["cash_position"], lens: "trend" },
    title: () => "Monthly cash flow",
    description: "Month-by-month inflows, outflows and net cash movement.",
    args: (cid) => ({ p_company_id: cid }),
    digest: (rows) => {
      const rs = asRows(rows)
        .map((r) => ({
          key: r.period ?? r.period_start ?? "",
          inflow: num(r.total_inflows),
          outflow: num(r.total_outflows),
          net: num(r.total_inflows) - num(r.total_outflows),
        }))
        .filter((r) => r.inflow !== 0 || r.outflow !== 0)
        .sort((a, b) => monthKey(a.key) - monthKey(b.key));
      const recent = rs.slice(-6);
      const avgNet = recent.length ? recent.reduce((s, r) => s + r.net, 0) / recent.length : 0;
      const series = rs.slice(-12).map((r) => ({ label: shortMonth(String(r.key)), value: r.net }));
      const visuals: BrainVisual[] = series.length >= 2
        ? [{ kind: "line", title: "Net cash flow by month", currency: true, series }]
        : [];
      return {
        canonicals: [cur("Avg monthly net cash (recent)", "get_comprehensive_cash_flow.avg_monthly_net", avgNet)],
        visuals,
      };
    },
  },
];

/* ---------- generic dynamic tools ----------
   Every hand-authored RPC in ai_tool_definitions (is_manual_written=true,
   is_active=true) is exposed to the planner via a GENERIC ToolDef built from
   the generated catalog — so the chat can reach all of them, not just the
   curated subset above. Tools whose fn already has a curated ToolDef (richer
   args/digest/visuals) are skipped, so those keep their bespoke behaviour.
   The generic arg builder only emits arg names that exist in the function's
   richest overload (matching the gateway's resolveOverload), mapping the
   planner's period/party onto whatever spelling that function uses. Unmapped
   args fall to the SQL function's own defaults. Generic digest renders rows
   and extracts obvious numeric totals/top values so synthesis and the guard
   have provenance even for newly imported RPCs. */

const CURATED_FNS = new Set(BRAIN_TOOLS.map((t) => t.fn));

// fns the generic builder can't serve correctly: they need a non-date/non-party
// arg with no planner source AND are already covered by a curated tool.
// get_calculated_group_ledgers_signed needs p_group + p_balance_side (its
// receivables/payables intents are already served by the curated
// get_receivables_from_ledger / get_payables_from_ledger).
// get_yoy_revenue_growth is RETIRED from the planner: it measures 'Indirect
// Incomes' (NOT sales), buckets by calendar year (not the Indian FY), and computes
// % off zero/negative bases (garbage like +1521% / +192% that the guard then has to
// withhold). Growth should be computed from get_sales_total over two windows (the
// comparison pass). Skipping it here removes it from the catalog the LLM sees.
// get_period_comparison_spr is RETIRED too (Move 1): it returns Sales/Purchases/
// Receipts rows that the generic digest summed into a junk "Total Comparison
// Amount" (the ₹7.52Cr that became a fake "revenue grew"). Period-over-period is
// now the generic two-window pass (expandForComparison) over whatever metric the
// planner picked — correct, directional, and not limited to those 3 lines.
const GENERIC_SKIP_FNS = new Set(["get_calculated_group_ledgers_signed", "get_yoy_revenue_growth", "get_period_comparison_spr"]);

// start/end date arg spellings a function may use (for the all-time default + the
// widen-on-empty gate). Every other parameter is mapped generically by name.
const START_ARGS = ["p_start_date", "start_date", "p_from_date", "p_current_start"];
const END_ARGS = ["p_end_date", "end_date", "p_to_date", "p_current_end"];

/** Convert a PlanArgs into a single schema-style input object keyed like the
 *  tool's JSON Schema (start_date / end_date / party_name / voucher_type / …).
 *  The LLM-supplied `input` wins; the legacy period/party/voucher fields (used by
 *  the pattern fast-path and companions) fill any gaps. */
function planArgsToInput(a: PlanArgs): Record<string, unknown> {
  const inp: Record<string, unknown> = { ...(a.input ?? {}) };
  if (a.period?.from != null) inp.start_date = a.period.from;
  if (a.period?.to != null) inp.end_date = a.period.to;
  if (a.party != null && inp.party_name == null) inp.party_name = a.party;
  if (a.voucherType != null && inp.voucher_type == null) inp.voucher_type = a.voucherType;
  return inp;
}

/** Generic arg builder — mirrors the backend tool-registry's
 *  buildArgsWithIntrospection. Maps every model-supplied input key onto the
 *  function's REAL parameter name (trying [key, p_key, stripped] in turn), drops
 *  anything that doesn't belong to this function, and injects the company id under
 *  whichever name it declares. If the function takes a start+end date range and
 *  none was supplied, defaults to ALL-TIME — historical books are common, so a
 *  current-window default would silently return zero rows (the widen-on-empty net
 *  in runBrain then covers explicit near-today windows that come back empty). */
function buildRpcArgs(inArgs: string[], cid: number, input: Record<string, unknown>): Record<string, unknown> {
  const params = new Set(inArgs);
  const out: Record<string, unknown> = {};
  if (params.has("p_company_id")) out.p_company_id = cid;
  else if (params.has("company_id")) out.company_id = cid;

  for (const [k, v] of Object.entries(input ?? {})) {
    if (v === null || v === undefined || v === "") continue;
    if (k === "company_id" || k === "companyId" || k === "p_company_id") continue;
    const stripped = k.replace(/^p_/, "");
    const real = [k, `p_${stripped}`, stripped].find((c) => params.has(c));
    if (real && out[real] === undefined) out[real] = v;
  }

  const startArg = START_ARGS.find((n) => params.has(n));
  const endArg = END_ARGS.find((n) => params.has(n));
  if (startArg && endArg) {
    if (out[startArg] == null) out[startArg] = "2000-01-01";
    if (out[endArg] == null) out[endArg] = iso(new Date());
  }
  return out;
}

/** PlanArgs → real rpc args for any tool whose fn is a known manual tool. */
function genericArgsFor(fn: string, cid: number, a: PlanArgs): Record<string, unknown> {
  const inArgs = MANUAL_BY_FN.get(fn)?.inArgs ?? ["p_company_id"];
  return buildRpcArgs(inArgs, cid, planArgsToInput(a));
}

type GenericNumberKind = CanonicalValue["kind"];

const GENERIC_CURRENCY_COL = /(total_(?:amount|value)|sales_value|revenue|amount|balance|outstanding|profit|gross_margin|cogs|value|sales|payable|receivable|income|turnover|inflow|outflow|spend)/i;
const GENERIC_PERCENT_COL = /(margin_percent|percent|pct|rate)/i;
const GENERIC_COUNT_COL = /(count|quantity|qty|units|invoices?|txns?|transactions?|vouchers?)/i;
// Non-additive numeric ATTRIBUTES — an age / day-count / duration / turnover-days
// qualifier. Meaningful to SORT or FILTER by, meaningless to SUM (ten 30-day bills
// aren't "300 days"). Consulted ONLY for a column that is NOT already a ₹/count/%
// measure, so it can never mis-claim a money column like `overdue_amount`.
const GENERIC_ATTRIBUTE_COL = /(\bdays_|_days\b|overdue|ageing|aging|\bage\b|tenure|duration|\bdso\b|\bdpo\b|\bdio\b)/i;
const GENERIC_NAME_COL = /(party|customer|client|vendor|supplier|ledger|item|product|stock.*name|name|account)/i;
// A time/period dimension. When such a column VARIES across rows the table is a
// series — summing across it (esp. a percent) is meaningless, so the digest
// surfaces the latest period's row instead of a fabricated total.
const GENERIC_PERIOD_COL = /^(year|month|quarter|period|fy|week|month_year|year_month)$/i;

function labelizeColumn(key: string): string {
  return key
    .replace(/^p_/, "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

function numericCell(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v !== "string") return null;
  const s = v.trim().replace(/,/g, "");
  if (!s || /^\d{4}-\d{1,2}(-\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function genericKind(key: string): { kind: GenericNumberKind; priority: number; headline: boolean } {
  // Percent is tested BEFORE currency: "gross_margin_percentage" contains the
  // currency token "gross_margin" but is a ratio — classifying it as currency
  // would sum 91 per-row percentages into a nonsensical "₹6,470" total. Currency
  // still keeps priority 0 so a real money column is the headline / summed total.
  if (GENERIC_PERCENT_COL.test(key)) return { kind: "percent", priority: 1, headline: true };
  if (GENERIC_CURRENCY_COL.test(key)) return { kind: "currency", priority: 0, headline: true };
  if (GENERIC_COUNT_COL.test(key)) return { kind: "count", priority: 2, headline: true };
  return { kind: "count", priority: 3, headline: false };
}

function genericCanonical(
  label: string,
  source: string,
  value: number,
  kind: GenericNumberKind,
  extra?: { role?: CanonicalValue["role"]; entity?: string; hidden?: boolean },
): CanonicalValue {
  if (kind === "currency") return cur(label, source, value, extra);
  if (kind === "percent") return { ...pct(label, source, value), ...extra };
  return { ...cnt(label, source, value), ...extra };
}

/* S1 — deterministic charts from table CELLS. Types columns (temporal / dimension /
   measure) off the SAME classifiers the digest uses, then applies conservative shape
   rules → at most ONE chart, values pulled straight from the rows (provenance by
   construction — the same trusted pool the table is built from). Temporal+measure →
   line; categorical+measure → top-N horizontal bars. Nothing else: donut / waterfall
   need parts-of-a-total / bridge semantics a generic table can't safely infer (curated
   tools declare those). A lone scalar (one row) or a table with no summable measure →
   NO chart. Titles come from column NAMES + scope, never from a value. */
export function chartsFromTable(rows: Record<string, unknown>[], fn: string, a?: PlanArgs): BrainVisual[] {
  void fn;
  const rs = asRows(rows);
  if (rs.length < 2) return []; // a single row is a stat, not a chart
  const keys = [...new Set(rs.flatMap((r) => Object.keys(r)))];
  // Dominant measure: the headline currency column with the largest magnitude, else a
  // headline count column. Percent is never charted (a % across categories is noise).
  const pickMeasure = (want: GenericNumberKind): string | undefined =>
    keys
      .map((k) => ({ k, meta: genericKind(k), mag: rs.reduce((s, r) => s + Math.abs(numericCell(r[k]) ?? 0), 0) }))
      .filter((cn) => cn.meta.headline && cn.meta.kind === want && cn.mag > 0)
      .sort((x, y) => y.mag - x.mag)[0]?.k;
  const measure = pickMeasure("currency") ?? pickMeasure("count");
  if (!measure) return [];
  const isCur = genericKind(measure).kind === "currency";
  const mLabel = labelizeColumn(measure);
  const scope = a?.period?.explicit ? ` (${a.period.label})` : "";

  // temporal + measure → line (aggregate the measure per period, chronological)
  const periodKey = keys.find((k) => GENERIC_PERIOD_COL.test(k) && new Set(rs.map((r) => String(r[k] ?? ""))).size > 1);
  if (periodKey) {
    const byPeriod = new Map<string, number>();
    for (const r of rs) {
      const p = String(r[periodKey] ?? "").trim();
      if (p) byPeriod.set(p, (byPeriod.get(p) ?? 0) + (numericCell(r[measure]) ?? 0));
    }
    const pts = [...byPeriod.entries()]
      .sort((x, y) => monthKey(x[0]) - monthKey(y[0]))
      .map(([label, value]) => ({ label, value }))
      .slice(-24);
    return pts.length >= 2
      ? [{ kind: "line", title: `${mLabel} by ${labelizeColumn(periodKey)}${scope}`, currency: isCur, series: pts }]
      : [];
  }

  // categorical + measure → top-N horizontal bars (aggregate per dimension, rank by magnitude)
  const dimKey = keys.find((k) => GENERIC_NAME_COL.test(k) && rs.some((r) => typeof r[k] === "string" && String(r[k]).trim()));
  if (dimKey) {
    const byDim = new Map<string, number>();
    for (const r of rs) {
      const d = String(r[dimKey] ?? "").trim();
      if (d && d !== "—") byDim.set(d, (byDim.get(d) ?? 0) + (numericCell(r[measure]) ?? 0));
    }
    const ranked = [...byDim.entries()]
      .map(([label, value]) => ({ label, value }))
      .sort((x, y) => Math.abs(y.value) - Math.abs(x.value))
      .slice(0, 8);
    if (ranked.length >= 2 && ranked.some((p) => p.value !== 0)) {
      return [{ kind: "bars", title: `${mLabel} by ${labelizeColumn(dimKey)}${scope}`, currency: isCur, series: ranked }];
    }
  }
  return [];
}

function genericDigest(fn: string): ToolDef["digest"] {
  return (rows, a) => {
    const rs = asRows(rows);
    if (!rs.length) return { canonicals: [], rows: rs };
    const keys = [...new Set(rs.flatMap((r) => Object.keys(r)))];
    const numeric = keys
      .map((key) => {
        const values = rs.map((r) => numericCell(r[key])).filter((v): v is number => v !== null);
        if (!values.length) return null;
        const meta = genericKind(key);
        return { key, values, ...meta };
      })
      .filter((x): x is { key: string; values: number[]; kind: GenericNumberKind; priority: number; headline: boolean } => x !== null)
      .sort((a, b) => a.priority - b.priority || a.key.localeCompare(b.key));
    if (!numeric.length) return { canonicals: [], rows: rs };

    const canonicals: CanonicalValue[] = [];
    if (rs.length === 1) {
      // Only surface columns that classified as a real metric (currency/percent/
      // count by name). Unclassified numerics (year, *_id, serials) are noise, not
      // KPIs — fall back to the first numeric only if nothing classified at all.
      const headlineCols = numeric.filter((c) => c.headline);
      for (const col of headlineCols.length ? headlineCols : [numeric[0]]) {
        const value = numericCell(rs[0][col.key]) ?? 0;
        canonicals.push(genericCanonical(labelizeColumn(col.key), `${fn}.${col.key}`, value, col.kind));
      }
      return { canonicals, rows: rs };
    }

    // A varying period column ⇒ a time series. Summing across periods (a percent
    // especially) is meaningless — surface the LATEST period's row as the KPIs.
    const periodKey = keys.find((k) => GENERIC_PERIOD_COL.test(k));
    if (periodKey && new Set(rs.map((r) => String(r[periodKey] ?? ""))).size > 1) {
      const latest = [...rs].sort((a, b) => monthKey(b[periodKey]) - monthKey(a[periodKey]))[0];
      for (const col of numeric.filter((c) => c.headline && c.key !== periodKey)) {
        canonicals.push(genericCanonical(labelizeColumn(col.key), `${fn}.${col.key}.latest`, numericCell(latest[col.key]) ?? 0, col.kind));
      }
      return { canonicals, rows: rs, visuals: chartsFromTable(rs, fn, a) };
    }

    // A comparison-shaped table (columns like current_/comparison_/change_/
    // difference across heterogeneous category rows) must NOT be summed: adding
    // a "comparison_amount" across Sales+Purchases+Receipts is the junk ₹7.52Cr
    // total that became Q1's fake "revenue grew". Surface the rows only — no
    // fabricated cross-row total. (Defense in depth; the one such tool is retired.)
    if (keys.some((k) => /current|comparison|prior|previous|change|difference|delta|variance/i.test(k))) {
      return { canonicals, rows: rs };
    }

    // Otherwise a summable headline becomes the Total — currency preferred, then a
    // named count. NEVER a percent (summing/averaging percentages is meaningless).
    const primary = numeric.find((c) => c.kind === "currency") ?? numeric.find((c) => c.kind === "count" && c.headline) ?? null;
    if (primary) {
      const total = rs.reduce((s, r) => s + (numericCell(r[primary.key]) ?? 0), 0);
      const role = primary.kind === "currency" ? { role: "total" as const } : undefined;
      const lbl = labelizeColumn(primary.key);
      const totalLbl = /^total\b/i.test(lbl) ? lbl : `Total ${lbl}`; // avoid "Total Total Amount"
      canonicals.push(genericCanonical(totalLbl, `${fn}.${primary.key}.sum`, total, primary.kind, role));

      if (primary.kind === "currency") {
        const nameKey = keys.find((k) => GENERIC_NAME_COL.test(k) && rs.some((r) => typeof r[k] === "string" && String(r[k]).trim()));
        if (nameKey) {
          // Sort by the primary value before taking the leader / top-5 — a generic
          // tool may return rows in ledger/date order, not ranked.
          const ranked = [...rs].sort((a, b) => (numericCell(b[primary.key]) ?? 0) - (numericCell(a[primary.key]) ?? 0));
          const leader = ranked[0];
          const top1 = numericCell(leader[primary.key]) ?? 0;
          if (top1 !== 0) {
            canonicals.push(
              genericCanonical(labelizeColumn(primary.key), `${fn}.${primary.key}.top1`, top1, primary.kind, {
                role: "top1",
                entity: String(leader[nameKey] ?? ""),
                hidden: true,
              }),
            );
            const top5 = ranked.slice(0, 5).reduce((s, r) => s + (numericCell(r[primary.key]) ?? 0), 0);
            canonicals.push(genericCanonical(`Top 5 ${labelizeColumn(primary.key)}`, `${fn}.${primary.key}.top5`, top5, primary.kind, { role: "top5", hidden: true }));
          }
        }
      }
    }
    return { canonicals, rows: rs, visuals: chartsFromTable(rs, fn, a) };
  };
}


/* The curated ToolDefs (the array literal above), snapshotted BEFORE any generic
 * entries are appended — the fixed base that every rebuild restores to. */
const CURATED_BASE: ToolDef[] = [...BRAIN_TOOLS];

/* fns that route through `genericDigest` (schema-driven tier) — the S1.1 chart
 * engine's gate: only these tables get the LLM chart-spec pass (curated tools
 * declare their own visuals). A curated fn and a generic fn never collide (the
 * loop skips any fn already curated), so membership here is a clean tier marker. */
const GENERIC_FNS = new Set<string>();

/* Rebuild BRAIN_TOOLS + its derived indices (MANUAL_BY_FN, CURATED_FNS, GENERIC_FNS) from a set
 * of manual tools. Runs once at load (the committed baseline) and again in the
 * browser whenever a newer catalog snapshot arrives from /api/tools/catalog.
 * Mutates BRAIN_TOOLS *in place* (length=0 + push) so the exported const binding —
 * and every closure that captured it (candidatesFor, buildPlanEntries, toolDef, …)
 * — keeps pointing at the same live array. Does NOT clear PLAN_CACHE (that only
 * matters at runtime; see ensureFreshCatalog) so it is safe to call at module load,
 * before PLAN_CACHE is defined. */
export function rebuildCatalog(tools: ManualChatTool[], disabledFns: string[] = []): void {
  MANUAL_BY_FN.clear();
  for (const mt of tools) if (!MANUAL_BY_FN.has(mt.fn)) MANUAL_BY_FN.set(mt.fn, mt);

  // Hide a curated tool ONLY when ai_tool_definitions says it is explicitly muted.
  // NOT when it is merely absent from `tools`: 13 of the curated fns
  // (get_cash_flow_summary, get_profit_and_loss_statement, get_receivables_from_ledger,
  // …) are not registered at all, so filtering on catalog membership would delete
  // working tools. `disabledFns` is the only signal that distinguishes the two.
  const disabled = new Set(disabledFns);
  BRAIN_TOOLS.length = 0;
  BRAIN_TOOLS.push(...CURATED_BASE.filter((d) => !disabled.has(d.fn)));

  CURATED_FNS.clear();
  for (const d of BRAIN_TOOLS) CURATED_FNS.add(d.fn);
  GENERIC_FNS.clear();

  for (const t of tools) {
    // `disabled` is authoritative over BOTH halves. Dropping a muted fn from the
    // curated push alone isn't enough: it also sits in `tools` (the committed
    // baseline is a stale snapshot, and a stale gateway read can carry it), so it
    // would be re-added here as a generic tool — muting would resurrect it.
    if (disabled.has(t.fn) || CURATED_FNS.has(t.fn) || GENERIC_SKIP_FNS.has(t.fn)) continue; // curated ToolDef wins
    BRAIN_TOOLS.push({
      tool: t.tool,
      fn: t.fn,
      title: (a) => (a.party ? `${t.tool.replace(/_/g, " ")} — ${a.party}` : t.tool.replace(/_/g, " ")),
      description: t.description,
      args: (cid, a) => buildRpcArgs(t.inArgs, cid, planArgsToInput(a)),
      digest: genericDigest(t.fn),
    });
    CURATED_FNS.add(t.fn); // dedupe the two receivables/payables aliases sharing one fn
    GENERIC_FNS.add(t.fn); // schema-driven tier marker (S1.1 chart-engine gate)
  }

  // NOTE: the planner prompt no longer reads params off BRAIN_TOOLS — `paramHint`
  // sources every tool's schema straight from ai_tool_definitions by fn
  // (paramsSchemaFor). So there is nothing to graft onto the curated ToolDefs here.
}

// Initial catalog = the committed baseline (identical result to the previous
// inline build). The browser refreshes from /api/tools/catalog at runtime.
rebuildCatalog(MANUAL_CHAT_TOOLS);

/* ---------- planning ---------- */

// NOTE: bare "why" is deliberately NOT here — in this product "why am I losing money
// / why did profit drop" is a DATA diagnosis (answer with tools + the analytical
// synthesis), not a knowledge/rule question. Treating it as conceptual routed it to
// the heavier KB+full-synthesis path, which then wholesale-withheld a good diagnosis.
// Genuine knowledge questions still match via "explain", "rule", "how do", rates, etc.
const CONCEPT_RE = /\b(what is|what's the rule|how (do|does|should|to)|explain|rule|deadline|due date|last date|section \d|act\b|gst rate|itc|input credit|tds rate|msme|45 ?day|playbook|process for|when (is|are|should|do)|penalt|interest rate|compliance|eligib)\b/i;

// An ELLIPTICAL follow-up refers back instead of naming its own subject — it
// opens with a back-reference ("why does it matter", "and for exports?", "what
// about capital goods") or is just very short. For KB retrieval we fold the
// prior question into the query so it carries a subject; without that, a bare
// "why does it matter?" both retrieves poorly AND never trips CONCEPT_RE, so a
// knowledge follow-up silently skips the KB. (Data follow-ups like "now by
// month" stay KB-free: the folded query still won't match CONCEPT_RE.)
const ELLIPTICAL_RE = /^\s*(why|how|and|so|then|but|also|what about|how about|what if|ok(ay)?)\b|\b(it|that|this|they|them|those|these|the same)\b/i;
const BUSINESS_DATA_RE = /\b(show|list|give|get|what('s| is| are)|how (much|many)|total|compare|top|summar|kitn[ae])\b.*\b(sales|revenue|profit|loss|margin|expense|cash|bank|receivab|payab|outstanding|due|overdue|invoice|bill|voucher|stock|inventory|customer|party|vendor|credit note|payment|receipt)\b/i;

/* Understood-but-uncovered intents — questions we parse fine but have NO reliable
   fn for yet (blocked liquidity ratios; the broken-8 ledger/valuation/payroll
   drills per docs/CHAT-FN-RELIABILITY). Consulted ONLY inside the decline branch
   (we have already failed to fetch any data), so a broad match can only sharpen
   the wording — it can never block a real answer. Each carries the precise decline
   message PLUS the capability we'd need, which is logged to the gap channel so the
   backlog is explicit. Keep in sync with CFO-BRAIN-PLAN §0 + §9. */
interface KnownGap {
  key: string;
  match: RegExp;
  message: string;
  neededTool: string;
  neededData: string;
}
const KNOWN_GAPS: KnownGap[] = [
  {
    key: "liquidity_ratios",
    match: /\b(current ratio|quick ratio|acid[\s-]?test|working capital|liquidity ratio)\b/i,
    message:
      "I can't compute liquidity ratios (current/quick ratio, working capital) yet — they need a balance-sheet split of current assets vs current liabilities that isn't wired in. I can give you cash position, burn rate and runway today.",
    neededTool: "current/quick ratio + working capital SQL",
    neededData: "balance-sheet current-asset/liability classification (get_financial_snapshot_lines)",
  },
  {
    key: "ledger_drilldown",
    match: /\b(ledger (details|statement|report|history|entries|transactions)|drill (in|into)[^.]*ledger|bank statement)\b/i,
    message:
      "I can't drill into an individual ledger's transactions yet — that report is being repaired on the backend. Ask me for totals (sales, expenses, receivables, cash) and I can answer those now.",
    neededTool: "get_ledger_details / get_bank_statement_ledger (broken — SQL return-type mismatch)",
    neededData: "realigned RETURNS TABLE signatures",
  },
  {
    key: "collections_history",
    match: /\b(collections? (from|received|history)|payment history (for|of)|payout history)\b/i,
    message:
      "I can't show payment/collection history for a specific party yet — that report is being repaired on the backend. I can show who owes you and your overdue bills today.",
    neededTool: "get_party_collections / get_ledger_payout_history (broken)",
    neededData: "realigned RETURNS TABLE signatures",
  },
  {
    key: "payroll",
    match: /\b(payroll|salary (ledger|history|payments?)|employee payments?)\b/i,
    message:
      "I can't show payroll or salary-ledger views yet — those reports are being repaired on the backend.",
    neededTool: "get_employee_payments / get_salary_ledger_history (broken)",
    neededData: "realigned RETURNS TABLE signatures",
  },
  {
    key: "inventory_valuation",
    match: /\b(stock valuation|inventory valuation|valuation summary|inventory (value|worth)|stock value|value of (my )?(stock|inventory)|worth of (my )?(stock|inventory))\b/i,
    message:
      "I can't give a single total inventory valuation yet — get_stock_valuation_summary is being repaired and get_closing_stock_value reads empty for this company (no stock-in-hand ledger postings). I can list your stock on hand item by item, and show slow-moving stock and item movement today.",
    neededTool: "get_stock_valuation_summary (broken) / get_closing_stock_value (empty for this tenant)",
    neededData: "realigned RETURNS TABLE signature, or a movement-based valuation that doesn't rely on stock-in-hand postings",
  },
];
/* TEMPORARILY DISABLED (flip to true to restore). The known-gap short-circuit was
   pre-empting the planner: isPlannerPunt treated a matched gap as "not a punt", so
   the nova-pro re-plan escalation never ran, and a canned decline fired before the
   question got a real attempt — including before the new fallback assistant. With
   this off, known-gap questions flow through the planner + fallback like any other. */
const KNOWN_GAPS_ENABLED: boolean = false;
function matchKnownGap(q: string): KnownGap | undefined {
  if (!KNOWN_GAPS_ENABLED) return undefined;
  return KNOWN_GAPS.find((g) => g.match.test(q));
}

/** True when the user wants THEIR OWN computed figure (not the definition) of a
 *  metric — "what's my current ratio", "calculate the quick ratio". Definitional
 *  asks ("what is a current ratio", "explain working capital") are NOT compute and
 *  keep the KB explanation. Used so a known-gap COMPUTE question declines precisely
 *  BEFORE the conceptual/KB synthesis path, which could otherwise narrate a
 *  fabricated ratio (bare ratios slip the ₹/%/count provenance guard). */
function isComputeIntent(q: string): boolean {
  if (/\bwhat\s+is\s+an?\b|\bdefine\b|\bmeaning\b|\bmeans?\b|\bexplain\b|how (do|does|to)\b.*\b(calculat|comput|work out)/i.test(q)) return false;
  return /\b(my|our|calculate|compute|figure out|work out)\b|what'?s\s+my\b/i.test(q);
}

interface Plan {
  tools: { def: ToolDef; args: PlanArgs }[];
  conceptual: boolean;
  planner: "pattern" | "llm" | "none";
  planCacheHit?: boolean;
  /** deterministic post-plan corrections applied by repairPlan */
  repairs?: string[];
  /** set when the LLM router recognised a procedure/report request */
  action?: BrainAction;
  /** Period-over-period comparison (Move 1): the LLM flagged a growth / "why did
   *  X change" question and named the two windows. expandForComparison runs each
   *  primary over both; deriveComparisonInsights computes the delta in code. */
  compare?: { base: Period; vs: Period };
  /* ── §5 P1 structured-planner fields ── */
  /** The conversation thread rewritten as a self-contained question (multi-turn
   *  intent folded into the plan — no separate contextualization call). */
  standaloneQuestion?: string;
  /** The question decomposed into analytical aspects + their tool mapping. */
  aspects?: PlannerAspect[];
  /** Aspect labels no tool covers — surfaced to the user (S4) + gap telemetry. */
  uncovered?: string[];
  /** Planned retrieval query, or null for a pure-data question (E1 reads this). */
  kbQuery?: string | null;
  /** True when the planner reply was unparseable after a retry → EXPLICIT decline
   *  (distinguishes a real failure from a genuine no-tool/conceptual answer; the
   *  old code silently flipped both to `{tools:[], conceptual:true}`). */
  parseError?: boolean;
  /** DEV-only raw planner LLM call — the request body actually sent + the raw
   *  model reply (before parsing) + the model that served + its wall-clock.
   *  Undefined on a plan-cache hit (no call ran). Threaded onto BrainTrace and
   *  surfaced in the dev "Why this answer" trace; never reaches client mode. */
  llmCall?: { request: unknown; response: string; model: string };
  planMs?: number;
}

/* NOTE: regex tool-mapping was REMOVED — no `patternPlan` fast-path and no
   `repairPlan` churn/tds/party/nested corrections. The structured planner
   (`llmPlan`) is now the SOLE tool authority; semantics live in the tool catalog
   (descriptions/enums, deprecated tools hidden) + the planner prompt. A brittle
   regex that mis-maps a query (e.g. "who owes me" → "biggest customers") is a worse
   failure than trusting a validated structured plan. */

/* Model selection now lives in the registry (src/lib/ai/model-config.ts):
   each named role (`router` plans/classifies, `synthesis` writes the grounded
   CFO narrative) maps to an ordered fallback chain of model keys. The chain is
   a resilience fallback (throttle / empty / error) — the first key that returns
   text serves and the trace records which one did. Switching the CFO reasoning
   model is a one-line edit in ROLE_MODELS.synthesis. */

async function bedrockChat(
  message: string,
  maxTokens: number,
  role: ModelRole = "synthesis",
  system?: string,
  modelOverride?: ModelKey,
): Promise<{ text: string; model: string }> {
  let lastErr: unknown = null;
  // E2 escalation passes an explicit model (e.g. nova-pro) for ONE hop, bypassing
  // the role's default chain; otherwise the normal role fallback chain serves.
  for (const model of modelOverride ? [modelOverride] : modelsForRole(role)) {
    try {
      const res = await fetch("/api/riko/chat/bedrock-chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        // The stable spec (persona / catalog / rules / few-shot) rides the Converse
        // `system` channel when a caller passes it — the API-correct place for it, and
        // the seam that a system-caching router (regional Nova / nova-pro) or synthesis
        // caching (§7) reads for free. Sent only when provided; the lambda falls back to
        // its DEFAULT_SYSTEM otherwise, so MIS / other callers are unaffected.
        body: JSON.stringify({ model, message, context: {}, maxTokens, ...(system ? { system } : {}) }),
      });
      if (!res.ok) throw new Error(`bedrock-chat ${res.status}`);
      const j = (await res.json()) as { response?: string };
      const text = String(j.response ?? "").trim();
      if (!text) throw new Error("empty response");
      return { text, model };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("bedrock-chat failed");
}

/* ---------- planner fallback (dev/local only) ----------
   Last-resort answer path: when the planner produces no tool plan, hand the
   standalone question to the external fallback chat API (teammate's DeepSeek-
   over-Tally endpoint) and return its answer verbatim. The bearer token and the
   plain-HTTP upstream stay behind the /api/chat-fallback server proxy. Returns
   null on any failure so the caller degrades to the normal honest decline. */
async function fallbackChat(question: string, companyId: number | string): Promise<string | null> {
  try {
    const res = await fetch("/api/chat-fallback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question, company: String(companyId) }),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { answer?: string };
    const text = String(j.answer ?? "").trim();
    return text || null;
  } catch {
    return null;
  }
}

/* ---------- gap telemetry (CFO-BRAIN-PLAN §9, Phase A′) ---------- */

type GapType = "known_gap" | "novel" | "entity_abandoned" | "empty_data" | "uncovered_aspect";

interface GapFeedback {
  gapType: GapType;
  question: string;
  neededTool?: string;
  neededData?: string;
  intentGuess?: string;
  companyId?: number | string;
  companyName?: string;
  period?: string;
  plannedTools?: string[];
  planner?: string;
}

/** Fire-and-forget gap report → CloudWatch (via the server route). NEVER awaited
 *  in the answer path; a telemetry failure must never affect or slow the reply. */
function emitGapFeedback(payload: GapFeedback): void {
  try {
    void fetch("/api/riko/feedback/gap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {
      /* best-effort */
    });
  } catch {
    /* never throw from telemetry */
  }
}

/** One cheap router call hypothesising what tool/data WOULD answer a question we
 *  couldn't — the roadmap signal logged for novel (not known) gaps. Best-effort. */
async function inferGapNeed(question: string): Promise<{ neededTool: string; neededData: string }> {
  try {
    const { text } = await bedrockChat(
      `An Indian SMB finance assistant could NOT answer the question below — it has no tool or data for it. In ONE JSON object, name what it would need: {"neededTool":"<short name of the metric/report/RPC that would answer it>","neededData":"<the underlying data that metric requires>"}. No prose.\nQuestion: ${JSON.stringify(question)}`,
      200,
      "router",
    );
    const j = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] ?? "{}") as {
      neededTool?: string;
      neededData?: string;
    };
    return {
      neededTool: String(j.neededTool ?? "unknown").slice(0, 200),
      neededData: String(j.neededData ?? "").slice(0, 300),
    };
  } catch {
    return { neededTool: "unknown", neededData: "" };
  }
}

/** Indian period signals extractBrainPeriod recognises. Used to decide whether
 *  the user actually NAMED a period; if not (and the model gave no dates), we
 *  default to ALL-TIME rather than the current month, so a no-period ask still
 *  returns real data on historical books. */
const EXPLICIT_PERIOD_RE = /\b(today|aaj|yesterday|last\s+month|pichh?la\s+mah?ina|this\s+month|current\s+month|is\s+mah?ine|last\s+\d{1,3}\s+days?|this\s+(?:fy|financial\s+year|year)|current\s+fy|last\s+(?:fy|financial\s+year|year)|q[1-4]\b|(?:fy|f\.?y\.?|financial\s+year)\s*'?\d{2,4}(?:\s*[-/]\s*'?\d{2,4})?|\b\d{4}\s*[-/]\s*(?:\d{4}|\d{2})\b|(?<![\w/-])\d{2}\s*-\s*\d{2}(?![\w/-])|january|february|march|april|may|june|july|august|september|october|november|december)\b/i;

interface PlanToolSpec {
  name?: string;
  input?: Record<string, unknown>;
  /** Multi-hop directive from the planner: run this tool per entity from `from`. */
  for_each?: { from?: string; take?: number; bind?: string; where?: { field?: string; op?: string; value?: number } };
}

interface CachedPlan {
  tools: PlanToolSpec[];
  conceptual: boolean;
  /** Decompositional fields cached alongside the tools (stable per normalized
   *  intent), so a cache hit still carries the aspect/uncovered/kbQuery picture. */
  aspects?: PlannerAspect[];
  uncovered?: string[];
  kbQuery?: string | null;
}

const PLAN_CACHE = new Map<string, CachedPlan>();

/* ── Runtime catalog refresh (browser) ─────────────────────────────
   riko-brain plans client-side, so it can't read S3 directly. It fetches the
   catalog snapshot from /api/tools/catalog (which the server builds from the S3
   artifact the gen-chat-tools Lambda writes) and rebuilds BRAIN_TOOLS when a NEWER
   snapshot arrives — so a tool added to ai_tool_definitions reaches the planner
   without a web redeploy. Throttled to CATALOG_TTL_MS; any failure is swallowed so
   the current (baseline or last-good) catalog stays intact. */
let builtGeneratedAt = "baseline"; // matches the initial rebuildCatalog(MANUAL_CHAT_TOOLS)
let catalogFetchedAtMs = 0;
const CATALOG_TTL_MS = 300_000;

async function ensureFreshCatalog(force = false): Promise<void> {
  if (typeof window === "undefined") return; // browser-only; server/eval keeps baseline
  if (!force && Date.now() - catalogFetchedAtMs < CATALOG_TTL_MS) return;
  catalogFetchedAtMs = Date.now(); // stamp up-front so concurrent plans don't double-fetch
  try {
    // Forward the signed-in user's Cognito token so the server route can read the
    // LIVE catalog from the gateway (prod runs ALLOW_DEV_AUTH=off, so the dev-user
    // shim alone 401s — the real token is required, same as the /api/riko proxy).
    // Logged out / no token → the route falls back to baseline, unchanged.
    const headers: Record<string, string> = {};
    try {
      const { getValidIdToken } = await import("./auth-context");
      const tok = await getValidIdToken().catch(() => null);
      if (tok) headers["x-riko-token"] = tok;
    } catch { /* no auth module / not logged in → baseline fallback */ }
    const res = await fetch("/api/tools/catalog", { cache: "no-store", headers });
    if (!res.ok) return;
    const snap = (await res.json()) as {
      tools?: ManualChatTool[];
      generatedAt?: string;
      disabledFns?: string[];
    };
    if (!Array.isArray(snap.tools) || typeof snap.generatedAt !== "string") return;
    if (snap.generatedAt === builtGeneratedAt) return; // unchanged — nothing to rebuild
    rebuildCatalog(snap.tools, snap.disabledFns ?? []);
    PLAN_CACHE.clear(); // a removed/renamed tool must not survive in a cached plan
    builtGeneratedAt = snap.generatedAt;
  } catch {
    /* offline / endpoint down → keep the current catalog */
  }
}
const VOLATILE_PLAN_INPUTS = new Set([
  "start_date", "end_date", "p_start_date", "p_end_date",
  "from_date", "to_date", "p_from_date", "p_to_date",
  "party_name", "p_party_name", "party", "p_party", "search", "p_search",
]);

function planCacheKey(question: string): string {
  const rank = question.toLowerCase().match(/\b(?:top|bottom|worst|best|highest|lowest)\s+(\d{1,3})\b/)?.[0] ?? "";
  return `${normalizedIntent(question)}|${rank.replace(/\s+/g, "-")}`;
}

function hasPartyInput(specs: PlanToolSpec[]): boolean {
  return specs.some((s) => Object.keys(s.input ?? {}).some((k) => /party|customer|client|vendor|supplier|search/i.test(k)));
}

function cacheableToolSpecs(specs: PlanToolSpec[]): PlanToolSpec[] {
  return specs.map((s) => ({
    name: s.name,
    input: Object.fromEntries(Object.entries(s.input ?? {}).filter(([k]) => !VOLATILE_PLAN_INPUTS.has(k))),
  }));
}

function buildPlanEntries(question: string, specs: PlanToolSpec[]): { def: ToolDef; args: PlanArgs }[] {
  const named = EXPLICIT_PERIOD_RE.test(question);
  // "Whole book" is only the default when the user ASKS for it. A bare question
  // with no period means "recently", not "all five years" — so the bare default
  // carries deferLatestFy (resolved to the tenant's latest data-bearing FY in the
  // executor). These words keep the honest all-time behaviour when it IS wanted.
  const bareWindow = (): Period => (wantsLifetimeWindow(question) ? wideWindow() : { ...wideWindow(), deferLatestFy: true });
  return specs
    .map((t): { def: ToolDef; args: PlanArgs } | null => {
      const def = BRAIN_TOOLS.find((d) => d.tool === t.name);
      if (!def) return null;
      const input = (t.input && typeof t.input === "object") ? { ...t.input } : {};
      const ds = typeof input.start_date === "string" ? input.start_date : null;
      const de = typeof input.end_date === "string" ? input.end_date : null;
      const period: Period = named
        ? extractBrainPeriod(question)
        : ds && de
          ? { from: ds, to: de, label: rangeLabel(ds, de), explicit: true }
          : bareWindow();
      // Scrub a derived / leaked-label party_name so it can never become a literal
      // tool filter (e.g. "#1 customer" or "Top customer sales: ₹2.26Cr" → dropped,
      // and the nested decomposition resolves the real entity instead).
      if (typeof input.party_name === "string" && !cleanPartyName(input.party_name)) delete input.party_name;
      const party = cleanPartyName(input.party_name);
      const voucherType = typeof input.voucher_type === "string" ? input.voucher_type : undefined;
      const fe = t.for_each;
      const validOps = [">", ">=", "<", "<=", "="];
      const forEach = fe?.from
        ? {
            from: String(fe.from),
            take: Number(fe.take) || 3,
            bind: typeof fe.bind === "string" ? fe.bind : undefined,
            where: fe.where && typeof fe.where.value === "number" && validOps.includes(String(fe.where.op))
              ? { field: typeof fe.where.field === "string" ? fe.where.field : undefined, op: fe.where.op as ">" | ">=" | "<" | "<=" | "=", value: Number(fe.where.value) }
              : undefined,
          }
        : undefined;
      return { def, args: { input, period, party, voucherType, forEach } };
    })
    .filter((x): x is { def: ToolDef; args: PlanArgs } => x !== null)
    .slice(0, 6); // up to 6 so a broad question can COMPOSE the core metric set
}

function extractPartyName(question: string): string | undefined {
  const patterns = [
    // "what did X buy" AND "what products/items did X buy from us" (the inserted
    // object noun must not block party extraction).
    /\bwhat\s+(?:\w+\s+){0,2}did\s+(.+?)\s+(?:buy|bought|purchas\w*)\b/i,
    /\b(?:sold|supplied|delivered|invoiced)\s+to\s+(.+?)(?:\s+(?:fy|f\.?y\.?|financial\s+year|in|for|during|last|this|by\s+month|monthly)\b|$)/i,
    /\b(?:items?|products?|skus?)\s+(?:sold\s+)?to\s+(.+?)(?:\s+(?:fy|f\.?y\.?|financial\s+year|in|for|during|last|this)\b|$)/i,
    /\bbought\s+by\s+(.+?)(?:\s+(?:fy|f\.?y\.?|financial\s+year|in|for|during|last|this)\b|$)/i,
  ];
  for (const re of patterns) {
    const hit = question.match(re)?.[1]?.trim().replace(/[?.!,]+$/g, "").trim();
    if (!hit) continue;
    // "my 3 biggest customers" / "each customer" / "all clients" is a DERIVED SET,
    // not a single named party — never scope a tool to it (that returns 0 rows).
    // It signals a nested "per customer" query (handled by party_sold_stock).
    if (/\b(my|our|this|that|same|each|every|all|the|top|biggest|largest|best|worst|\d+)\b[\s\S]*\b(customers?|clients?|parties|party|buyers?|vendors?|suppliers?|accounts?)\b/i.test(hit)
        || /^(customers?|clients?|parties|buyers?|vendors?|suppliers?)$/i.test(hit)) {
      continue;
    }
    return hit;
  }
  return undefined;
}

/** Merge extra params onto a plan entry's input (mirroring party_name → args.party). */
function withInput(entry: { def: ToolDef; args: PlanArgs }, patch: Record<string, unknown>): { def: ToolDef; args: PlanArgs } {
  const input = { ...(entry.args.input ?? {}), ...patch };
  const party = typeof input.party_name === "string" ? input.party_name : entry.args.party;
  return { def: entry.def, args: { ...entry.args, input, party } };
}

/** Build a single plan entry for a tool by name (period resolved deterministically). */
function makeEntry(name: string, question: string, input: Record<string, unknown> = {}): { def: ToolDef; args: PlanArgs } | null {
  return buildPlanEntries(question, [{ name, input }])[0] ?? null;
}

/* ---------- nested / derived-entity decomposition ---------- */

// A DERIVED entity reference ("my 3 biggest customers", "#1 customer", "each client")
// — NOT a concrete name. It must be RESOLVED from a ranking step, never used as a
// literal party_name (that returns 0 rows, or a hallucinated match).
const DERIVED_SET_RE = /\b(?:#?\d+|top|biggest|largest|highest|best|each|every|all|my|our)\b[\s\w-]{0,24}?\b(?:customers?|clients?|parties|buyers?|accounts?)\b/i;
// A string that is actually a label/value (a leaked canonical like "Top customer
// sales: ₹2.26Cr"), never a real party name.
const LABEL_VALUE_RE = /[₹:]|\d[\d,]{3,}/;

/** Scrub a party_name the planner supplied: reject a derived reference or a leaked
 *  label/value so it can never become a literal (hallucinated) tool filter. */
function cleanPartyName(name: unknown): string | undefined {
  if (typeof name !== "string") return undefined;
  const t = name.trim();
  if (!t) return undefined;
  if (DERIVED_SET_RE.test(t) || LABEL_VALUE_RE.test(t)) return undefined;
  if (/^(?:customers?|clients?|parties|buyers?|vendors?|suppliers?)$/i.test(t)) return undefined;
  // A deictic reference ("this/that/the customer") is NOT a name — leave the slot
  // empty so the clarify gate asks WHICH party rather than filtering on a non-name.
  if (/^(?:this|that|the|a|an|my|our|same)\s+(?:customers?|clients?|party|parties|buyers?|vendors?|suppliers?|accounts?|company|firm)$/i.test(t)) return undefined;
  return t;
}

/* ---------- required-entity clarify gate (A3 / A4) ---------- */

/** The value already resolved for an entity slot on a plan entry, if any. */
function slotValue(args: PlanArgs, slot: EntitySlot): string | undefined {
  if (slot.key === "party") {
    if (args.party) return args.party;
    const p = args.input?.[slot.argName];
    return typeof p === "string" && p.trim() ? p.trim() : undefined;
  }
  const v = args.input?.[slot.argName];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

/** The first PRIMARY tool whose required entity the user hasn't given — or null.
 *  Skips companions, comparison clones, and forEach/nested entries (those resolve
 *  their entity from a ranking step, not from the user). Only entity identities
 *  count: a missing period or other defaultable param never reaches here. */
function unresolvedEntitySlot(plan: Plan): EntitySlot | null {
  for (const { def, args } of plan.tools) {
    if (args.isCompanion || args.isComparison || args.forEach) continue;
    for (const slot of entitySlotsFor(def)) {
      if (!slotValue(args, slot)) return slot;
    }
  }
  return null;
}

/** Fill a resolved entity value into every primary entry of a pending plan that
 *  needs that slot, so the resumed run is scoped correctly. */
function injectEntity(plan: Plan, slot: EntitySlot, value: string): Plan {
  const tools = plan.tools.map((e) => {
    if (e.args.isCompanion || e.args.isComparison || e.args.forEach) return e;
    if (!entitySlotsFor(e.def).some((s) => s.key === slot.key)) return e;
    if (slot.key === "party") {
      return { def: e.def, args: { ...e.args, party: value, input: { ...e.args.input, party_name: value } } };
    }
    return { def: e.def, args: { ...e.args, input: { ...e.args.input, [slot.argName]: value } } };
  });
  return { ...plan, tools };
}

/** Read the user's reply to a clarifying question as the entity value — or return
 *  undefined when it reads as a FRESH question instead (→ auto-drop the pending
 *  clarify and plan the new message normally, per the locked decision). */
function resolveSlotAnswer(message: string, slot: EntitySlot): string | undefined {
  const t = message.trim();
  if (!t || t.length > 60) return undefined;
  // A new question, not an answer.
  if (/^(what|how|who|why|when|where|which|show|list|give|tell|can|could|do|does|is|are|find|get)\b/i.test(t)) return undefined;
  if (BUSINESS_DATA_RE.test(t)) return undefined;
  if (slot.key === "party") return cleanPartyName(t);
  return t;
}

/* ---------- period-over-period comparison (Move 1) ----------
   AI proposes the two windows ({compare:{base, vs}}); code disposes: resolve the
   windows, run each PRIMARY metric over both, and compute the delta. The model
   never does the arithmetic — that's why Q1's "grew ₹7.52Cr" can't recur. */

/** Resolve the LLM's {base, vs} period strings into concrete windows, enforcing
 *  base = the LATER period so the delta reads current-vs-prior with the right sign
 *  no matter how the model ordered them. Returns undefined if either side isn't a
 *  real, explicit window (so a bad field just falls back to a single-period plan). */
function resolveCompare(
  spec: { base?: unknown; vs?: unknown } | undefined,
  question: string,
): { base: Period; vs: Period } | undefined {
  if (!spec) return undefined;
  const baseStr = typeof spec.base === "string" ? spec.base.trim() : "";
  const vsStr = typeof spec.vs === "string" ? spec.vs.trim() : "";
  if (!baseStr || !vsStr) return undefined;
  let base = extractBrainPeriod(baseStr);
  let vs = extractBrainPeriod(vsStr);
  // extractBrainPeriod falls back to the current month with explicit:false when it
  // can't parse a period — reject that so we never compare against a guessed window.
  if (!base.explicit || !vs.explicit) return undefined;
  if (base.from === vs.from && base.to === vs.to) return undefined; // same window
  if (base.from < vs.from) [base, vs] = [vs, base]; // base is always the later window
  // keep the question around for symmetry with the other resolvers; not needed today
  void question;
  return { base, vs };
}

/** Re-point a plan entry to a specific window — both the legacy period and the
 *  schema-style start/end inputs the generic arg builder reads. */
function repointPeriod(entry: { def: ToolDef; args: PlanArgs }, period: Period): { def: ToolDef; args: PlanArgs } {
  return {
    def: entry.def,
    args: {
      ...entry.args,
      period,
      input: { ...(entry.args.input ?? {}), start_date: period.from, end_date: period.to },
    },
  };
}

/** Run each PRIMARY metric over BOTH windows: re-point the base entries to the
 *  later window and add a clone of each primary over the earlier window, tagged
 *  isComparison. Runs BEFORE enrichPlan — the two windows make the plan multi-entry,
 *  so enrich's single-primary guard skips it (a comparison answers the delta, it
 *  doesn't want padded trend/concentration companions). Companions are never cloned. */
function expandForComparison(plan: Plan): Plan {
  if (!plan.compare || plan.tools.length === 0) return plan;
  const { base, vs } = plan.compare;
  // Multi-hop (forEach) tools resolve their own per-entity windows at execution —
  // don't clone them here (a comparison × fan-out blow-up isn't worth it).
  const primaries = plan.tools.filter((t) => !t.args.isCompanion && !t.args.forEach).slice(0, 3);
  const baseEntries = plan.tools.map((t) => repointPeriod(t, base));
  const vsEntries = primaries.map((t) => {
    const e = repointPeriod(t, vs);
    return { def: e.def, args: { ...e.args, isComparison: true } };
  });
  return { ...plan, tools: [...baseEntries, ...vsEntries] };
}

/** Compact per-tool parameter hint for the planner: schema property names with
 *  their enum values or type, and a * for required ones. This is what lets the
 *  LLM fill direction / metric / limit / stock_group / … for ANY rpc. Params are
 *  read from the ai_tool_definitions catalog (by fn), NOT from BRAIN_TOOLS, so
 *  every tool with a definition shows its params — none silently drop. */
function paramHint(def: ToolDef): string {
  const schema = paramsSchemaFor(def.fn);
  const props = schema?.properties;
  if (!props) return "";
  const req = new Set(schema.required ?? []);
  const parts = Object.entries(props)
    .filter(([k]) => k !== "company_id")
    .map(([k, p]) => `${k}${req.has(k) ? "*" : ""}:${p.enum?.length ? p.enum.join("|") : (p.type ?? "string")}`);
  return parts.length ? ` | params: ${parts.join(", ")}` : "";
}

function rangeLabel(from: string, to: string): string {
  const fm = from.match(/^(\d{4})-04-01$/);
  const tm = to.match(/^(\d{4})-03-31$/);
  if (fm && tm && Number(tm[1]) === Number(fm[1]) + 1) {
    return `FY ${fm[1]}-${String((Number(fm[1]) + 1) % 100).padStart(2, "0")}`;
  }
  return `${fmtNiceDate(from)} – ${fmtNiceDate(to)}`;
}

async function llmPlan(
  question: string,
  convo = "",
  dataOnly = false,
  opts: { retryHint?: string; escalate?: boolean } = {},
  sessionAttachments: BrainSessionAttachment[] = [],
): Promise<Plan> {
  void dataOnly; // action hand-off is disabled in chat (f822fd6) — we always plan DATA tools.
  await ensureFreshCatalog(); // pick up tools added to ai_tool_definitions without a redeploy
  const cacheKey = planCacheKey(question);
  // E2 re-plan: a retry BYPASSES the plan cache (both read and write) so it neither
  // returns the same failed plan nor poisons the cache with a one-off recovery plan.
  const isRetry = Boolean(opts.retryHint);
  const escalateModel: ModelKey | undefined = opts.escalate ? "nova-pro" : undefined;
  // Attachments change routing — a cached plan built WITHOUT them would route this
  // "what's on the attached PDF" back to Tally tools. Bypass cache when attachments
  // are present so the fresh planner call sees them and returns tools:[].
  const cached = isRetry || extractPartyName(question) || sessionAttachments.length > 0
    ? undefined : PLAN_CACHE.get(cacheKey);
  if (cached) {
    const conceptual = cached.conceptual || CONCEPT_RE.test(question);
    return {
      tools: buildPlanEntries(question, cached.tools),
      conceptual,
      planner: "llm",
      planCacheHit: true,
      standaloneQuestion: question,
      aspects: cached.aspects ?? [],
      uncovered: cached.uncovered ?? [],
      kbQuery: cached.kbQuery ?? (conceptual ? question : null),
    };
  }

  const catalog = BRAIN_TOOLS.filter((t) => !t.deprecated).map(
    (t) => `- ${t.tool}: ${t.description}${t.needsParty ? " (requires party_name)" : ""}${paramHint(t)}`,
  ).join("\n");
  const systemPrompt = `You are a router + planner for an Indian SMB finance assistant. Plan how to answer the user's finance question from the TOOLS below, then return ONE JSON object.

TOOLS (each line: name: description | params: name:type-or-enum, * marks a required param):
${catalog}

Return ONLY this JSON object — no prose, no code fences. DECOMPOSE the question into the analytical ASPECTS needed to answer it, map each aspect to the tool(s) that DIRECTLY answer it, then emit the UNION as "tools":
{"standaloneQuestion":"<the question rewritten to stand alone using the conversation context; if it already stands alone, repeat it>","aspects":[{"aspect":"<short label>","tools":["<tool name>"],"coverage":"full|partial|none"}],"tools":[{"name":"<tool>","input":{<param>:<value>}}],"uncovered":["<aspect no listed tool answers>"],"kbQuery":"<GENERIC search query (rule / benchmark / best-practice TOPIC only — never append the business size/type/sector/geography such as 'for SMBs' or 'Indian') that would STRENGTHEN the answer; set it whenever such guidance helps, INDEPENDENTLY of conceptual; null only when the question is a pure-data lookup needing no external rule>","compare":{"base":"<later period>","vs":"<earlier period>"},"conceptual":<true ONLY when the answer is PRIMARILY a rule/definition/process/compliance fact>}

RULES:
- DECOMPOSE then MAP: map an aspect to a tool ONLY if that tool DIRECTLY answers it. NEVER stretch an unrelated or "close enough" tool — a wrong tool yields a confidently wrong answer. An aspect NO listed tool answers gets coverage:"none", tools:[], and its label added to "uncovered". "tools" is the UNION of the covered aspects' tools (drop duplicates, at most 6). If NO aspect is covered (a ratio not listed like current/quick/working-capital, payroll, inventory valuation, a pure knowledge question), return "tools":[] so the system declines honestly.
- A SPECIFIC single-metric ask is ONE aspect → the 1 tool it names (do NOT add breakdown/trend/support companions — the system attaches those). A BROAD assessment — "how am I doing", "how's the business", "overall/financial health", "summarise performance" — decomposes into the core DISTINCT metrics that together answer it: profitability (profit_loss), cash (cash_position), sales total + trend (sales_total + monthly_sales), receivables, top-customer concentration (top_customers).
- Report / MIS / board-deck / "create a …" asks: answer with the underlying DATA tools (pull the relevant metrics) — do NOT return an action or refuse.
- Fill "input" using ONLY that tool's listed params. Use enum values exactly as written. Omit params you don't need. Dates: YYYY-MM-DD. Indian FY = 1 Apr → 31 Mar (FY 2024-25 = 2024-04-01 to 2025-03-31). If NO period is named, OMIT start_date/end_date — do NOT invent a recent date.
- Ranking: "worst/bottom/lowest" → direction=asc; "top/best/highest" → direction=desc. "by quantity/units" → metric=quantity_sold. Put the requested count in limit ("worst 5" → limit:5).
- Directionality: receivables/overdue_bills = CUSTOMERS who owe US; payables = VENDORS that WE owe. Never swap.
- OUTSTANDING / OPEN / BILL-WISE across the whole book ("bill-wise details with outstanding", "open bills", "outstanding invoices", aging/overdue): use overdue_bills (money owed to you) — or payables (per vendor) for what you owe. get_ledger is a DRILL-DOWN for ONE named ledger only (its statement / open bills / master) and REQUIRES a ledger_name or ledger_id — NEVER select get_ledger without one. A whole-book get_ledger with mode billwise or transactions scans the entire book and fails; if no single ledger is named, the bill-wise question is overdue_bills, not get_ledger.
- Churn / dormant / inactive / at-risk / "hasn't ordered" → customer_ltv (last-order recency), NOT top_customers.
- TDS paid / payable / deduction / ledger / challan → tds_summary, never a sales or revenue tool.
- A question about ONE named customer/party: set party_name. That aspect is DATA — do NOT set conceptual for it; set conceptual ONLY for an actual rule/process/compliance ask.
- IDENTITY ("who is <name>", "what is <name>", "tell me about <party>", "who is invoice/bill <number>", "whose invoice is <number>") — the user wants to know WHO or WHAT a record IS, not a metric. This is a DATA lookup: never conceptual, never uncovered. For a named person/company → get_ledger with mode:"master" (the ledger master record — its group/classification, GSTIN, state), plus a second get_ledger with mode:"summary" when a balance would help. For an invoice / bill / voucher number → get_voucher with ref:"<the number exactly as written>" and mode:"detail" (the document header carries the party). Pass the identifier VERBATIM — never split it, reformat it, or read a fiscal year out of it. Examples: "who is Anita Sharma" → {"tools":[{"name":"get_ledger","input":{"ledger_name":"Anita Sharma","mode":"master"}}]}. "who is invoice ABC/007/24-25" → {"tools":[{"name":"get_voucher","input":{"ref":"ABC/007/24-25","mode":"detail"}}]}.
- NESTED / per-entity ("top N products sold to my top M customers", "what did my biggest customer buy") — rank FIRST, then fetch per entity. You MUST emit BOTH the source ranking tool AND the per-entity tool carrying a "for_each". EXACT shape for "top 3 products sold to my top 5 customers": "tools":[{"name":"top_customers","input":{"limit":5}},{"name":"stock_ranking","input":{"metric":"sales_value","direction":"desc","limit":3},"for_each":{"from":"top_customers","take":5}}]. Use stock_ranking for products, party_sales for revenue — OR the cross-party party_sold_stock in ONE call (no for_each). party_name fills automatically — never guess a name.
- COMPARISON / GROWTH is a MUST-SET-COMPARE case — but ONLY for a DELTA question. Set "compare" when the question EITHER (a) asks whether something GREW / DROPPED / ROSE / FELL / CHANGED / IMPROVED / DECLINED, OR (b) explicitly contrasts TWO periods ("vs / versus / compared to / YoY / year on year", "this year vs last year", "FY23-24 vs FY22-23"). Then set "compare":{"base":<more recent period>,"vs":<earlier period>} AND pick the SUBJECT tool(s) (revenue→sales_total, profit→profit_loss, expenses→an expense tool; for "why did X change / what drove it" ALSO the matching breakdown). NEVER compute the change yourself, set conceptual, or pick a dedicated growth tool. NOT a comparison — leave compare UNSET — when the question names just ONE period, even if relative or a follow-up ("what was revenue last year", "and the year before that", "last month's sales", "in FY22-23"): these re-ask the SAME metric for that ONE window, so set the period and do NOT set compare. Examples: "did my revenue grow versus last year" → tools:[{sales_total}], compare:{base:"this year",vs:"last year"}. "why did my profit drop this year" → tools:[{profit_loss}], compare:{base:"this year",vs:"last year"}. "FY23-24 vs FY22-23" → compare:{base:"FY23-24",vs:"FY22-23"}. "and the year before that?" (after a single-period revenue ask) → tools:[{sales_total}] for that earlier year, NO compare.
- conceptual vs kbQuery — TWO INDEPENDENT flags, do NOT couple them:
  • conceptual:true ONLY when the answer is PRIMARILY knowledge — a definition / rule / process / compliance fact IS the answer ("what is a current ratio", "how do I register for GST", "what's the TDS due date"). These usually carry tools:[] and a kbQuery.
  • kbQuery on a DATA plan (conceptual:false): ALSO set a kbQuery — WITHOUT setting conceptual — when the DATA answer would be STRENGTHENED by a cited rule, benchmark, or best-practice note. This is the "numbers + cited guidance" case: keep the data tools, keep conceptual:false, add a kbQuery for the guidance. Typical triggers: advisory / strategic / "should I" / "is it worth" / "how do I improve" asks, or any figure that invites a norm ("is this healthy?", "am I overspending?").
  • Keep the kbQuery GENERIC — describe ONLY the rule / benchmark / best-practice topic. Do NOT bake in the business's size, type, sector, or geography (do not append "for an SMB", "for a small business", "enterprise", "Indian", etc.) unless the USER explicitly stated it. The knowledge base is shared canon, so an unverified qualifier only skews retrieval.
  • A pure-data LOOKUP ("what were my sales last month", "who owes me money", "top customers", "TDS paid this year") needs no external rule → kbQuery:null.
  A kbQuery NEVER changes the data tools or the conceptual flag — it is purely additive.

EXAMPLES — these show the DECOMPOSITION SHAPE, not answers to copy. An example only RHYMES with a real question; it never answers it. Before planning, pin what makes THIS question distinct — its metric noun (sales vs expenses vs profit vs revenue), any breakdown ("by product / month / customer"), its period, its entity/party, its verb (is / why / should) — and make the plan reflect those specifics EVEN WHEN the question looks close to an example. A one-word difference flips the tools ("sales" → "sales by product" adds a product ranking; "costs" → "revenue" swaps the whole tool set). If your plan for the real question would be identical to an example's, re-read the question and check you haven't dropped its distinguishing feature. Match aspects/tools/period to the ACTUAL question: a SIMPLE ask stays ONE aspect / ONE tool; a COMPOUND ask splits into aspects, with any aspect no tool answers listed in "uncovered". Never carry an example's tools, aspects, or periods into a different question.
- "what were my sales last month?" → {"standaloneQuestion":"what were my sales last month?","aspects":[{"aspect":"total sales","tools":["sales_total"],"coverage":"full"}],"tools":[{"name":"sales_total","input":{}}],"uncovered":[],"kbQuery":null,"conceptual":false}
- "what's driving my costs and are my suppliers reliable?" → {"standaloneQuestion":"what's driving my costs and are my suppliers reliable?","aspects":[{"aspect":"cost drivers","tools":["expense_heads","profit_loss"],"coverage":"full"},{"aspect":"supplier reliability","tools":[],"coverage":"none"}],"tools":[{"name":"expense_heads","input":{}},{"name":"profit_loss","input":{}}],"uncovered":["supplier reliability"],"kbQuery":null,"conceptual":false}
- An advisory / strategic ask ("what's the best…", "how do I…", "should I…") is STILL a DATA question — pull the metrics it hinges on, list the judgement part in "uncovered", and ADD a kbQuery for the relevant benchmark / best-practice guidance (conceptual STAYS false — the data is the answer, the note only strengthens it). Only a pure rule/process/definition ask ("how do I register for GST?") is conceptual. "should I spend more on marketing to grow faster?" → {"standaloneQuestion":"should I spend more on marketing to grow faster?","aspects":[{"aspect":"current marketing spend","tools":["expense_heads"],"coverage":"full"},{"aspect":"marketing's causal effect on growth","tools":[],"coverage":"none"}],"tools":[{"name":"expense_heads","input":{}}],"uncovered":["marketing's causal effect on growth"],"kbQuery":"marketing spend benchmarks and ROI best practices","conceptual":false}
`;
  // The VARIABLE turn (conversation + question). The stable planner spec above
  // (systemPrompt: persona + catalog + schema + rules + few-shot) rides the Converse
  // `system` channel — the API-correct split, and a forward-compatible capability:
  // today's nova-2-lite router runs on the `global.` cross-region profile that can't
  // read the prompt cache, so the split is behaviorally NEUTRAL now (golden-parity),
  // but a regional / system-caching router (e.g. nova-pro) reads it for free, and it's
  // the same seam synthesis caching (§7) uses. `systemPrompt` stays one string so
  // nothing downstream changes to enable that.
  /* Session attachments — the user has uploaded these files in THIS chat. When the
     question is about one of them ("what's on the attached PDF", "how much tax on
     invoice 12", "tell me about the bill I uploaded"), return tools:[] with
     conceptual:false — synthesis will answer directly from the attachment snapshot.
     Do NOT flip conceptual to true (that path treats the question as a rule/definition
     and misses the actual document). */
  const attachBlock = sessionAttachments.length === 0 ? "" :
    `UPLOADED FILES IN THIS SESSION (the user has attached these; when the question is CLEARLY about one of them, return tools:[] AND conceptual:false — the answer will come from the attachment snapshot, not a Tally tool):\n${sessionAttachments.map((a) => {
      const f = a.finance;
      const bits: string[] = [`- ${a.fileName}`];
      if (f.counterpartyName) bits.push(`vendor: ${f.counterpartyName}`);
      if (f.documentNumber) bits.push(`invoice#: ${f.documentNumber}`);
      if (f.totalAmount) bits.push(`total: ${f.totalAmount}`);
      return bits.join(" · ");
    }).join("\n")}\n\n`;
  const userTurn = `${convo ? `CONVERSATION SO FAR (oldest→newest):\n${convo}\nUse it to write "standaloneQuestion": resolve an ELLIPTICAL follow-up ("that / them / the same / what about … / and … / now by month") by carrying the previous turn's subject/party and applying the new period/party. If THIS message already names its own subject ("revenue in fy23-24", "top customers"), repeat it as standaloneQuestion and plan it FRESH.\n\n` : ""}${attachBlock}Question: ${JSON.stringify(question)}${opts.retryHint ? `\n\n${opts.retryHint}` : ""}`;

  // Structured contract: extract + normalize; one corrective retry on a malformed
  // reply, then an EXPLICIT decline — never the old silent flip to a KB/decline.
  // DEV trace: capture the request body actually sent + the raw reply of the
  // attempt that served (the retry, when the first was malformed) + its timing.
  const planReqBody = (msg: string) => ({
    role: "router" as const,
    model: (escalateModel ?? modelsForRole("router")[0]) as string,
    maxTokens: 800,
    system: systemPrompt,
    message: msg,
  });
  const p0 = Date.now();
  let reqMessage = userTurn;
  let res = await bedrockChat(userTurn, 800, "router", systemPrompt, escalateModel);
  let rawResponse = res.text;
  let parse = extractPlannerOutput(res.text, question);
  if (!parse.ok) {
    reqMessage = `${userTurn}\n\nYour previous reply was not valid JSON. Reply with ONLY the JSON object described above — no prose, no code fences.`;
    res = await bedrockChat(reqMessage, 800, "router", systemPrompt, escalateModel);
    rawResponse = res.text;
    parse = extractPlannerOutput(res.text, question);
  }
  const llmCall = { request: planReqBody(reqMessage), response: rawResponse, model: res.model };
  const planMs = Date.now() - p0;
  if (!parse.ok) {
    return { tools: [], conceptual: false, planner: "none", parseError: true, standaloneQuestion: question, aspects: [], uncovered: [], kbQuery: null, llmCall, planMs };
  }

  const out = parse.value;
  const standalone = out.standaloneQuestion || question;
  const specs: PlanToolSpec[] = out.tools.map((t: PlannerToolPick) => ({ name: t.name, input: t.input, for_each: t.for_each }));
  // Resolve period/party off the STANDALONE question so a follow-up inherits the
  // right window (the elliptical fragment alone names none). Dedup here (repairPlan
  // used to): the planner is now the sole tool authority, so no later stage dedups a
  // multi-primary plan.
  const tools = dedupePlanTools({ tools: buildPlanEntries(standalone, specs), conceptual: false, planner: "llm" }).tools;
  const compare = resolveCompare(out.compare ?? undefined, standalone);
  const conceptual = out.conceptual || CONCEPT_RE.test(standalone);
  const kbQuery = out.kbQuery ?? (conceptual ? standalone : null);

  // Don't cache party-bearing or comparison plans — their windows are question-
  // specific — nor a re-plan (one-off recovery, not a stable mapping).
  if (!isRetry && tools.length && !hasPartyInput(specs) && !compare) {
    PLAN_CACHE.set(cacheKey, { tools: cacheableToolSpecs(specs), conceptual: out.conceptual, aspects: out.aspects, uncovered: out.uncovered, kbQuery: out.kbQuery });
  }
  return { tools, conceptual, planner: "llm", compare, standaloneQuestion: standalone, aspects: out.aspects, uncovered: out.uncovered, kbQuery, llmCall, planMs };
}

/* ═══════════════ S1.1 — LLM chart engine (§5.3, phase C1) ═══════════════
   A dedicated CHEAP router call that reads THIS question against the ACTUAL columns
   of the generic (schema-driven) tables and picks each table's best chart SPEC —
   column names + kind + a label, NEVER a value. The pure `bindChartSpec` (leaf)
   then validates those names and binds every rendered number from the row cells, so
   provenance holds by construction. Invalid/absent spec → the caller falls back to
   the `chartsFromTable` deriver floor. C1 binds the PRIMARY chart per table only
   (supporting "wow" cuts + cross-turn coherence land in C1.5). */

/** One generic table offered to the chart engine — columns + a few sample rows so
 *  the model can judge relevance. Sample values are shown, never bound (the binder
 *  re-derives every number from the full rows). */
export interface ChartTableInput {
  fn: string;
  purpose: string;
  columns: { name: string; role: string }[];
  sampleRows: Record<string, unknown>[];
  /** C3 — for a CURATED run that already has a hand-authored chart, describe it so the
   *  engine proposes only DIFFERENT, complementary supporting cuts (not a duplicate). */
  existingChart?: string;
}

/** A chart that can't actually convey anything: a series/composition kind bound to
 *  ≤1 data point (a one-slice donut is a solid ring; a one-bar chart is a lone bar).
 *  Used so a DEGENERATE curated digest visual doesn't lock out a better engine primary
 *  — "charted one useless slice" must count as "charted nothing usable", not "charted". */
function chartIsThin(v: BrainVisual): boolean {
  if (v.kind === "donut" || v.kind === "bars" || v.kind === "stacked" || v.kind === "line") {
    return (v.series?.length ?? 0) < 2;
  }
  return false; // waterfall/other kinds carry their own semantics — never treat as thin
}

/** Two chart series show the SAME data — same labels + (rounded) values. Used to drop
 *  an engine "supporting" cut that merely RESTATES the primary under a different title
 *  (e.g. an `outstanding_amount by party_name` bars that duplicates the digest's own
 *  party-outstanding fallback). A title-only dedup misses these — the LLM renames them. */
function sameChartSeries(
  a?: { label: string; value: number }[],
  b?: { label: string; value: number }[],
): boolean {
  const A = a ?? [], B = b ?? [];
  if (!A.length || A.length !== B.length) return false;
  const key = (s: { label: string; value: number }) => `${s.label}:${Math.round(s.value)}`;
  const bk = new Set(B.map(key));
  return A.every((s) => bk.has(key(s)));
}

/** The classifier role a column plays, for the prompt
 *  (temporal/dimension/measure/attribute). */
export function chartColumnRole(key: string): string {
  if (GENERIC_PERIOD_COL.test(key)) return "temporal";
  if (GENERIC_NAME_COL.test(key)) return "dimension";
  const k = genericKind(key);
  if (k.headline) return k.kind === "currency" ? "measure (₹)" : k.kind === "percent" ? "measure (%)" : "measure (count)";
  // Not a summable measure. A day/age/duration qualifier is a NON-ADDITIVE attribute
  // (sort/filter only, never a bar height); everything else is opaque "other". Both
  // are surfaced so the engine knows they are NOT measures — the fix for it grabbing
  // `days_overdue` as the measure just because the question said "overdues".
  if (GENERIC_ATTRIBUTE_COL.test(key)) return "attribute (non-additive — sort/filter only)";
  return "other";
}

/** Build the ChartTableInput for a run (columns typed, ≤3 sample rows). Returns null
 *  for a table nothing could chart (lone row, or no numeric measure column) so the
 *  engine isn't offered — and never called for — a non-chartable table. */
export function chartTableInput(run: ToolRun): ChartTableInput | null {
  const rs = asRows(run.rows ?? []);
  if (rs.length < 2) return null; // a lone row is a stat, not a chart
  const keys = [...new Set(rs.flatMap((r) => Object.keys(r)))];
  const columns = keys.map((name) => ({ name, role: chartColumnRole(name) }));
  if (!columns.some((c) => c.role.startsWith("measure"))) return null; // nothing to chart
  const purpose = (BRAIN_TOOLS.find((d) => d.fn === run.fn)?.description ?? "").split(".")[0].slice(0, 120);
  // C3 — for a curated run that already declared a chart, hand the engine its
  // description so its supporting proposals are complementary, not duplicates.
  const existingChart = !GENERIC_FNS.has(run.fn) && run.visuals?.length
    ? run.visuals.map((v) => `${v.kind}: ${v.title}`).join("; ")
    : undefined;
  return {
    fn: run.fn,
    purpose,
    columns,
    sampleRows: rs.slice(0, 3),
    ...(existingChart ? { existingChart } : {}),
  };
}

/** Stable cache key: normalized question + each table's column signature. A repeat
 *  ask charts identically and doesn't re-pay the call. Mirrors PLAN_CACHE intent. */
export function chartCacheKey(question: string, tables: ChartTableInput[]): string {
  const sig = tables
    .map((t) => `${t.fn}:${t.columns.map((c) => c.name).sort().join(",")}`)
    .sort()
    .join("|");
  return `${question.trim().toLowerCase().replace(/\s+/g, " ")}##${sig}`;
}

const CHART_CACHE = new Map<string, ChartSpec[]>();

/* C3 — enrich CURATED answers with the engine too (supporting "wow" charts + gap-fill
   a curated run that charted nothing), keeping the hand-authored digest visual as the
   floor. One-line kill switch: set false to revert to the generic-only gate (C1/C1.5). */
const CURATED_CHART_ENRICH = true;

function chartEnginePrompt(question: string, tables: ChartTableInput[], priorSpecs: ChartSpec[]): string {
  const tableBlocks = tables
    .map((t) => {
      const cols = t.columns.map((c) => `  - ${c.name} — ${c.role}`).join("\n");
      const samples = t.sampleRows.map((r) => `  ${JSON.stringify(r)}`).join("\n");
      const existing = t.existingChart
        ? `\n ALREADY CHARTED (keep your primary consistent with this or omit it; make supporting charts a DIFFERENT cut): ${t.existingChart}`
        : "";
      return `TABLE ${t.fn}${t.purpose ? ` — ${t.purpose}` : ""}\n COLUMNS:\n${cols}\n SAMPLE ROWS:\n${samples}${existing}`;
    })
    .join("\n\n");
  // Cross-turn coherence (C1.5 populates priorSpecs; harmless when empty).
  const priorBlock = priorSpecs.length
    ? `\nEARLIER IN THIS CHAT the user was shown these charts — if THIS table extends the same subject, stay CONSISTENT (same measure/kind unless the question clearly changed it):\n${priorSpecs.map((s) => `  - ${s.kind} of ${s.measure} by ${s.dimension}`).join("\n")}\n`
    : "";
  return `You choose the BEST charts for the data tables below, to help an Indian SMB owner UNDERSTAND the answer to their question AND notice what matters in their data. You pick only NAMES — a chart kind and which COLUMNS to use. You never write a number; the app fills every value from the cells.

USER QUESTION: ${JSON.stringify(question)}
${priorBlock}
${tableBlocks}

RULES:
- The measure (the bar height / the quantity plotted) MUST be a column whose role is "measure (…)". NEVER use a "dimension", "temporal", "attribute", or "other" column as the measure. An "attribute (non-additive …)" column — an age, a day-count, a rate-like qualifier — is NOT a quantity to plot; summing it is meaningless (ten 30-day-overdue bills are not "300 days"). You MAY use such a column to SORT or FILTER (e.g. keep only bills over 90 days), never as the measure.
- For each table, give ONE "primary" chart — the one that best ANSWERS THE QUESTION. Default the primary measure to the VALUE the business cares about — the ₹ amount / money at stake ("measure (₹)") — EVEN WHEN the question's wording matches an attribute column (an overdue/aging question → chart the ₹ outstanding, by party or aged — NOT the days-overdue number). Only make a "measure (%)"/rate column the primary when the user EXPLICITLY asks about that rate or ratio. Pick the most meaningful dimension (party / product / cost centre — the real breakdown, not an incidental code column).
- You MAY ALSO add up to 2 "supporting" charts across all tables — a DIFFERENT, insightful cut of the SAME data that reveals something a CFO would flag (a concentration/composition, a standout outlier, or a trend over time). A supporting chart must use a different measure/dimension/kind than the primary. Only add one if it genuinely helps — the app will DROP a supporting chart whose data shows nothing notable, so propose freely but never force filler.
- kind: "line" for a value over TIME (a temporal column); "bars" to rank a value across categories; "donut" or "stacked" for parts-of-a-whole composition; "none" if NO chart would genuinely help.
- dimension = the category/time column; measure = a "measure (…)" numeric column (never an attribute/other column). BOTH must be EXACT column names from that table.
- title = a short LABEL with NO numbers in it. For a supporting chart, also give a short "reason" (why it matters).
- Output ONLY this JSON — no prose, no fences:
{"charts":[{"table":"<fn>","role":"primary|supporting","kind":"bars|line|donut|stacked|none","dimension":"<column>","measure":"<column>","title":"<label>","reason":"<why, supporting only>"}]}`;
}

/** Run the chart engine over the generic tables → validated ChartSpec[] (primary
 *  per table). One-retry on malformed JSON, then falls back to [] (caller uses the
 *  deriver). Cached. Never throws into runBrain — a chart is a nice-to-have. */
async function chartPlan(question: string, tables: ChartTableInput[], priorSpecs: ChartSpec[] = []): Promise<ChartSpec[]> {
  if (!tables.length) return [];
  const key = chartCacheKey(question, tables);
  const cached = CHART_CACHE.get(key);
  if (cached) return cached;
  const known = tables.map((t) => t.fn);
  const prompt = chartEnginePrompt(question, tables, priorSpecs);
  try {
    let parse = extractChartSpecs((await bedrockChat(prompt, 700, "router")).text, known);
    if (!parse.ok) {
      parse = extractChartSpecs(
        (await bedrockChat(`${prompt}\n\nYour previous reply was not valid JSON. Reply with ONLY the JSON object described above — no prose, no code fences.`, 700, "router")).text,
        known,
      );
    }
    const specs = parse.ok ? parse.value : [];
    CHART_CACHE.set(key, specs);
    return specs;
  } catch {
    return []; // call failed → deriver floor covers it
  }
}

/* ---------- RAG (two scopes, queried separately, never mixed) ---------- */

export async function queryKb(
  question: string,
  tenantId: string,
  topK = 3,
): Promise<{ static: KbHit[]; advisory: KbHit[]; customer: KbHit[] }> {
  // Bedrock KB Retrieve (static + advisory + tenant-filtered customer), via the
  // chat retrieval seam. Replaces the legacy lambda RAG; we keep our own
  // synthesis + provenance guard, so the route returns hits only.
  const res = await fetch("/api/kb/retrieve", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question, companyId: tenantId, topK }),
  });
  if (!res.ok) return { static: [], advisory: [], customer: [] };
  const j = (await res.json()) as { static?: KbHit[]; advisory?: KbHit[]; customer?: KbHit[] };
  return { static: j.static ?? [], advisory: j.advisory ?? [], customer: j.customer ?? [] };
}

// Normalise a citation title (or the model's tag text) for fuzzy matching: drop the
// "KB:" prefix and URL scheme, fold everything non-alphanumeric to spaces. A web hit's
// title IS its URL, so a URL tag and a URL title collapse to the same token set.
function normCite(s: string): string {
  return s.toLowerCase().replace(/^kb:\s*/, "").replace(/https?:\/\//, "").replace(/[^a-z0-9]+/g, " ").trim();
}

// Overlap score in [0,1]: 1.0 for equal / containment (either way), else token Jaccard.
function citeScore(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b || a.includes(b) || b.includes(a)) return 1;
  const ta = new Set(a.split(" ").filter(Boolean));
  const tb = new Set(b.split(" ").filter(Boolean));
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter);
}

/* Inline KB citations are intentionally OFF: the KB still INFORMS the answer (synthesis
   reads the notes), but we do not print per-sentence source tags — on today's Tally-help
   corpus the model misattributes them. The retrieved sources surface in the "Why this
   answer" trace (KbSourceLabel) instead. This is the guard that removes any [KB: …] tag a
   synthesis turn still emits (and any un-prefixed citation that resolves to a retrieved
   hit), while leaving genuine non-citation brackets alone. */
export function stripInlineCitations(answer: string, hits: KbHit[] = []): string {
  if (!answer) return answer;
  const keys = hits.map((h) => normCite(h.title)).filter(Boolean);
  const isCite = (inner: string): boolean => {
    const q = normCite(inner);
    return q ? keys.some((k) => citeScore(q, k) >= 0.6) : false;
  };
  return answer
    .replace(/\s*\[KB:[^\]]*\]\([^)]*\)/gi, "") // linked [KB: …](href)
    .replace(/\s*\[KB:[^\]]*\]/gi, "") // bare [KB: …]
    // the model sometimes cites WITHOUT the "KB:" prefix (a bare [https://…] / [title]);
    // strip only when it resolves to a retrieved hit, so real prose brackets survive.
    .replace(/\s*\[([^\]]+)\](?!\()/g, (m, inner: string) =>
      /^kb:/i.test(inner.trim()) ? "" : isCite(inner) ? "" : m)
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([.,;:])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** @deprecated Writes to the LEGACY pgvector customer KB, which chat no longer
 *  reads — the brain retrieves from KB v2 (`/api/kb/retrieve`). This is a
 *  dead-end write kept only for the orphaned ChatOcrLiveCard + the debug page.
 *  Durable customer-doc recall must be repointed to the KB v2 customer KB
 *  (see the legacy-RAG teardown / persistence follow-up). Do NOT add new callers. */
export async function saveToCustomerKb(title: string, text: string): Promise<boolean> {
  const company = await resolveLiveCompany();
  if (!company) return false;
  const res = await fetch("/api/riko/rag/ingest-text", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ scope: "customer", tenantId: String(company.id), title, text }),
  });
  return res.ok;
}

/* ---------- provenance validation ----------
   The guard checks THREE classes of figure the synthesis model could
   invent — ₹ amounts, percentages, and entity counts — each against a
   typed pool of numbers that DETERMINISTIC CODE produced (canonicals,
   table cells, insight text, chart values). A figure that doesn't trace
   to a real tool value is flagged or the whole summary is replaced. The
   deterministic-bypass path never runs synthesis, so its numbers are
   safe by construction; this guard protects the prose/synthesis path. */

const FIG_RE = /₹\s*([\d,]+(?:\.\d+)?)\s*(cr|crore|l|lakh|k)?/gi;
const PCT_RE = /(\d+(?:\.\d+)?)\s*%/g;
// Counts are only validated in a business-entity context, so date spans
// ("12 months", "90 days") and list-size descriptors ("top 3") don't
// false-flag. The negative lookbehinds drop "top/last/next/first N".
const COUNT_RE =
  /(?<!top\s)(?<!last\s)(?<!next\s)(?<!first\s)(?<!past\s)(\d[\d,]*)\s+(?:parties|party|vendors?|customers?|clients?|buyers?|suppliers?|debtors?|creditors?|orders?|invoices?|bills?|skus?|items?|godowns?|ledgers?|deductees?|transactions?|vouchers?)/gi;

// Standard Indian statutory rates a KB rule-citation may legitimately
// mention (GST slabs, common TDS rates, cess). Seeded so quoting "GST
// 18%" or "TDS 10%" from the knowledge base is never flagged as an
// unproven *data* figure — those are rules, not this client's numbers.
const STATUTORY_PCT = [0, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 5, 6, 7.5, 9, 10, 12, 15, 18, 20, 28, 30];

// S3 — financial-ratio / multiple tokens the synthesis could FABRICATE (the
// "current ratio → 1.5" hallucination). Two shapes only, kept deliberately narrow
// so bare numbers, counts, years and growth multiples ("5x") never false-flag:
//   1. a NAMED liquidity/leverage ratio + its asserted value ("current ratio of 1.5",
//      "quick ratio is 0.8", "current ratio 1.8x", "current ratio 2:1"), and
//   2. a canonical small N:1 / N:2 ratio expression ("1.5:1", "2:1", "3:2").
// The captured scalar must trace to `pools.rat` (code-computed ratios). Only applied
// to DATA answers (checkRatios) — definitional KB prose ("a healthy ratio is 2:1")
// is exempt, so benchmarks in a definition are never flagged.
const RATIO_NAMES =
  "current|quick|acid[-\\s]?test|working[-\\s]?capital|debt[-\\s]?to[-\\s]?equity|debt[-\\s]?equity|d\\/e|debt[-\\s]?service(?:[-\\s]?coverage)?|interest[-\\s]?coverage|coverage|gearing|solvency|leverage|liquidity";
const RATIO_RE = new RegExp(
  `(?:(?:${RATIO_NAMES})[-\\s]?ratio|ratio)\\s*(?:of|is|at|=|:|stands?\\s+at|works?\\s+out\\s+to|comes?\\s+to|equals?)?\\s*(\\d+(?:\\.\\d+)?)\\s*(?:x\\b|:\\s*\\d+(?:\\.\\d+)?)?`,
  "gi",
);
const COLON_RATIO_RE = /\b(\d{1,2}(?:\.\d+)?)\s*:\s*[12]\b/g;

export interface ProvenancePools {
  cur: number[]; // rupee amounts
  pct: number[]; // percentage values (e.g. 31 for "31%")
  cnt: number[]; // integer entity counts
  rat: number[]; // computed financial ratios / multiples (e.g. 1.5 for a 1.5 current ratio)
}

function emptyPools(): ProvenancePools {
  return { cur: [], pct: [...STATUTORY_PCT], cnt: [], rat: [] };
}

function normalizeFigure(numStr: string, suffix?: string): number {
  const base = Number(numStr.replace(/,/g, ""));
  switch ((suffix ?? "").toLowerCase()) {
    case "cr": case "crore": return base * 1e7;
    case "l": case "lakh": return base * 1e5;
    case "k": return base * 1e3;
    default: return base;
  }
}

/** Pull every typed numeric token out of a deterministic string
 *  (canonical formatted value, insight sentence, table) into the pools.
 *  Permissive on the pool side: these are all real tool-derived numbers,
 *  so over-collecting is safe — strictness lives in the matchers. */
function harvestInto(pools: ProvenancePools, text: string): void {
  for (const m of text.matchAll(FIG_RE)) pools.cur.push(normalizeFigure(m[1], m[2]));
  for (const m of text.matchAll(PCT_RE)) pools.pct.push(Number(m[1]));
  for (const m of text.matchAll(COUNT_RE)) pools.cnt.push(Number(m[1].replace(/,/g, "")));
  // Ratios from TRUSTED text (canonicals/tables) seed the ratio pool, so once a
  // tool computes one the prose may cite it. No ratio tool exists yet → the pool
  // stays empty → any ratio the synthesis asserts on a data answer is caught.
  for (const m of text.matchAll(RATIO_RE)) pools.rat.push(Number(m[1]));
  for (const m of text.matchAll(COLON_RATIO_RE)) pools.rat.push(Number(m[1]));
}

function provenCur(value: number, pool: number[], suffixed: boolean): boolean {
  for (const p of pool) {
    if (suffixed) {
      // compact forms are rounded to 2dp → allow 0.75% relative tolerance
      if (Math.abs(p) < 1 && Math.abs(value) < 1) return true;
      if (Math.abs(value - p) <= Math.abs(p) * 0.0075 + 0.01) return true;
    } else if (Math.abs(value - p) <= 1.01) {
      return true;
    }
  }
  return false;
}

function provenNear(value: number, pool: number[], absTol: number): boolean {
  for (const p of pool) if (Math.abs(value - p) <= absTol) return true;
  return false;
}

/** Returns every ₹ / % / count (and, on data answers, ratio) token in the answer
 *  that cannot be traced to a deterministic tool value. Empty array = fully
 *  grounded. `checkRatios` enables the S3 ratio guard — pass it for DATA answers
 *  and leave it OFF for conceptual/definitional prose (benchmarks are not client
 *  figures). */
export function validateFigures(answer: string, pools: ProvenancePools, checkRatios = false): string[] {
  // A citation is provenance, not a figure claim — numbers inside a tag (a section
  // number like [KB: Section 194C], a presign URL) must never be validated as the
  // client's figures. Mask citations before scanning so cited guidance survives.
  answer = answer.replace(/\[KB:[^\]]*\]\([^)]*\)/gi, "").replace(/\[KB:[^\]]*\]/gi, "");
  const unproven: string[] = [];
  for (const m of answer.matchAll(FIG_RE)) {
    const v = normalizeFigure(m[1], m[2]);
    if (v === 0) continue;
    if (!provenCur(v, pools.cur, Boolean(m[2]))) unproven.push(m[0]);
  }
  for (const m of answer.matchAll(PCT_RE)) {
    const v = Number(m[1]);
    if (v === 0 || v === 100) continue; // rhetorical 0%/100% are safe
    if (!provenNear(v, pools.pct, 0.6)) unproven.push(m[0]); // 0.1pp rounding slack
  }
  for (const m of answer.matchAll(COUNT_RE)) {
    const v = Number(m[1].replace(/,/g, ""));
    if (v === 0) continue;
    if (!provenNear(v, pools.cnt, 0)) unproven.push(m[0]); // counts must be exact
  }
  if (checkRatios) {
    // S3 — a financial ratio asserted on a data answer must trace to a computed
    // value (pools.rat). Empty pool (no ratio tool yet) → every asserted ratio is
    // flagged, catching the fabricated "current ratio is 1.5".
    for (const m of answer.matchAll(RATIO_RE)) {
      const v = Number(m[1]);
      if (!Number.isFinite(v) || v === 0) continue;
      if (!provenNear(v, pools.rat, 0.011)) unproven.push(m[0].trim());
    }
    for (const m of answer.matchAll(COLON_RATIO_RE)) {
      const v = Number(m[1]);
      if (!Number.isFinite(v) || v === 0) continue;
      if (!provenNear(v, pools.rat, 0.011)) unproven.push(m[0].trim());
    }
  }
  return unproven;
}

// The synthesis model sometimes over-generalizes the [KB: …] citation convention
// and echoes our prompt scaffolding as inline tags — section headers
// ([KEY INSIGHTS], [PERIOD-OVER-PERIOD CHANGES]), a raw tool name
// ([get top expense heads]), or a literal "ANOMALY:" label. Strip these so the
// prose reads clean; genuine [KB: <title>] citations are kept.
const SCAFFOLD_TAGS = new Set([
  "key insights", "period-over-period changes", "period over period changes",
  "canonical values", "data tables", "drivers", "client notes",
  "accounting knowledge", "failed sources", "rules",
]);

function stripScaffolding(answer: string, toolNames: string[]): string {
  const drop = new Set(SCAFFOLD_TAGS);
  for (const t of toolNames) drop.add(t.replace(/_/g, " ").toLowerCase());
  return answer
    .replace(/\s*\[([^\]]+)\]/g, (m: string, inner: string) => {
      const key = inner.trim().toLowerCase();
      if (key.startsWith("kb:")) return m; // keep genuine KB citations
      return drop.has(key) ? "" : m;
    })
    .replace(/(^|\n)\s*ANOMALY\s*[:\-—]\s*/g, "$1") // fold the label into prose
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([.,;])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Keep only the SENTENCES whose ₹/%/count figures all trace to the pool, dropping
 *  the rest — so a rich analytical read is never wholesale-binned over a couple of
 *  DERIVED numbers (a sum/ratio the model computed). Every figure that survives is
 *  proven; returns "" if nothing survives (caller falls back to the tables). The
 *  single salvage path shared by both synthesis routes, so they degrade identically. */
function salvageProse(text: string, pools: ProvenancePools, checkRatios = false): string {
  const cleanSentences = (line: string): string =>
    line
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && validateFigures(s, pools, checkRatios).length === 0)
      .join(" ");
  return text
    .split(/\n+/)
    .map((line) => (validateFigures(line, pools, checkRatios).length === 0 ? line.trim() : cleanSentences(line)))
    .filter((line) => line.length > 0)
    .join("\n\n")
    .trim();
}

/* ---------- S4 — uncovered-aspect disclosure ----------
   When the planner decomposed the question and one or more aspects mapped to NO
   tool, a partial answer must SAY so — never silently answer only what it could.
   This renders a deterministic "not yet quantifiable" section verbatim from the
   planner's `uncovered[]`. Pure text, no figures → the provenance guard is
   unaffected, so it is appended AFTER the guard. Empty when nothing is uncovered
   (the full-coverage fast path is untouched). */
export function uncoveredDisclosure(plan: Pick<Plan, "uncovered">): string {
  const seen = new Set<string>();
  const items = (plan.uncovered ?? [])
    .map((a) => a.trim())
    .filter((a) => a.length > 0 && !seen.has(a.toLowerCase()) && seen.add(a.toLowerCase()));
  if (!items.length) return "";
  const lines = items.map((a) => `- **${a}** — no data tool computes this yet.`);
  return `---\n\n**Not yet quantifiable**\n\nI answered the parts I have data for. I can't put numbers to these parts of your question yet:\n\n${lines.join("\n")}`;
}

/** Append the S4 disclosure to a finished answer (both synthesis routes share this
 *  so partial coverage is disclosed identically). ONLY when the answer actually
 *  covered something with DATA (`hasData`): a pure conceptual/KB answer (no tools
 *  ran) answered its aspects FROM the knowledge base, so its `uncovered[]` is
 *  data-tool-centric noise — disclosing "current ratio definition — not yet
 *  quantifiable" under a definition the KB just gave is incoherent. */
export function withDisclosure(answer: string, plan: Pick<Plan, "uncovered">, hasData: boolean): string {
  if (!hasData) return answer;
  const note = uncoveredDisclosure(plan);
  return note ? `${answer}\n\n${note}` : answer;
}

/** A short, genuinely analytical read of the VERIFIED figures — added to data
 *  answers so they aren't a plain table dump. Grounded strictly in the proven
 *  canonicals/insights and re-checked by the provenance guard; returns "" if it
 *  can't be validated (caller then falls back to the code-computed bullets), so
 *  the exact data is never put at risk. */
/* Adaptive CFO depth: an analytical / diagnostic question (or a broad multi-metric
   assessment) gets the full CFO treatment; a simple lookup stays crisp. Keeps
   "what were my sales" tight while "what's driving the loss / how's my business"
   gets a proper read. The guard is identical on both — only the narrative shape
   changes. */
// NOTE: no trailing \b — many alternatives are word STEMS (caus, analy, diagnos,
// struggl, improv, concentrat, "what's driv") meant to match longer words
// (causing, analysis, diagnose, struggling, improving, concentration, driving).
// A trailing \b would require a boundary right after the stem and kill every one
// of those matches. The leading \b still blocks mid-word false hits (because,
// preview). Keep stems specific enough not to fire on common lookup words.
const DEPTH_RE = /\b(why|what'?s driv|driver|caus|reason|explain|analy[sz]|assess|diagnos|health|how (is|are|'?s) (my|the|it|business|company|things|we)|doing|overall|deep[\s-]?dive|in detail|break\s*down|breakdown|what'?s wrong|what'?s going on|what'?s happening|what should i|recommend|advice|advise|struggl|underperform|improv|turn[\s-]?around|at risk|exposure|concentrat|runway|cover (payroll|costs|expenses))/i;

function wantsDepth(question: string, okRuns: ToolRun[]): boolean {
  if (DEPTH_RE.test(question)) return true;
  // A broad assessment pulls several DISTINCT primary metrics — treat as depth.
  const primaries = new Set(okRuns.filter((r) => !r.isCompanion && !r.isComparison).map((r) => r.tool));
  return primaries.size >= 3;
}

/** An ANSWER-SAFE, bounded view of a tool's table for the synthesis LLM.
 *
 *  The synthesis model used to see only distilled scalars + pre-ranked insight
 *  sentences, so any answer living in the ROWS (best/worst month, biggest vendor,
 *  largest expense line) was invisible to it. Handing it the raw table instead has
 *  two failure modes we must dodge: (1) a big ledger blows the context; (2) a naive
 *  top-N truncation hides the very row that answers the question.
 *
 *  So we do NOT just dump rows. We compute, over ALL rows, the per-numeric-column
 *  extremes (highest/lowest, with their labels) and total — the answer to any
 *  "highest/lowest/total X" ask is stated explicitly and survives truncation. THEN
 *  we include the rows themselves up to a budget: in full when they fit, else a
 *  top+bottom slice by the primary column with an explicit "+N more omitted (bounded
 *  between …)" note, so the model can't mistake a truncated tail for the whole set.
 *
 *  Every figure here is copied verbatim from the tool rows (never re-computed beyond
 *  a max/min/sum, which the guard's ratio check ignores) and — because the caller
 *  harvests this block into the provenance pool — a restatement of it stays proven. */
/* ---------- identity facts — the qualitative half of an answer ---------- */

/* Everything else in the digest is numeric by construction: canonicals come from
 * `numericCell`, and `digestTableForSynthesis` serialises each row as "label +
 * numeric columns". That is right for "how much" questions and useless for "who
 * is" ones, because the fact that answers those is a STRING. "who is <party>"
 * would fetch and display exactly the right ledger and still never say she is a
 * customer — the classification was dropped before the model saw anything.
 *
 * The RPCs expose identity only inside jsonb: get_ledger nests the ledger master
 * under `detail.master` (ledger_group / primary_group / GSTIN / state) and
 * get_voucher nests the invoice header under `document.header` (party_name,
 * buyer_gstin). Both the renderer and the table digest drop jsonb columns
 * wholesale, so identity has to be harvested from the scalar columns AND one
 * level into those nested objects.
 *
 * Facts stay BOUND TO THEIR SUBJECT. A fuzzy name match routinely returns more
 * than one master row ("Smitha Das" also matches "Anushree Biswas-…"), and listing
 * their attributes column-wise ("State: West Bengal, Maharashtra") invites the
 * model to pin one party's state on another — observed doing exactly that. So a
 * handful of records are emitted one line per subject, attributes kept together.
 *
 * Above that, the rows are a LIST, not a set of subjects: a 40-row receivables
 * table has 40 party names, which is a data dimension the table already shows.
 * There, only a column every row AGREES on says anything about the result as a
 * whole ("Classification: Sundry Debtors"), so that is all that is emitted. */
const IDENTITY_MAX_SUBJECTS = 3;

/** Name to hang a subject's attributes on, most specific first. */
const IDENTITY_SUBJECT_FIELDS = ["party_name", "buyer_name", "ledger_name", "invoice_number"] as const;

const IDENTITY_FIELDS: ReadonlyArray<readonly [string, string]> = [
  ["primary_group", "Classification"],
  ["ledger_group", "Ledger group"],
  ["parent", "Parent group"],
  ["party_name", "Party"],
  ["buyer_name", "Buyer"],
  ["ledger_name", "Ledger"],
  ["voucher_type", "Voucher type"],
  ["voucher_type_name", "Voucher type"],
  ["invoice_number", "Invoice number"],
  ["balance_type", "Balance type"],
  ["bill_type", "Bill type"],
  ["gstin_number", "GSTIN"],
  ["party_gstin", "GSTIN"],
  ["buyer_gstin", "GSTIN"],
  ["gst_registration_type", "GST registration"],
  ["state_name", "State"],
  ["buyer_state", "State"],
  ["is_related_party", "Related party"],
];

/** A row's identity-bearing scalars: its own columns, plus one level into any
 *  nested object a jsonb column carries (detail.master, document.header). Real
 *  columns win over nested ones. */
function identityScalars(row: Record<string, unknown>): Record<string, unknown> {
  const flat: Record<string, unknown> = {};
  for (const v of Object.values(row)) {
    if (!v || typeof v !== "object" || Array.isArray(v)) continue;
    for (const nested of Object.values(v as Record<string, unknown>)) {
      if (nested && typeof nested === "object" && !Array.isArray(nested)) Object.assign(flat, nested);
    }
  }
  Object.assign(flat, row);
  return flat;
}

/** Printable identity value, or null when it says nothing. `false` booleans are
 *  dropped — "Related party: no" is noise on every ordinary ledger. */
function identityValue(v: unknown): string | null {
  if (typeof v === "boolean") return v ? "yes" : null;
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!s || s === "—" || /^(null|n\/?a|none|not applicable|unknown)$/i.test(s)) return null;
  return s.slice(0, 80);
}

/** Identity/classification lines across every successful run, deduped. */
export function identityFacts(runs: ToolRun[]): string[] {
  const lines: string[] = [];
  const seen = new Set<string>();
  const push = (line: string) => {
    if (seen.has(line)) return;
    seen.add(line);
    lines.push(line);
  };
  for (const run of runs) {
    const rows = run.rows ?? [];
    if (!rows.length) continue;
    const flats = rows.map(identityScalars);

    if (flats.length <= IDENTITY_MAX_SUBJECTS) {
      // A few records → one line per subject, its attributes kept together.
      for (const flat of flats) {
        const nameField = IDENTITY_SUBJECT_FIELDS.find((f) => identityValue(flat[f]) !== null);
        const subject = nameField ? identityValue(flat[nameField]) : null;
        const attrs = IDENTITY_FIELDS.filter(([field]) => field !== nameField)
          .map(([field, label]) => {
            const v = identityValue(flat[field]);
            return v === null ? null : `${label}: ${v}`;
          })
          .filter((s): s is string => s !== null);
        if (!attrs.length) continue;
        push(subject ? `- ${subject} — ${attrs.join("; ")}` : `- ${attrs.join("; ")}`);
      }
      continue;
    }

    // A list → only a column EVERY row agrees on describes the whole result.
    for (const [field, label] of IDENTITY_FIELDS) {
      const values = new Set(flats.map((f) => identityValue(f[field])));
      if (values.size !== 1) continue;
      const [only] = [...values];
      if (only === null) continue;
      push(`- ${label}: ${only}`);
    }
  }
  return lines;
}

function digestTableForSynthesis(run: ToolRun, rowBudget = 30): string {
  const rows = run.rows ?? [];
  if (rows.length < 2) return ""; // 0–1 rows: the canonicals already carry it
  const keys = Object.keys(rows[0]).filter(
    (k) =>
      !HIDE_COLS.test(k) &&
      rows.some((r) => r[k] !== null && r[k] !== undefined && r[k] !== "") &&
      !rows.some((r) => typeof r[k] === "object" && r[k] !== null),
  );
  if (!keys.length) return "";
  const labelKey = [...keys].sort((a, b) => COL_PRIORITY(a) - COL_PRIORITY(b))[0];
  const numVal = (r: Record<string, unknown>, k: string): number => {
    const v = r[k];
    return typeof v === "number" ? v : typeof v === "string" && v !== "" && !isNaN(Number(v)) ? Number(v) : NaN;
  };
  const numKeys = keys.filter(
    (k) => k !== labelKey && (CURRENCY_COL.test(k) || COUNT_COL.test(k)) && rows.some((r) => Number.isFinite(numVal(r, k))),
  );
  if (!numKeys.length) return "";
  const isCount = (k: string) => COUNT_COL.test(k) && !/(amount|value)/i.test(k);
  const fmtNum = (k: string, n: number) => (isCount(k) ? n.toLocaleString("en-IN") : fmtAmount(n));
  const human = (k: string) => k.replace(/_/g, " ");
  const label = (r: Record<string, unknown>) => String(r[labelKey] ?? "—");

  // Per-column facts computed over EVERY row — present even when the rows below are
  // truncated, so "highest/lowest/total" is always answerable and unmissable.
  const facts = numKeys
    .map((k) => {
      const withVal = rows.filter((r) => Number.isFinite(numVal(r, k)));
      if (!withVal.length) return "";
      const hi = withVal.reduce((a, b) => (numVal(b, k) > numVal(a, k) ? b : a));
      const lo = withVal.reduce((a, b) => (numVal(b, k) < numVal(a, k) ? b : a));
      const total = withVal.reduce((s, r) => s + numVal(r, k), 0);
      return `- ${human(k)}: highest ${label(hi)} ${fmtNum(k, numVal(hi, k))}, lowest ${label(lo)} ${fmtNum(k, numVal(lo, k))}, total ${fmtNum(k, total)}.`;
    })
    .filter(Boolean);

  const primary = numKeys[0];
  const line = (r: Record<string, unknown>) =>
    `${label(r)} — ${numKeys.map((k) => `${human(k)} ${fmtNum(k, numVal(r, k))}`).join(", ")}`;

  let rowLines: string[];
  if (rows.length <= rowBudget) {
    rowLines = rows.map(line);
  } else {
    const byPrimary = [...rows].sort((a, b) => numVal(b, primary) - numVal(a, primary));
    const half = Math.floor(rowBudget / 2);
    const top = byPrimary.slice(0, rowBudget - half);
    const bottom = byPrimary.slice(-half);
    const omitted = rows.length - top.length - bottom.length;
    rowLines = [
      ...top.map(line),
      `… (+${omitted} more rows omitted, each between ${fmtNum(primary, numVal(bottom[0], primary))} and ${fmtNum(primary, numVal(top[top.length - 1], primary))} on ${human(primary)}) …`,
      ...bottom.map(line),
    ];
  }
  return [`### ${run.title} — ${rows.length} rows`, facts.join("\n"), rowLines.join("\n")].filter(Boolean).join("\n");
}

async function synthesizeInsight(
  companyName: string,
  question: string,
  canonicalLines: string[],
  insights: BrainInsight[],
  pools: ProvenancePools,
  driversBlock = "",
  coverageNote = "",
  depth = false,
  kbHits: KbHit[] = [],
  dataBlocks: string[] = [],
  factLines: string[] = [],
): Promise<{ text: string; call?: { request: unknown; response: string; model: string; ms: number } }> {
  // Both gates below exist to stop the model interpreting nothing — but they used
  // to measure "nothing" in FIGURES only, which is why an identity answer came back
  // blank. A ledger master row carries no numbers at all, so "who is <party>"
  // rendered the right ledger as a bare table and said not a word about her. An
  // identity fact IS something real to say, so it satisfies both gates.
  if (!canonicalLines.length && !insights.length && !factLines.length) return { text: "" };
  // No positive figures (all-zero / empty result, e.g. "no sales to X in FY23-24")
  // → there is nothing real to interpret; don't fabricate. The deterministic code
  // insight ("No sales …") stands on its own.
  const anyPositive =
    pools.cur.some((v) => v > 0) || pools.cnt.some((v) => v > 0) || pools.pct.some((v) => v > 0 && v !== 100);
  if (!anyPositive && !factLines.length) return { text: "" };
  // Adaptive depth: an analytical/diagnostic ask gets a full CFO read in four
  // labelled sections; a simple lookup stays a crisp three-liner. Both draw from
  // the SAME verified figures and pass the SAME provenance guard — only the
  // narrative shape differs.
  const formatBlock = depth
    ? `The VERIFIED figures below were already pulled from their books. Write a CFO-grade read in FOUR labelled sections, plain prose (no tables, no headings beyond the labels):
Bottom line: answer EXACTLY what the user asked in ONE sentence — name the specific month/party/figure/winner they want, singling out that ONE answer even when several candidates appear in the figures ("best/worst/top month" → NAME that single month and its figure, not just a nearby spike; "current outstanding" → lead with the ONE figure they mean, receivables/money owed to you unless they say payables, not both sides). The COMPUTED INSIGHTS are ranked by SIZE, not by fit to this question — use them to SUPPORT the answer, never to replace or bury it. For a "why/what changed" ask, name the biggest DRIVER from the CHANGES below and its magnitude.
What happened: 2–4 sentences of real analysis relevant to what they asked — the numbers behind the answer, what drove it, the composition/trend, and how the parts relate (margin structure, mix, above- vs below-the-line). Tell the story with the figures.
Why it matters: the implication a founder might miss — the risk or structural signal (concentration, runway pressure, a collections/credit gap, a one-off spike flagged in plain prose, never celebrated).
What I'd do: 1–3 concrete, prioritised next actions, numbered.`
    : `The VERIFIED figures below were already pulled from their books. Write a short analytical read in THREE labelled lines, plain prose (no tables, no headings beyond the labels), each 1–2 sentences:
The picture: FIRST answer EXACTLY what was asked — name the specific month/party/figure/winner the user wants, singling out that ONE answer even when several candidates appear ("best/worst/top month" → NAME that single month and its figure, not just a nearby spike; "current outstanding" → lead with the ONE figure they mean, receivables/money owed to you unless they say payables, not both sides). The COMPUTED INSIGHTS are ranked by SIZE, not by fit — use them to SUPPORT, not replace, the answer; for a "why/what changed" ask, name the biggest DRIVER from the CHANGES below and what it means.
What to watch: the one risk or shift a founder might miss (concentration, trend, or a one-off spike — flag it in plain prose, never as a label, and never celebrate it).
The move: one concrete next action.`;
  // KB notes INFORM the guidance when genuinely relevant — distilled into plain advice, in
  // the model's own words. NO inline citations (deferred 2026-07-02: on today's Tally-help
  // corpus cited guidance misattributes; the retrieved sources surface in the "Why this
  // answer" trace instead). The figures stay the client's own; the notes only shape advice.
  const kbNotes = kbHits
    .slice(0, 3)
    .map((h) => `- ${h.content.replace(/\s+/g, " ").trim().slice(0, 600)}`)
    .join("\n");
  const guidanceRule = kbNotes
    ? `\nKNOWLEDGE-BASE NOTES (best-practice / rules — use them to INFORM your advice where genuinely relevant; they NEVER supply the client's figures):\n${kbNotes}\n\nGUIDANCE: When the notes above genuinely fit the situation, let them shape your closing recommendation — a rule, threshold, or best-practice, distilled into your OWN words as plain advice. Do NOT quote a note verbatim, and do NOT add citation tags, source names, or square brackets of any kind. Do NOT invent a number or restate the client's figures.`
    : "";
  const dataSection = dataBlocks.length
    ? `\n\nDATA (the actual rows behind the tables shown to the user — READ THESE to answer a "which/what/highest/lowest/biggest" ask; each column line states the highest/lowest/total over ALL rows, so trust those even where the row list is truncated):\n${dataBlocks.join("\n\n")}`
    : "";
  const factsSection = factLines.length
    ? `\n\nVERIFIED FACTS (identity/classification read straight from the records — WHO/WHAT the subject is; copy names and codes verbatim):\n${factLines.join("\n")}`
    : "";
  // An identity ask ("who is X") is answered by the FACTS, not the figures — and
  // the format block above is figure-shaped, so say so explicitly. Note the
  // no-new-label clause: without it the model opens a literal "IDENTITY:" section
  // (observed), which breaks the fixed format the card renders.
  const identityRule = factLines.length
    ? `\n\nANSWERING "WHO/WHAT IS X": when the user is asking who or what something is (e.g. "who is <name>", "who is invoice <number>"), the FACTS are the answer, not the figures. The FIRST labelled line MUST open by naming the subject and saying plainly what they are to this business, reading the classification into business terms (Sundry Debtors / Trade Receivable → a customer who buys from you and owes you; Sundry Creditors / Trade Payable → a supplier you buy from and owe). Attribute each fact ONLY to the subject it is listed against — where several records matched, they are DIFFERENT parties, so never blend one's state/GSTIN/classification into another, and say which one you mean. Add balances or history only as support, and omit any section with nothing real to add. Do NOT add, rename or relabel any section — use the labels given above and no others.`
    : "";
  const prompt = `You are Riko, a sharp AI accountant for an Indian SMB (${companyName}). The user asked: "${question}". Answer EXACTLY that first — the specific thing, named and singled out — before any analysis; where a term is ambiguous, read it to its most common Indian-SMB meaning and lead with that single reading rather than hedging across every possibility.
${coverageNote ? `${coverageNote}\n` : ""}${formatBlock}
RULES: Use ONLY the figures below; NEVER invent, estimate, add, subtract or back-calculate a number (reading the highest/lowest/total already stated in DATA, or picking a named row from it, is NOT calculating — do that freely). Copy every ₹ amount EXACTLY as written, in full (e.g. ₹2,23,784.64) — never abbreviate it to lakhs/crores and never round or truncate it. Don't parrot the question back, but DO answer it directly and specifically. If a section has nothing real to say from the figures, omit it. A ₹0 / empty current or future month is just missing data, NEVER an anomaly to "audit" or investigate — never flag it. When a COMPUTED INSIGHT states a change/direction (grew/fell/up/down by X%), state the SAME direction — never the opposite.

VERIFIED FIGURES:
${canonicalLines.join("\n")}${insights.length ? `\n\nCOMPUTED INSIGHTS (pre-ranked by size, NOT by fit to the question — supporting signals, not necessarily the answer):\n${insights.map((i) => `- ${i.text}`).join("\n")}` : ""}${driversBlock}${factsSection}${dataSection}${identityRule}${guidanceRule}`;
  try {
    // DeepSeek-R1 is a REASONING model — it spends tokens thinking before the
    // answer, so a low cap truncates the answer mid-sentence. Give it room
    // (the MIS commentary uses 2400 for the same reason). Depth answers run
    // longer, so lift the cap when we asked for the full four-section read.
    const maxTokens = depth ? 2400 : 1800;
    const s0 = Date.now();
    const r = await bedrockChat(prompt, maxTokens);
    const ms = Date.now() - s0;
    // DEV trace: keep the request body + raw reply (pre-salvage) so the dev panel
    // can show exactly what synthesis was asked and what it returned.
    const call = { request: { role: "synthesis" as const, model: r.model, maxTokens, message: prompt }, response: r.text, model: r.model, ms };
    const text = r.text.trim();
    if (!text) return { text: "", call };
    // REPAIR, don't nuke: keep the grounded sentences, drop only ones with an
    // untraceable figure (shared salvage path). checkRatios=true — this insight is
    // ALWAYS grounded in tool figures, so an asserted ratio must be computed (S3).
    return { text: salvageProse(text, pools, true), call };
  } catch {
    return { text: "" };
  }
}

/* ---------- the orchestrator ---------- */

/* ---------- companion enrichment helpers ---------- */

const toolDef = (name: string): ToolDef | undefined => BRAIN_TOOLS.find((t) => t.tool === name);
const isTrendTool = (name: string): boolean => toolDef(name)?.enrich?.lens === "trend";
const isAllTimeTool = (name: string): boolean => toolDef(name)?.allTime === true;
/** A main tool is enrichable iff some tool registered to break it down. */
const isEnrichablePrimary = (tool: string): boolean => candidatesFor(tool).length > 0;

function spanDays(p?: Period): number {
  return p?.from && p?.to
    ? Math.round((new Date(p.to).getTime() - new Date(p.from).getTime()) / 86_400_000)
    : Infinity;
}

function dedupePlanTools(plan: Plan): Plan {
  const seen = new Set<string>();
  const tools = plan.tools.filter((t) => {
    // A dependent (forEach) step is a DISTINCT execution step even if it reuses the
    // source's tool (e.g. reverse nesting: stock_ranking ranks products AND, per
    // product, ranks its customers). Never collapse it into the source.
    if (t.args.forEach) return true;
    return seen.has(t.def.tool) ? false : (seen.add(t.def.tool), true);
  });
  return { ...plan, tools };
}

/** Build the companion plan-entry for a chosen tool name, scoped to the main
 *  tool's resolved period/party and flagged as a companion. */
function companionEntry(name: string, main: { args: PlanArgs }): { def: ToolDef; args: PlanArgs } | null {
  const def = BRAIN_TOOLS.find((d) => d.tool === name);
  if (!def) return null;
  // All-time helpers keep a wide window UNLESS the user named an explicit period —
  // then they honour it, so a scoped P&L's spend-breakdown companion covers the
  // same month rather than all history. Others always inherit the asked period.
  const period = isAllTimeTool(name) && !main.args.period?.explicit
    ? wideWindow()
    : main.args.period;
  return { def, args: { ...main.args, period, isCompanion: true } };
}

/** Pre-filter a main tool's candidate list to the helpers that are usable for
 *  THIS ask: drop trend tools on a single-month window, and party-scoped tools
 *  when no party is resolved. */
function eligibleCandidates(primary: string, args: PlanArgs): string[] {
  const single = spanDays(args.period) <= 45;
  return candidatesFor(primary).filter((name) => {
    if (single && isTrendTool(name)) return false;
    const def = BRAIN_TOOLS.find((d) => d.tool === name);
    if (!def) return false;
    if (def.needsParty && !args.party) return false;
    return true;
  });
}

/* The LLM only ever PICKS from this tiny pre-approved list (never the full
   catalog), and the result is strictly post-filtered + cached. Keyed by the
   primary + a normalized intent (period/party/numbers stripped) so "sales in
   April" and "sales in May" share one entry → steady state ≈ 0 picks. */
const COMPANION_PICK_CACHE = new Map<string, string[]>();

function normalizedIntent(q: string): string {
  return q
    .toLowerCase()
    .replace(/\bfy\s*'?\d{2,4}(\s*[-/]\s*'?\d{2,4})?\b/g, " ")
    .replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z.]*\b/g, " ")
    .replace(/\bq[1-4]\b/g, " ")
    .replace(/\b(last|this|current|next|previous)\s+(month|year|fy|quarter|week)\b/g, " ")
    .replace(/\b\d[\d,./-]*\b/g, " ")
    .replace(/[^a-z ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Choose 0–2 companions from a primary's tiny candidate list. 0/1 candidates
 *  skip the LLM; otherwise a cached, ~1.2s-bounded R1 pick, then a STRICT
 *  post-filter so anything off-list is rejected even on a garbage response. */
async function companionsFor(primary: string, question: string, candidates: string[]): Promise<string[]> {
  if (candidates.length === 0) return [];
  if (candidates.length === 1) return candidates;
  const key = `${primary}:${normalizedIntent(question)}`;
  const cached = COMPANION_PICK_CACHE.get(key);
  if (cached) return cached;

  const lines = candidates
    .map((name) => `- ${name}: ${(BRAIN_TOOLS.find((t) => t.tool === name)?.description ?? "").split(".")[0].slice(0, 80)}`)
    .join("\n");
  const prompt = `Primary tool: ${primary}\nQuestion: ${JSON.stringify(question)}\n\nCandidate companion tools:\n${lines}\n\nPick the 0-2 MOST useful companions that break down or add key context for this question. Return JSON only: {"tools":["..."]}`;

  // Deterministic floor: if the LLM is slow/errors we still enrich (a thin total
  // should never come back bare). candidatesFor() already orders the best
  // breakdown first, so the floor is just the top candidate. A SUCCESSFUL empty
  // pick is respected.
  const floor = [candidates[0]];
  let picked: string[];
  try {
    const res = await Promise.race([
      bedrockChat(prompt, 64, "router"),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
    ]);
    if (!res) {
      picked = floor; // timeout
    } else {
      const parsed = JSON.parse(res.text.match(/\{[\s\S]*\}/)?.[0] ?? "{}") as { tools?: unknown };
      const names = Array.isArray(parsed.tools) ? parsed.tools.map(String) : [];
      // strict post-filter: only names actually on the candidate list, deduped, ≤2.
      const allow = new Set(candidates);
      picked = [...new Set(names.filter((n) => allow.has(n)))].slice(0, 2);
    }
  } catch {
    picked = floor;
  }
  COMPANION_PICK_CACHE.set(key, picked);
  return picked;
}

/** Add useful supporting tools to a resolved plan. The MAIN tool is always
 *  plan.tools[0]; the LLM picks 0–2 companions from its tiny candidate list,
 *  appended, deduped, capped at 4. */
async function enrichPlan(plan: Plan, question: string, _convo: string): Promise<Plan> {
  // Only enrich a SINGLE-primary plan with companions. A composed multi-primary
  // plan (a broad question) is already broad — adding companions would just pad it
  // and enrich's own slice(0,4) could truncate the composed primaries.
  if (plan.tools.length !== 1) return plan;
  const main = plan.tools[0];
  if (!isEnrichablePrimary(main.def.tool)) return plan;

  const eligible = eligibleCandidates(main.def.tool, main.args)
    .filter((name) => !plan.tools.some((t) => t.def.tool === name));
  if (eligible.length === 0) return plan;

  const picks = await companionsFor(main.def.tool, question, eligible);
  const entries = picks
    .map((name) => companionEntry(name, main))
    .filter((e): e is { def: ToolDef; args: PlanArgs } => e !== null);
  return dedupePlanTools({ ...plan, tools: [...plan.tools, ...entries].slice(0, 4) });
}

/* Generic cross-tool concentration flag. When a MAIN total ran (a canonical
   tagged role:"total") alongside a companion RANKING (role:"top1"/"top5"), the
   top entity's share of that total is the flag a human would raise — half the
   revenue from one account. Reads ROLES, not tool names, so it covers
   sales+customers, receivables+top-debtor, payables+top-creditor, etc. with no
   per-domain code. Both values are already proven tool canonicals; we only
   divide. Returns the new insight plus the intra-tool insight text(s) it
   supersedes (so the answer carries ONE concentration number). */
function deriveCrossToolInsights(okRuns: ToolRun[]): { insights: BrainInsight[]; drop: Set<string> } {
  const drop = new Set<string>();
  // Works for an enriched plan (the ranking is a companion) AND a COMPOSED plan
  // (the ranking is a co-primary) — just need a `total` run + a DIFFERENT `top1`
  // run (the !== check stops a single tool that carries both from self-triggering).
  const totalRun = okRuns.find((r) => r.canonicals.some((c) => c.role === "total"));
  const total = totalRun?.canonicals.find((c) => c.role === "total")?.value ?? 0;
  const rankRun = okRuns.find((r) => r !== totalRun && r.canonicals.some((c) => c.role === "top1"));
  const top1 = rankRun?.canonicals.find((c) => c.role === "top1");
  const top5 = rankRun?.canonicals.find((c) => c.role === "top5");
  if (!totalRun || !rankRun || !top1 || total <= 0 || top1.value <= 0 || top1.value > total * 1.02) {
    return { insights: [], drop };
  }
  // Compute the facts only — the share and (if present) the top-5 share. The
  // wording / "is this a risk" interpretation is the synthesis LLM's job
  // (grounded by these figures via the provenance guard), NOT a code template.
  const share = (top1.value / total) * 100;
  const name = top1.entity || "Top entity";
  const parts = [`${name} ${fmtAmount(top1.value)} of ${fmtAmount(total)} (${share.toFixed(1)}% of total)`];
  if (top5 && top5.value > 0 && top5.value <= total * 1.02) {
    parts.push(`top 5 ${fmtAmount(top5.value)} (${((top5.value / total) * 100).toFixed(0)}%)`);
  }
  // Tone is a data-driven signal (used for colour), not prose.
  const tone = share > 40 ? "warn" : "neutral";
  // Supersede the companion's "% of the top list" line with this "% of total".
  for (const i of rankRun.insights ?? []) if (i.icon === "concentration") drop.add(i.text);
  const ci = ins("concentration", tone, `Concentration — ${parts.join("; ")}.`, top1.value);
  ci.priority = 88;
  return { insights: [ci], drop };
}

/* Runway, derived cross-tool (deterministic — never the LLM). Needs cash on
   hand (from the liquidity / cash_position tool) AND net cash flow over a known
   window (from cash_flow). Burn = average monthly NET OUTFLOW over that window;
   runway = cash ÷ monthly burn. Cash-flow-positive ⇒ no burn-down (cash growing),
   stated honestly rather than reporting a misleading "∞ months". */
function deriveLiquidityRunway(okRuns: ToolRun[]): BrainInsight[] {
  const allCanon = okRuns.flatMap((r) => r.canonicals);
  const cashCanon = allCanon.find((c) => /\.cash_bank$|\.total_cash_bank$/.test(c.source));
  const cfRun = okRuns.find((r) => r.canonicals.some((c) => /\.net_cash_flow$/.test(c.source)));
  if (!cashCanon || cashCanon.value <= 0 || !cfRun) return [];
  const net = cfRun.canonicals.find((c) => /\.net_cash_flow$/.test(c.source))?.value ?? 0;
  const periodLabel = cfRun.effPeriod?.label ?? "the period";
  if (net >= 0) {
    const i = ins("check", "good",
      `Cash-flow positive over ${periodLabel}: more came in than went out, so cash is building, not depleting — no runway burn-down.`, net);
    i.priority = 80;
    return [i];
  }
  // months in the cash-flow window (inclusive, min 1) → average monthly burn.
  const from = cfRun.effPeriod?.from;
  const to = cfRun.effPeriod?.to;
  let months = 1;
  if (from && to) {
    const a = new Date(from), b = new Date(to);
    months = Math.max(1, (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()) + 1);
  }
  const monthlyBurn = Math.abs(net) / months;
  if (monthlyBurn <= 0) return [];
  const runway = cashCanon.value / monthlyBurn;
  const i = ins(
    runway < 6 ? "alert" : "clock",
    runway < 3 ? "bad" : runway < 6 ? "warn" : "neutral",
    `Runway ≈ ${runway.toFixed(1)} months — ${fmtAmount(cashCanon.value)} cash at an average burn of ${fmtAmount(monthlyBurn)}/month (net outflow over ${periodLabel}).`,
    runway,
  );
  i.priority = 85;
  return [i];
}

/* ---------- period-over-period delta (Move 1, post-execution) ---------- */

/** The headline ₹ figure of a run for comparison. Prefer an explicit grand total
 *  (sales, receivables…); else the bottom line of a P&L — "profit" comparisons want
 *  NET PROFIT, not the first canonical (revenue); else the first currency figure. */
function headlineCurrency(run: ToolRun): CanonicalValue | undefined {
  const cs = run.canonicals.filter((c) => c.kind === "currency" && !c.hidden);
  return (
    cs.find((c) => c.role === "total") ??
    cs.find((c) => /net[_ ]?(profit|income)/i.test(c.source) || /net (profit|income)/i.test(c.label)) ??
    cs[0]
  );
}

interface CompDelta { dir: "up" | "down" | "flat"; }
/** One line-item change between the two windows (currency). */
interface CompDriver { source: string; label: string; delta: number; current: number; prior: number; baseFmt: string; vsFmt: string; pct?: number; }

const cleanCompLabel = (label: string): string => label.replace(/\s*\([^)]*\)\s*$/, "").trim(); // "Revenue (FY23-24)" → "Revenue"
const compDir = (delta: number, prior: number): CompDelta["dir"] =>
  Math.abs((delta / Math.abs(prior || 1)) * 100) < 0.5 ? "flat" : delta > 0 ? "up" : "down";

/** One comparison insight sentence for a line item — direction + magnitude, with a
 *  % only when BOTH sides are positive (a % off a loss base is the misleading
 *  garbage that retired the yoy tool). */
function compDeltaInsight(m: CompDriver, baseLbl: string, vsLbl: string, isHeadline: boolean): BrainInsight {
  const dir = compDir(m.delta, m.prior);
  const meaningfulPct = m.prior > 0 && m.current > 0;
  const pctChange = (m.delta / Math.abs(m.prior || 1)) * 100;
  const verb = dir === "up" ? "grew" : dir === "down" ? "fell" : "was roughly flat";
  const tail = isHeadline ? "" : " — the biggest driver";
  const vs = `${m.baseFmt} in ${baseLbl} vs ${m.vsFmt} in ${vsLbl}`;
  const text = dir === "flat"
    ? `${m.label} ${verb} — ${vs}.`
    : meaningfulPct
      ? `${m.label} ${verb} ${Math.abs(pctChange).toFixed(1)}%${tail} — ${vs} (${m.delta >= 0 ? "+" : "−"}${fmtAmount(Math.abs(m.delta))}).`
      : `${m.label} ${verb} by ${fmtAmount(Math.abs(m.delta))}${tail} — ${vs}.`;
  return ins(dir === "down" ? "trend-down" : dir === "up" ? "trend-up" : "info",
    dir === "down" ? "warn" : dir === "up" ? "good" : "neutral", text, Math.abs(m.delta));
}

/** Period-over-period in CODE (Pillar A). For each prior-window clone, pair EVERY
 *  currency canonical with its base sibling BY SOURCE (period-independent) and
 *  compute the line-item delta. Returns: the headline + biggest-driver insight
 *  chips; every line-item delta as `drivers` (a block the synthesis cites so it can
 *  DIAGNOSE "what drove it" without recomputing) + `pooled` (their magnitudes, so
 *  the guard accepts them); and the headline direction(s) the guard enforces. The
 *  model does none of the arithmetic — it only interprets which change matters. */
function deriveComparisonInsights(okRuns: ToolRun[]): {
  insights: BrainInsight[]; deltas: CompDelta[]; drivers: CompDriver[];
  pooled: number[]; pooledPct: number[]; labels: { base: string; vs: string } | null;
} {
  // Collect every comparison pair (a clone + its base) and its line-item movers.
  const pairs: { baseRun: ToolRun; baseLbl: string; vsLbl: string; movers: CompDriver[] }[] = [];
  for (const vsRun of okRuns.filter((r) => r.isComparison)) {
    const baseRun = okRuns.find((r) => !r.isComparison && r.tool === vsRun.tool);
    if (!baseRun) continue;
    const baseLbl = baseRun.periodLabel ?? "the later period";
    const vsLbl = vsRun.periodLabel ?? "the earlier period";
    const movers: CompDriver[] = [];
    for (const bc of baseRun.canonicals) {
      if (bc.kind !== "currency") continue;
      const vc = vsRun.canonicals.find((c) => c.source === bc.source && c.kind === "currency");
      if (!vc) continue;
      const delta = bc.value - vc.value;
      const pct = vc.value > 0 && bc.value > 0 ? Math.abs((delta / vc.value) * 100) : undefined; // % only off a positive base
      movers.push({ source: bc.source, label: cleanCompLabel(bc.label), delta, current: bc.value, prior: vc.value, baseFmt: bc.formatted, vsFmt: vc.formatted, pct });
    }
    if (movers.length) pairs.push({ baseRun, baseLbl, vsLbl, movers });
  }

  // Pool EVERY pair's deltas + meaningful %Δ so the synthesis may cite any of them
  // (the 26.2% / 14.1% it stated were unpooled before → flagged → ugly dump).
  const pooled: number[] = [];
  const pooledPct: number[] = [];
  for (const p of pairs) for (const m of p.movers) {
    pooled.push(Math.abs(m.delta));
    if (m.pct !== undefined) pooledPct.push(m.pct);
  }

  // PRIMARY = the richest pair (most line items → the P&L over a 1-line "total"
  // ranking tool). Only it gets chips + the drivers block + the chart, so a generic
  // tool's junk sum never becomes a "Total Total Amount fell 19.5%" comparison chip.
  const primary = pairs.slice().sort((a, b) => b.movers.length - a.movers.length)[0];
  if (!primary) return { insights: [], deltas: [], drivers: [], pooled, pooledPct, labels: null };
  const { baseRun, baseLbl, vsLbl, movers } = primary;

  const insights: BrainInsight[] = [];
  const deltas: CompDelta[] = [];
  const head = headlineCurrency(baseRun);
  const headline = (head && movers.find((m) => m.source === head.source))
    ?? movers.reduce((a, b) => (Math.abs(b.delta) > Math.abs(a.delta) ? b : a));
  if (!(headline.prior === 0 && headline.current === 0)) {
    const hi = compDeltaInsight(headline, baseLbl, vsLbl, true);
    hi.priority = 100; // the answer to "did/why X change" — leads
    insights.push(hi);
    deltas.push({ dir: compDir(headline.delta, headline.prior) });
    // Biggest OTHER mover = the driver that explains the headline (net fell because
    // gross profit collapsed). Only for a multi-line metric (P&L).
    const others = movers.filter((m) => m.source !== headline.source && Math.abs(m.delta) >= 1);
    if (others.length) {
      const driver = others.reduce((a, b) => (Math.abs(b.delta) > Math.abs(a.delta) ? b : a));
      const di = compDeltaInsight(driver, baseLbl, vsLbl, false);
      di.priority = 92;
      insights.push(di);
    }
  }
  return { insights, deltas, drivers: movers, pooled, pooledPct, labels: { base: baseLbl, vs: vsLbl } };
}

/** Build the ONE chart a comparison should show (Pillar C, "auto" by intent):
 *  a VARIANCE WATERFALL (prior net → ±drivers → current net) for a "why/what drove"
 *  P&L question, else GROUPED BARS (each line: prior vs current). Reuses existing
 *  renderers — only grouped-bars is a new component. */
function buildComparisonVisual(
  comp: ReturnType<typeof deriveComparisonInsights>, question: string,
): BrainVisual | null {
  if (!comp.drivers.length || !comp.labels) return null;
  const { base, vs } = comp.labels;
  const bySrc = (re: RegExp) => comp.drivers.find((d) => re.test(d.source));
  const net = bySrc(/net_profit|net_income/i);
  const gross = bySrc(/gross_profit/i);
  const indirect = bySrc(/indirect_expense/i);
  const why = /\b(why|drove|driver|reason|caused|because|change)\b/i.test(question);
  // Variance bridge: Net was X → gross profit moved → expenses moved → Net is now Y.
  // (Net = Gross − Indirect, so ΔNet = ΔGross − ΔIndirect — a clean, correct bridge.)
  // Only when BOTH nets are positive — an all-negative (loss) waterfall reads as a
  // confusing pile of red bars, so a loss-making P&L falls through to grouped bars.
  if (why && net && gross && indirect && net.prior > 0 && net.current > 0) {
    return {
      kind: "waterfall",
      title: `What changed — net profit ${vs} → ${base}`,
      stages: [
        { label: `Net ${vs}`, value: net.prior, bold: true },
        { label: "Δ Gross profit", value: gross.delta },
        { label: "Δ Indirect exp", value: -indirect.delta },
        { label: `Net ${base}`, value: net.current, bold: true, color: net.current >= 0 ? "var(--green)" : "var(--red)" },
      ],
    };
  }
  // Else show the levels side by side (one row per line item).
  return {
    kind: "grouped-bars",
    title: `${vs} vs ${base}`,
    currency: true,
    seriesLabels: [vs, base],
    groups: comp.drivers.map((d) => ({ label: d.label, a: d.prior, b: d.current })),
  };
}

/** Pick the FEW charts worth showing (Pillar C): lead with the comparison chart;
 *  drop period-mismatched (all-time) charts when the question scoped a period;
 *  dedup by kind+title; cap. Generic — keyed off shape, not the specific question. */
function selectVisuals(
  visuals: BrainVisual[], opts: { comparison: BrainVisual | null; periodScoped: boolean },
): BrainVisual[] {
  const out: BrainVisual[] = [];
  if (opts.comparison) out.push(opts.comparison);
  const seen = new Set(out.map((v) => `${v.kind}|${v.title}`));
  for (const v of visuals) {
    if (opts.periodScoped && /all-time/i.test(v.title)) continue; // scope mismatch
    const key = `${v.kind}|${v.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(v);
    if (out.length >= 3) break;
  }
  return out;
}

/** Drop a comparison clone that returned the SAME headline as its base run: the
 *  tool ignored the period (an all-time tool like an expense-by-ledger breakdown),
 *  so the "comparison" is meaningless and its table + insights would just duplicate
 *  the base. Detected post-hoc (the only reliable signal) so it's tool-agnostic. */
function dropInertComparisons(okRuns: ToolRun[]): ToolRun[] {
  return okRuns.filter((r) => {
    if (!r.isComparison) return true;
    const baseRun = okRuns.find((b) => !b.isComparison && b.tool === r.tool);
    const a = headlineCurrency(r);
    const b = baseRun && headlineCurrency(baseRun);
    return !(a && b && Math.abs(a.value - b.value) < 1); // identical ⇒ inert ⇒ drop
  });
}

/** Guard backstop: the figure guard proves a number EXISTS but not that the
 *  sentence's DIRECTION is right (Q1 said "grew" off a real-but-junk number). When
 *  code computed a single clear direction, reject an answer whose OPENING asserts
 *  the opposite. Bounded to the headline so a later hedge can't false-fire. */
function contradictsComparison(answer: string, deltas: CompDelta[]): boolean {
  const dirs = new Set(deltas.map((d) => d.dir).filter((d) => d !== "flat"));
  if (dirs.size !== 1) return false; // mixed / flat → no single truth to enforce
  const truth = [...dirs][0];
  const head = answer.slice(0, 260).toLowerCase();
  const saysUp = /\b(grew|grow|grown|growing|rose|rising|increased?|increasing|higher|improved?|up|gained?)\b/.test(head);
  const saysDown = /\b(fell|fall|fallen|falling|dropped?|declin\w*|lower|down|shrank|shrunk|contract\w*)\b/.test(head);
  return (truth === "down" && saysUp && !saysDown) || (truth === "up" && saysDown && !saysUp);
}

/* ---------- insight ranking + anomaly detection (Pillar B) ---------- */

const MAX_CHIPS = 6;
const TONE_RANK: Record<BrainInsight["tone"], number> = { bad: 70, warn: 60, good: 40, neutral: 30 };
/** Importance for chip ordering: explicit priority (set by the derive passes for
 *  comparison deltas / anomalies / concentration / runway) else a tone default. */
const insightRank = (i: BrainInsight): number => i.priority ?? TONE_RANK[i.tone];

/** Code anomaly detection: in a time series, flag a point that towers over the
 *  typical (median) level — a likely one-off (year-end booking, bulk order). Returns
 *  a high-priority insight the synthesis WARNS about (never celebrates). Generic over
 *  any line-series visual. */
function deriveAnomalies(okRuns: ToolRun[]): BrainInsight[] {
  const out: BrainInsight[] = [];
  for (const r of okRuns) {
    if (r.isComparison) continue; // a comparison answers its own "what changed"
    for (const v of r.visuals ?? []) {
      if (v.kind !== "line" || !v.series || v.series.length < 5) continue;
      const vals = v.series.map((s) => s.value).filter((n) => Number.isFinite(n));
      if (vals.length < 5) continue;
      const sorted = [...vals].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)] || 0;
      if (median <= 0) continue;
      const peak = v.series.reduce((a, b) => (b.value > a.value ? b : a));
      const mult = peak.value / median;
      if (mult < 2.5) continue;
      const i = ins("alert", "warn",
        `${peak.label} (${fmtAmount(peak.value)}) is ${mult.toFixed(1)}× the typical month (${fmtAmount(median)}) — likely a one-off (year-end booking / bulk order); verify before treating it as run-rate.`,
        peak.value);
      i.priority = 96;
      out.push(i);
    }
  }
  return out;
}

/* ---------- conversation memory (multi-turn) ----------
   A small per-conversation buffer so follow-ups resolve ("and last
   month?", "tell me more about that customer"). It carries prior
   QUESTIONS and the prior turns' PROVEN canonical facts — never free
   prose — so the synthesis model can refer back, and any figure it
   restates from an earlier turn is still in the provenance pool. Keyed
   by the chat's conversation id; reset on a new thread / "Reset demo". */

/** The time window an answer covered — so a follow-up "what dates is
 *  this?" can be answered deterministically from the buffer. */
interface TurnPeriod {
  label: string;       // "all-time" | "May 2025" | "recent months" | "last 30 days"
  from?: string;       // ISO, when it's a bounded range
  to?: string;         // ISO
  allTime?: boolean;   // true → every voucher through `to`
}

interface BrainTurn {
  question: string;
  canonicals: CanonicalValue[];
  headline: string;
  period?: TurnPeriod;
  /** C1.5 — the chart SPECS shown this turn (value-free names only). Fed to the
   *  next turn's chart engine so a follow-up's chart stays consistent with the thread. */
  charts?: ChartSpec[];
}

const CONVOS = new Map<string, BrainTurn[]>();
const MAX_TURNS = 6;

/** A clarify the brain is waiting on (A4): the original ask, the finalized plan to
 *  resume, and which entity slot is missing. In-memory and never serialized — the
 *  plan holds ToolDef function refs — keyed by conversation. One-shot: consumed on
 *  the next turn whether or not that turn answers the question. */
interface PendingClarify {
  originalQuestion: string;
  plan: Plan;
  slot: EntitySlot;
}
const PENDING_CLARIFY = new Map<string, PendingClarify>();

export function resetBrainConversation(conversationId?: string): void {
  if (conversationId) {
    CONVOS.delete(conversationId);
    PENDING_CLARIFY.delete(conversationId);
  } else {
    CONVOS.clear();
    PENDING_CLARIFY.clear();
  }
}

function getRecentTurns(id: string): BrainTurn[] {
  return CONVOS.get(id) ?? [];
}

function recordTurn(id: string, turn: BrainTurn): void {
  const list = CONVOS.get(id) ?? [];
  // a re-mounted card re-running the same question replaces its record
  const i = list.findIndex((t) => t.question === turn.question);
  if (i >= 0) list.splice(i, 1);
  list.push(turn);
  while (list.length > MAX_TURNS) list.shift();
  CONVOS.set(id, list);
}

/** Recent turns rendered for the planner + synthesis prompt: the prior
 *  question plus the proven facts it surfaced. */
function convoContext(turns: BrainTurn[]): string {
  const recent = turns.slice(-4);
  // Only the prior QUESTIONS — for resolving elliptical follow-ups ("now by month").
  // We deliberately do NOT echo prior result figures/labels here: the planner was
  // grabbing a label like "Top customer sales: ₹2.26Cr" and using it as a literal
  // party_name. Derived references ("#1 customer") must resolve via a ranking step.
  return recent.map((t) => `Q: ${t.question}`).join("\n");
}

/* ─────────────────────── P0 eval seam (additive, behaviour-neutral) ───────────────────────
   The golden harness (`src/lib/brain-eval`) is the regression net the §5 tranche
   gates on. It scores the planner's decisions, so it needs the *finalized plan* —
   but a Plan holds live ToolDef function refs, so we never hand it out directly.
   `planQuestion` re-runs ONLY runBrain's PLAN stage (no compute/retrieve/synthesize)
   and returns a serializable `PlanView`. runBrain is untouched — this is a parallel
   read-only entry. It still hits the same network seams the brain uses (model +
   RPC), so run it where `/api/*` resolves (the browser / dev server) — see
   `src/lib/brain-eval/run.ts`. */
export interface PlanView {
  /** Tool names in plan order (primary first; companions/comparison clones included). */
  tools: string[];
  /** Resolved args of the primary (non-companion) tool, JSON-safe: input params +
   *  party + the window when the user named one (explicit periods only). */
  args: Record<string, unknown>;
  /** The question also needs rules/process/compliance knowledge (KB). */
  conceptual: boolean;
  /** Which planner produced this plan. */
  planner: Plan["planner"];
  /** The plan was served from PLAN_CACHE (no router call this turn). */
  planCacheHit: boolean;
  /** Procedure slug when the router chose an ACTION instead of data tools. */
  actionSlug: string | null;
  /** Period-over-period comparison requested. */
  compare: boolean;
  /** Any tool fans out per-entity (nested / forEach plan). */
  forEach: boolean;
  /** Deterministic repairs repairPlan applied (churn→ltv, tds, party-scoped, …). */
  repairs: string[];
  /* ── §5 P1 decompositional fields (so the harness scores them) ── */
  /** The conversation rewritten as a self-contained question. */
  standaloneQuestion: string;
  /** Aspect labels the planner decomposed the question into. */
  aspects: string[];
  /** Aspect labels no tool covers (the honest gap list). */
  uncovered: string[];
  /** Planned retrieval query, or null for a pure-data question. */
  kbQuery: string | null;
  /** The planner reply was unparseable after a retry → explicit decline. */
  parseError: boolean;
}

/** Serializable projection of a finalized Plan — drops live ToolDef refs. */
function planView(plan: Plan): PlanView {
  const primary = plan.tools.find((t) => !t.args.isCompanion) ?? plan.tools[0];
  const a = primary?.args;
  const args: Record<string, unknown> = { ...(a?.input ?? {}) };
  if (a?.party) args.party_name = a.party;
  if (a?.period?.explicit) {
    args.start_date = a.period.from;
    args.end_date = a.period.to;
  }
  return {
    tools: plan.tools.map((t) => t.def.tool),
    args,
    conceptual: plan.conceptual,
    planner: plan.planner,
    planCacheHit: Boolean(plan.planCacheHit),
    actionSlug: plan.action?.slug ?? null,
    compare: Boolean(plan.compare),
    forEach: plan.tools.some((t) => Boolean(t.args.forEach) || Boolean(t.args.forEntity)),
    repairs: plan.repairs ?? [],
    standaloneQuestion: plan.standaloneQuestion ?? "",
    aspects: (plan.aspects ?? []).map((x) => x.aspect),
    uncovered: plan.uncovered ?? [],
    kbQuery: plan.kbQuery ?? null,
    parseError: Boolean(plan.parseError),
  };
}

/** Run ONLY the brain's PLAN stage for a question (eval / regression use). Mirrors
 *  runBrain's planning sequence exactly — `patternPlan ?? llmPlan` → `repairPlan`
 *  → `expandForComparison` → `enrichPlan` — then returns a serializable `PlanView`.
 *  Does not execute tools, retrieve, or synthesize. `priorQuestions` supplies the
 *  multi-turn context (oldest → newest), same as a live conversation. */
export async function planQuestion(
  question: string,
  priorQuestions: string[] = [],
  dataOnly = false,
): Promise<PlanView> {
  const turns: BrainTurn[] = priorQuestions.map((q) => ({ question: q, canonicals: [], headline: "" }));
  const convo = convoContext(turns);
  let plan = await llmPlan(question, convo, dataOnly);
  if (!plan.action) {
    plan = expandForComparison(plan);
    plan = await enrichPlan(plan, question, convo);
  }
  return planView(plan);
}

/** First plain sentence of an answer, for the turn headline. */
function firstSentence(s: string): string {
  const clean = s.replace(/\*\*/g, "").replace(/^#+\s*/gm, "").replace(/^[-•]\s*/gm, "").trim();
  const m = clean.match(/^[^.\n]{0,160}/);
  return (m?.[0] ?? clean.slice(0, 160)).trim();
}

/* ---------- period follow-ups ("what dates is this?") ----------
   Some tools deliberately use an all-time window (every voucher on the
   books); others use the period the user named. The buffer records what
   each answer covered so a meta-follow-up is answered from code, never
   guessed. */

// Tools that always scan the full book history regardless of the asked period.
function fmtNiceDate(isoStr?: string): string {
  const m = isoStr?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoStr ?? "";
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1];
  return `${Number(m[3])} ${mon} ${m[1]}`;
}

/** What window did this plan actually cover? All-time tools win; else the
 *  first dated tool's resolved period. */
function derivePeriod(plan: Plan): TurnPeriod | undefined {
  // Companions (a helper may use a wide/all-time window) must not define the
  // answer's period — only the MAIN tools do. So "sales in April 2024" stays
  // "Apr 2024" even when a top-customers helper ran all-time.
  const mains = plan.tools.filter((t) => !t.args.isCompanion && !t.args.isComparison);
  if (mains.some((t) => isAllTimeTool(t.def.tool))) {
    return { label: "all-time", allTime: true };
  }
  const p = mains.map((t) => t.args.period).find(Boolean);
  if (!p) return undefined;
  // The wide no-period default spans all history — mark it all-time so the answer
  // (and periodScoped) treat it as such, never as a narrow window.
  const allTime = p.from === "2000-01-01" || p.label === "all-time";
  return { label: p.label, from: p.from, to: p.to, allTime };
}

/** Is the user asking what timeframe the PREVIOUS answer covered? Kept
 *  narrow: needs a date/period word + a back-reference, and must NOT be a
 *  fresh data ask (no business noun), so "sales in May?" still routes to a
 *  tool. */
const PERIOD_WORD_RE = /\b(date|dates|date range|time ?frame|time period|period|duration|window|range|how far back|since when|what month|which month|what year)\b/i;
const BACKREF_RE = /\b(this|that|it|above|those|these|the (data|numbers|number|report|answer|chart|breakdown|figures?|total|view|expenses?|spend))\b/i;
const DATA_NOUN_RE = /\b(sales|revenue|profit|loss|margin|expenses?|cash|bank|receivab|payab|outstanding|overdue|invoice|bill|voucher|stock|inventory|customer|party|vendor|ledger|gst|tds)\b/i;

function isPeriodMetaQuestion(q: string): boolean {
  return PERIOD_WORD_RE.test(q) && BACKREF_RE.test(q) && !DATA_NOUN_RE.test(q);
}

function periodMetaAnswer(period: TurnPeriod, prevHeadline: string): string {
  const ref = prevHeadline ? `"${prevHeadline}"` : "that view";
  if (period.allTime) {
    return `That's an **all-time** view — it covers every voucher on the books, right through today (${fmtNiceDate(iso(new Date()))}). It isn't limited to a single month or financial year.`;
  }
  if (period.from && period.to) {
    return `That covers **${period.label}** — ${fmtNiceDate(period.from)} to ${fmtNiceDate(period.to)}.`;
  }
  return `That covers **${period.label}**.`;
}

/** Execute ONE tool: build args, call the RPC (with the overloaded-fn retry and the
 *  empty-window re-anchor), digest, and return the run. Extracted so both the main
 *  parallel batch AND multi-hop fan-out reuse the exact same execution path. */
async function runTool(def: ToolDef, args: PlanArgs, company: { id: number; name: string }): Promise<ToolRun> {
  let fnArgs = def.args(company.id, args);
  // Unstated period on a tool that takes a date range → default to the tenant's
  // latest FY WITH data, not the whole book (locked 2026-07-16). Structural, not
  // lexical: gated on the tool actually declaring a start+end arg, so as-of tools
  // (receivables, overdue_bills) — which take no range — are never touched, and
  // the FY is the CURRENT FY on fresh books.
  const takesRange = START_ARGS.some((k) => k in fnArgs) && END_ARGS.some((k) => k in fnArgs);
  // BUT a polymorphic tool (get_ledger, get_voucher) declares a range even when
  // the call is an identity/record LOOKUP — imposing a window there can filter the
  // very record out (an invoice-ref search bounded to one FY). See isRecordLookup.
  let defaultNote: string | null = null;
  if (args.period?.deferLatestFy && takesRange && !isRecordLookup(args.input)) {
    const dw = await latestDataWindows(company.id);
    if (dw) {
      args = { ...args, period: dw.fy, input: { ...(args.input ?? {}), start_date: dw.fy.from, end_date: dw.fy.to } };
      fnArgs = def.args(company.id, args);
      defaultNote = `No period specified — showing ${dw.fy.label}, your latest year with data.`;
    }
  }
  const started = Date.now();
  const base: Omit<ToolRun, "ok" | "rowCount"> = {
    tool: def.tool, fn: def.fn, args: fnArgs, ms: 0,
    title: def.title(args), canonicals: [], isCompanion: args.isCompanion,
    isComparison: args.isComparison, periodLabel: args.period?.label, forEntity: args.forEntity,
  };
  try {
    let rows: Record<string, unknown>[];
    try {
      rows = await rpc<Record<string, unknown>>(def.fn, fnArgs, 20000);
    } catch (err) {
      // Overloaded Postgres function: a partial arg set matches >1 overload
      // ("function … is not unique"). Re-issue naming the FULL richest-overload
      // signature — the gateway forwards null args, so naming every param
      // resolves to exactly one overload. Fires ONLY on that error.
      const manual = MANUAL_BY_FN.get(def.fn);
      if (manual && /is not unique/i.test(err instanceof Error ? err.message : String(err))) {
        const props = manual.inputSchema?.properties;
        const full: Record<string, unknown> = { ...fnArgs };
        for (const p of manual.inArgs) {
          if (p in full) continue;
          const dflt = props?.[p.replace(/^p_/, "")]?.default;
          full[p] = dflt !== undefined ? dflt : null;
        }
        rows = await rpc<Record<string, unknown>>(def.fn, full, 20000);
      } else {
        throw err;
      }
    }
    let effArgs = args;
    let widenedNote: string | null = null;
    let coverageShift: { asked: string; shown: string; grain: string } | null = null;
    // Set ONLY when an empty window was re-anchored/widened.
    let effPeriod: { label?: string; from?: string; to?: string; allTime?: boolean } | undefined;
    // Digest the asked window FIRST so emptiness is judged from the DIGEST — each
    // tool's own authoritative "no data this window" signal (a zero total / no rows),
    // NOT "are all raw cells zero". A ranking tool that returns "the catalog at zero"
    // with an incidental non-zero column (stock-on-hand / rank) is then correctly seen
    // as empty and re-anchors like the scalar tools, instead of showing a bare ₹0.
    let digested = def.digest(rows, effArgs);
    const isDated = START_ARGS.some((k) => k in fnArgs);
    if (digestIsEmpty(digested) && isDated && endsNearToday(args.period) && args.period?.from !== "2000-01-01") {
      let target: Period | null = null;
      let grain = "";
      if (args.period?.relativeToNow) {
        const dw = await latestDataWindows(company.id);
        if (dw) {
          const yearGrain = /\bfy\b|year/i.test(args.period.label);
          target = yearGrain ? dw.fy : dw.month;
          grain = yearGrain ? "year" : "month";
        }
      }
      if (!target) target = wideWindow();
      const isWide = target.from === "2000-01-01";
      const shown = isWide ? "all-time" : target.label;
      const tgtEffArgs: PlanArgs = {
        ...args,
        period: { ...target, label: shown },
        input: { ...(args.input ?? {}), start_date: target.from, end_date: target.to },
      };
      const tgtRows = await rpc<Record<string, unknown>>(def.fn, def.args(company.id, tgtEffArgs), 20000);
      const tgtDigested = def.digest(tgtRows, tgtEffArgs);
      if (!digestIsEmpty(tgtDigested)) {
        rows = tgtRows;
        digested = tgtDigested;
        effArgs = tgtEffArgs;
        effPeriod = { label: shown, from: target.from, to: target.to, allTime: isWide };
        const asked = args.period?.label ?? "the current period";
        if (!isWide && args.period?.relativeToNow) {
          widenedNote = `No data yet for ${asked} — showing your most recent ${grain} (${shown}) instead.`;
          coverageShift = { asked, shown, grain };
        } else {
          widenedNote = `No records for ${asked} — showing all-time results instead.`;
        }
      }
    }
    if (widenedNote)
      (digested.insights ??= []).unshift(
        args.period?.explicit
          ? { ...ins("clock", "neutral", widenedNote), priority: 95 }
          : ins("clock", "neutral", widenedNote),
      );
    // Disclose the defaulted window so a scoped answer never reads as whole-book.
    if (defaultNote && !widenedNote)
      (digested.insights ??= []).unshift(ins("clock", "neutral", defaultNote));
    const rendered = digested.rows ? renderRows(digested.rows) : null;
    return {
      ...base,
      title: def.title(effArgs),
      periodLabel: effArgs.period?.label,
      effPeriod,
      coverageShift: coverageShift ?? undefined,
      rows: digested.rows,
      ms: Date.now() - started,
      ok: true,
      rowCount: digested.rows?.length ?? rows.length,
      renderedTable: rendered?.table,
      fullTable: rendered
        ? { title: def.title(effArgs), columns: rendered.columns, rows: rendered.allRows }
        : undefined,
      summary: rendered?.summary,
      canonicals: digested.canonicals,
      insights: digested.insights,
      visuals: digested.visuals,
    };
  } catch (e) {
    return {
      ...base, ms: Date.now() - started, ok: false, rowCount: 0,
      error: e instanceof Error ? e.message : "tool failed",
    };
  }
}

/** Top-N distinct entity names from a source run's rows (already rank-ordered by
 *  the tool), for multi-hop fan-out. Detects the name column generically. */
function topEntityNames(rows: Record<string, unknown>[], take: number): string[] {
  if (!rows.length) return [];
  const key = Object.keys(rows[0]).find((k) => GENERIC_NAME_COL.test(k) && typeof rows[0][k] === "string");
  if (!key) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const v = String(r[key] ?? "").trim();
    if (v && !seen.has(v)) { seen.add(v); out.push(v); }
    if (out.length >= take) break;
  }
  return out;
}

const cmpOp = (a: number, op: string, b: number): boolean =>
  op === ">" ? a > b : op === ">=" ? a >= b : op === "<" ? a < b : op === "<=" ? a <= b : a === b;

/** Execute a plan's tool entries as a dependency GRAPH: tools with no dependency run
 *  in parallel (wave 0 — flat/broad/comparison plans behave exactly as before), then
 *  any `forEach` tool fans out once per top-`take` entity of its source (matched by
 *  TOOL NAME), binding the entity to `bind` (party_name | item_name) and optionally
 *  filtering the source rows by `where` (thresholds). Chains of DISTINCT tools resolve
 *  across waves. Bounded: ≤5 per fan-out, ≤12 calls, ≤4 waves. Reuses runTool; carries
 *  the reconciliation note when binding a party. The dependency is resolved in CODE —
 *  no extra LLM round-trip. */
async function executeSteps(
  entries: { def: ToolDef; args: PlanArgs }[],
  company: { id: number; name: string },
  question: string,
): Promise<ToolRun[]> {
  // Source-injection: a forEach whose source tool isn't present gets it added.
  const all = [...entries];
  for (const e of entries) {
    const from = e.args.forEach?.from;
    if (from && !all.some((t) => t.def.tool === from)) {
      const inj = makeEntry(from, question);
      if (inj) all.push(inj);
    }
  }
  const done = new Map<string, ToolRun[]>(); // tool name → its runs (source for forEach)
  const out: ToolRun[] = [];
  let calls = 0;
  const MAX_CALLS = 12;
  let pending = all;
  for (let wave = 0; wave < 4 && pending.length; wave++) {
    const ready = pending.filter((e) => !e.args.forEach || done.has(e.args.forEach.from));
    if (!ready.length) break; // unresolved deps → the rest simply don't run (honest)
    pending = pending.filter((e) => !ready.includes(e));
    const waveRuns = await Promise.all(ready.map(async (e): Promise<ToolRun[]> => {
      if (!e.args.forEach) {
        if (calls >= MAX_CALLS) return [];
        calls++;
        return [await runTool(e.def, e.args, company)];
      }
      const dep = e.args.forEach;
      // Only fan out a tool that can actually be SCOPED to an entity — else every
      // instance returns identical company-wide data (silently wrong).
      const partyCapable = e.def.needsParty
        || (MANUAL_BY_FN.get(e.def.fn)?.inArgs ?? []).some((p) => /party|customer|client|search|item/i.test(p));
      if (!partyCapable) return [];
      const srcRows = (done.get(dep.from) ?? []).flatMap((r) => r.rows ?? []);
      if (!srcRows.length) return [];
      const nameKey = Object.keys(srcRows[0]).find((k) => GENERIC_NAME_COL.test(k) && typeof srcRows[0][k] === "string");
      const valKey = Object.keys(srcRows[0]).find((k) => GENERIC_CURRENCY_COL.test(k));
      let rows = srcRows;
      if (dep.where) {
        const wantQty = /qty|unit|count|quantity/i.test(String(dep.where.field ?? ""));
        const fld = dep.where.field && srcRows[0][dep.where.field] != null
          ? dep.where.field
          : (wantQty ? Object.keys(srcRows[0]).find((k) => GENERIC_COUNT_COL.test(k)) : valKey);
        if (fld) rows = srcRows.filter((r) => cmpOp(num(r[fld]), dep.where!.op, dep.where!.value));
      }
      const take = Math.max(1, Math.min(5, dep.take ?? 3));
      const names = topEntityNames(rows, take);
      const bind = dep.bind ?? "party_name";
      const isParty = /party|customer|client/i.test(bind);
      const knownTotal = new Map<string, number>();
      if (isParty && nameKey && valKey) for (const r of srcRows) knownTotal.set(String(r[nameKey]).trim(), num(r[valKey]));
      const fanned = await Promise.all(names.map(async (name) => {
        if (calls >= MAX_CALLS) return null;
        calls++;
        const run = await runTool(e.def, {
          ...e.args, party: isParty ? name : e.args.party, forEntity: name, forEach: undefined,
          input: { ...(e.args.input ?? {}), [bind]: name },
        }, company);
        if (isParty) {
          const known = knownTotal.get(name) ?? 0;
          const itemised = run.canonicals.find((c) => c.source === "get_stock_item_ranking.itemised_total")?.value
            ?? (run.rows ?? []).reduce((s, r) => s + num(r.sales_value ?? r.value ?? r.total_sales ?? 0), 0);
          if (known > 0 && itemised > 0 && itemised < 0.6 * known) {
            (run.insights ??= []).unshift({
              ...ins("info", "warn", `Only ${fmtAmount(itemised)} of ${name}'s ${fmtAmount(known)} total is itemised to stock products — the rest isn't mapped to items in Tally.`),
              priority: 80,
            });
          }
        }
        return run;
      }));
      return fanned.filter((r): r is ToolRun => r !== null);
    }));
    ready.forEach((e, i) => {
      done.set(e.def.tool, [...(done.get(e.def.tool) ?? []), ...waveRuns[i]]);
      out.push(...waveRuns[i]);
    });
  }
  return out;
}

/** Public entry: resolves recent conversation context, runs the brain,
 *  then records this turn so the NEXT question can refer back. */
/** Compact snapshot of an OCR-extracted attachment persisted on a chat message.
 *  Passed into askRikoBrain by the chat page so THIS session's uploads reach the
 *  synthesis prompt without leaking cross-session (see plan §MVP-1). Shape matches
 *  `SessionAttachmentSummary` from use-chat-history.ts; kept local to avoid a
 *  runtime dependency from riko-brain into the chat store. */
export interface BrainSessionAttachment {
  documentId?: string;
  fileName: string;
  /** The document's OWN type, read free-form by the extractor from its printed
   *  title (e.g. "Receipt Voucher", "Debit Note", "Tax Invoice") — no longer a
   *  fixed invoice/receipt/bill enum. */
  documentType?: string | null;
  /** OCR pipeline confidence 0..1. */
  confidence?: number | null;
  /** Read-anything rebuild: a bounded slice of the document's full OCR text (lets
   *  the AI answer arbitrary questions — IFSC, signatory, place of supply — beyond
   *  the structured finance fields), the LLM's one-line purpose, and money
   *  direction (in/out). Absent on pre-rebuild attachments. */
  rawText?: string | null;
  purpose?: string | null;
  direction?: string | null;
  finance: {
    counterpartyName: string | null;
    documentNumber: string | null;
    documentDate: string | null;
    dueDate: string | null;
    currency: string | null;
    subtotal: string | null;
    taxAmount: string | null;
    totalAmount: string | null;
  };
  lineItems: Array<{
    description: string | null;
    quantity: string | null;
    unitPrice: string | null;
    totalAmount: string | null;
  }>;
  extractedAt: number;
}

export async function askRikoBrain(
  question: string,
  opts?: {
    conversationId?: string;
    onStep?: BrainStepHandler;
    dataOnly?: boolean;
    /** Attachments extracted in THIS chat session (see plan §MVP-1). */
    sessionAttachments?: BrainSessionAttachment[];
  },
): Promise<BrainAnswer> {
  const convoId = opts?.conversationId ?? "_default";
  const recentTurns = getRecentTurns(convoId);
  const result = await runBrain(
    question,
    recentTurns,
    opts?.onStep ?? (() => {}),
    convoId,
    opts?.dataOnly ?? false,
    opts?.sessionAttachments ?? [],
  );
  // A clarify turn is a QUESTION, not a fact — don't record it (the resume turn
  // records the real answer). Everything else records its proven canonicals + the
  // window it covered, so the next question can refer back.
  if (!result.clarify) {
    const canonicals = result.trace.toolRuns.flatMap((r) => r.canonicals);
    recordTurn(convoId, {
      question,
      canonicals,
      headline: firstSentence(result.answer),
      period: result.trace.answerPeriod,
      charts: result.trace.chartSpecs, // C1.5 — value-free specs for next-turn coherence
    });
  }
  return result;
}

/* ═══ E2 — bounded re-plan on miss (one hop, OBSERVABLE triggers only) ═══
   Two triggers, both keyed on what actually happened — NEVER on classifying the
   question text (that would be the banned regex intent-classification):
     • PUNT   → the planner returned an empty plan on a genuine business-data ask
                (not conceptual / action / known-gap). One re-plan, escalated to
                nova-pro (the selective valve; never for follow-ups per the memory
                note — a follow-up carries a prior tool, so it's never an empty plan).
     • MISS   → a PRIMARY tool errored, or came back empty on a window that OTHER
                tools show HAS data. One re-plan told what failed, to try an
                alternate tool. A whole-plan-empty result is genuine no-data →
                decline fast, NO re-plan (and no second router call).
   Both are gated to a SINGLE hop and adopted only if they actually recover. */
function runHasData(r: ToolRun): boolean {
  return (r.rows?.length ?? 0) > 0 || r.canonicals.some((c) => c.value !== 0);
}

/** Pure MISS decision from the executed runs (unit-tested). */
export function decideMissReplan(runs: ToolRun[]): {
  replan: boolean;
  reason?: "error" | "empty";
  failedTools?: string[];
} {
  const primaries = runs.filter((r) => !r.isCompanion && !r.isComparison);
  if (primaries.length === 0) return { replan: false };
  const uniqTools = (rs: ToolRun[]) => Array.from(new Set(rs.map((r) => r.tool)));
  const errored = primaries.filter((r) => !r.ok);
  if (errored.length) return { replan: true, reason: "error", failedTools: uniqTools(errored) };
  const empties = primaries.filter((r) => r.ok && !runHasData(r));
  // "window that should hold data" ⇒ SOME other run returned real data for it. No
  // other data anywhere ⇒ genuine no-data ⇒ don't re-plan (decline honestly).
  const anyData = runs.some((r) => r.ok && runHasData(r));
  if (empties.length && anyData) return { replan: true, reason: "empty", failedTools: uniqTools(empties) };
  return { replan: false };
}

/** Pure PUNT decision from the (enriched) plan + question (unit-tested). An empty
 *  plan on a real business-data ask that isn't conceptual, an action, or a matched
 *  known-gap — a decomposition punt worth ONE nova-pro escalation. */
export function isPlannerPunt(
  plan: { tools: { def: ToolDef }[]; conceptual: boolean; action?: BrainAction },
  question: string,
): boolean {
  if (plan.tools.length > 0) return false;
  if (plan.conceptual || plan.action) return false;
  if (matchKnownGap(question)) return false;
  return BUSINESS_DATA_RE.test(question);
}

/** Render the current session's uploaded-file extracts as a compact block that
 *  slots into the synthesis prompt. Kept small — one heading + one line per doc
 *  + up to 5 line items — so the token cost is bounded regardless of how much
 *  the user uploads. Returns "" when there are no attachments.
 *
 *  Every figure here is treated as CANONICAL for questions ABOUT THAT DOCUMENT
 *  (vendor / total / tax / line items). The model may quote it directly. The
 *  no-fabrication guard in the synthesis prompt still covers company-wide
 *  figures — those must still come from tools' CANONICAL VALUES. */
function renderSessionAttachments(attachments: BrainSessionAttachment[]): string {
  if (attachments.length === 0) return "";
  // Sort chronologically (oldest → newest) so the LAST entry the model sees is
  // the most recent attachment — the disambiguation target for bare references
  // like "the attached file", "the uploaded receipt", "the PDF".
  const sorted = [...attachments].sort((a, b) => a.extractedAt - b.extractedAt);
  const mostRecentIndex = sorted.length - 1;
  const lines: string[] = ["", "UPLOADED FILES IN THIS SESSION (authoritative for questions about the document itself — you MAY quote these figures directly when the user asks about the uploaded bill/invoice/PDF; company-wide figures still need a tool result). Listed OLDEST → NEWEST:"];
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    const f = a.finance;
    const recencyMarker = i === mostRecentIndex && sorted.length > 1 ? " [MOST RECENT ATTACHMENT]" : "";
    const parts: string[] = [`- ${a.fileName}${recencyMarker}`];
    // The extractor reads the document's OWN type free-form — quote it verbatim.
    if (a.documentType) parts.push(`document type: ${a.documentType}`);
    if (a.direction) parts.push(`money ${a.direction}`);
    if (a.confidence != null) parts.push(`confidence: ${(a.confidence * 100).toFixed(0)}%`);
    lines.push(parts.join(" · "));
    if (a.purpose) lines.push(`    purpose: ${a.purpose}`);
    // Fields now come from an accounting-aware LLM read behind a verbatim-substring
    // guard, so they're trustworthy — the old "invoice-template fit" caveat is gone.
    // Only warn when the extractor itself was UNSURE (low confidence).
    if (a.confidence != null && a.confidence < 0.6) {
      lines.push("    ⚠ CAUTION — the extractor's confidence on this document is low. Treat the structured fields below as tentative; prefer the raw document text, and note the uncertainty if you rely on a figure.");
    }
    const fields: string[] = [];
    if (f.counterpartyName) fields.push(`counterparty: ${f.counterpartyName}`);
    if (f.documentNumber) fields.push(`ref/no: ${f.documentNumber}`);
    if (f.documentDate) fields.push(`date: ${f.documentDate}`);
    if (f.totalAmount) fields.push(`total: ${f.currency ?? "INR"} ${f.totalAmount}`);
    if (f.taxAmount) fields.push(`tax: ${f.taxAmount}`);
    if (f.subtotal) fields.push(`subtotal: ${f.subtotal}`);
    if (fields.length) lines.push(`    fields: ${fields.join(" · ")}`);
    for (const li of a.lineItems.slice(0, 5)) {
      const bits: string[] = [];
      if (li.description) bits.push(li.description);
      if (li.quantity) bits.push(`x${li.quantity}`);
      if (li.unitPrice) bits.push(`@${li.unitPrice}`);
      if (li.totalAmount) bits.push(`= ${li.totalAmount}`);
      if (bits.length) lines.push(`    · ${bits.join(" ")}`);
    }
    if (a.lineItems.length > 5) lines.push(`    · … +${a.lineItems.length - 5} more line items`);
    // The document's full text — lets the model answer arbitrary questions the
    // structured fields don't carry (IFSC, signatory, place of supply, remarks).
    // Bounded so the prompt stays small regardless of document size.
    if (a.rawText && a.rawText.trim()) {
      lines.push(`    full document text (verbatim, may be truncated):\n${a.rawText.slice(0, 1500).split("\n").map((l) => `      ${l}`).join("\n")}`);
    }
  }
  return lines.join("\n");
}

async function runBrain(
  question: string,
  recentTurns: BrainTurn[],
  emit: BrainStepHandler = () => {},
  convoId?: string,
  dataOnly = false,
  sessionAttachments: BrainSessionAttachment[] = [],
): Promise<BrainAnswer> {
  const t0 = Date.now();
  const convo = convoContext(recentTurns);
  // Hoisted: consulted by (a) the "no-tools → external fallback assistant"
  // hand-off — MUST skip when we have attachments, because that assistant
  // knows nothing about them; (b) the two later "everything empty" refusals
  // that need to fall through to synthesis when we have attachments.
  const hasSessionAttachments = sessionAttachments.length > 0;
  const company = await resolveLiveCompany();
  if (!company) {
    return {
      answer: "Live mode is not connected, so I can't pull your business data right now.",
      deterministic: true,
      insights: [],
      visuals: [],
      trace: emptyTrace(question, 0, "", t0),
    };
  }

  /* 0. period follow-up — "what dates / period is this?" answered straight
        from the previous turn's recorded window. No tools, no model, so it
        can never invent a date; if we have no prior window it falls through
        to the normal flow (which safely says it can't answer). */
  const lastTurn = recentTurns[recentTurns.length - 1];
  if (isPeriodMetaQuestion(question) && lastTurn?.period) {
    return {
      answer: periodMetaAnswer(lastTurn.period, lastTurn.headline),
      deterministic: true,
      insights: [],
      visuals: [],
      trace: {
        ...emptyTrace(question, company.id, company.name, t0),
        answerPeriod: lastTurn.period,
        totalMs: Date.now() - t0,
      },
    };
  }

  /* A4 — resume a pending clarify: the previous turn asked for a missing entity
        and THIS message should be the answer. Fill it into the stored plan and go
        straight to compute (the plan was already repaired/enriched when first
        built). If the message reads as a fresh question instead, drop the pending
        clarify (one-shot) and plan it normally. */
  const pending = convoId ? PENDING_CLARIFY.get(convoId) : undefined;
  let resumePlan: Plan | undefined;
  if (pending && convoId) {
    PENDING_CLARIFY.delete(convoId); // one-shot regardless of outcome
    const value = resolveSlotAnswer(question, pending.slot);
    if (value) {
      resumePlan = injectEntity(pending.plan, pending.slot, value);
      question = pending.originalQuestion; // labels/period/synthesis read the original ask
    }
  }

  /* 1. plan: a narrow regex fast-path answers trivial scalar asks WITHOUT an LLM
        call (patternPlan returns null on any complexity/multi-subject marker);
        everything else goes to the LLM-central planner. Deterministic enrichment
        then keeps companion tools out of the prompt. */
  let plan: Plan;
  let answerPeriod: TurnPeriod | undefined;
  // E2 — bounded to a SINGLE re-plan hop across both triggers; the trace records it.
  let replanUsed = false;
  let replanInfo: { stage: "punt" | "miss"; reason?: string; from: string[]; to: string[] } | undefined;
  if (resumePlan) {
    plan = resumePlan;
    answerPeriod = derivePeriod(plan);
    emit({ id: "plan", kind: "plan", label: "Got it — continuing", status: "done" });
  } else {
    emit({ id: "plan", kind: "plan", label: "Planning the analysis", status: "active" });
    plan = await llmPlan(question, convo, dataOnly, {}, sessionAttachments);
    // Defensive override: the planner often flips `conceptual:true` on "what is
    // the attached file" even when told not to, which routes to a KB path that
    // misses the attachment. If we see attachments AND the question references
    // one, force the route back to synthesis — that's where the attachment
    // block lives (see plan §MVP-1).
    if (
      sessionAttachments.length > 0 &&
      /\b(attach(ed|ment)?|upload(ed)?|the (pdf|file|bill|invoice|document|doc|receipt))\b/i.test(question)
    ) {
      plan.conceptual = false;
      plan.tools = [];
      plan.kbQuery = null;
    }
    emit({
      id: "plan",
      kind: "plan",
      label: plan.tools.length ? `Planned ${plan.tools.length} step${plan.tools.length > 1 ? "s" : ""}` : "Planned the analysis",
      status: "done",
    });

    /* Action route — the router recognised a report/workflow request (typo &
       phrasing tolerant). Hand the action back to chat, which launches the real
       procedure (e.g. the Monthly MIS pack → fetchLiveMis). No tools, no synthesis. */
    if (plan.action) {
      return {
        answer: "",
        deterministic: true,
        insights: [],
        visuals: [],
        action: plan.action,
        trace: {
          ...emptyTrace(question, company.id, company.name, t0),
          planner: plan.planner,
          planCacheHit: plan.planCacheHit,
          repairs: plan.repairs,
          totalMs: Date.now() - t0,
        },
      };
    }

    // Tool selection is now SOLELY the structured planner's job — no regex re-mapping
    // (the old repairPlan churn/tds/party/nested corrections are gone; semantics live
    // in the tool catalog + prompt). Period-over-period: run each primary over BOTH
    // windows (no-op unless the LLM flagged compare). Before enrich so the two windows
    // skip companion padding.
    plan = expandForComparison(plan);
    plan = await enrichPlan(plan, question, convo);
    answerPeriod = derivePeriod(plan);

    /* E2 — PUNT escalation: the planner returned NO tools on a genuine business-data
       ask. Re-plan ONCE on nova-pro (the selective decomposition valve) before the
       downstream honest decline. Adopted only if it recovers real tools; the single
       hop is spent either way so a subsequent MISS won't re-plan again. */
    if (!replanUsed && isPlannerPunt(plan, question)) {
      const before = plan.tools.map((t) => t.def.tool);
      replanUsed = true;
      emit({ id: "plan", kind: "plan", label: "Re-planning (harder)", status: "active" });
      let alt = await llmPlan(question, convo, dataOnly, {
        escalate: true,
        retryHint:
          "Your previous plan selected NO tools, but this IS a business-data question. Decompose it into its analytical aspects and pick the tool(s) that DIRECTLY answer each; list any aspect no tool covers in \"uncovered\". Only if genuinely NO tool fits, return tools:[].",
      }, sessionAttachments);
      alt = expandForComparison(alt);
      alt = await enrichPlan(alt, question, convo);
      if (alt.tools.length > 0) {
        plan = alt;
        answerPeriod = derivePeriod(plan);
        replanInfo = { stage: "punt", from: before, to: plan.tools.map((t) => t.def.tool) };
      }
      emit({
        id: "plan",
        kind: "plan",
        label: plan.tools.length ? `Re-planned ${plan.tools.length} step${plan.tools.length > 1 ? "s" : ""}` : "Re-planned",
        status: "done",
      });
    }

    /* Capability-demand sensor (§4 / §6): one gap event per analytical aspect the
       planner decomposed out but could NOT map to any tool. Partial-coverage answers
       still fire this for their gaps. Fire-and-forget — never blocks or slows the
       reply. The counts rank which forward family (§6) to build next. */
    for (const asp of plan.uncovered ?? []) {
      emitGapFeedback({
        gapType: "uncovered_aspect",
        question,
        intentGuess: asp,
        companyId: company.id,
        companyName: company.name,
        plannedTools: plan.tools.map((t) => t.def.tool),
        planner: plan.planner,
      });
    }

    /* A3 — required-entity gate: a selected PRIMARY tool needs an entity (e.g. a
       party) the user never named and we can't resolve → ASK for it rather than
       guess a name (a fabrication) or run unscoped. Only entity identities trigger
       this; periods and other params have safe defaults and never do. Fresh plans
       only — a resumed plan already carries its entity. */
    const missing = convoId ? unresolvedEntitySlot(plan) : null;
    if (missing && convoId) {
      PENDING_CLARIFY.set(convoId, { originalQuestion: question, plan, slot: missing });
      emit({ id: "plan", kind: "plan", label: "Need one detail to answer", status: "done" });
      return {
        answer: missing.prompt,
        deterministic: true,
        insights: [],
        visuals: [],
        clarify: { question: missing.prompt, slot: missing.key },
        trace: {
          ...emptyTrace(question, company.id, company.name, t0),
          planner: plan.planner,
          plannedTools: plan.tools.map((t) => t.def.tool),
          planCacheHit: plan.planCacheHit,
          repairs: plan.repairs,
          conceptual: plan.conceptual,
          answerPeriod,
          totalMs: Date.now() - t0,
        },
      };
    }
  }

  /* Planner fallback — the planner produced no tool plan, so the brain has no
     grounded way to answer. Instead of declining (or narrating a definition from
     the KB), hand the standalone question to the external fallback chat API and
     return its response verbatim, bypassing compute / retrieval / synthesis
     entirely (requirement: "print whatever the api gives"). Fires on ANY zero-tool
     question — including conceptual ones, which the planner otherwise routes to the
     KB (e.g. "what's my current ratio?" gets tagged conceptual). Runs in every mode
     (dev and live). If the upstream fails we fall through to the normal KB / decline
     path below.
     EXCEPTION: when the user has attached a file in THIS session, DON'T hand off to
     the generic external chatbot — it has no idea what file the user uploaded and
     confidently replies "I have no access to attached files". Fall through to our
     synthesis path, which has the UPLOADED FILES block (see plan §MVP-1). */
  if (plan.tools.length === 0 && !hasSessionAttachments) {
    emit({ id: "fallback", kind: "retrieve", label: "Asking the fallback assistant", status: "active" });
    const fb = await fallbackChat(plan.standaloneQuestion || question, company.id);
    emit({ id: "fallback", kind: "retrieve", label: "Fallback assistant", status: fb ? "done" : "skipped" });
    if (fb) {
      return {
        answer: fb,
        deterministic: true,
        fromFallback: true,
        insights: [],
        visuals: [],
        trace: {
          ...emptyTrace(question, company.id, company.name, t0),
          planner: plan.planner,
          plannedTools: [],
          conceptual: plan.conceptual,
          answerPeriod,
          totalMs: Date.now() - t0,
        },
      };
    }
  }

  /* A2 (early decline): a COMPUTE question for a known-unsupported metric (current
     ratio, etc.) declines with the precise reason HERE — before the conceptual/KB
     path, which can otherwise narrate a fabricated ratio from KB context (bare
     ratios slip the ₹/%/count guard). Definitional "what is a current ratio" is
     exempt (isComputeIntent=false) and keeps its KB explanation. Fires only when
     the planner found no data tool (the no-stretch rule held). */
  if (plan.tools.length === 0) {
    const gap = matchKnownGap(question);
    if (gap && isComputeIntent(question)) {
      emitGapFeedback({
        gapType: "known_gap",
        question,
        intentGuess: gap.key,
        neededTool: gap.neededTool,
        neededData: gap.neededData,
        companyId: company.id,
        companyName: company.name,
        period: answerPeriod?.label,
        planner: plan.planner,
      });
      return {
        answer: gap.message,
        deterministic: true,
        insights: [],
        visuals: [],
        trace: {
          ...emptyTrace(question, company.id, company.name, t0),
          planner: plan.planner,
          repairs: plan.repairs,
          conceptual: plan.conceptual,
          answerPeriod,
          totalMs: Date.now() - t0,
        },
      };
    }
  }

  /* E1 — blended retrieval, kicked off IN PARALLEL with the tool DAG below.
        Retrieve whenever the plan carries a kbQuery, is conceptual, or found no
        tool; a pure-data plan (kbQuery:null) skips KB exactly as before. Overlapping
        the retrieval with compute keeps it off the critical path, and the notes stay
        ADDITIVE downstream — a note can add a citation, never flip a rendered figure. */
  // Elliptical knowledge follow-up ("why does that matter?") names no subject, so its
  // bare text neither retrieves well nor trips the conceptual gate. Fold the prior
  // question into the query, and if THAT reads as a rules/process ask treat this turn
  // as conceptual so it consults the KB like the turn it continues. Only a genuinely
  // BACK-REFERENCING follow-up gets the fold — a fresh short question that names its
  // own subject ("top customers fy23-24") stays a data ask.
  const prevQuestion = recentTurns.length ? recentTurns[recentTurns.length - 1].question : "";
  const isFollowUp = Boolean(prevQuestion) && ELLIPTICAL_RE.test(question);
  const kbQuery = isFollowUp ? `${prevQuestion}\n${question}` : question;
  if (isFollowUp && !plan.conceptual && CONCEPT_RE.test(kbQuery)) plan.conceptual = true;
  const wantsKb = Boolean(plan.kbQuery) || plan.conceptual || plan.tools.length === 0;
  const kbT0 = Date.now();
  if (wantsKb) emit({ id: "retrieve", kind: "retrieve", label: "Checking accounting rules & knowledge", status: "active" });
  const kbPromise: Promise<{ static: KbHit[]; advisory: KbHit[]; customer: KbHit[] }> = wantsKb
    ? queryKb(kbQuery, String(company.id)).catch(() => ({ static: [], advisory: [], customer: [] }))
    : Promise.resolve({ static: [], advisory: [], customer: [] });

  /* 2. execute — dependency-graph engine: no-dep tools run in parallel (wave 0),
        then any forEach tool fans out per top entity of its source (bind/where,
        chains). Resolved in CODE — no extra LLM round-trip. */
  // Surface each metric as a compute step (the whole wave runs in parallel — the
  // efficiency principle — so we mark them active together, then resolve below).
  const computeSteps = plan.tools.map((e, i) => ({
    id: `compute:${i}`,
    tool: e.def.tool,
    label: `Computing ${e.def.title(e.args)}`,
  }));
  for (const s of computeSteps) emit({ id: s.id, kind: "compute", label: s.label, status: "active" });
  let runs: ToolRun[] = await executeSteps(plan.tools, company, question);
  for (const s of computeSteps) {
    const ok = runs.some((r) => r.tool === s.tool && r.ok);
    emit({ id: s.id, kind: "compute", label: s.label, status: ok ? "done" : "skipped" });
  }

  /* E2 — MISS recovery: a primary errored, or came back empty on a window OTHER
     tools show has data. Re-plan ONCE (told what failed) to try an alternate tool,
     unless the single hop was already spent by a PUNT escalation. Adopt the re-plan
     ONLY if it picks a genuinely different tool AND that tool recovers real data —
     otherwise keep the original runs and degrade to the honest decline below (never
     to a worse answer). A whole-plan-empty result is genuine no-data → no re-plan. */
  if (!replanUsed) {
    const miss = decideMissReplan(runs);
    if (miss.replan) {
      replanUsed = true;
      const before = plan.tools.map((t) => t.def.tool);
      const what = miss.reason === "error"
        ? `${miss.failedTools?.join(", ")} failed to run`
        : `${miss.failedTools?.join(", ")} returned NO data, even though other tools have data for this window`;
      emit({ id: "replan", kind: "plan", label: "Retrying with another tool", status: "active" });
      let alt = await llmPlan(question, convo, dataOnly, {
        retryHint: `Your previous plan used ${before.join(", ")}, but ${what}. Pick a DIFFERENT tool that answers the question. If genuinely NO other tool fits, return tools:[].`,
      }, sessionAttachments);
      alt = expandForComparison(alt);
      alt = await enrichPlan(alt, question, convo);
      const altTools = alt.tools.map((t) => t.def.tool);
      const changed = altTools.length > 0 && altTools.some((t) => !before.includes(t));
      let recovered = false;
      if (changed) {
        const altRuns = await executeSteps(alt.tools, company, question);
        if (altRuns.some((r) => r.ok && runHasData(r))) {
          plan = alt;
          runs = altRuns;
          answerPeriod = derivePeriod(plan) ?? answerPeriod;
          replanInfo = { stage: "miss", reason: miss.reason, from: before, to: altTools };
          recovered = true;
        }
      }
      emit({
        id: "replan",
        kind: "plan",
        label: recovered ? "Recovered with another tool" : "No better tool found",
        status: recovered ? "done" : "skipped",
      });
    }
  }

  // If a primary tool re-anchored an empty now-relative window to the latest
  // period with data, the answer's period + provenance must reflect what was
  // actually shown (not the empty asked window), and the synthesis must lead with
  // the honest coverage shift — overriding its "scope matches the question" rule.
  let coverageNote = "";
  const primaryRun = runs.find((r) => r.ok && !r.isCompanion && !r.isComparison);
  if (primaryRun?.effPeriod?.label && answerPeriod && primaryRun.effPeriod.label !== answerPeriod.label) {
    answerPeriod = {
      label: primaryRun.effPeriod.label,
      from: primaryRun.effPeriod.from,
      to: primaryRun.effPeriod.to,
      allTime: primaryRun.effPeriod.allTime,
    };
  }
  if (primaryRun?.coverageShift) {
    const { asked, shown, grain } = primaryRun.coverageShift;
    // Foreground the data-recency gap as a FINDING (decision b1), not a footnote: how
    // many months the books trail today, computed from the shown window's real end
    // date (grounded — a date span, not a client figure, so the guard won't touch it).
    const end = primaryRun.effPeriod?.to ? Date.parse(primaryRun.effPeriod.to) : NaN;
    const lagMonths = isNaN(end) ? 0 : Math.max(0, Math.round((Date.now() - end) / (30.44 * 864e5)));
    const lagPhrase = lagMonths >= 3
      ? ` Your books currently run only through ${shown} — about ${lagMonths} months behind today; call this data-recency gap out as something worth investigating.`
      : "";
    coverageNote = `DATA COVERAGE OVERRIDE: the asked period "${asked}" has NO records on the books. The figures below cover "${shown}" — the most recent ${grain} with data. You MUST open by stating "${asked}" has no data yet and that these figures are for ${shown}; never present them as "${asked}".${lagPhrase} This overrides any rule about the scope matching the question.`;
  }

  /* 3. RAG (E1) — await the blended retrieval kicked off IN PARALLEL above. The
        call overlapped compute, so it adds ~no latency even on a data ask. Its notes
        are ADDITIVE: on a data plan they append as cited guidance (below), they never
        flip a rendered figure onto the hedging synthesis path — the failure the old
        "data ask must not pull KB" gate guarded against, now handled additively. */
  const kb = await kbPromise;
  const kbMs = wantsKb ? Date.now() - kbT0 : 0;
  if (wantsKb) {
    const kbHits = kb.static.length + kb.advisory.length + kb.customer.length;
    emit({
      id: "retrieve",
      kind: "retrieve",
      label: kbHits ? `Checked rules & knowledge (${kbHits} source${kbHits > 1 ? "s" : ""})` : "Checked rules & knowledge",
      status: kbHits ? "done" : "skipped",
    });
  }

  /* provenance pools: every number deterministic code produced, typed
     so the guard can validate ₹ amounts, percentages and counts each
     against the right evidence. Canonicals carry their own kind; tables
     and insight sentences are harvested. */
  const pools = emptyPools();
  // A count the USER named ("top 3 customers") is grounded by definition — pool it
  // so the synthesis restating "3 customers" doesn't get flagged (the Q4 false +ve).
  const reqCount = question.match(/\b(?:top|bottom|worst|best|first|last)\s+(\d{1,3})\b/i);
  if (reqCount) pools.cnt.push(Number(reqCount[1]));
  // prior-turn proven facts stay in the pool so a follow-up that restates
  // an earlier figure ("so from that ₹2.24L…") still validates.
  for (const t of recentTurns) {
    for (const c of t.canonicals) {
      if (c.kind === "percent") pools.pct.push(c.value);
      else if (c.kind === "count") pools.cnt.push(c.value);
      else pools.cur.push(c.value);
    }
  }
  // Attachment figures — proven by construction (they come from the OCR extract
  // in the current session's messages). Pool them so the figure guard doesn't
  // strip sentences that quote the invoice's total / tax / subtotal / line items
  // when the user asks about the attached file (see plan §MVP-1).
  for (const a of sessionAttachments) {
    const push = (raw: string | null) => {
      if (!raw) return;
      const n = Number(String(raw).replace(/,/g, ""));
      if (Number.isFinite(n) && n !== 0) pools.cur.push(n);
    };
    push(a.finance.totalAmount);
    push(a.finance.taxAmount);
    push(a.finance.subtotal);
    for (const li of a.lineItems) {
      push(li.totalAmount);
      push(li.unitPrice);
    }
    // Ground every figure printed on the uploaded document — BOTH ₹-prefixed
    // (via harvestInto) AND bare numbers like the "450.00" CGST/SGST split lines,
    // which carry no ₹ symbol and no dedicated finance field. The processor already
    // verbatim-guarded the extraction, so a number literally printed on the user's
    // own document is never a fabrication; without this the guard strips correct
    // tax-split figures the model quotes straight from the bill.
    if (a.rawText) {
      harvestInto(pools, a.rawText);
      for (const m of a.rawText.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
        const n = Number(m[0].replace(/,/g, ""));
        if (Number.isFinite(n) && n !== 0) pools.cur.push(n);
      }
    }
  }
  for (const r of runs) {
    for (const c of r.canonicals) {
      if (c.kind === "percent") pools.pct.push(c.value);
      else if (c.kind === "count") pools.cnt.push(c.value);
      else pools.cur.push(c.value);
    }
    if (r.renderedTable) {
      harvestInto(pools, r.renderedTable); // ₹ + % tokens in the table
      // bare pipe-cell numbers → currency + (if integer) count pools
      for (const m of r.renderedTable.matchAll(/\|\s*(-?[\d,]+(?:\.\d+)?)\s*(?=\|)/g)) {
        const n = Number(m[1].replace(/,/g, ""));
        pools.cur.push(n);
        if (Number.isInteger(n)) pools.cnt.push(Math.abs(n));
      }
    }
  }

  // Drop inert comparison clones (an all-time tool cloned over two windows returns
  // identical data) so a meaningless "₹X vs ₹X flat" + duplicate table/insights
  // never reach the answer.
  const okRuns = dropInertComparisons(runs.filter((r) => r.ok));
  const failed = runs.filter((r) => !r.ok);
  // Live derivation traces — every computed figure tied to its formula + inputs.
  // Presentational only: must NEVER break an answer, so any fault degrades to [].
  let derivations: ProvenanceTrace[] = [];
  try {
    derivations = buildDerivations(okRuns);
  } catch {
    derivations = [];
  }

  /* S1.1 (C1 + C3) — fire the LLM chart engine NOW, so it overlaps the synchronous
     insight-derivation assembly below. Its specs are applied to each run's visuals
     just before the rawVisuals block, so the CELL-bound values pool exactly like the
     deriver's — no change to the guard's pooling order. Tier-aware (see the apply
     block): GENERIC runs let the engine choose the primary (replacing the deriver
     floor); CURATED runs KEEP their hand-authored digest visual (C3 "enrich, don't
     replace") — the engine only gap-fills a curated run that charted NOTHING, and
     adds insight-gated SUPPORTING charts to both tiers. */
  const chartableRuns = okRuns.filter(
    (r) => !r.isComparison && (GENERIC_FNS.has(r.fn) || CURATED_CHART_ENRICH) && asRows(r.rows ?? []).length >= 2,
  );
  const chartInputs = chartableRuns.map(chartTableInput).filter((t): t is ChartTableInput => t !== null);
  // C1.5 — cross-turn coherence: hand the engine the MOST RECENT turn's chart specs
  // (value-free names only) so a follow-up's chart stays consistent with the thread.
  const priorCharts = [...recentTurns].reverse().find((t) => t.charts?.length)?.charts?.slice(0, 3) ?? [];
  // Use the STANDALONE question (a follow-up like "now by month" is otherwise useless
  // for chart relevance + collides in the cache); falls back to the raw question.
  const chartQuestion = plan.standaloneQuestion || question;
  const chartSpecPromise = chartInputs.length ? chartPlan(chartQuestion, chartInputs, priorCharts) : null;
  // The chart specs actually rendered this turn — recorded on the turn for the NEXT
  // question's coherence (populated in the apply block below).
  const chosenChartSpecs: ChartSpec[] = [];

  /* aggregate code-computed insights + grounded chart specs, and feed
     every figure they carry into the pools so the synthesis model is
     allowed to restate them (it may NOT introduce any others). */
  // Period-over-period (Pillar A) — derived early so the per-tool insight
  // aggregation below can supersede the compared tools' single-period chips.
  const comp = deriveComparisonInsights(okRuns);
  const compDeltas = comp.deltas;
  for (const v of comp.pooled) pools.cur.push(v); // ground every line-item delta
  for (const v of comp.pooledPct) pools.pct.push(v); // ground every line-item %Δ
  const driversBlock = comp.drivers.length
    ? `\nPERIOD-OVER-PERIOD CHANGES (already computed — cite these, do NOT recompute):\n${comp.drivers
        .map((d) => `- ${d.label}: ${d.vsFmt} → ${d.baseFmt} (${d.delta >= 0 ? "+" : "−"}${fmtAmount(Math.abs(d.delta))}${d.pct !== undefined ? `, ${d.delta >= 0 ? "+" : "−"}${d.pct.toFixed(1)}%` : ""})`)
        .join("\n")}`
    : "";
  const comparedTools = new Set(okRuns.filter((r) => r.isComparison).map((r) => r.tool));
  const supersede = comp.insights.length > 0;

  // per-tool insights — when a comparison is active, DROP the compared tools'
  // single-period chips (the deltas replace them; a "biggest drag: indirect" chip is
  // misleading when indirect actually FELL across the windows). Pillar B.
  const insights: BrainInsight[] = okRuns.flatMap((r) =>
    supersede && comparedTools.has(r.tool) ? [] : (r.insights ?? []));
  /* S1.1 (C1 + C1.5 + C3) — apply the chart engine's specs, TIER-AWARE.
     • GENERIC run: the engine chooses the PRIMARY — bind it FROM CELLS (source "llm"),
       else keep the deriver floor (source "deriver"), else respect `kind:"none"`.
     • CURATED run: KEEP the hand-authored digest visual (domain logic — aging buckets,
       bridges — that column-picking can't reproduce). The engine only GAP-FILLS a
       curated run whose digest charted NOTHING USABLE — no visual, or only a degenerate
       ≤1-point one (`chartIsThin`) — a clear "something > nothing" win.
     • BOTH tiers: SUPPORTING ("wow") charts — bind each, render ONLY those that pass
       the deterministic insight gate (`earnsSupportingChart`), dedup vs the primary,
       globally cap at 2 by strength, grounded "why this matters" caption.
     Awaited here — BEFORE the rawVisuals pooling — so the bound series pool too.
     `chosenChartSpecs` feeds cross-turn coherence. */
  if (chartSpecPromise) {
    const specs = await chartSpecPromise;
    const byFn = new Map<string, { primary?: ChartSpec; supporting: ChartSpec[] }>();
    for (const s of specs) {
      const g = byFn.get(s.table) ?? { supporting: [] };
      if (s.role === "primary") { if (!g.primary) g.primary = s; }
      else g.supporting.push(s);
      byFn.set(s.table, g);
    }
    // Pass 1 — primaries per run; collect earned supporting candidates globally.
    const supPool: { run: ToolRun; visual: BrainVisual; strength: number; spec: ChartSpec }[] = [];
    for (const r of chartableRuns) {
      const g = byFn.get(r.fn);
      const isGeneric = GENERIC_FNS.has(r.fn);
      const primary = g?.primary ? bindChartSpec(g.primary, r.rows ?? [], { scope: r.periodLabel }) : null;
      if (isGeneric) {
        // engine owns the generic primary (deriver is the floor).
        if (primary) {
          r.visuals = primary.map((v) => ({ ...v, source: "llm" as const }));
          if (primary.length && g?.primary) chosenChartSpecs.push(g.primary);
        } else if (r.visuals?.length) {
          r.visuals = r.visuals.map((v) => ({ ...v, source: "deriver" as const }));
        }
      } else if (!(r.visuals ?? []).some((v) => !chartIsThin(v)) && primary?.length) {
        // curated GAP-FILL / RESCUE: the digest charted nothing USABLE (no visual, or only
        // a degenerate ≤1-point donut/bars — e.g. every bill in one aging bucket) → let the
        // engine's primary stand in rather than render a one-slice ring.
        r.visuals = primary.map((v) => ({ ...v, source: "llm" as const }));
        if (g?.primary) chosenChartSpecs.push(g.primary);
      }
      // else: curated run with an existing digest visual — left UNTOUCHED (the floor).
      for (const sp of g?.supporting ?? []) {
        const bound = bindChartSpec(sp, r.rows ?? [], { scope: r.periodLabel });
        const v = bound?.[0];
        if (!v) continue;
        // Drop a supporting cut that duplicates an existing visual — by title OR by
        // identical data (the engine often re-proposes the primary's party/outstanding
        // cut under a fresh title, which now collides with the degenerate-aging fallback).
        if ((r.visuals ?? []).some((pv) => pv.kind === v.kind && (pv.title === v.title || sameChartSeries(pv.series, v.series)))) continue;
        const verdict = earnsSupportingChart(v);
        if (!verdict.earned) continue;
        supPool.push({ run: r, spec: sp, strength: verdict.strength ?? 0, visual: { ...v, source: "llm" as const, subtitle: verdict.caption } });
      }
    }
    // Pass 2 — keep the top 2 highest-signal supporting charts (precision over volume).
    supPool.sort((a, b) => b.strength - a.strength);
    for (const sup of supPool.slice(0, 2)) {
      (sup.run.visuals ??= []).push(sup.visual);
      chosenChartSpecs.push(sup.spec);
    }
  }

  // Drop compared tools' per-period charts too (the ONE comparison chart replaces
  // the 2 bridges / 2 trend lines); selectVisuals adds it back below.
  const rawVisuals: BrainVisual[] = okRuns.flatMap((r) =>
    supersede && comparedTools.has(r.tool) ? [] : (r.visuals ?? []));
  for (const v of rawVisuals) {
    for (const s of v.series ?? []) {
      pools.cur.push(Math.abs(s.value));
      if (Number.isInteger(s.value)) pools.cnt.push(Math.abs(s.value));
    }
    for (const s of v.stages ?? []) pools.cur.push(Math.abs(s.value));
  }
  for (const i of insights) {
    if (typeof i.value === "number") pools.cur.push(i.value);
    harvestInto(pools, i.text); // ₹ / % / counts already written in the sentence
  }

  /* Cross-tool derive: runway = real cash on hand ÷ recent monthly
     burn. Both numbers already came from tools (so they're proven);
     this only divides them. Lead with it for a runway question. */
  const cashRun = okRuns.find((r) => r.tool === "cash_position");
  const cfRun = okRuns.find((r) => r.tool === "monthly_cashflow");
  if (cashRun && cfRun) {
    const cash = cashRun.canonicals.find((c) => c.source.includes("total_cash_bank"))?.value ?? 0;
    const avgNet = cfRun.canonicals.find((c) => c.source.includes("avg_monthly_net"))?.value ?? 0;
    if (cash > 0 && avgNet < 0) {
      const months = cash / Math.abs(avgNet);
      const ri = ins("clock", months < 6 ? "bad" : "warn",
        `At the recent burn of ${fmtAmount(Math.abs(avgNet))}/month, your ${fmtAmount(cash)} cash on hand lasts about ${months.toFixed(1)} months.`,
        cash);
      ri.priority = 90;
      insights.unshift(ri);
    } else if (cash > 0 && avgNet >= 0) {
      const ri = ins("check", "good",
        `Cash-positive recently (avg ${fmtAmount(avgNet)}/month coming in), so you're not burning — runway isn't the binding constraint. Cash on hand: ${fmtAmount(cash)}.`,
        cash);
      ri.priority = 90;
      insights.unshift(ri);
    }
  }

  /* Period-over-period (Pillar A, derived above): lead the chips with the deltas. */
  if (comp.insights.length) insights.unshift(...comp.insights);

  /* Generic cross-tool concentration flag (role-driven; any total + ranking). */
  const cross = deriveCrossToolInsights(okRuns);
  if (cross.insights.length) {
    for (let i = insights.length - 1; i >= 0; i--) if (cross.drop.has(insights[i].text)) insights.splice(i, 1);
    insights.unshift(...cross.insights);
  }

  /* Runway (Phase 2): code derives months-of-runway from cash ÷ average burn
     when the liquidity/cash + cash_flow tools both ran; synthesis interprets. */
  for (const r of deriveLiquidityRunway(okRuns)) insights.unshift(r);

  /* Anomaly flag (Pillar B): a series point towering over its typical level (the
     Mar'23 ₹59.85L spike) — code DETECTS it, the synthesis interprets/warns. */
  for (const a of deriveAnomalies(okRuns)) insights.unshift(a);

  /* pool every insight sentence's figures so a synthesis restatement stays proven. */
  for (const i of insights) harvestInto(pools, i.text);
  const poolCount = pools.cur.length + pools.pct.length + pools.cnt.length;

  /* Pillar B — rank by importance (explicit priority, else tone) and CAP, so the
     chips show the FEW diagnosis-worthy signals first, not 11 unsorted facts. */
  insights.sort((a, b) => insightRank(b) - insightRank(a));
  if (insights.length > MAX_CHIPS) insights.length = MAX_CHIPS;

  /* Pillar C — intelligent visual selection: ONE comparison chart (auto by intent),
     drop period-mismatched all-time charts, dedup, cap. */
  const comparisonVisual = buildComparisonVisual(comp, question);
  // Use the RESOLVED answer period (derived from the main tools' actual windows),
  // not a regex on the raw question — a typo'd month ("jaunary 2024") still
  // resolves to a bounded P&L window, and an all-time spend donut should be
  // dropped against it. Fall back to the regex only when no period resolved.
  const periodScoped = comp.drivers.length > 0
    || (answerPeriod ? !answerPeriod.allTime : EXPLICIT_PERIOD_RE.test(question));
  const visuals = selectVisuals(rawVisuals, { comparison: comparisonVisual, periodScoped });

  /* 4. deterministic bypass — pure data ask, all tools rendered/canonical */
  const deterministicBlocks = okRuns.map((r) => {
    const head = `**${r.title}**`;
    const shownCanon = r.canonicals.filter((c) => !c.hidden);
    // The section header already states the period — strip the redundant
    // " (<period>)" suffix the per-tool digests bake into every canonical label
    // so it shows once, not on every line.
    const periodSuffix = r.periodLabel ? ` (${r.periodLabel})` : "";
    const trimLabel = (label: string) =>
      periodSuffix && label.endsWith(periodSuffix) ? label.slice(0, -periodSuffix.length) : label;
    const canon = shownCanon.length
      ? shownCanon.map((c) => `- **${trimLabel(c.label)}:** ${c.formatted}`).join("\n")
      : "";
    const table = r.renderedTable ?? "";
    return [head, canon, table].filter(Boolean).join("\n\n");
  });
  // Full, untruncated tables for the side panel + "Download table (PDF)". One
  // per tool run that produced rows; the inline answer keeps only the preview.
  const answerTables = okRuns
    .map((r) => r.fullTable)
    .filter((t): t is BrainTable => Boolean(t && t.columns.length && t.rows.length));
  // proven figure lines — fed to BOTH the insight pass and the synthesis turn.
  const canonicalLines = okRuns.flatMap((r) =>
    r.canonicals.map((c) => `- ${c.label} (from ${c.source}): ${c.formatted}`),
  );
  // Identity/classification straight from the records — the only channel that
  // carries a non-numeric fact, so "who is X" has something to answer WITH.
  const factLines = identityFacts(okRuns);
  // Answer-safe table digests — so synthesis can read the ROWS (best/worst month,
  // biggest vendor, largest line) instead of only the pre-ranked scalar summary. Each
  // block states per-column extremes/totals over ALL rows, so a truncated tail never
  // hides the answer. Harvest them into the pool too: the extreme rows of a big table
  // fall outside the top-N renderedTable already pooled above, so a restatement of one
  // would otherwise be dropped by the guard.
  const dataBlocks = okRuns.map((r) => digestTableForSynthesis(r)).filter(Boolean);
  for (const b of dataBlocks) harvestInto(pools, b);
  const allRendered = okRuns.length > 0 && okRuns.every((r) => r.renderedTable || r.canonicals.length);
  const kbHitsAll = [...kb.static, ...kb.advisory, ...kb.customer];
  const noKbNeeded = !plan.conceptual && kbHitsAll.length === 0;
  // `hasSessionAttachments` is defined at the top of runBrain (hoisted so the
  // external fallback-assistant hand-off can skip when attachments exist).
  // E1 — on a DATA plan (not conceptual), blended KB notes are ADDITIVE: a fully
  // rendered data answer stays on the deterministic path even with KB hits, which
  // append as a cited "Relevant guidance" block below (never woven into the figures,
  // so they can't flip one). Only a conceptual ask needs synthesis to compose the KB
  // into the primary answer. (S2 will refine this into inline provenance-bound cites.)
  const kbAdditive = !plan.conceptual && kbHitsAll.length > 0;

  if (allRendered && (noKbNeeded || kbAdditive) && failed.length === 0) {
    // Genuine AI insight (guarded) above the verified tables — so a data answer
    // reads as analysis, not a dump. Dropped silently if any figure in it can't
    // be traced; the exact figures/tables are never at risk.
    emit({ id: "synthesize", kind: "synthesize", label: "Writing the analysis", status: "active" });
    const depth = wantsDepth(question, okRuns);
    // On the "numbers + guidance" ask (blended KB hits), the answering call itself
    // reads the notes and distils cited guidance into the read — no raw-chunk block.
    const synthResult = await synthesizeInsight(company.name, question, canonicalLines, insights, pools, driversBlock, coverageNote, depth, kbAdditive ? kbHitsAll : [], dataBlocks, factLines);
    let aiInsight = synthResult.text;
    const aiCall = synthResult.call; // DEV trace: raw synthesis request/response (undefined if no positive figures)
    emit({ id: "synthesize", kind: "synthesize", label: "Wrote the analysis", status: "done" });
    // Deterministic path: the figures come straight from tool canonicals/tables,
    // so they are grounded by construction — the guard has nothing to withhold.
    emit({ id: "guard", kind: "guard", label: "Verified every figure ties to source", status: "done" });
    // Backstop: if the read flips a code-computed direction (says "grew" on a fall),
    // drop it and let the deterministic delta insight stand. Never ship a wrong call.
    if (aiInsight && contradictsComparison(aiInsight, compDeltas)) aiInsight = "";
    const body = deterministicBlocks.join("\n\n---\n\n");
    // The insights ALWAYS render as chips (riko-brain-card + the side panel), so the
    // answer body carries only the AI narrative (distinct prose) or just the tables —
    // never the insight bullets, which would duplicate the chips.
    const core = aiInsight ? `**What this means**\n\n${aiInsight}\n\n---\n\n${body}` : body;
    // Inline citations DEFERRED (2026-07-02): the body stays figures + CFO judgement, KB
    // sources live in the "Why this answer" trace only. Strip any stray inline [KB:] tag.
    const cited = stripInlineCitations(core, kbHitsAll);
    const answer = withDisclosure(cited, plan, okRuns.length > 0);
    return {
      answer,
      deterministic: true,
      insights,
      visuals,
      tables: answerTables,
      trace: {
        ...emptyTrace(question, company.id, company.name, t0),
        planner: plan.planner,
        plannedTools: plan.tools.map((t) => t.def.tool),
        standaloneQuestion: plan.standaloneQuestion,
        planCacheHit: plan.planCacheHit,
        repairs: plan.repairs,
        conceptual: plan.conceptual,
        replan: replanInfo,
        toolRuns: runs,
        kbStatic: kb.static,
        kbAdvisory: kb.advisory,
        kbCustomer: kb.customer,
        kbMs,
        synthesis: { used: Boolean(aiInsight), model: aiCall?.model, ms: aiCall?.ms },
        validator: { provenanceCount: poolCount, unprovenFigures: [], repaired: false, replaced: false },
        derivations,
        answerPeriod,
        chartSpecs: chosenChartSpecs,
        llmCalls: {
          plan: plan.llmCall,
          synthesis: aiCall ? { request: aiCall.request, response: aiCall.response, model: aiCall.model } : undefined,
        },
        planMs: plan.planMs,
        guardMs: 0, // deterministic bypass — figures are grounded by construction, guard is a no-op
        totalMs: Date.now() - t0,
      },
    };
  }

  /* no tools AND no KB hits → decline honestly (A2). A KNOWN_GAP yields a precise
     "can't do this yet — here's why"; otherwise the generic business / teach-me
     decline. Reached only after we've already failed to fetch data, so refining
     the wording here can never suppress a real answer. A′: every capability gap
     (known gap, or a genuine business-data miss) is reported to the gap channel —
     fire-and-forget, so the reply below returns immediately.
     EXCEPTION: if the user has uploaded files in THIS chat session, skip this
     refusal — the synthesis prompt below has the attachment block and can answer
     the question directly from it (see plan §MVP-1). */
  if (okRuns.length === 0 && kb.static.length === 0 && kb.advisory.length === 0 && kb.customer.length === 0 && !hasSessionAttachments) {
    const gap = matchKnownGap(question);
    const isBusiness = BUSINESS_DATA_RE.test(question);
    const refusal = gap
      ? gap.message
      : isBusiness
        ? "I could not pull this from your business data, so I can't answer it safely. Try rephrasing (e.g. \"sales this month\", \"who owes me money\"), or ask me a GST/TDS/Tally process question."
        : "I don't have a data source or knowledge note that covers this yet. You can teach me — save a note to your knowledge base and I'll use it next time.";

    // Telemetry only for gaps worth learning from — a known gap, or a real
    // business-data question we couldn't serve. Pure non-business noise is skipped.
    if (gap || isBusiness) {
      const base = {
        question,
        companyId: company.id,
        companyName: company.name,
        period: answerPeriod?.label,
        plannedTools: plan.tools.map((t) => t.def.tool),
        planner: plan.planner,
      };
      if (gap) {
        emitGapFeedback({
          ...base,
          gapType: "known_gap",
          intentGuess: gap.key,
          neededTool: gap.neededTool,
          neededData: gap.neededData,
        });
      } else {
        // Novel gap: hypothesise the missing capability, then emit. Detached so it
        // never delays the reply (the turn has already failed).
        void inferGapNeed(question).then((need) =>
          emitGapFeedback({ ...base, gapType: "novel", ...need }),
        );
      }
    }

    return {
      answer: refusal,
      deterministic: true,
      insights: [],
      visuals: [],
      trace: {
        ...emptyTrace(question, company.id, company.name, t0),
        planner: plan.planner,
        plannedTools: plan.tools.map((t) => t.def.tool),
        standaloneQuestion: plan.standaloneQuestion,
        planCacheHit: plan.planCacheHit,
        repairs: plan.repairs,
        conceptual: plan.conceptual,
        replan: replanInfo,
        toolRuns: runs,
        kbMs,
        answerPeriod,
        llmCalls: { plan: plan.llmCall },
        planMs: plan.planMs,
        totalMs: Date.now() - t0,
      },
    };
  }

  /* tools ran but returned NO real data (0 rows / all-zero — e.g. a misspelled party
     or a period with no transactions) → answer HONESTLY from the code insight; NEVER
     run the LLM synthesis over an empty result. The weak fallback model fabricates
     here (it invented "Soap Base ₹2.12L" for a party with zero sales).
     EXCEPTION: if the user has uploaded files in THIS chat session, let synthesis
     run so the model can answer from the attachment (see plan §MVP-1). */
  const hasData = okRuns.some((r) => (r.rows?.length ?? 0) > 0 || r.canonicals.some((c) => c.value !== 0));
  if (!hasData && noKbNeeded && !hasSessionAttachments) {
    const honest = insights.map((i) => i.text).find((t) => /no sales|no data|no records|every ranked product is zero/i.test(t))
      ?? "I couldn't find any matching transactions for that — the name may be spelled differently in your books, or there were none in this period.";
    return {
      answer: honest,
      deterministic: true,
      insights,
      visuals,
      trace: {
        ...emptyTrace(question, company.id, company.name, t0),
        planner: plan.planner,
        plannedTools: plan.tools.map((t) => t.def.tool),
        standaloneQuestion: plan.standaloneQuestion,
        planCacheHit: plan.planCacheHit,
        repairs: plan.repairs,
        conceptual: plan.conceptual,
        replan: replanInfo,
        toolRuns: runs,
        kbMs,
        answerPeriod,
        llmCalls: { plan: plan.llmCall },
        planMs: plan.planMs,
        totalMs: Date.now() - t0,
      },
    };
  }

  /* 5. synthesis turn — strict renderer persona, canonical values, citations */
  const tableBlocks = okRuns
    .filter((r) => r.renderedTable)
    .map((r) => `### ${r.title}\n${r.renderedTable}`);
  const kbBlock = (label: string, hits: KbHit[]) =>
    hits.length
      ? `${label}:\n${hits.map((h) => `[${h.title}] ${h.content.slice(0, 1200)}`).join("\n\n")}`
      : "";

  // Adaptive depth on the KB/complex path too: a diagnostic ask earns a fuller
  // CFO read; a simple lookup stays crisp. Same guard either way.
  const depthFull = wantsDepth(question, okRuns);
  const rule6 = depthFull
    ? `6. Give a CFO-grade read, not a data dump. DIAGNOSE in four beats: (a) DIRECT ANSWER — answer EXACTLY what the user asked, in one sentence, naming the specific month/party/figure/winner they want and singling out that ONE answer even when the data shows several candidates. Read the question's intent and answer the literal ask: "best/worst/top month" → explicitly NAME that single month and its figure (not just a nearby spike); "current outstanding" → lead with the ONE figure they mean (receivables — money owed to you — unless they say payables), not a receivables-and-payables dump. KEY INSIGHTS are ranked by SIZE, not by fit to THIS question, so use them to SUPPORT your answer — never let a bigger but off-topic insight replace or bury the literal answer. For a "why / what changed" ask, the direct answer names the biggest DRIVER and its magnitude from PERIOD-OVER-PERIOD CHANGES. (b) WHAT HAPPENED — 2–4 sentences of real analysis RELEVANT TO WHAT THEY ASKED: the numbers behind the answer, what drove it, the composition/trend, how the parts relate (margin structure, mix, above- vs below-the-line); (c) WHY IT MATTERS — the implication a founder might miss (concentration, runway pressure, a collections/credit gap, a one-off spike flagged in plain prose, never celebrated); (d) WHAT I'D DO — 1–3 concrete, prioritised next actions. Call out any one-off spike in plain prose (e.g. "unusually, …"); do NOT use a literal "ANOMALY" label. Charts render separately — interpret, don't describe.`
    : `6. Be genuinely insightful, not a data dump. FIRST answer EXACTLY what was asked — name the specific month/party/figure/winner the user wants and single out that ONE answer even when the data shows several candidates: "best/worst/top month" → NAME that single month and its figure (not just a nearby spike); "current outstanding" → lead with the ONE figure they mean (receivables — money owed to you — unless they say payables), not both sides. KEY INSIGHTS are ranked by SIZE, not by fit to THIS question — use them to SUPPORT the answer, never to replace or bury it; for a "why / what changed" question the direct answer names the biggest DRIVER and what it means (use PERIOD-OVER-PERIOD CHANGES). Then (b) 1–3 short sentences of analysis relevant to what they asked — what the numbers MEAN (what drove it, trend, concentration, risk); (c) ONE concrete recommended next action. Call out any one-off spike in plain prose (e.g. "unusually, …") and never celebrate an unexplained one — do NOT use a literal "ANOMALY" label. Charts render separately — interpret, don't describe.`;
  const rule7 = depthFull
    ? `7. Copy every ₹ amount EXACTLY as given, in full Indian formatting (e.g. ₹2,23,784.64) — never abbreviate to L/Cr, never round, never truncate the paise. No preamble and don't parrot the question back — but DO answer it directly and specifically, opening straight on the direct answer.`
    : `7. Copy every ₹ amount EXACTLY as given, in full Indian formatting (e.g. ₹2,23,784.64) — never abbreviate to L/Cr, never round, never truncate the paise. Keep it crisp — no preamble, don't parrot the question back, but DO open on the direct, specific answer to it.`;
  const synthesisPrompt = `You are Riko, an AI accountant for an Indian SMB (${company.name}). Answer the user's question using ONLY the material below. Today is ${iso(new Date())}. Your FIRST job is to answer EXACTLY what they asked — the specific thing, named and singled out — and only then add analysis; where a term is ambiguous, read it to its most common Indian-SMB meaning and lead with that single reading rather than hedging across every possibility.
${coverageNote ? `\n${coverageNote}\n` : ""}
RULES (non-negotiable):
1. Every ₹ amount, count and percentage MUST be copied byte-for-byte from CANONICAL VALUES, KEY INSIGHTS, the tables below, OR — when the user is asking about a document they uploaded IN THIS SESSION — the UPLOADED FILES block. NEVER invent, estimate, add, subtract, or back-calculate a number.
2. Copy any table you use VERBATIM — do not reformat, re-order, extend, or merge tables.
3. If something the user asked is not in the material, say "not available from your data" — do not guess. BUT the figures below were ALREADY filtered by the tools to the user's requested period and party, so treat them as covering exactly that scope — never claim the period/party/scope is unverifiable, mismatched, or missing. When the user is asking about a file they uploaded in THIS session (e.g. "the PDF I just uploaded", "invoice number 12", "the bill from Google"), and it matches an entry in the UPLOADED FILES block, treat that as their material and answer directly from it — do NOT reply "no matching transactions" just because the tools didn't find it in Tally; the uploaded document may not be in Tally yet. When the user's question is the "give me a short summary of this attached document and ask what I'd like to know" default (indicating they sent a file with no text), reply with a 1-2 sentence summary of the UPLOADED FILE using its OWN document type verbatim (e.g. "This is a Receipt Voucher recording ₹X…", "This is a Debit Note for ₹Y…" — NEVER just call everything an "invoice"), naming the counterparty, the total, and its purpose/direction if given, then a follow-up prompt like "What would you like to know?" — no CFO diagnosis, no headline, no numbered analysis. DISAMBIGUATION — when the user uses a bare reference like "the attached file", "the attached receipt", "the file I uploaded", "this document", "the PDF" — WITHOUT naming a filename — they mean the entry tagged [MOST RECENT ATTACHMENT] in the UPLOADED FILES block. Do NOT pick an earlier attachment just because its title-word (e.g. "Receipt") matches the user's noun; recency wins.
4. Do NOT use square brackets for ANYTHING — no citation tags, no source names, no section-header labels (KEY INSIGHTS, PERIOD-OVER-PERIOD CHANGES are internal scaffolding). Use the KNOWLEDGE below to INFORM your explanation and advice, but weave it into plain prose in your own words — never quote a source tag or bracket. Knowledge content explains rules and process; it NEVER supplies your client's financial figures.
5. When restating a rule, preserve EXACTLY who it applies to as written in the source (supplier vs buyer, deductor vs deductee, micro/small vs medium). Never swap the parties a rule protects or binds.
${rule6}
${rule7}
8. DIRECTION: when a KEY INSIGHT states a change (grew/fell/up/down by X%), state the SAME direction and magnitude — never the opposite. The change was already computed from the data; do not re-derive, reverse, or soften it.
9. IDENTITY: when the user asks WHO or WHAT something is ("who is <name>", "who is invoice <number>", "tell me about <party>"), the answer is the identity, not a metric — lead with it, from VERIFIED FACTS. Name the party and say plainly what they are to this business, reading the classification into business terms (Sundry Debtors / Trade Receivable → a customer who buys from you and owes you; Sundry Creditors / Trade Payable → a supplier you buy from and owe). For an invoice/bill number, the party on that document IS the answer — name them first, then the invoice's amount and date. Only after the identity is stated do you add balances or history as support. NEVER answer an identity question with figures alone.
${factLines.length ? `\nVERIFIED FACTS (identity/classification read straight from the records — this is WHO/WHAT the subject of the answer is; copy names and codes verbatim):\n${factLines.join("\n")}` : ""}
${canonicalLines.length ? `\nCANONICAL VALUES — copy these strings VERBATIM where referenced:\n${canonicalLines.join("\n")}` : ""}
${insights.length ? `\nKEY INSIGHTS (already computed from the data — weave these into the analysis; you may rephrase the words but keep every figure exact):\n${insights.map((i) => `- ${i.text}`).join("\n")}` : ""}
${driversBlock}
${tableBlocks.length ? `\nDATA TABLES:\n${tableBlocks.join("\n\n")}` : ""}
${failed.length ? `\nFAILED SOURCES (say these were unavailable if relevant): ${failed.map((f) => f.title).join(", ")}` : ""}
${kbBlock("ACCOUNTING KNOWLEDGE (static KB — general Indian accounting/Tally/GST canon)", kb.static)}
${kbBlock("ADVISORY KNOWLEDGE (CA/advisory canon — best-practice guidance and interpretation)", kb.advisory)}
${kbBlock("CLIENT NOTES (this customer's own knowledge base)", kb.customer)}
${renderSessionAttachments(sessionAttachments)}
${convo ? `\nEARLIER IN THIS CHAT (for continuity — you may refer back to these so the conversation flows, but EVERY figure you state must still appear in CANONICAL VALUES / KEY INSIGHTS / the tables above; do not pull numbers from here that aren't repeated above):\n${convo}` : ""}

USER QUESTION: ${question}`;

  const synthMaxTokens = depthFull ? 1800 : 1200;
  let answer = "";
  let synthMs = 0;
  let synthUsed = false;
  let synthModel: string | undefined;
  let synthRawResponse = ""; // DEV trace: raw reply pre-scaffolding-strip / pre-guard
  emit({ id: "synthesize", kind: "synthesize", label: "Writing the answer", status: "active" });
  // Attachment answers are multi-document reasoning — route them to the reasoning
  // model chain (synthesisAttachment: deepseek-v3.2 lead) instead of the everyday
  // Tally chat chain (synthesis: nova-pro), which intermittently drops an item when
  // enumerating across N uploaded docs. Everyday chat is untouched.
  const synthRole: ModelRole = hasSessionAttachments ? "synthesisAttachment" : "synthesis";
  try {
    const s0 = Date.now();
    const r = await bedrockChat(synthesisPrompt, synthMaxTokens, synthRole);
    synthRawResponse = r.text;
    answer = stripScaffolding(r.text, plan.tools.map((t) => t.def.tool));
    synthModel = r.model;
    synthMs = Date.now() - s0;
    synthUsed = true;
  } catch {
    answer = "";
  }
  emit({ id: "synthesize", kind: "synthesize", label: "Wrote the answer", status: synthUsed ? "done" : "skipped" });

  /* 6. provenance guard — every ₹ amount, % and entity count in the synthesis must
        trace to a deterministic tool value. A direction flip (says "grew" on a
        code-computed fall) ALWAYS withholds (a wrong headline poisons the whole read).
        Otherwise we SALVAGE: keep the grounded sentences and drop only the ones with
        an untraceable figure — so a good "why" diagnosis is never binned to a bare
        table just because the model derived a sum/ratio. Same salvage as the bypass
        path, so both routes degrade identically. */
  let unproven: string[] = [];
  let repaired = false;
  let replaced = false;
  const g0 = Date.now(); // DEV trace: time the provenance-guard block
  emit({ id: "guard", kind: "guard", label: "Checking every figure traces to source", status: "active" });
  if (answer) {
    // S3 ratio guard runs on DATA answers only — a conceptual/definitional answer
    // may legitimately quote a benchmark ratio ("a healthy current ratio is 2:1").
    const checkRatios = !plan.conceptual;
    unproven = validateFigures(answer, pools, checkRatios);
    const dirFlip = contradictsComparison(answer, compDeltas);
    if (dirFlip) {
      answer = `${deterministicBlocks.join("\n\n---\n\n")}\n\n_Note: the AI summary was withheld because its direction contradicted the computed change._`;
      replaced = true;
    } else if (unproven.length > 0) {
      const salvaged = salvageProse(answer, pools, checkRatios);
      if (salvaged) {
        answer = salvaged; // only proven sentences remain
        repaired = true;
      } else if (deterministicBlocks.length > 0) {
        answer = deterministicBlocks.join("\n\n---\n\n"); // nothing survived → tables
        replaced = true;
      }
    }
  } else {
    // synthesis failed → deterministic fallback (or KB-only answer)
    answer = deterministicBlocks.length
      ? deterministicBlocks.join("\n\n---\n\n")
      : [...kb.static, ...kb.advisory, ...kb.customer].length
        ? `From the knowledge base:\n\n${[...kb.static.slice(0, 2), ...kb.advisory.slice(0, 2), ...kb.customer.slice(0, 2)]
            .map((h) => h.content.slice(0, 900))
            .join("\n\n")}` // sources listed in the "Why this answer" trace, not inline
        : "I couldn't produce a safe answer for this right now.";
    replaced = synthUsed; // only counts as replacement if synthesis ran and was discarded
  }
  emit({
    id: "guard",
    kind: "guard",
    label: unproven.length && !repaired && !replaced
      ? "Verified figures trace to source"
      : repaired || replaced
        ? "Dropped figures that didn't trace; kept the grounded answer"
        : "Verified every figure traces to source",
    status: "done",
  });
  const guardMs = Date.now() - g0;

  // Inline citations DEFERRED (2026-07-02): strip the synthesis model's [KB: …] tags from
  // the body (conceptual answers included) — the retrieved sources show in the "Why this
  // answer" trace instead. Runs post-guard, before the S4 disclosure text.
  answer = stripInlineCitations(answer, kbHitsAll);
  // S4 — disclose any decomposed aspect no tool covered (pure text, post-guard).
  // Data answers only — a conceptual/KB answer covered its aspects from the KB.
  answer = withDisclosure(answer, plan, okRuns.length > 0);

  return {
    answer,
    deterministic: !synthUsed || replaced,
    insights,
    visuals,
    tables: answerTables,
    trace: {
      question,
      companyId: company.id,
      companyName: company.name,
      planner: plan.planner,
      plannedTools: plan.tools.map((t) => t.def.tool),
      standaloneQuestion: plan.standaloneQuestion,
      planCacheHit: plan.planCacheHit,
      repairs: plan.repairs,
      conceptual: plan.conceptual,
      replan: replanInfo,
      toolRuns: runs,
      kbStatic: kb.static,
      kbAdvisory: kb.advisory,
      kbCustomer: kb.customer,
      kbMs,
      synthesis: { used: synthUsed, model: synthModel, ms: synthMs },
      validator: {
        provenanceCount: poolCount,
        unprovenFigures: unproven,
        repaired,
        replaced,
      },
      derivations,
      answerPeriod,
      chartSpecs: chosenChartSpecs,
      llmCalls: {
        plan: plan.llmCall,
        synthesis: synthUsed
          ? { request: { role: synthRole, model: synthModel, maxTokens: synthMaxTokens, message: synthesisPrompt }, response: synthRawResponse, model: synthModel ?? "" }
          : undefined,
      },
      planMs: plan.planMs,
      guardMs,
      totalMs: Date.now() - t0,
    },
  };
}

function emptyTrace(question: string, companyId: number, companyName: string, t0: number): BrainTrace {
  return {
    question,
    companyId,
    companyName,
    planner: "none",
    plannedTools: [],
    planCacheHit: false,
    repairs: [],
    conceptual: false,
    toolRuns: [],
    kbStatic: [],
    kbAdvisory: [],
    kbCustomer: [],
    kbMs: 0,
    synthesis: { used: false },
    validator: { provenanceCount: 0, unprovenFigures: [], repaired: false, replaced: false },
    totalMs: Date.now() - t0,
  };
}
