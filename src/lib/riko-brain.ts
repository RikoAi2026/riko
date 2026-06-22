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

import { rpc, num, iso, scalarOf, resolveLiveCompany } from "./founder-briefing-live";
import { MANUAL_CHAT_TOOLS, type ManualChatTool, type ToolParamSchema } from "./chat-tools.generated";
import { PROCEDURES } from "./procedures";

/* Manual tools keyed by their rpc function name. The schema-driven planner and
 * the generic arg builder look up each function's real IN-arg names + JSON Schema
 * here, so ANY rpc parameter (direction / metric / limit / stock_group / …) is
 * reachable without per-tool code. */
const MANUAL_BY_FN = new Map<string, ManualChatTool>();
for (const mt of MANUAL_CHAT_TOOLS) if (!MANUAL_BY_FN.has(mt.fn)) MANUAL_BY_FN.set(mt.fn, mt);

/* ---------- public types ---------- */

export interface CanonicalValue {
  label: string;      // "Total Sales (May 2026)"
  source: string;     // "get_sales_total.total_sales"
  value: number;      // base units (rupees / count / percent)
  formatted: string;  // "₹78.37L" — copy VERBATIM in synthesis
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
  ms: number;
  ok: boolean;
  rowCount: number;
  error?: string;
  title: string;
  renderedTable?: string;
  summary?: string;
  canonicals: CanonicalValue[];
  insights?: BrainInsight[];
  visuals?: BrainVisual[];
}

export interface KbHit {
  title: string;
  similarity: number;
  content: string;
}

export interface BrainTrace {
  question: string;
  companyId: number;
  companyName: string;
  planner: "pattern" | "llm" | "none";
  plannedTools: string[];
  /** True when the LLM tool selection came from the in-memory plan cache. */
  planCacheHit?: boolean;
  /** Deterministic post-plan corrections applied by repairPlan (e.g. churn→customer_ltv). */
  repairs?: string[];
  conceptual: boolean;
  toolRuns: ToolRun[];
  kbStatic: KbHit[];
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
  /** The window this answer covered (for period follow-ups). */
  answerPeriod?: TurnPeriod;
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
}

export type BrainVisualKind = "bars" | "donut" | "line" | "waterfall" | "stacked";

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
  centerValue?: string;
  centerLabel?: string;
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
  insights: BrainInsight[];
  visuals: BrainVisual[];
  /** set instead of an answer when the user asked to run a procedure/report */
  action?: BrainAction;
  trace: BrainTrace;
}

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
}

const MONTHS = ["january","february","march","april","may","june","july","august","september","october","november","december"];

export function extractBrainPeriod(q: string, now = new Date()): Period {
  const lc = q.toLowerCase();
  const y = now.getFullYear();
  const m = now.getMonth();
  const span = (a: Date, b: Date, label: string, explicit = true): Period => ({ from: iso(a), to: iso(b), label, explicit });
  const monthSpan = (yy: number, mm: number, explicit = true): Period =>
    span(new Date(yy, mm, 1), new Date(yy, mm + 1, 0),
      `${MONTHS[mm][0].toUpperCase()}${MONTHS[mm].slice(1, 3)} ${yy}`, explicit);

  if (/\btoday\b|\baaj\b/.test(lc)) return span(now, now, "today");
  if (/yesterday/.test(lc)) {
    const d = new Date(now); d.setDate(d.getDate() - 1);
    return span(d, d, "yesterday");
  }
  if (/last\s+month|pichh?la\s+mah?ina/.test(lc)) return monthSpan(m === 0 ? y - 1 : y, m === 0 ? 11 : m - 1);
  if (/this\s+month|current\s+month|is\s+mah?ine/.test(lc)) return monthSpan(y, m);
  const lastN = lc.match(/last\s+(\d{1,3})\s+days?/);
  if (lastN) {
    const d = new Date(now); d.setDate(d.getDate() - Number(lastN[1]));
    return span(d, now, `last ${lastN[1]} days`);
  }
  if (/this\s+(fy|financial\s+year|year)|current\s+fy/.test(lc)) {
    const fyStart = m >= 3 ? new Date(y, 3, 1) : new Date(y - 1, 3, 1);
    return span(fyStart, now, `FY ${fyStart.getFullYear()}-${String((fyStart.getFullYear() + 1) % 100).padStart(2, "0")}`);
  }
  if (/last\s+(fy|financial\s+year|year)/.test(lc)) {
    const fyStart = m >= 3 ? new Date(y - 1, 3, 1) : new Date(y - 2, 3, 1);
    return span(fyStart, new Date(fyStart.getFullYear() + 1, 2, 31),
      `FY ${fyStart.getFullYear()}-${String((fyStart.getFullYear() + 1) % 100).padStart(2, "0")}`);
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
    lc.match(/\b(\d{2})\s*-\s*(\d{2})\b/);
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

/* ---------- Indian money formatting (display) ---------- */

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
const COUNT_COL = /(qty|quantity|count|rank|days?_|invoice_count|record_count|months_of)/i;
const COL_PRIORITY = (c: string): number => {
  if (/party|customer|supplier|ledger|name|item|month|label|type/i.test(c)) return 0;
  if (/date/i.test(c)) return 2;
  return 1;
};

interface Rendered {
  table: string;
  summary: string;
  provenance: number[];
}

function renderRows(rows: Record<string, unknown>[], maxRows = 20): Rendered | null {
  if (!rows.length || typeof rows[0] !== "object" || rows[0] === null) return null;
  const cols = Object.keys(rows[0])
    .filter((c) => !HIDE_COLS.test(c))
    .filter((c) => rows.some((r) => r[c] !== null && r[c] !== undefined && r[c] !== ""))
    .sort((a, b) => COL_PRIORITY(a) - COL_PRIORITY(b))
    .slice(0, 7);
  if (!cols.length) return null;

  const provenance: number[] = [];
  const fmtCell = (c: string, v: unknown): string => {
    if (v === null || v === undefined) return "—";
    if (typeof v === "number" || (typeof v === "string" && v !== "" && !isNaN(Number(v)))) {
      const n = Number(v);
      if (COUNT_COL.test(c) && !CURRENCY_COL.test(c)) {
        provenance.push(n);
        return n.toLocaleString("en-IN");
      }
      if (CURRENCY_COL.test(c)) {
        provenance.push(n);
        return fmtINR(n);
      }
      provenance.push(n);
      return String(v);
    }
    if (/date/i.test(c) && typeof v === "string") return v.slice(0, 10);
    return String(v).slice(0, 48);
  };

  const head = cols.map((c) => c.replace(/^p_/, "").replace(/_/g, " ")).join(" | ");
  const sep = cols.map(() => "---").join(" | ");
  const shown = rows.slice(0, maxRows);
  const body = shown.map((r) => cols.map((c) => fmtCell(c, r[c])).join(" | ")).join("\n");
  const more = rows.length > maxRows ? `\n_…and ${rows.length - maxRows} more rows (showing top ${maxRows})._` : "";
  return {
    table: `| ${head} |\n| ${sep} |\n${body.split("\n").map((l) => `| ${l} |`).join("\n")}${more}`,
    summary: `${rows.length} row${rows.length === 1 ? "" : "s"}`,
    provenance,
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
}

interface ToolDef {
  tool: string;
  fn: string;
  title: (a: PlanArgs) => string;
  description: string; // shown to the LLM planner
  match?: RegExp;      // pattern fast-path
  /** JSON Schema of this tool's params (from ai_tool_definitions). When set, the
   *  schema-aware planner lists these params + enums so the LLM can fill any of
   *  them. Auto-attached for every tool whose fn is a manual tool. */
  inputSchema?: ToolParamSchema;
  needsParty?: boolean;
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

const cur = (
  label: string,
  source: string,
  value: number,
  extra?: { role?: CanonicalValue["role"]; entity?: string; hidden?: boolean },
): CanonicalValue =>
  ({ label, source, value, formatted: fmtINR(value), kind: "currency", ...extra });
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

/** A wide window (2000 → today) for trend companions. We can't anchor
 *  trailing-12 to "today" — many Tally books are historical (Bandra
 *  Soap ends Apr 2025), so a year-from-now window returns ZERO rows.
 *  Pull all months; the monthly digest keeps the last 12 WITH data. */
function wideWindow(): Period {
  return { from: "2000-01-01", to: iso(new Date()), label: "recent months", explicit: false };
}

/** An empty near-today window on a historical book widens to all-time (see the
 *  retry in runBrain). This guard keeps explicitly historical asks (window ends in
 *  the past — they have their own data) from being widened. */
function endsNearToday(p?: Period): boolean {
  if (!p) return false;
  const to = Date.parse(p.to);
  return !isNaN(to) && to >= Date.now() - 45 * 864e5;
}

/** True when rows carry NO real data — empty, or every numeric field is 0
 *  (e.g. get_sales_total returns a single ₹0 row for an empty/future month).
 *  Used to widen such windows to where the data actually is, so a bare query
 *  never shows a misleading ₹0 + an alarmist "audit this" synthesis. */
function allRowsZero(rows: Record<string, unknown>[]): boolean {
  if (!rows.length) return true;
  return rows.every((r) =>
    Object.values(r).every((v) => {
      const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" && !isNaN(Number(v)) ? Number(v) : null;
      return n === null || n === 0; // non-numeric (names/dates) ignored; numeric must be 0
    }),
  );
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
            `${last.label}: ${fmtINR(last.value)}, ${mom >= 0 ? "up" : "down"} ${Math.abs(mom).toFixed(0)}% vs ${prev.label}.`,
            last.value),
        );
        const best = pts.reduce((b, p) => (p.value > b.value ? p : b), pts[0]);
        insights.push(ins("target", "neutral", `Best of the last ${pts.length} months: ${best.label} at ${fmtINR(best.value)}.`, best.value));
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
    description: "Top customers ranked by total sales. Defaults to an all-time list for a bare 'top/biggest/best customers' question, but honours an explicitly named period ('top customers in FY22-23', 'best customers last month') by ranking within that window.",
    match: /\b(top|best|biggest|largest)\b.*\b(customers?|clients?|parties|buyers?)\b/i,
    // Honour an explicitly-asked period; otherwise rank all-time. A bare ask
    // must NOT anchor to the default (current, empty) month on historical
    // books — that returned zero customers, which is why the all-time default
    // exists. The asked FY/month flows straight to the date-ranged RPC.
    args: (cid, a) => a.period?.explicit
      ? { p_company_id: cid, p_limit: 10, p_start_date: a.period.from, p_end_date: a.period.to }
      : { p_company_id: cid, p_limit: 10, p_start_date: "2000-01-01", p_end_date: iso(new Date()) },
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
          `Concentration — ${top.party_name} ${fmtINR(topVal)} (${share.toFixed(0)}% of the top ${rs.length} listed).`,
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
    title: (a) => `Ledger sales — ${a.party ?? "party"}`,
    description: "Ledger-level revenue summary for ONE named customer/party — net amount, sales total, credit notes. NOT item or product breakdown. Use party_items for 'what did they buy / top items sold to [party]'.",
    needsParty: true,
    args: (cid, a) => ({
      p_company_id: cid, p_start_date: "2000-01-01", p_end_date: iso(new Date()),
      p_search: a.party ?? "", p_limit: 8, p_offset: 0,
    }),
    digest: (rows) => ({ canonicals: [], rows: asRows(rows) }),
  },
  {
    tool: "party_items",
    fn: "get_party_wise_sold_stock_items",
    title: (a) => `Items sold to ${a.party ?? "party"}`,
    description: "FULL unranked item/SKU breakdown of everything ONE named customer bought over a period — for 'what did [party] buy', 'all items sold to [customer]', 'SKU/product-level sales to [party]'. Returns every stock item with quantity_sold + sales_value. For a RANKED top/worst-N list (even when scoped to a customer) use stock_ranking; for ledger revenue totals (no items) use party_sales.",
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
            `${rs.length} item${rs.length === 1 ? "" : "s"} sold${a.party ? ` to ${a.party}` : ""}${top ? `. Top: ${String(top.stock_item_name ?? "—")} at ${fmtINR(num(top.sales_value))}` : ""}.`,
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
    title: (a) => a.party ? `Items sold to ${a.party}` : "Items sold by party",
    description: "Cross-party item sales — which products/SKUs each customer bought, one row per party + item. Use for 'items sold to each party', 'party-wise product breakdown', or 'item-wise sales across customers'. Optional party filter narrows to one party.",
    args: (cid, a) => genericArgsFor("get_party_wise_sold_stock", cid, a),
    digest: (rows) => ({ canonicals: [], rows: asRows(rows) }),
  },
  {
    tool: "stock_ranking",
    fn: "get_stock_item_ranking",
    // schema-driven: direction (top/worst), metric (sales/quantity/…), limit, party,
    // stock_group, etc. all come from the LLM via inputSchema. No `match` — routes
    // through the schema-aware planner so "worst 5 by quantity" is honoured.
    title: (a) => {
      const dir = a.input?.direction === "asc" ? "Worst" : "Top";
      const n = a.input?.limit != null ? Number(a.input.limit) : 10;
      const by = a.input?.metric === "quantity_sold" ? " by quantity" : "";
      const who = a.party ?? (a.input?.party_name as string | undefined);
      return who ? `${dir} ${n} products sold to ${who}${by}` : `${dir} ${n} products${by}`;
    },
    description: "RANKED top/bottom N products by sales value OR quantity over a period — for 'top/best/highest' or 'worst/bottom/lowest' selling products/items/SKUs ('top 10 products', 'worst 5 by quantity'), honouring the requested count. Also handles customer-scoped rankings ('top products sold to Amazon') via the party filter. Pick this whenever the ask is a RANKING or a top/worst-N list; for the full unranked list of everything ONE customer bought, use party_items.",
    args: (cid, a) => {
      const out = genericArgsFor("get_stock_item_ranking", cid, a);
      // a customer-scoped ranking ("sold to X") splits similar ledgers
      if (out.p_party_name && out.p_party_breakdown == null) out.p_party_breakdown = "ledger";
      return out;
    },
    digest: (rows, a) => {
      const rs = asRows(rows);
      const metric = String(a.input?.metric ?? "sales_value");
      const isQty = metric !== "sales_value";
      const nameOf = (r: Record<string, unknown>) =>
        String(r.stock_item_name ?? r.item_name ?? r.name ?? "—");
      const valOf = (r: Record<string, unknown>) =>
        num(isQty ? (r[metric] ?? r.quantity_sold ?? r.qty) : (r.sales_value ?? r.total_sales ?? r.value));
      const dir = a.input?.direction === "asc" ? "Lowest" : "Top";
      const metricLabel = isQty ? "quantity" : "sales value";
      const fmtVal = (n: number) => (isQty ? n.toLocaleString("en-IN") : fmtINR(n));
      const series = rs.slice(0, 8).map((r) => ({ label: nameOf(r), value: valOf(r) }));
      const total = rs.reduce((s, r) => s + valOf(r), 0);
      // Nothing sold in this scope (e.g. Amazon had no items in FY23-24): the RPC
      // still returns the product catalog at zero. Say "no sales" — don't render a
      // ranking of zeros or let the AI insight fabricate over it.
      if (total === 0) {
        return {
          canonicals: [cur(`Sales${a.party ? ` to ${a.party}` : ""} (${a.period?.label ?? "period"})`, "get_stock_item_ranking.sum", 0)],
          rows: [],
          insights: [ins("info", "neutral",
            `No sales${a.party ? ` to ${a.party}` : ""} in ${a.period?.label ?? "this period"} — every ranked product is zero for this window.`)],
        };
      }
      const insights: BrainInsight[] = rs.length
        ? [ins("info", "neutral",
            `${rs.length} product${rs.length === 1 ? "" : "s"} ranked by ${metricLabel}${rs[0] ? `. ${dir}: ${nameOf(rs[0])} at ${fmtVal(valOf(rs[0]))}` : ""}.`,
            valOf(rs[0] ?? {}))]
        : [];
      const visuals: BrainVisual[] = series.some((s) => s.value > 0)
        ? [{ kind: "bars", title: `${dir} products by ${metricLabel}`, currency: !isQty, series }]
        : [];
      // project to a clean table (the RPC returns ~35 metadata columns)
      const projected = rs.map((r) => ({
        product: nameOf(r),
        stock_group: r.stock_group_name ?? "—",
        quantity_sold: num(r.quantity_sold),
        sales_value: num(r.sales_value ?? r.total_sales ?? r.value),
      }));
      return {
        canonicals: total > 0
          ? [isQty
              ? cnt("Total (ranked products, qty)", "get_stock_item_ranking.sum", total)
              : cur("Total (ranked products)", "get_stock_item_ranking.sum", total)]
          : [],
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
        ins("info", "neutral", `${fmtINR(total)} owed across ${rs.length} ${rs.length === 1 ? "party" : "parties"}.`, total),
      ];
      if (rs.length >= 3 && total > 0) {
        insights.push(ins("concentration", conc > 60 ? "warn" : "neutral",
          `Top 3 parties are ${conc.toFixed(0)}% of receivables (${fmtINR(top3)}) — ${conc > 60 ? "concentration risk if one slips" : "fairly spread"}.`,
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
        ins("info", "neutral", `${fmtINR(total)} payable across ${rs.length} ${rs.length === 1 ? "vendor" : "vendors"}.`, total),
      ];
      if (sorted.length > 0 && total > 0) {
        const top = sorted[0];
        const share = (num(top.outstanding_amount) / total) * 100;
        insights.push(ins("concentration", share > 50 ? "warn" : "neutral",
          `${top.party_name} alone is ${share.toFixed(0)}% of payables (${fmtINR(num(top.outstanding_amount))}).`,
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
    description: "Open receivable bills with days overdue per invoice — use for aging/overdue questions.",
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
          `${fmtINR(over90)} is over 90 days overdue across ${over90Count} bill${over90Count === 1 ? "" : "s"} — at real risk of going bad.`,
          over90));
      }
      if (oldest) {
        insights.push(ins("clock", num(oldest.days_overdue) > 365 ? "bad" : "warn",
          `Oldest open bill: ${fmtINR(num(oldest.outstanding_amount))} from ${oldest.party_name}, ${num(oldest.days_overdue)} days overdue.`,
          num(oldest.outstanding_amount)));
      }
      const open = buckets.reduce((s, b) => s + b.value, 0);
      const visuals: BrainVisual[] = open > 0
        ? [{ kind: "donut", title: "Receivables by age", currency: true,
             centerValue: fmtINR(open), centerLabel: "open",
             series: buckets.filter((b) => b.value > 0) }]
        : [];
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
            ? `Net positive: ${fmtINR(net)} more came in than went out this period.`
            : `Net negative: ${fmtINR(Math.abs(net))} more went out than came in — burning cash.`,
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
            ? `Profitable: ${fmtINR(net)} net (${nm.toFixed(1)}% margin) for ${L}.`
            : `Loss-making: ${fmtINR(net)} net (${nm.toFixed(1)}% margin) for ${L}.`,
          net),
      ];
      if (indirect > 0 || cogs > 0) {
        const bigger = indirect >= cogs ? { n: "indirect expenses", v: indirect } : { n: "cost of goods", v: cogs };
        insights.push(ins("info", "neutral", `Biggest drag on profit: ${bigger.n} at ${fmtINR(bigger.v)}.`, bigger.v));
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
  {
    tool: "money_flow",
    fn: "get_expense_breakdown_by_ledger",
    enrich: { primaryFor: ["profit_loss"], lens: "breakdown" },
    allTime: true,
    title: () => "Where the money goes",
    description: "Expense composition by ledger — where spend goes. Use for money-flow / spend-breakdown / cost-structure questions.",
    match: /\b(money ?flow|where.*(money|cash|spend).*(go|going)|fund ?flow|spend(ing)? breakdown|cost (breakdown|structure)|expense breakdown)\b/i,
    // Wide window: composition across the books, not a single month
    // (a current-month default would be empty on historical data).
    args: (cid) => ({ p_company_id: cid, start_date: "2000-01-01", end_date: iso(new Date()) }),
    digest: (rows) => {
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
          `Biggest cost across your books is ${big.ledger_name} at ${fmtINR(num(big.total_amount))} — ${share.toFixed(0)}% of all-time spend.`,
          num(big.total_amount)));
        const top5 = sorted.slice(0, 5).reduce((s, b) => s + num(b.total_amount), 0);
        insights.push(ins("info", "neutral", `Top 5 ledgers are ${((top5 / total) * 100).toFixed(0)}% of your ${fmtINR(total)} all-time spend across ${sorted.length} ledgers.`, top5));
      }
      const visuals: BrainVisual[] = series.length
        ? [{ kind: "donut", title: "Where the money goes (all-time)", currency: true, centerValue: fmtINR(total), centerLabel: "spend", series }]
        : [];
      return {
        canonicals: [cur("Total expenses (all-time)", "get_expense_breakdown_by_ledger.total_expense", total)],
        rows: top.map((b) => ({ ledger: b.ledger_name, amount: b.total_amount, txns: b.transaction_count })),
        insights, visuals,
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
            `${stale.length} of your top customers have gone quiet — no order in 180+ days. Biggest at risk: ${stale[0].name} (${fmtINR(stale[0].ltv)} lifetime, last order ~${months(stale[0].days)} months ago).`,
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
        insights.push(ins("target", "neutral", `Highest lifetime value: ${top.name} at ${fmtINR(top.ltv)} over ${top.orders} orders.`, top.ltv));
        if (stale.length) {
          insights.push(ins("clock", "warn",
            `${stale.length} of your top customers haven't ordered in 180+ days — the biggest is ${stale[0].name} (${fmtINR(stale[0].ltv)} lifetime, last order ${months(stale[0].days)} months ago). Reactivation target.`,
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
const GENERIC_SKIP_FNS = new Set(["get_calculated_group_ledgers_signed"]);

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

function genericDigest(fn: string): ToolDef["digest"] {
  return (rows) => {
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
      return { canonicals, rows: rs };
    }

    // Otherwise a summable headline becomes the Total — currency preferred, then a
    // named count. NEVER a percent (summing/averaging percentages is meaningless).
    const primary = numeric.find((c) => c.kind === "currency") ?? numeric.find((c) => c.kind === "count" && c.headline) ?? null;
    if (primary) {
      const total = rs.reduce((s, r) => s + (numericCell(r[primary.key]) ?? 0), 0);
      const role = primary.kind === "currency" ? { role: "total" as const } : undefined;
      canonicals.push(genericCanonical(`Total ${labelizeColumn(primary.key)}`, `${fn}.${primary.key}.sum`, total, primary.kind, role));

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
    return { canonicals, rows: rs };
  };
}


for (const t of MANUAL_CHAT_TOOLS) {
  if (CURATED_FNS.has(t.fn) || GENERIC_SKIP_FNS.has(t.fn)) continue; // curated ToolDef wins
  BRAIN_TOOLS.push({
    tool: t.tool,
    fn: t.fn,
    title: (a) => (a.party ? `${t.tool.replace(/_/g, " ")} — ${a.party}` : t.tool.replace(/_/g, " ")),
    description: t.description,
    inputSchema: t.inputSchema,
    args: (cid, a) => buildRpcArgs(t.inArgs, cid, planArgsToInput(a)),
    digest: genericDigest(t.fn),
  });
  CURATED_FNS.add(t.fn); // dedupe the two receivables/payables aliases sharing one fn
}

/* Auto-attach each tool's real JSON Schema (from ai_tool_definitions) to every
 * curated ToolDef whose fn is a manual tool, so the schema-aware planner can list
 * + fill that function's parameters generically — no per-tool schema upkeep. */
for (const def of BRAIN_TOOLS) {
  if (!def.inputSchema && MANUAL_BY_FN.has(def.fn)) def.inputSchema = MANUAL_BY_FN.get(def.fn)!.inputSchema;
}

/* ---------- planning ---------- */

const CONCEPT_RE = /\b(what is|what's the rule|how (do|does|should|to)|why|explain|rule|deadline|due date|last date|section \d|act\b|gst rate|itc|input credit|tds rate|msme|45 ?day|playbook|process for|when (is|are|should|do)|penalt|interest rate|compliance|eligib)\b/i;
const BUSINESS_DATA_RE = /\b(show|list|give|get|what('s| is| are)|how (much|many)|total|compare|top|summar|kitn[ae])\b.*\b(sales|revenue|profit|loss|margin|expense|cash|bank|receivab|payab|outstanding|due|overdue|invoice|bill|voucher|stock|inventory|customer|party|vendor|credit note|payment|receipt)\b/i;

interface Plan {
  tools: { def: ToolDef; args: PlanArgs }[];
  conceptual: boolean;
  planner: "pattern" | "llm" | "none";
  planCacheHit?: boolean;
  /** deterministic post-plan corrections applied by repairPlan */
  repairs?: string[];
  /** set when the LLM router recognised a procedure/report request */
  action?: BrainAction;
}

/* Action catalog for the unified router — the procedures the chat can launch
 * (slug + short description), sourced from the same registry the UI uses. The
 * planner returns ONE of these instead of data tools when the user asks to run
 * a report/workflow, so typos/phrasing ("creat an MIS", "board deck pls") still
 * route correctly. PROCEDURE_SLUGS validates the model's choice. */
const PROCEDURE_SLUGS = new Set(PROCEDURES.map((p) => p.slug));
const ACTION_CATALOG = PROCEDURES.map(
  (p) => `- ${p.slug}: ${p.description.replace(/\s+/g, " ").trim().slice(0, 110)}`,
).join("\n");

const FAST_PATH_TOOLS = new Set(["cash_position", "receivables", "payables", "tds_summary", "credit_notes"]);
const FAST_PATH_COMPLEXITY_RE = /\b(by|per|which|who|drove|vs|versus|compare|trend|month(?:ly)?|product|items?|top|best|worst|bottom|breakdown|why|growth|each|and)\b/i;

/* Intent regexes for the post-plan deterministic validator (repairPlan). These are
 * the SAME signals the old patternPlan band-aids used — relocated from ROUTING to
 * VALIDATION: the LLM proposes the tools, these correct known-dangerous mismatches. */
const CHURN_RE = /\b(churn\w*|retention|dormant|inactive|reactivat\w*|laps(?:e|ed|ing)|slipping|at[\s-]?risk|going (?:to leave|cold|quiet)|about to (?:leave|churn)|might (?:leave|churn|go|drop)|stopped (?:buying|ordering)|haven'?t ordered|gone (?:quiet|cold)|los(?:e|ing)|leaving)\b/i;
const TDS_RE = /\btds\b/i;
const PARTY_SCOPED_ITEM_RE = /\b(sold|supplied|delivered|invoiced)\s+to\b|\bbought\s+by\b|\bwhat\s+did\s+.+\bbuy\b|\bwhich\s+(?:items?|products?|skus?)\s+did\b/i;

function patternPlan(question: string): Plan | null {
  if (FAST_PATH_COMPLEXITY_RE.test(question)) return null;
  const period = extractBrainPeriod(question);
  const hits = BRAIN_TOOLS.filter((t) => FAST_PATH_TOOLS.has(t.tool) && t.match && t.match.test(question));
  if (!hits.length) return null;
  // Regex stays as a thin fast path for simple scalar asks; complex questions
  // go through the LLM planner.
  const picked = hits.slice(0, 1).map((def) => ({ def, args: { period } as PlanArgs }));
  return { tools: picked, conceptual: CONCEPT_RE.test(question), planner: "pattern" };
}

/* DeepSeek R1 everywhere (user call, 12 Jun): the MIS eval scored R1
   highest with zero invented figures, so both the planner and the
   synthesis turn run R1 first. Its on-demand quota is tight and
   US-routed, so a throttle/error falls back to Nova 2 Lite rather
   than dead-ending the answer — the trace records which one served. */
const BRAIN_MODELS = ["deepseek-r1", "nova-2-lite"] as const;

async function bedrockChat(
  message: string,
  maxTokens: number,
): Promise<{ text: string; model: string }> {
  let lastErr: unknown = null;
  for (const model of BRAIN_MODELS) {
    try {
      const res = await fetch("/api/riko/chat/bedrock-chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model, message, context: {}, maxTokens }),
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

/** Indian period signals extractBrainPeriod recognises. Used to decide whether
 *  the user actually NAMED a period; if not (and the model gave no dates), we
 *  default to ALL-TIME rather than the current month, so a no-period ask still
 *  returns real data on historical books. */
const EXPLICIT_PERIOD_RE = /\b(today|aaj|yesterday|last\s+month|pichh?la\s+mah?ina|this\s+month|current\s+month|is\s+mah?ine|last\s+\d{1,3}\s+days?|this\s+(?:fy|financial\s+year|year)|current\s+fy|last\s+(?:fy|financial\s+year|year)|q[1-4]\b|(?:fy|f\.?y\.?|financial\s+year)\s*'?\d{2,4}(?:\s*[-/]\s*'?\d{2,4})?|\b\d{4}\s*[-/]\s*(?:\d{4}|\d{2})\b|\b\d{2}\s*-\s*\d{2}\b|january|february|march|april|may|june|july|august|september|october|november|december)\b/i;

interface PlanToolSpec {
  name?: string;
  input?: Record<string, unknown>;
}

interface CachedPlan {
  tools: PlanToolSpec[];
  conceptual: boolean;
}

const PLAN_CACHE = new Map<string, CachedPlan>();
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
          : wideWindow();
      const party = typeof input.party_name === "string" ? input.party_name : undefined;
      const voucherType = typeof input.voucher_type === "string" ? input.voucher_type : undefined;
      return { def, args: { input, period, party, voucherType } };
    })
    .filter((x): x is { def: ToolDef; args: PlanArgs } => x !== null)
    .slice(0, 3);
}

function extractPartyName(question: string): string | undefined {
  const patterns = [
    /\bwhat\s+did\s+(.+?)\s+buy\b/i,
    /\b(?:sold|supplied|delivered|invoiced)\s+to\s+(.+?)(?:\s+(?:fy|f\.?y\.?|financial\s+year|in|for|during|last|this|by\s+month|monthly)\b|$)/i,
    /\b(?:items?|products?|skus?)\s+(?:sold\s+)?to\s+(.+?)(?:\s+(?:fy|f\.?y\.?|financial\s+year|in|for|during|last|this)\b|$)/i,
    /\bbought\s+by\s+(.+?)(?:\s+(?:fy|f\.?y\.?|financial\s+year|in|for|during|last|this)\b|$)/i,
  ];
  for (const re of patterns) {
    const hit = question.match(re)?.[1]?.trim();
    if (hit) return hit.replace(/[?.!,]+$/g, "").trim();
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

/* Post-plan deterministic validator — the safety net behind the llmPlan prompt
 * rules. The LLM PROPOSES tools; this corrects known-dangerous mismatches using the
 * same intent regexes the old patternPlan band-aids used (relocated routing→validation).
 * Every correction is logged to plan.repairs so testing can SEE which rule fired.
 * Runs after planning, before companion enrichment. */
function repairPlan(plan: Plan, question: string): Plan {
  if (plan.action) return plan;
  const repairs = [...(plan.repairs ?? [])];
  let tools = [...plan.tools];
  const has = (name: string) => tools.some((t) => t.def.tool === name);

  // Churn / "haven't ordered" → last-order recency (customer_ltv), never the
  // revenue ranking ("who's biggest" is the opposite of "who's slipping away").
  if (CHURN_RE.test(question) && has("top_customers") && !has("customer_ltv")) {
    const replacement = makeEntry("customer_ltv", question);
    if (replacement) {
      tools = tools.map((t) => (t.def.tool === "top_customers"
        ? { ...replacement, args: { ...replacement.args, churn: true } }
        : t));
      repairs.push("churn_intent: top_customers -> customer_ltv");
    }
  }

  // A TDS question answers from tds_summary only — never a sales/revenue tool
  // (prevents the "TDS → sales mislabel" failure).
  if (TDS_RE.test(question)) {
    const tds = tools.find((t) => t.def.tool === "tds_summary") ?? makeEntry("tds_summary", question);
    if (tds && (tools.length !== 1 || !has("tds_summary"))) {
      tools = [tds];
      repairs.push("tds_subject: forced tds_summary only");
    }
  }

  // Party-scoped item asks ("what did X buy" / "items sold to X") need the party set;
  // an UNRANKED ask should use party_items, not the party-less product ranking.
  if (PARTY_SCOPED_ITEM_RE.test(question)) {
    const party = extractPartyName(question);
    if (party) {
      const ranked = /\b(top|best|worst|bottom|highest|lowest)\b/i.test(question);
      tools = tools.map((t) => {
        if (!ranked && (t.def.tool === "stock_ranking" || t.def.tool === "party_sold_stock")) {
          const replacement = makeEntry("party_items", question, { party_name: party });
          if (replacement) { repairs.push(`party_item_scope: ${t.def.tool} -> party_items`); return replacement; }
        }
        if ((t.def.needsParty || t.def.tool === "party_items" || t.def.tool === "stock_ranking")
            && !t.args.party && t.args.input?.party_name == null) {
          repairs.push(`party_item_scope: set party_name=${party} on ${t.def.tool}`);
          return withInput(t, { party_name: party });
        }
        return t;
      });
    }
  }

  return { ...plan, tools: dedupePlanTools({ ...plan, tools }).tools, repairs };
}

/** Compact per-tool parameter hint for the planner: schema property names with
 *  their enum values or type, and a * for required ones. This is what lets the
 *  LLM fill direction / metric / limit / stock_group / … for ANY rpc. */
function paramHint(def: ToolDef): string {
  const props = def.inputSchema?.properties;
  if (!props) return "";
  const req = new Set(def.inputSchema?.required ?? []);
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

async function llmPlan(question: string, convo = ""): Promise<Plan> {
  const cacheKey = planCacheKey(question);
  const cached = extractPartyName(question) ? undefined : PLAN_CACHE.get(cacheKey);
  if (cached) {
    return {
      tools: buildPlanEntries(question, cached.tools),
      conceptual: cached.conceptual || CONCEPT_RE.test(question),
      planner: "llm",
      planCacheHit: true,
    };
  }

  const catalog = BRAIN_TOOLS.map(
    (t) => `- ${t.tool}: ${t.description}${t.needsParty ? " (requires party_name)" : ""}${paramHint(t)}`,
  ).join("\n");
  const prompt = `You are a router + planner for an Indian SMB finance assistant. First decide: is the user asking a DATA QUESTION (answer from tools) or do they want to RUN AN ACTION (a multi-step report/workflow)? Then fill the details.

TOOLS — for data questions (each line: name: description | params: name:type-or-enum, where * marks a required param):
${catalog}

ACTIONS — multi-step workflows that produce a report/deliverable or run a task. Pick ONE when the user asks to run / create / generate / prepare / make / draft / build one (tolerate typos and loose phrasing):
${ACTION_CATALOG}

Reply with ONLY a JSON object, no prose — EITHER an action:
{"action":{"slug":"<one slug from ACTIONS>","period":"<period as the user said it, e.g. fy 23-24 / May 2025, or null>"}}
OR data tools:
{"tools":[{"name":"<tool>","input":{<param>:<value>, ...}}],"conceptual":<true if the question also needs rules/process/compliance knowledge>}

RULES:
- If the user wants a report/pack/workflow (MIS, board deck, dunning, bank/GST reconciliation, GST/TDS return, statement of account, audit pack, etc.), return an ACTION with the best-matching slug — even with typos or paraphrase ("creat an mis", "board deck pls", "chase overdue").
- Otherwise answer as a DATA question: pick at most 3 tools; only tools from the list; if NO data tool fits (pure knowledge question), return {"tools":[]}.
- Fill "input" using ONLY that tool's listed params. Use enum values exactly as written. Omit params you don't need.
- Dates: YYYY-MM-DD. Indian financial year = 1 Apr → 31 Mar (FY 2024-25 = 2024-04-01 to 2025-03-31). If the user names NO period, OMIT start_date/end_date (the tool defaults to all-time) — do NOT invent a recent date.
- Ranking: "worst/bottom/lowest" → direction=asc; "top/best/highest" → direction=desc. "by quantity/units" → metric=quantity_sold. Put the requested count in limit ("worst 5" → limit:5).
- Directionality: receivables/overdue_bills = CUSTOMERS who owe US; payables = VENDORS that WE owe. Never swap.
- Churn / dormant / inactive / at-risk / "hasn't ordered" questions must use customer_ltv (last-order recency), NOT top_customers.
- TDS paid / payable / deduction / ledger / challan / MIS questions must use tds_summary, never a sales or revenue tool.
- A question about ONE named customer/party: set party_name and conceptual=true.
- Pick ONLY the tool(s) the user explicitly asked about, up to 3. Do NOT add breakdown/trend/support companions just to be helpful; the system attaches those after planning.
${convo ? `\nCONVERSATION SO FAR (context):\n${convo}\nUse it ONLY to resolve an ELLIPTICAL follow-up — a message that refers back with "that / them / the same / what about … / and … / now by month". For such a follow-up, carry the previous turn's tool/action + party and apply only the new period/party. If THIS message is a COMPLETE question that names its own subject (e.g. "revenue in fy23-24", "break down revenue", "top customers"), plan it FRESH from the tool list — do NOT inherit the previous turn's tool.\n` : ""}
Question: ${JSON.stringify(question)}`;
  try {
    const { text: raw } = await bedrockChat(prompt, 700);
    const jsonText = raw.match(/\{[\s\S]*\}/)?.[0];
    if (!jsonText) throw new Error("no JSON in plan");
    const parsed = JSON.parse(jsonText) as {
      tools?: { name?: string; input?: Record<string, unknown> }[];
      action?: { slug?: string; period?: string | null };
      conceptual?: boolean;
    };
    // Action route wins — the user asked to run a report/workflow. Validate the
    // slug against the real registry so a hallucinated slug can't break launch.
    if (parsed.action && typeof parsed.action.slug === "string" && PROCEDURE_SLUGS.has(parsed.action.slug)) {
      const period = typeof parsed.action.period === "string" && parsed.action.period.trim()
        ? parsed.action.period.trim()
        : undefined;
      return { tools: [], conceptual: false, planner: "llm", action: { type: "procedure", slug: parsed.action.slug, period } };
    }
    const specs = parsed.tools ?? [];
    const tools = buildPlanEntries(question, specs);
    if (tools.length && !hasPartyInput(specs)) {
      PLAN_CACHE.set(cacheKey, { tools: cacheableToolSpecs(specs), conceptual: Boolean(parsed.conceptual) });
    }
    return { tools, conceptual: Boolean(parsed.conceptual) || CONCEPT_RE.test(question), planner: "llm" };
  } catch {
    return { tools: [], conceptual: true, planner: "none" };
  }
}

/* ---------- RAG (two scopes, queried separately, never mixed) ---------- */

export async function queryKb(question: string, tenantId: string, topK = 3): Promise<{ static: KbHit[]; customer: KbHit[] }> {
  const res = await fetch("/api/riko/rag/query", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question, tenantId, topK }),
  });
  if (!res.ok) return { static: [], customer: [] };
  const j = (await res.json()) as { static?: KbHit[]; customer?: KbHit[] };
  return { static: j.static ?? [], customer: j.customer ?? [] };
}

/** "Save to my knowledge base" — customer scope only from the app. */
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

export interface ProvenancePools {
  cur: number[]; // rupee amounts
  pct: number[]; // percentage values (e.g. 31 for "31%")
  cnt: number[]; // integer entity counts
}

function emptyPools(): ProvenancePools {
  return { cur: [], pct: [...STATUTORY_PCT], cnt: [] };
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

/** Returns every ₹ / % / count token in the answer that cannot be
 *  traced to a deterministic tool value. Empty array = fully grounded. */
function validateFigures(answer: string, pools: ProvenancePools): string[] {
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
  return unproven;
}

/** A short, genuinely analytical read of the VERIFIED figures — added to data
 *  answers so they aren't a plain table dump. Grounded strictly in the proven
 *  canonicals/insights and re-checked by the provenance guard; returns "" if it
 *  can't be validated (caller then falls back to the code-computed bullets), so
 *  the exact data is never put at risk. */
async function synthesizeInsight(
  companyName: string,
  question: string,
  canonicalLines: string[],
  insights: BrainInsight[],
  pools: ProvenancePools,
): Promise<string> {
  if (!canonicalLines.length && !insights.length) return "";
  // No positive figures (all-zero / empty result, e.g. "no sales to X in FY23-24")
  // → there is nothing real to interpret; don't fabricate. The deterministic code
  // insight ("No sales …") stands on its own.
  const anyPositive =
    pools.cur.some((v) => v > 0) || pools.cnt.some((v) => v > 0) || pools.pct.some((v) => v > 0 && v !== 100);
  if (!anyPositive) return "";
  const prompt = `You are Riko, a sharp AI accountant for an Indian SMB (${companyName}). The user asked: "${question}".
The VERIFIED figures below were already pulled from their books. Write a short analytical read in THREE labelled lines, plain prose (no tables, no headings beyond the labels), each 1–2 sentences:
The picture: what the numbers actually say (level, mix, what stands out).
What to watch: the one risk or shift a founder might miss (concentration, trend direction, what changed).
The move: one concrete next action.
RULES: Use ONLY the figures below; NEVER invent, estimate, add, subtract or back-calculate a number. ₹ in Indian L/Cr exactly as written. Don't restate the question. If a line has nothing real to say from the figures, omit it. A ₹0 / empty current or future month is just missing data, NEVER an anomaly to "audit" or investigate — never flag it.

VERIFIED FIGURES:
${canonicalLines.join("\n")}${insights.length ? `\n\nCOMPUTED INSIGHTS:\n${insights.map((i) => `- ${i.text}`).join("\n")}` : ""}`;
  try {
    // DeepSeek-R1 is a REASONING model — it spends tokens thinking before the
    // answer, so a low cap truncates the answer mid-sentence. Give it room
    // (the MIS commentary uses 2400 for the same reason).
    const r = await bedrockChat(prompt, 1800);
    const text = r.text.trim();
    if (!text) return "";
    // REPAIR, don't nuke: a rich narrative often restates one number in a form
    // the guard can't trace, which used to drop the WHOLE analysis. Keep the
    // model's labelled parts (one per line) as paragraphs; if a part has an
    // untraceable figure, salvage its clean sentences instead of dropping it.
    // (Empty → caller falls back to the code-computed bullets, so exact data is
    // never at risk.)
    const cleanSentences = (line: string): string =>
      line
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && validateFigures(s, pools).length === 0)
        .join(" ");
    const kept = text
      .split(/\n+/)
      .map((line) => (validateFigures(line, pools).length === 0 ? line.trim() : cleanSentences(line)))
      .filter((line) => line.length > 0);
    return kept.join("\n\n").trim();
  } catch {
    return "";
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
  const tools = plan.tools.filter((t) => (seen.has(t.def.tool) ? false : (seen.add(t.def.tool), true)));
  return { ...plan, tools };
}

/** Build the companion plan-entry for a chosen tool name, scoped to the main
 *  tool's resolved period/party and flagged as a companion. */
function companionEntry(name: string, main: { args: PlanArgs }): { def: ToolDef; args: PlanArgs } | null {
  const def = BRAIN_TOOLS.find((d) => d.tool === name);
  if (!def) return null;
  // all-time helpers keep a wide window; others inherit the asked period.
  const period = isAllTimeTool(name) ? wideWindow() : main.args.period;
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
      bedrockChat(prompt, 64),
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
  if (plan.tools.length === 0) return plan;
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
  const totalRun = okRuns.find((r) => !r.isCompanion && r.canonicals.some((c) => c.role === "total"));
  const total = totalRun?.canonicals.find((c) => c.role === "total")?.value ?? 0;
  const rankRun = okRuns.find((r) => r.isCompanion && r.canonicals.some((c) => c.role === "top1"));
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
  const parts = [`${name} ${fmtINR(top1.value)} of ${fmtINR(total)} (${share.toFixed(1)}% of total)`];
  if (top5 && top5.value > 0 && top5.value <= total * 1.02) {
    parts.push(`top 5 ${fmtINR(top5.value)} (${((top5.value / total) * 100).toFixed(0)}%)`);
  }
  // Tone is a data-driven signal (used for colour), not prose.
  const tone = share > 40 ? "warn" : "neutral";
  // Supersede the companion's "% of the top list" line with this "% of total".
  for (const i of rankRun.insights ?? []) if (i.icon === "concentration") drop.add(i.text);
  return { insights: [ins("concentration", tone, `Concentration — ${parts.join("; ")}.`, top1.value)], drop };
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
}

const CONVOS = new Map<string, BrainTurn[]>();
const MAX_TURNS = 6;

export function resetBrainConversation(conversationId?: string): void {
  if (conversationId) CONVOS.delete(conversationId);
  else CONVOS.clear();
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
  return recent
    .map((t) => {
      const facts = t.canonicals
        .slice(0, 6)
        .map((c) => `${c.label}: ${c.formatted}`)
        .join("; ");
      return `Q: ${t.question}${facts ? `\n   facts shown: ${facts}` : ""}`;
    })
    .join("\n");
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
  const mains = plan.tools.filter((t) => !t.args.isCompanion);
  if (mains.some((t) => isAllTimeTool(t.def.tool))) {
    return { label: "all-time", allTime: true };
  }
  const p = mains.map((t) => t.args.period).find(Boolean);
  if (!p) return undefined;
  return { label: p.label, from: p.from, to: p.to };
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

/** Public entry: resolves recent conversation context, runs the brain,
 *  then records this turn so the NEXT question can refer back. */
export async function askRikoBrain(
  question: string,
  opts?: { conversationId?: string },
): Promise<BrainAnswer> {
  const convoId = opts?.conversationId ?? "_default";
  const recentTurns = getRecentTurns(convoId);
  const result = await runBrain(question, recentTurns);
  // record the proven canonical facts + the window this turn covered, so
  // the next question can refer back (figures AND "what dates was that?").
  const canonicals = result.trace.toolRuns.flatMap((r) => r.canonicals);
  recordTurn(convoId, {
    question,
    canonicals,
    headline: firstSentence(result.answer),
    period: result.trace.answerPeriod,
  });
  return result;
}

async function runBrain(question: string, recentTurns: BrainTurn[]): Promise<BrainAnswer> {
  const t0 = Date.now();
  const convo = convoContext(recentTurns);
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

  /* 1. plan: a narrow regex fast-path answers trivial scalar asks WITHOUT an LLM
        call (patternPlan returns null on any complexity/multi-subject marker);
        everything else goes to the LLM-central planner. Deterministic enrichment
        then keeps companion tools out of the prompt. */
  let plan = patternPlan(question);
  if (!plan) plan = await llmPlan(question, convo);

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

  // Deterministic safety net: correct known-dangerous LLM mis-picks (churn→ltv,
  // TDS≠sales, party-scoped items) BEFORE companions are attached.
  plan = repairPlan(plan, question);
  plan = await enrichPlan(plan, question, convo);
  const answerPeriod = derivePeriod(plan);

  /* 2. execute tools in parallel (20s per tool) */
  const runs: ToolRun[] = await Promise.all(
    plan.tools.map(async ({ def, args }): Promise<ToolRun> => {
      const fnArgs = def.args(company.id, args);
      const started = Date.now();
      const base: Omit<ToolRun, "ok" | "rowCount"> = {
        tool: def.tool, fn: def.fn, args: fnArgs, ms: 0,
        title: def.title(args), canonicals: [], isCompanion: args.isCompanion,
      };
      try {
        let rows: Record<string, unknown>[];
        try {
          rows = await rpc<Record<string, unknown>>(def.fn, fnArgs, 20000);
        } catch (err) {
          // Overloaded Postgres function: a partial arg set matches >1 overload
          // ("function … is not unique"). Re-issue naming the FULL richest-overload
          // signature — the gateway forwards null args, so naming every param
          // resolves to exactly one overload. Fires ONLY on that error, so normal
          // single-overload calls are untouched and defaults elsewhere are intact.
          const manual = MANUAL_BY_FN.get(def.fn);
          if (manual && /is not unique/i.test(err instanceof Error ? err.message : String(err))) {
            // Name every param of the richest overload to resolve the ambiguity,
            // but use each param's SCHEMA DEFAULT where it has one — so e.g.
            // p_limit keeps its default instead of LIMIT NULL (which returns every
            // row); null only for params with no declared default.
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
        // Empty near-today window on a historical book → widen to all-time so the
        // user sees real data instead of a blank the model would be tempted to fill.
        // Fires for ANY date-ranged tool (it sent a start-date arg); explicit
        // historical asks (window ends in the past) and already-wide windows skip.
        const isDated = START_ARGS.some((k) => k in fnArgs);
        // Widen an empty OR all-zero near-today window (e.g. the current/future
        // month a bare query defaulted to) to all-time, so we never show a
        // misleading ₹0. Explicit historical asks (window ends in the past) keep
        // their own data; already-wide windows skip.
        if (allRowsZero(rows) && isDated && endsNearToday(args.period) && args.period?.from !== "2000-01-01") {
          const wide = wideWindow();
          const wideArgs: PlanArgs = {
            ...args,
            period: wide,
            input: { ...(args.input ?? {}), start_date: wide.from, end_date: wide.to },
          };
          const wideRows = await rpc<Record<string, unknown>>(def.fn, def.args(company.id, wideArgs), 20000);
          if (wideRows.length > 0 && !allRowsZero(wideRows)) {
            rows = wideRows;
            effArgs = { ...wideArgs, period: { ...wide, label: "all-time" } };
            widenedNote = `No records for ${args.period?.label ?? "the current period"} — showing all-time results instead.`;
          }
        }
        const digested = def.digest(rows, effArgs);
        if (widenedNote) (digested.insights ??= []).unshift(ins("clock", "neutral", widenedNote));
        const rendered = digested.rows ? renderRows(digested.rows) : null;
        return {
          ...base,
          title: def.title(effArgs),
          ms: Date.now() - started,
          ok: true,
          rowCount: digested.rows?.length ?? rows.length,
          renderedTable: rendered?.table,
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
    }),
  );

  /* 3. RAG — ONLY for knowledge-seeking questions (rules / process /
        compliance, flagged conceptual) or when NO tool matched. A data ask
        whose tools succeeded must NOT pull KB notes: an irrelevant note (e.g.
        "Financial Year Tags" semantically matching "fy22-23") would flip the
        answer onto the synthesis path and make it hedge "not available" over
        correct, already-scoped figures. */
  let kb: { static: KbHit[]; customer: KbHit[] } = { static: [], customer: [] };
  let kbMs = 0;
  if (plan.conceptual || plan.tools.length === 0) {
    const k0 = Date.now();
    kb = await queryKb(question, String(company.id));
    kbMs = Date.now() - k0;
  }

  /* provenance pools: every number deterministic code produced, typed
     so the guard can validate ₹ amounts, percentages and counts each
     against the right evidence. Canonicals carry their own kind; tables
     and insight sentences are harvested. */
  const pools = emptyPools();
  // prior-turn proven facts stay in the pool so a follow-up that restates
  // an earlier figure ("so from that ₹2.24L…") still validates.
  for (const t of recentTurns) {
    for (const c of t.canonicals) {
      if (c.kind === "percent") pools.pct.push(c.value);
      else if (c.kind === "count") pools.cnt.push(c.value);
      else pools.cur.push(c.value);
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

  const okRuns = runs.filter((r) => r.ok);
  const failed = runs.filter((r) => !r.ok);

  /* aggregate code-computed insights + grounded chart specs, and feed
     every figure they carry into the pools so the synthesis model is
     allowed to restate them (it may NOT introduce any others). */
  const insights: BrainInsight[] = okRuns.flatMap((r) => r.insights ?? []);
  const visuals: BrainVisual[] = okRuns.flatMap((r) => r.visuals ?? []);
  for (const v of visuals) {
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
      insights.unshift(ins("clock", months < 6 ? "bad" : "warn",
        `At the recent burn of ${fmtINR(Math.abs(avgNet))}/month, your ${fmtINR(cash)} cash on hand lasts about ${months.toFixed(1)} months.`,
        cash));
    } else if (cash > 0 && avgNet >= 0) {
      insights.unshift(ins("check", "good",
        `Cash-positive recently (avg ${fmtINR(avgNet)}/month coming in), so you're not burning — runway isn't the binding constraint. Cash on hand: ${fmtINR(cash)}.`,
        cash));
    }
  }

  /* Generic cross-tool concentration flag (role-driven; any total + ranking). */
  const cross = deriveCrossToolInsights(okRuns);
  if (cross.insights.length) {
    for (let i = insights.length - 1; i >= 0; i--) if (cross.drop.has(insights[i].text)) insights.splice(i, 1);
    insights.unshift(...cross.insights);
  }

  /* the runway/cross derive may have unshifted a new insight after the first
     harvest — pool every insight sentence's figures so a synthesis
     restatement of them stays proven. (Dupes are harmless.) */
  for (const i of insights) harvestInto(pools, i.text);
  const poolCount = pools.cur.length + pools.pct.length + pools.cnt.length;

  const insightText = insights.length
    ? `\n\n**What this means**\n${insights.map((i) => `- ${i.text}`).join("\n")}`
    : "";

  /* 4. deterministic bypass — pure data ask, all tools rendered/canonical */
  const deterministicBlocks = okRuns.map((r) => {
    const head = `**${r.title}**`;
    const shownCanon = r.canonicals.filter((c) => !c.hidden);
    const canon = shownCanon.length
      ? shownCanon.map((c) => `- **${c.label}:** ${c.formatted}`).join("\n")
      : "";
    const table = r.renderedTable ?? "";
    return [head, canon, table].filter(Boolean).join("\n\n");
  });
  // proven figure lines — fed to BOTH the insight pass and the synthesis turn.
  const canonicalLines = okRuns.flatMap((r) =>
    r.canonicals.map((c) => `- ${c.label} (from ${c.source}): ${c.formatted}`),
  );
  const allRendered = okRuns.length > 0 && okRuns.every((r) => r.renderedTable || r.canonicals.length);
  const noKbNeeded = !plan.conceptual && kb.static.length === 0 && kb.customer.length === 0;

  if (allRendered && noKbNeeded && failed.length === 0) {
    // Genuine AI insight (guarded) above the verified tables — so a data answer
    // reads as analysis, not a dump. Dropped silently if any figure in it can't
    // be traced; the exact figures/tables are never at risk.
    const aiInsight = await synthesizeInsight(company.name, question, canonicalLines, insights, pools);
    const body = deterministicBlocks.join("\n\n---\n\n");
    const answer = aiInsight
      ? `**What this means**\n\n${aiInsight}\n\n---\n\n${body}`
      : `${body}${insightText}`;
    return {
      answer,
      deterministic: true,
      insights,
      visuals,
      trace: {
        ...emptyTrace(question, company.id, company.name, t0),
        planner: plan.planner,
        plannedTools: plan.tools.map((t) => t.def.tool),
        planCacheHit: plan.planCacheHit,
        repairs: plan.repairs,
        conceptual: plan.conceptual,
        toolRuns: runs,
        kbMs,
        synthesis: { used: Boolean(aiInsight) },
        validator: { provenanceCount: poolCount, unprovenFigures: [], repaired: false, replaced: false },
        answerPeriod,
        totalMs: Date.now() - t0,
      },
    };
  }

  /* no tools AND no KB hits on a business-data question → refuse safely */
  if (okRuns.length === 0 && kb.static.length === 0 && kb.customer.length === 0) {
    const refusal = BUSINESS_DATA_RE.test(question)
      ? "I could not pull this from your business data, so I can't answer it safely. Try rephrasing (e.g. \"sales this month\", \"who owes me money\"), or ask me a GST/TDS/Tally process question."
      : "I don't have a data source or knowledge note that covers this yet. You can teach me — save a note to your knowledge base and I'll use it next time.";
    return {
      answer: refusal,
      deterministic: true,
      insights: [],
      visuals: [],
      trace: {
        ...emptyTrace(question, company.id, company.name, t0),
        planner: plan.planner,
        plannedTools: plan.tools.map((t) => t.def.tool),
        planCacheHit: plan.planCacheHit,
        repairs: plan.repairs,
        conceptual: plan.conceptual,
        toolRuns: runs,
        kbMs,
        answerPeriod,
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

  const synthesisPrompt = `You are Riko, an AI accountant for an Indian SMB (${company.name}). Answer the user's question using ONLY the material below. Today is ${iso(new Date())}.

RULES (non-negotiable):
1. Every ₹ amount, count and percentage MUST be copied byte-for-byte from CANONICAL VALUES, KEY INSIGHTS, or the tables below. NEVER invent, estimate, add, subtract, or back-calculate a number.
2. Copy any table you use VERBATIM — do not reformat, re-order, extend, or merge tables.
3. If something the user asked is not in the material, say "not available from your data" — do not guess. BUT the figures below were ALREADY filtered by the tools to the user's requested period and party, so treat them as covering exactly that scope — never claim the period/party/scope is unverifiable, mismatched, or missing.
4. When you use knowledge-base content, cite it inline like [KB: <title>]. Knowledge content explains rules and process; it NEVER supplies your client's financial figures.
5. When restating a rule, preserve EXACTLY who it applies to as written in the source (supplier vs buyer, deductor vs deductee, micro/small vs medium). Never swap the parties a rule protects or binds.
6. Be genuinely insightful, not a data dump. Structure the answer as: (a) ONE direct headline sentence answering the question; (b) 2–4 short sentences of analysis that say what the numbers MEAN — trend direction, concentration, risk, what changed, how it compares — drawing on KEY INSIGHTS; (c) ONE concrete recommended next action the founder can take. Charts render separately, so don't describe them — interpret them.
7. Use ₹ Indian formatting (L/Cr) exactly as given. Keep it crisp — no preamble, no restating the question.
${canonicalLines.length ? `\nCANONICAL VALUES — copy these strings VERBATIM where referenced:\n${canonicalLines.join("\n")}` : ""}
${insights.length ? `\nKEY INSIGHTS (already computed from the data — weave these into the analysis; you may rephrase the words but keep every figure exact):\n${insights.map((i) => `- ${i.text}`).join("\n")}` : ""}
${tableBlocks.length ? `\nDATA TABLES:\n${tableBlocks.join("\n\n")}` : ""}
${failed.length ? `\nFAILED SOURCES (say these were unavailable if relevant): ${failed.map((f) => f.title).join(", ")}` : ""}
${kbBlock("ACCOUNTING KNOWLEDGE (static KB — general Indian accounting/Tally/GST canon)", kb.static)}
${kbBlock("CLIENT NOTES (this customer's own knowledge base)", kb.customer)}
${convo ? `\nEARLIER IN THIS CHAT (for continuity — you may refer back to these so the conversation flows, but EVERY figure you state must still appear in CANONICAL VALUES / KEY INSIGHTS / the tables above; do not pull numbers from here that aren't repeated above):\n${convo}` : ""}

USER QUESTION: ${question}`;

  let answer = "";
  let synthMs = 0;
  let synthUsed = false;
  let synthModel: string | undefined;
  try {
    const s0 = Date.now();
    const r = await bedrockChat(synthesisPrompt, 1200);
    answer = r.text;
    synthModel = r.model;
    synthMs = Date.now() - s0;
    synthUsed = true;
  } catch {
    answer = "";
  }

  /* 6. provenance guard — every ₹ amount, % and entity count in the
        synthesis must trace to a deterministic tool value, or it's
        flagged (≤2 figures) or the summary is replaced wholesale (>2). */
  let unproven: string[] = [];
  let repaired = false;
  let replaced = false;
  if (answer) {
    unproven = validateFigures(answer, pools);
    if (unproven.length > 0) {
      if (deterministicBlocks.length > 0 && unproven.length > 2) {
        // too much drift → replace wholesale with the deterministic render
        answer = `${deterministicBlocks.join("\n\n---\n\n")}\n\n_Note: the AI summary was withheld because ${unproven.length} figures could not be verified against your data._`;
        replaced = true;
      } else {
        const corrections = canonicalLines.length
          ? `\n\n**Verified figures from your data (use these):**\n${canonicalLines.map((l) => l.replace(/ \(from [^)]+\)/, "")).join("\n")}`
          : "";
        answer = `${answer}\n\n_⚠ ${unproven.length} figure(s) in the text above (${unproven.join(", ")}) could not be verified against tool data._${corrections}`;
        repaired = true;
      }
    }
  } else {
    // synthesis failed → deterministic fallback (or KB-only answer)
    answer = deterministicBlocks.length
      ? deterministicBlocks.join("\n\n---\n\n")
      : [...kb.static, ...kb.customer].length
        ? `From the knowledge base:\n\n${[...kb.static.slice(0, 2), ...kb.customer.slice(0, 2)]
            .map((h) => `**[KB: ${h.title}]**\n${h.content.slice(0, 900)}`)
            .join("\n\n")}`
        : "I couldn't produce a safe answer for this right now.";
    replaced = synthUsed; // only counts as replacement if synthesis ran and was discarded
  }

  return {
    answer,
    deterministic: !synthUsed || replaced,
    insights,
    visuals,
    trace: {
      question,
      companyId: company.id,
      companyName: company.name,
      planner: plan.planner,
      plannedTools: plan.tools.map((t) => t.def.tool),
      planCacheHit: plan.planCacheHit,
      repairs: plan.repairs,
      conceptual: plan.conceptual,
      toolRuns: runs,
      kbStatic: kb.static,
      kbCustomer: kb.customer,
      kbMs,
      synthesis: { used: synthUsed, model: synthModel, ms: synthMs },
      validator: {
        provenanceCount: poolCount,
        unprovenFigures: unproven,
        repaired,
        replaced,
      },
      answerPeriod,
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
    kbCustomer: [],
    kbMs: 0,
    synthesis: { used: false },
    validator: { provenanceCount: 0, unprovenFigures: [], repaired: false, replaced: false },
    totalMs: Date.now() - t0,
  };
}
