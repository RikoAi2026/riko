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
   repairs or replaces anything it cannot trace to a tool value.

   Knowledge is two SEPARATE layers, combined only at answer time:
   - static KB  (Indian accounting / GST / TDS / Tally canon, Bedrock
     RAG over pgvector, scope='static')
   - customer KB (this tenant's own notes, scope='customer:{id}')
   Live financial numbers NEVER come from RAG — only from the gateway
   RPCs. RAG supplies rules, deadlines and context, with citations.
   ═══════════════════════════════════════════════════════════════ */

import { rpc, num, iso, scalarOf, resolveLiveCompany } from "./founder-briefing-live";

/* ---------- public types ---------- */

export interface CanonicalValue {
  label: string;      // "Total Sales (May 2026)"
  source: string;     // "get_sales_total.total_sales"
  value: number;      // base units (rupees / count / percent)
  formatted: string;  // "₹78.37L" — copy VERBATIM in synthesis
  kind: "currency" | "count" | "percent";
}

export interface ToolRun {
  tool: string;
  fn: string;
  args: Record<string, unknown>;
  ms: number;
  ok: boolean;
  rowCount: number;
  error?: string;
  title: string;
  renderedTable?: string;
  summary?: string;
  canonicals: CanonicalValue[];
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
  totalMs: number;
}

export interface BrainAnswer {
  answer: string;
  deterministic: boolean; // true = zero LLM creativity in the numbers path
  trace: BrainTrace;
}

/* ---------- period extraction (deterministic, code-side) ---------- */

interface Period {
  from: string; // ISO
  to: string;   // ISO
  label: string;
}

const MONTHS = ["january","february","march","april","may","june","july","august","september","october","november","december"];

export function extractBrainPeriod(q: string, now = new Date()): Period {
  const lc = q.toLowerCase();
  const y = now.getFullYear();
  const m = now.getMonth();
  const span = (a: Date, b: Date, label: string): Period => ({ from: iso(a), to: iso(b), label });
  const monthSpan = (yy: number, mm: number): Period =>
    span(new Date(yy, mm, 1), new Date(yy, mm + 1, 0),
      `${MONTHS[mm][0].toUpperCase()}${MONTHS[mm].slice(1, 3)} ${yy}`);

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
  const named = lc.match(new RegExp(`\\b(${MONTHS.join("|")})\\b(?:\\s+(\\d{4}))?`));
  if (named) {
    const mm = MONTHS.indexOf(named[1]);
    const yy = named[2] ? Number(named[2]) : (mm > m ? y - 1 : y);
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
  return monthSpan(y, m); // default: current month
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

const HIDE_COLS = /(^|_)(id|tally_id|total_count|row_count|result_type|requested_|matched_|contact_number|email)($|_)/i;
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
}

interface ToolDef {
  tool: string;
  fn: string;
  title: (a: PlanArgs) => string;
  description: string; // shown to the LLM planner
  match?: RegExp;      // pattern fast-path
  needsParty?: boolean;
  args: (cid: number, a: PlanArgs) => Record<string, unknown>;
  /** Turn raw rows into canonicals + optionally override the table. */
  digest: (rows: unknown[], a: PlanArgs) => {
    canonicals: CanonicalValue[];
    rows?: Record<string, unknown>[];
    extraProvenance?: number[];
  };
}

const cur = (label: string, source: string, value: number): CanonicalValue =>
  ({ label, source, value, formatted: fmtINR(value), kind: "currency" });
const cnt = (label: string, source: string, value: number): CanonicalValue =>
  ({ label, source, value, formatted: value.toLocaleString("en-IN"), kind: "count" });
const pct = (label: string, source: string, value: number): CanonicalValue =>
  ({ label, source, value, formatted: `${value.toFixed(1)}%`, kind: "percent" });

const asRows = (rows: unknown[]): Record<string, unknown>[] =>
  rows.filter((r): r is Record<string, unknown> => typeof r === "object" && r !== null);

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
      return {
        canonicals: [
          cur(`Total sales (${a.period?.label})`, "get_sales_total.total_sales", num(r.total_sales)),
          cnt(`Invoice count (${a.period?.label})`, "get_sales_total.record_count", num(r.record_count)),
        ],
      };
    },
  },
  {
    tool: "monthly_sales",
    fn: "get_monthly_sales_breakdown",
    title: (a) => `Monthly sales trend (${a.period?.label ?? "period"})`,
    description: "Month-by-month sales breakdown (value, invoice count, average invoice) for a date range.",
    match: /\b(trend|month(ly| by month| wise)|growth|compare months)\b/i,
    args: (cid, a) => ({ p_company_id: cid, p_start_date: a.period!.from, p_end_date: a.period!.to }),
    digest: (rows) => ({ canonicals: [], rows: asRows(rows) }),
  },
  {
    tool: "top_customers",
    fn: "get_top_customers_by_sales",
    title: (a) => `Top customers (${a.period?.label ?? "period"})`,
    description: "Top customers ranked by sales for a date range.",
    match: /\b(top|best|biggest|largest)\b.*\b(customers?|clients?|parties|buyers?)\b/i,
    args: (cid, a) => ({ p_company_id: cid, p_limit: 10, p_start_date: a.period!.from, p_end_date: a.period!.to }),
    digest: (rows) => ({ canonicals: [], rows: asRows(rows) }),
  },
  {
    tool: "party_sales",
    fn: "get_party_wise_sales_paginated",
    title: (a) => `Ledger sales — ${a.party ?? "party"}`,
    description: "Sales for ONE named customer/party (lifetime window). Set party to the customer name.",
    needsParty: true,
    args: (cid, a) => ({
      p_company_id: cid, p_start_date: "2000-01-01", p_end_date: iso(new Date()),
      p_search: a.party ?? "", p_limit: 8, p_offset: 0,
    }),
    digest: (rows) => ({ canonicals: [], rows: asRows(rows) }),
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
      return {
        canonicals: [
          cur("Total receivables", "get_receivables_from_ledger.sum", total),
          cnt("Parties with dues", "get_receivables_from_ledger.count", rs.length),
        ],
        rows: rs
          .sort((a, b) => num(b.outstanding_amount) - num(a.outstanding_amount))
          .map((r) => ({ party_name: r.party_name, outstanding_amount: r.outstanding_amount })),
      };
    },
  },
  {
    tool: "payables",
    fn: "get_payables_from_ledger",
    title: () => "Payables by vendor",
    description: "Who the business owes money to — outstanding payable per vendor (as of today).",
    match: /\b(payab|we owe|owe to|vendor dues|dues to|creditors?)\b/i,
    args: (cid) => ({ p_company_id: cid }),
    digest: (rows) => {
      const rs = asRows(rows);
      const total = rs.reduce((s, r) => s + num(r.outstanding_amount), 0);
      return {
        canonicals: [
          cur("Total payables", "get_payables_from_ledger.sum", total),
          cnt("Vendors owed", "get_payables_from_ledger.count", rs.length),
        ],
        rows: rs
          .sort((a, b) => num(b.outstanding_amount) - num(a.outstanding_amount))
          .map((r) => ({ party_name: r.party_name, outstanding_amount: r.outstanding_amount })),
      };
    },
  },
  {
    tool: "overdue_bills",
    fn: "get_billwise_receivables",
    title: () => "Open bills (bill-wise, by overdue days)",
    description: "Open receivable bills with days overdue per invoice — use for aging/overdue questions.",
    match: /\b(overdue|aging|ageing|oldest|days? (late|overdue)|90 days|bill ?wise)\b/i,
    args: (cid) => ({ p_company_id: cid, p_only_open: true, _limit: 40, _offset: 0 }),
    digest: (rows) => ({
      canonicals: [],
      rows: asRows(rows).sort((a, b) => num(b.days_overdue) - num(a.days_overdue)),
    }),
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
    title: (a) => `Cash flow (${a.period?.label ?? "period"})`,
    description: "Receipts, payments and net cash flow for a date range.",
    match: /\b(cash ?flow|inflow|outflow|receipts? vs payments?)\b/i,
    args: (cid, a) => ({ p_company_id: cid, p_start_date: a.period!.from, p_end_date: a.period!.to }),
    digest: (rows, a) => {
      const r = asRows(rows)[0] ?? {};
      return {
        canonicals: [
          cur(`Receipts (${a.period?.label})`, "get_cash_flow_summary.total_receipts", num(r.total_receipts)),
          cur(`Payments (${a.period?.label})`, "get_cash_flow_summary.total_payments", num(r.total_payments)),
          cur(`Net cash flow (${a.period?.label})`, "get_cash_flow_summary.net_cash_flow", num(r.net_cash_flow)),
        ],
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
      return {
        canonicals: [
          cur(`Revenue (${L})`, "get_profit_and_loss_statement.total_revenue", num(r.total_revenue)),
          cur(`Gross profit (${L})`, "get_profit_and_loss_statement.gross_profit", num(r.gross_profit)),
          pct(`Gross margin (${L})`, "get_profit_and_loss_statement.gross_margin_percent", num(r.gross_margin_percent)),
          cur(`Indirect expenses (${L})`, "get_profit_and_loss_statement.indirect_expenses", num(r.indirect_expenses)),
          cur(`Net profit (${L})`, "get_profit_and_loss_statement.net_profit", num(r.net_profit)),
          pct(`Net margin (${L})`, "get_profit_and_loss_statement.net_margin_percent", num(r.net_margin_percent)),
        ],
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
    description: "Current stock items with quantity and value.",
    match: /\b(stock|inventory|godown|items? in hand|maal)\b/i,
    args: (cid) => ({ p_company_id: cid, p_limit: 20, p_offset: 0 }),
    digest: (rows) => ({ canonicals: [], rows: asRows(rows) }),
  },
];

/* ---------- planning ---------- */

const CONCEPT_RE = /\b(what is|what's the rule|how (do|does|should|to)|why|explain|rule|deadline|due date|last date|section \d|act\b|gst rate|itc|input credit|tds rate|msme|45 ?day|playbook|process for|when (is|are|should|do)|penalt|interest rate|compliance|eligib)\b/i;
const BUSINESS_DATA_RE = /\b(show|list|give|get|what('s| is| are)|how (much|many)|total|compare|top|summar|kitn[ae])\b.*\b(sales|revenue|profit|loss|margin|expense|cash|bank|receivab|payab|outstanding|due|overdue|invoice|bill|voucher|stock|inventory|customer|party|vendor|credit note|payment|receipt)\b/i;

interface Plan {
  tools: { def: ToolDef; args: PlanArgs }[];
  conceptual: boolean;
  planner: "pattern" | "llm" | "none";
}

function patternPlan(question: string): Plan | null {
  const period = extractBrainPeriod(question);
  const hits = BRAIN_TOOLS.filter((t) => t.match && t.match.test(question));
  if (!hits.length) return null;
  // Pattern routing is deliberately narrow: take the 2 most specific hits.
  // Specificity proxy: later regex hits (party/aging) before broad "sales".
  const picked = hits.slice(0, 3).map((def) => ({ def, args: { period } as PlanArgs }));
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

async function llmPlan(question: string): Promise<Plan> {
  const catalog = BRAIN_TOOLS.map(
    (t) => `- ${t.tool}: ${t.description}${t.needsParty ? " (requires \"party\")" : ""}`,
  ).join("\n");
  const prompt = `You are a tool-routing planner for an Indian SMB finance assistant. Map the user's question to data tools.

TOOLS:
${catalog}

Reply with ONLY a JSON object, no prose:
{"tools":[{"name":"<tool>","period":"<as said by user, e.g. last month / May 2026 / this fy, or null>","party":"<party name or null>","voucher_type":"<Payment|Receipt|Purchase|Journal|Contra or null>"}],"conceptual":<true if the question also asks about rules/process/compliance knowledge>}

Rules: pick at most 3 tools; only tools from the list; if NO data tool fits (pure knowledge question), return "tools":[].
Directionality: receivables/overdue_bills = CUSTOMERS who owe US (they pay us); payables = VENDORS that WE owe (we pay them). Never swap these.
Named parties: if the question is about ONE specific customer/party (their sales, history, behaviour, payment habits), use party_sales with "party" set, and set conceptual=true so the client's own notes are also consulted.

Question: ${JSON.stringify(question)}`;
  try {
    const { text: raw } = await bedrockChat(prompt, 400);
    const jsonText = raw.match(/\{[\s\S]*\}/)?.[0];
    if (!jsonText) throw new Error("no JSON in plan");
    const parsed = JSON.parse(jsonText) as {
      tools?: { name?: string; period?: string | null; party?: string | null; voucher_type?: string | null }[];
      conceptual?: boolean;
    };
    const tools = (parsed.tools ?? [])
      .map((t): { def: ToolDef; args: PlanArgs } | null => {
        const def = BRAIN_TOOLS.find((d) => d.tool === t.name);
        if (!def) return null;
        const period = extractBrainPeriod(t.period || question);
        return { def, args: { period, party: t.party ?? undefined, voucherType: t.voucher_type ?? undefined } };
      })
      .filter((x): x is { def: ToolDef; args: PlanArgs } => x !== null)
      .slice(0, 3);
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

/* ---------- provenance validation ---------- */

const FIG_RE = /₹\s*([\d,]+(?:\.\d+)?)\s*(cr|crore|l|lakh|k)?/gi;

function normalizeFigure(numStr: string, suffix?: string): number {
  const base = Number(numStr.replace(/,/g, ""));
  switch ((suffix ?? "").toLowerCase()) {
    case "cr": case "crore": return base * 1e7;
    case "l": case "lakh": return base * 1e5;
    case "k": return base * 1e3;
    default: return base;
  }
}

function proven(value: number, provenance: number[], suffixed: boolean): boolean {
  for (const p of provenance) {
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

function validateFigures(answer: string, provenance: number[]): string[] {
  const unproven: string[] = [];
  for (const m of answer.matchAll(FIG_RE)) {
    const v = normalizeFigure(m[1], m[2]);
    if (v === 0) continue;
    if (!proven(v, provenance, Boolean(m[2]))) unproven.push(m[0]);
  }
  return unproven;
}

/* ---------- the orchestrator ---------- */

export async function askRikoBrain(question: string): Promise<BrainAnswer> {
  const t0 = Date.now();
  const company = await resolveLiveCompany();
  if (!company) {
    return {
      answer: "Live mode is not connected, so I can't pull your business data right now.",
      deterministic: true,
      trace: emptyTrace(question, 0, "", t0),
    };
  }

  /* 1. plan — pattern fast-path first, LLM planner as fallback */
  let plan = patternPlan(question);
  if (!plan) plan = await llmPlan(question);

  /* 2. execute tools in parallel (20s per tool) */
  const runs: ToolRun[] = await Promise.all(
    plan.tools.map(async ({ def, args }): Promise<ToolRun> => {
      const fnArgs = def.args(company.id, args);
      const started = Date.now();
      const base: Omit<ToolRun, "ok" | "rowCount"> = {
        tool: def.tool, fn: def.fn, args: fnArgs, ms: 0,
        title: def.title(args), canonicals: [],
      };
      try {
        const rows = await rpc<Record<string, unknown>>(def.fn, fnArgs, 20000);
        const digested = def.digest(rows, args);
        const rendered = digested.rows ? renderRows(digested.rows) : null;
        return {
          ...base,
          ms: Date.now() - started,
          ok: true,
          rowCount: digested.rows?.length ?? rows.length,
          renderedTable: rendered?.table,
          summary: rendered?.summary,
          canonicals: digested.canonicals,
        };
      } catch (e) {
        return {
          ...base, ms: Date.now() - started, ok: false, rowCount: 0,
          error: e instanceof Error ? e.message : "tool failed",
        };
      }
    }),
  );

  /* 3. RAG — when the question has a knowledge component, when no tool
        fit, or whenever the LLM planner had to be involved (ambiguous
        questions: the tenant's own notes may hold the real answer).
        Pattern-planned data asks skip RAG → bypass stays fast. */
  let kb: { static: KbHit[]; customer: KbHit[] } = { static: [], customer: [] };
  let kbMs = 0;
  if (plan.conceptual || plan.tools.length === 0 || plan.planner !== "pattern") {
    const k0 = Date.now();
    kb = await queryKb(question, String(company.id));
    kbMs = Date.now() - k0;
  }

  /* provenance pool: every number deterministic code produced */
  const provenance: number[] = [];
  for (const r of runs) {
    for (const c of r.canonicals) provenance.push(c.value);
    if (r.renderedTable) {
      // re-collect numbers from the table is lossy; instead rows were
      // formatted through renderRows which pushed into its own pool —
      // simplest robust approach: re-scan the rendered table figures.
      for (const m of r.renderedTable.matchAll(FIG_RE)) {
        provenance.push(normalizeFigure(m[1], m[2]));
      }
      for (const m of r.renderedTable.matchAll(/\|\s*(-?[\d,]+(?:\.\d+)?)\s*(?=\|)/g)) {
        provenance.push(Number(m[1].replace(/,/g, "")));
      }
    }
  }

  const okRuns = runs.filter((r) => r.ok);
  const failed = runs.filter((r) => !r.ok);

  /* 4. deterministic bypass — pure data ask, all tools rendered/canonical */
  const deterministicBlocks = okRuns.map((r) => {
    const head = `**${r.title}**`;
    const canon = r.canonicals.length
      ? r.canonicals.map((c) => `- **${c.label}:** ${c.formatted}`).join("\n")
      : "";
    const table = r.renderedTable ?? "";
    return [head, canon, table].filter(Boolean).join("\n\n");
  });
  const allRendered = okRuns.length > 0 && okRuns.every((r) => r.renderedTable || r.canonicals.length);
  const noKbNeeded = !plan.conceptual && kb.static.length === 0 && kb.customer.length === 0;

  if (allRendered && noKbNeeded && failed.length === 0) {
    const answer = deterministicBlocks.join("\n\n---\n\n");
    return {
      answer,
      deterministic: true,
      trace: {
        ...emptyTrace(question, company.id, company.name, t0),
        planner: plan.planner,
        plannedTools: plan.tools.map((t) => t.def.tool),
        conceptual: plan.conceptual,
        toolRuns: runs,
        kbMs,
        validator: { provenanceCount: provenance.length, unprovenFigures: [], repaired: false, replaced: false },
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
      trace: {
        ...emptyTrace(question, company.id, company.name, t0),
        planner: plan.planner,
        plannedTools: plan.tools.map((t) => t.def.tool),
        conceptual: plan.conceptual,
        toolRuns: runs,
        kbMs,
        totalMs: Date.now() - t0,
      },
    };
  }

  /* 5. synthesis turn — strict renderer persona, canonical values, citations */
  const canonicalLines = okRuns.flatMap((r) =>
    r.canonicals.map((c) => `- ${c.label} (from ${c.source}): ${c.formatted}`),
  );
  const tableBlocks = okRuns
    .filter((r) => r.renderedTable)
    .map((r) => `### ${r.title}\n${r.renderedTable}`);
  const kbBlock = (label: string, hits: KbHit[]) =>
    hits.length
      ? `${label}:\n${hits.map((h) => `[${h.title}] ${h.content.slice(0, 1200)}`).join("\n\n")}`
      : "";

  const synthesisPrompt = `You are Riko, an AI accountant for an Indian SMB (${company.name}). Answer the user's question using ONLY the material below. Today is ${iso(new Date())}.

RULES (non-negotiable):
1. Every ₹ amount, count and percentage MUST be copied byte-for-byte from CANONICAL VALUES or the tables below. NEVER invent, estimate, add, subtract, or back-calculate a number.
2. Copy any table you use VERBATIM — do not reformat, re-order, extend, or merge tables.
3. If something the user asked is not in the material, say "not available from your data" — do not guess.
4. When you use knowledge-base content, cite it inline like [KB: <title>]. Knowledge content explains rules and process; it NEVER supplies your client's financial figures.
5. When restating a rule, preserve EXACTLY who it applies to as written in the source (supplier vs buyer, deductor vs deductee, micro/small vs medium). Never swap the parties a rule protects or binds.
6. Keep it tight: lead with the direct answer, then supporting detail. Use ₹ Indian formatting exactly as given.
${canonicalLines.length ? `\nCANONICAL VALUES — copy these strings VERBATIM where referenced:\n${canonicalLines.join("\n")}` : ""}
${tableBlocks.length ? `\nDATA TABLES:\n${tableBlocks.join("\n\n")}` : ""}
${failed.length ? `\nFAILED SOURCES (say these were unavailable if relevant): ${failed.map((f) => f.title).join(", ")}` : ""}
${kbBlock("ACCOUNTING KNOWLEDGE (static KB — general Indian accounting/Tally/GST canon)", kb.static)}
${kbBlock("CLIENT NOTES (this customer's own knowledge base)", kb.customer)}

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

  /* 6. provenance guard — every ₹ figure must trace to a tool value */
  let unproven: string[] = [];
  let repaired = false;
  let replaced = false;
  if (answer) {
    unproven = validateFigures(answer, provenance);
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
    trace: {
      question,
      companyId: company.id,
      companyName: company.name,
      planner: plan.planner,
      plannedTools: plan.tools.map((t) => t.def.tool),
      conceptual: plan.conceptual,
      toolRuns: runs,
      kbStatic: kb.static,
      kbCustomer: kb.customer,
      kbMs,
      synthesis: { used: synthUsed, model: synthModel, ms: synthMs },
      validator: {
        provenanceCount: provenance.length,
        unprovenFigures: unproven,
        repaired,
        replaced,
      },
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
