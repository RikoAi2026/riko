"use client";

/* ═══════════════════════════════════════════════════════════════
   mis-live — the Monthly MIS Pack's REAL data + AI layer.

   When live mode is configured (the EC2 box / local .env), running
   the Monthly MIS Pack:
   1. pulls actual figures from the migrated AWS backend through the
      /api/riko proxy — P&L (get_profit_and_loss_statement) for the
      anchor month, the prior month and trailing 12; expenses split;
      cash & bank; 90-day cash flow; receivables/payables; top
      customers; the 12-month revenue series;
   2. sends those figures (numbers only, computed in SQL — never by
      the model) to POST /chat/bedrock-chat with model=deepseek-r1
      for the management commentary; falls back to nova-2-lite if R1
      is throttled/slow, and to a no-commentary MIS if both fail;
   3. registers the result per job id — docx-document renders the
      real memo, and the preview pane's Download builds a real .doc.

   Windows anchor to the LAST MONTH WITH SALES (the RDS copy is a
   frozen migration snapshot), same as founder-briefing-live.
   ═══════════════════════════════════════════════════════════════ */

import {
  rpc,
  num,
  iso,
  addDays,
  parseMonthLabel,
  resolveLiveCompany,
} from "./founder-briefing-live";
import { formatINR } from "./data";
import { clientSafe } from "./feature-flags";

/* ---------- row shapes ---------- */

interface MonthlyRow {
  month_label: string;
  total_sales: number;
}
interface PnlRow {
  total_revenue: number;
  total_cogs: number;
  gross_profit: number;
  gross_margin_percent: number;
  indirect_expenses: number;
  net_profit: number;
  net_margin_percent: number;
  revenue_transactions: number;
  opex_transactions: number;
}
interface CashRow {
  total_cash_bank: number;
  cash_in_hand: number;
  bank_accounts: number;
}
interface FlowRow {
  total_payments: number;
  total_receipts: number;
  net_cash_flow: number;
  transaction_count: number;
}
interface ExpRow {
  total_expenses: number;
  direct_expenses: number;
  indirect_expenses: number;
  total_count: number;
}
interface PartyRow {
  party_name: string;
  outstanding_amount: number;
  total_outstanding?: number | null;
}
interface TopCustomerRow {
  party_name: string;
  total_sales: number;
  invoice_count: number;
}

export interface MisPnl {
  revenue: number;
  cogs: number;
  grossProfit: number;
  grossMarginPct: number;
  indirectExpenses: number;
  netProfit: number;
  netMarginPct: number;
  revenueTxns: number;
  opexTxns: number;
}

export interface LiveMis {
  companyId: number;
  companyName: string;
  generatedAt: string;
  /** e.g. "April 2025" — latest month with sales on the books. */
  anchorLabel: string | null;
  prevLabel: string | null;
  dataIsHistorical: boolean;
  pnlMonth: MisPnl | null;
  pnlPrev: MisPnl | null;
  pnlTrailing12: MisPnl | null;
  expensesMonth: { total: number; direct: number; indirect: number; count: number } | null;
  cash: { total: number; inHand: number; bank: number } | null;
  flow90: { receipts: number; payments: number; net: number; txns: number } | null;
  receivables: { total: number; parties: number; top: PartyRow[] } | null;
  payables: { total: number; parties: number; top: PartyRow[] } | null;
  topCustomers: TopCustomerRow[];
  /** Last 6 months of the revenue series, oldest → newest. */
  monthlySeries: { label: string; total: number }[];
  workingCapital: number | null;
  commentary: {
    text: string;
    model: string;
    reasoning: string;
    ms: number;
  } | null;
  errors: string[];
}

/* ---------- per-job registry ---------- */

const REGISTRY = new Map<string, LiveMis>();
export function registerLiveMis(jobId: string, m: LiveMis): void {
  REGISTRY.set(jobId, m);
}
export function getLiveMis(jobId: string): LiveMis | undefined {
  return REGISTRY.get(jobId);
}

/* ---------- helpers ---------- */

const toPnl = (r: PnlRow | undefined): MisPnl | null =>
  r
    ? {
        revenue: num(r.total_revenue),
        cogs: num(r.total_cogs),
        grossProfit: num(r.gross_profit),
        grossMarginPct: num(r.gross_margin_percent),
        indirectExpenses: num(r.indirect_expenses),
        netProfit: num(r.net_profit),
        netMarginPct: num(r.net_margin_percent),
        revenueTxns: num(r.revenue_transactions),
        opexTxns: num(r.opex_transactions),
      }
    : null;

function sumOutstanding(rows: PartyRow[]): number {
  const s = rows.reduce((acc, r) => acc + num(r.outstanding_amount), 0);
  return s !== 0 ? s : num(rows[0]?.total_outstanding);
}
function topParties(rows: PartyRow[], n = 3): PartyRow[] {
  return rows
    .filter((r) => num(r.outstanding_amount) > 0)
    .sort((a, b) => num(b.outstanding_amount) - num(a.outstanding_amount))
    .slice(0, n);
}

type MisPeriodKind = "month" | "quarter" | "fy" | "custom";

interface MisPeriodRange {
  label: string;
  start: Date;
  end: Date;
  kind: MisPeriodKind;
}

const MONTH_INDEX: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

function parseIsoDate(value: string): Date | null {
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  const out = new Date(y, mo, d);
  return out.getFullYear() === y && out.getMonth() === mo && out.getDate() === d ? out : null;
}

function parseNamedDate(value: string): Date | null {
  const m = value.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{4})\b/i);
  if (!m) return null;
  const day = Number(m[1]);
  const month = MONTH_INDEX[m[2].slice(0, 3).toLowerCase()];
  const year = Number(m[3]);
  const out = new Date(year, month, day);
  return out.getFullYear() === year && out.getMonth() === month && out.getDate() === day ? out : null;
}

function displayDate(d: Date): string {
  return `${d.getDate()} ${d.toLocaleString("en-IN", { month: "short" })} ${d.getFullYear()}`;
}

function dateRangeLabel(start: Date, end: Date): string {
  return `${displayDate(start)} to ${displayDate(end)}`;
}

function normalizeYear(value: string): number {
  const y = Number(value);
  return y < 100 ? y + 2000 : y;
}

function parseMisPeriod(period?: string | null): MisPeriodRange | null {
  const raw = period?.trim();
  if (!raw) return null;
  const lc = raw.toLowerCase();

  const isoRange = raw.match(/\b(\d{4}-\d{2}-\d{2})\s+(?:to|and)\s+(\d{4}-\d{2}-\d{2})\b/i);
  if (isoRange) {
    const start = parseIsoDate(isoRange[1]);
    const end = parseIsoDate(isoRange[2]);
    if (start && end && start <= end) {
      return { label: `${iso(start)} to ${iso(end)}`, start, end, kind: "custom" };
    }
  }

  const namedRange = raw.match(
    /\b(\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4})\s+(?:to|and|-)\s+(\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4})\b/i,
  );
  if (namedRange) {
    const start = parseNamedDate(namedRange[1]);
    const end = parseNamedDate(namedRange[2]);
    if (start && end && start <= end) {
      return { label: dateRangeLabel(start, end), start, end, kind: "custom" };
    }
  }

  const fiscalQuarterA = lc.match(/\bq([1-4])\s*(?:fy|financial\s+year)\s*'?(\d{4}|\d{2})(?:\s*[-/]\s*'?(\d{4}|\d{2}))?\b/);
  const fiscalQuarterB = lc.match(/\b(?:fy|financial\s+year)\s*'?(\d{4}|\d{2})(?:\s*[-/]\s*'?(\d{4}|\d{2}))?\s*q([1-4])\b/);
  if (fiscalQuarterA || fiscalQuarterB) {
    const q = Number(fiscalQuarterA?.[1] ?? fiscalQuarterB?.[3]);
    const startYear = normalizeYear(fiscalQuarterA?.[2] ?? fiscalQuarterB?.[1] ?? "");
    const month = 3 + (q - 1) * 3;
    const start = new Date(startYear, month, 1);
    const end = new Date(startYear, month + 3, 0);
    return {
      label: `Q${q} FY ${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`,
      start,
      end,
      kind: "quarter",
    };
  }

  const fyPair =
    lc.match(/\b(?:fy|f\.?y\.?|financial\s+year)\s*'?(\d{4}|\d{2})\s*[-/]\s*'?(\d{4}|\d{2})\b/) ||
    lc.match(/\b(20\d{2})\s*[-/]\s*(\d{4}|\d{2})\b/);
  if (fyPair) {
    const startYear = normalizeYear(fyPair[1]);
    const endYear = normalizeYear(fyPair[2]);
    if (endYear === startYear + 1) {
      return {
        label: `FY ${startYear}-${String(endYear % 100).padStart(2, "0")}`,
        start: new Date(startYear, 3, 1),
        end: new Date(endYear, 2, 31),
        kind: "fy",
      };
    }
  }

  const fySingle = lc.match(/\b(?:fy|f\.?y\.?|financial\s+year)\s*'?(\d{4}|\d{2})\b/);
  if (fySingle) {
    const startYear = normalizeYear(fySingle[1]);
    return {
      label: `FY ${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`,
      start: new Date(startYear, 3, 1),
      end: new Date(startYear + 1, 2, 31),
      kind: "fy",
    };
  }

  const calendarQuarter = raw.match(/\bQ([1-4])\s+(\d{4})\b/i);
  if (calendarQuarter) {
    const q = Number(calendarQuarter[1]);
    const year = Number(calendarQuarter[2]);
    const start = new Date(year, (q - 1) * 3, 1);
    const end = new Date(year, q * 3, 0);
    return { label: `Q${q} ${year}`, start, end, kind: "quarter" };
  }

  const month = parseMonthLabel(raw);
  if (month) {
    return { label: month.pretty, start: month.start, end: month.end, kind: "month" };
  }

  return null;
}

function previousMisRange(period: MisPeriodRange): MisPeriodRange {
  if (period.kind === "month") {
    const start = new Date(period.start.getFullYear(), period.start.getMonth() - 1, 1);
    const end = new Date(period.start.getFullYear(), period.start.getMonth(), 0);
    const parsed = parseMonthLabel(`${start.toLocaleString("en-IN", { month: "long" })} ${start.getFullYear()}`);
    return { label: parsed?.pretty ?? dateRangeLabel(start, end), start, end, kind: "month" };
  }

  if (period.kind === "fy") {
    const startYear = period.start.getFullYear() - 1;
    return {
      label: `FY ${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`,
      start: new Date(startYear, 3, 1),
      end: new Date(startYear + 1, 2, 31),
      kind: "fy",
    };
  }

  if (period.kind === "quarter") {
    const start = new Date(period.start.getFullYear(), period.start.getMonth() - 3, 1);
    const end = new Date(period.start.getFullYear(), period.start.getMonth(), 0);
    return { label: dateRangeLabel(start, end), start, end, kind: "quarter" };
  }

  const inclusiveDays = Math.round((period.end.getTime() - period.start.getTime()) / 86400_000) + 1;
  const end = addDays(period.start, -1);
  const start = addDays(end, 1 - inclusiveDays);
  return { label: dateRangeLabel(start, end), start, end, kind: "custom" };
}

const COMMENTARY_ASK = `Write the management commentary for this Monthly MIS Pack.
Sections, in order:
1. Executive summary — 3 sentences maximum.
2. What moved and why — revenue, gross margin and expenses versus the prior period, with the figures.
3. Working capital & liquidity — the one thing to watch.
4. Three recommendations, ranked by impact, each one line.
Rules: under 320 words; plain prose and dash bullets only (no markdown headers or tables); use ONLY the figures provided; amounts in lakhs/crores.`;

async function fetchCommentary(
  context: Record<string, unknown>,
): Promise<LiveMis["commentary"]> {
  for (const model of ["deepseek-r1", "nova-2-lite"]) {
    const ctrl = new AbortController();
    const t = window.setTimeout(() => ctrl.abort(), 29000);
    const started = Date.now();
    try {
      const res = await fetch("/api/riko/chat/bedrock-chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model, message: COMMENTARY_ASK, context, maxTokens: 2400 }),
        signal: ctrl.signal,
      });
      const j = (await res.json()) as {
        response?: string;
        reasoning?: string;
        model?: string;
      };
      if (res.ok && j.response) {
        return {
          text: j.response.trim(),
          model: j.model ?? model,
          reasoning: j.reasoning ?? "",
          ms: Date.now() - started,
        };
      }
    } catch {
      /* throttled / timed out — try the fallback model */
    } finally {
      window.clearTimeout(t);
    }
  }
  return null;
}

/* ---------- the fetch ---------- */

export async function fetchLiveMis(period?: string): Promise<LiveMis | null> {
  try {
    const company = await resolveLiveCompany();
    if (!company) return null;
    const cid = company.id;

    const errors: string[] = [];
    const safe = async <T,>(label: string, p: Promise<T[]>): Promise<T[] | null> => {
      try {
        return await p;
      } catch (e) {
        errors.push(`${label}: ${e instanceof Error ? e.message : "failed"}`);
        return null;
      }
    };

    const monthly = await safe(
      "monthly sales",
      rpc<MonthlyRow>("get_monthly_sales_data", { p_company_id: cid }),
    );

    /* Requested period from chat; if absent/invalid, keep the old
       prototype behavior and anchor to the latest month with sales. */
    let reportPeriod: MisPeriodRange | null = parseMisPeriod(period);
    let series: { label: string; total: number }[] = [];
    if (monthly?.length) {
      const parsed = monthly
        .map((m) => ({ p: parseMonthLabel(m.month_label), total: num(m.total_sales) }))
        .filter(
          (x): x is { p: NonNullable<ReturnType<typeof parseMonthLabel>>; total: number } =>
            x.p !== null,
        )
        .sort((a, b) => a.p.end.getTime() - b.p.end.getTime());

      if (!reportPeriod) {
        const withSales = parsed.filter((x) => x.total > 0);
        const latest = withSales[withSales.length - 1] ?? parsed[parsed.length - 1];
        if (latest) {
          reportPeriod = {
            label: latest.p.pretty,
            start: latest.p.start,
            end: latest.p.end,
            kind: "month",
          };
        }
      }

      if (reportPeriod) {
        const resolvedPeriod = reportPeriod;
        series = parsed
          .filter((x) => x.p.end.getTime() <= resolvedPeriod.end.getTime())
          .slice(-6)
          .map((x) => ({ label: x.p.pretty, total: x.total }));
      }
    }
    if (!reportPeriod) return null;

    const priorPeriod = previousMisRange(reportPeriod);
    const periodDays = Math.round((reportPeriod.end.getTime() - reportPeriod.start.getTime()) / 86400_000) + 1;
    const trailingStart = periodDays >= 360 ? reportPeriod.start : addDays(reportPeriod.end, -364);

    const [pnlM, pnlP, pnlT, expM, cashRows, flowRows, recvRows, payRows, topCust] =
      await Promise.all([
        safe("P&L (period)", rpc<PnlRow>("get_profit_and_loss_statement", {
          p_company_id: cid, start_date: iso(reportPeriod.start), end_date: iso(reportPeriod.end),
        })),
        safe("P&L (prior period)", rpc<PnlRow>("get_profit_and_loss_statement", {
          p_company_id: cid, start_date: iso(priorPeriod.start), end_date: iso(priorPeriod.end),
        })),
        safe("P&L (trailing 12m)", rpc<PnlRow>("get_profit_and_loss_statement", {
          p_company_id: cid, start_date: iso(trailingStart), end_date: iso(reportPeriod.end),
        })),
        safe("expenses (period)", rpc<ExpRow>("get_expenses_by_date_range", {
          p_company_id: cid, start_date: iso(reportPeriod.start), end_date: iso(reportPeriod.end),
        })),
        safe("cash & bank", rpc<CashRow>("get_cash_bank_breakdown", { p_company_id: cid })),
        safe("cash flow (90d)", rpc<FlowRow>("get_cash_flow_summary", {
          p_company_id: cid, p_start_date: iso(addDays(reportPeriod.end, -89)), p_end_date: iso(reportPeriod.end),
        })),
        safe("receivables", rpc<PartyRow>("get_receivables_from_ledger", { p_company_id: cid })),
        safe("payables", rpc<PartyRow>("get_payables_from_ledger", { p_company_id: cid })),
        safe("top customers", rpc<TopCustomerRow>("get_top_customers_by_sales", {
          p_company_id: cid, p_limit: 5,
          p_start_date: iso(reportPeriod.start), p_end_date: iso(reportPeriod.end),
        })),
      ]);

    const cashRow = cashRows?.[0];
    const cash = cashRow
      ? { total: num(cashRow.total_cash_bank), inHand: num(cashRow.cash_in_hand), bank: num(cashRow.bank_accounts) }
      : null;
    const f = flowRows?.[0];
    const flow90 = f && num(f.transaction_count) > 0
      ? { receipts: num(f.total_receipts), payments: num(f.total_payments), net: num(f.net_cash_flow), txns: num(f.transaction_count) }
      : null;
    const receivables = recvRows
      ? { total: sumOutstanding(recvRows), parties: recvRows.length, top: topParties(recvRows) }
      : null;
    const payables = payRows
      ? { total: sumOutstanding(payRows), parties: payRows.length, top: topParties(payRows) }
      : null;
    const workingCapital =
      cash && receivables && payables ? cash.total + receivables.total - payables.total : null;

    const mis: LiveMis = {
      companyId: cid,
      companyName: company.name,
      generatedAt: new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
      anchorLabel: reportPeriod.label,
      prevLabel: priorPeriod.label,
      dataIsHistorical: Date.now() - reportPeriod.end.getTime() > 45 * 86400_000,
      pnlMonth: toPnl(pnlM?.[0]),
      pnlPrev: toPnl(pnlP?.[0]),
      pnlTrailing12: toPnl(pnlT?.[0]),
      expensesMonth: expM?.[0]
        ? { total: num(expM[0].total_expenses), direct: num(expM[0].direct_expenses), indirect: num(expM[0].indirect_expenses), count: num(expM[0].total_count) }
        : null,
      cash,
      flow90,
      receivables,
      payables,
      topCustomers: (topCust ?? []).map((c) => ({
        party_name: c.party_name, total_sales: num(c.total_sales), invoice_count: num(c.invoice_count),
      })),
      monthlySeries: series,
      workingCapital,
      commentary: null,
      errors,
    };

    /* The model narrates; it never computes. Amounts go in PRE-FORMATTED
       (₹X.XL / ₹X.XCr strings) so the model never converts units itself —
       the MIS eval caught both Nova Pro and R1 slipping a lakh/crore
       conversion when handed raw rupee integers. */
    const F = (v: number) => formatINR(v);
    const FS = (v: number) => formatINR(v, { showSign: true });
    const fmtPnl = (x: MisPnl | null) =>
      x && {
        revenue: F(x.revenue),
        cogs: F(x.cogs),
        gross_profit: FS(x.grossProfit),
        gross_margin: `${x.grossMarginPct}%`,
        indirect_expenses: F(x.indirectExpenses),
        net_profit: FS(x.netProfit),
        net_margin: `${x.netMarginPct}%`,
        sales_invoices: x.revenueTxns,
        expense_vouchers: x.opexTxns,
      };
    mis.commentary = await fetchCommentary({
      company: company.name,
      reporting_period: reportPeriod.label,
      reporting_period_start: iso(reportPeriod.start),
      reporting_period_end: iso(reportPeriod.end),
      prior_period: priorPeriod.label,
      prior_period_start: iso(priorPeriod.start),
      prior_period_end: iso(priorPeriod.end),
      pnl_reporting_period: fmtPnl(mis.pnlMonth),
      pnl_prior_period: fmtPnl(mis.pnlPrev),
      pnl_trailing_12_months: fmtPnl(mis.pnlTrailing12),
      cash_and_bank: mis.cash && F(mis.cash.total),
      cash_flow_90_days: mis.flow90 && {
        receipts: F(mis.flow90.receipts), payments: F(mis.flow90.payments), net: FS(mis.flow90.net),
      },
      receivables: mis.receivables && {
        total: F(mis.receivables.total), parties: mis.receivables.parties,
        largest: mis.receivables.top[0]
          ? `${mis.receivables.top[0].party_name}: ${F(num(mis.receivables.top[0].outstanding_amount))}`
          : null,
      },
      payables: mis.payables && {
        total: F(mis.payables.total), creditors: mis.payables.parties,
        largest: mis.payables.top[0]
          ? `${mis.payables.top[0].party_name}: ${F(num(mis.payables.top[0].outstanding_amount))}`
          : null,
      },
      working_capital: mis.workingCapital !== null ? FS(mis.workingCapital) : null,
      monthly_revenue_series: mis.monthlySeries.map((s) => `${s.label}: ${F(s.total)}`),
      top_customers_reporting_period: mis.topCustomers.map(
        (c) => `${c.party_name}: ${F(c.total_sales)} (${c.invoice_count} invoices)`,
      ),
      note: "Books synced for the requested reporting period; no GST liability, inventory valuation or fixed-asset register in this extract. Amounts are already formatted in lakhs (L) / crores (Cr) — quote them as given, do not convert.",
    });

    return mis;
  } catch {
    return null;
  }
}

/* ---------- derived strings for the finished Job ---------- */

export function liveMisKeyResults(m: LiveMis): { label: string; value: string }[] {
  return [
    { label: `Revenue · ${m.anchorLabel}`, value: m.pnlMonth ? formatINR(m.pnlMonth.revenue) : "—" },
    { label: "Net profit", value: m.pnlMonth ? formatINR(m.pnlMonth.netProfit, { showSign: true }) : "—" },
    { label: "Gross margin", value: m.pnlMonth ? `${m.pnlMonth.grossMarginPct}%` : "—" },
    { label: "Working capital", value: m.workingCapital !== null ? formatINR(m.workingCapital, { showSign: true }) : "—" },
  ];
}

export function liveMisAssumptions(m: LiveMis): string[] {
  const out = [
    clientSafe(`Live numbers: every figure was read at ${m.generatedAt} from the AWS migration copy (RDS, read-only) of ${m.companyName}'s Tally books — computed in SQL, never by a model.`, `Live numbers: every figure was read at ${m.generatedAt} from ${m.companyName}'s Tally books (read-only) — computed in SQL, never by a model.`),
    `This MIS reports ${m.anchorLabel}${m.dataIsHistorical ? " — reconnect the Tally sync if you expected fresher books" : ""}.`,
    clientSafe("P&L lines come from get_profit_and_loss_statement — COGS = ledgers under Direct Expenses, opex = Indirect Expenses, per the ledger grouping.", "P&L lines: COGS = ledgers under Direct Expenses, opex = Indirect Expenses, per the ledger grouping."),
  ];
  if (m.commentary) {
    out.push(
      `Management commentary drafted by ${m.commentary.model} on Amazon Bedrock strictly from the figures shown${m.commentary.model === "deepseek-r1" ? " (its reasoning trace is preserved in the downloaded report's appendix)" : " (DeepSeek R1 was unavailable; fell back)"}.`,
    );
  } else {
    out.push("AI commentary was unavailable on this run (model throttled) — the figures above stand on their own.");
  }
  out.push("No GST liability, inventory valuation or fixed-asset register in this extract — flagged, not estimated.");
  return out;
}

export function liveMisSummary(m: LiveMis): string {
  const p = m.pnlMonth;
  const bits: string[] = [];
  if (p) {
    bits.push(`Revenue ${formatINR(p.revenue)} in ${m.anchorLabel}`);
    bits.push(`gross margin ${p.grossMarginPct}%`);
    bits.push(`net ${formatINR(p.netProfit, { showSign: true })}`);
  }
  if (m.workingCapital !== null) bits.push(`working capital ${formatINR(m.workingCapital, { showSign: true })}`);
  return `${bits.join(" · ")}. Live from the AWS copy of the Tally books at ${m.generatedAt}${m.commentary ? `; commentary by ${m.commentary.model}` : ""}.`;
}

/* ---------- downloadable report (.doc — Word opens styled HTML) ---------- */

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const L = (v: number) => formatINR(v);
const SL = (v: number) => formatINR(v, { showSign: true });

export function buildMisReportHtml(m: LiveMis): string {
  const p = m.pnlMonth;
  const q = m.pnlPrev;
  const t = m.pnlTrailing12;
  const pnlRow = (label: string, a?: number, b?: number, signed = false) =>
    `<tr><td>${label}</td><td class="n">${a !== undefined ? (signed ? SL(a) : L(a)) : "—"}</td><td class="n">${b !== undefined ? (signed ? SL(b) : L(b)) : "—"}</td></tr>`;

  const commentaryHtml = m.commentary
    ? `<h2>Management commentary <span class="tag">${esc(m.commentary.model)} · Amazon Bedrock</span></h2>
       ${m.commentary.text.split(/\n{1,}/).map((para) => `<p>${esc(para)}</p>`).join("\n")}`
    : `<h2>Management commentary</h2><p class="muted">AI commentary was unavailable on this run — the figures stand on their own.</p>`;

  const reasoningHtml =
    m.commentary && m.commentary.reasoning
      ? `<h2>Appendix — model reasoning trace (${esc(m.commentary.model)})</h2>
         <p class="muted">The chain-of-thought the model produced before writing the commentary. Working shown, per Riko's pattern.</p>
         <pre>${esc(m.commentary.reasoning)}</pre>`
      : "";

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Monthly MIS — ${esc(m.companyName)} — ${esc(m.anchorLabel ?? "")}</title>
<style>
  body { font-family: Calibri, Arial, sans-serif; color: #1a1a1a; margin: 32px; font-size: 11pt; }
  h1 { font-size: 17pt; margin: 0 0 2px; } h2 { font-size: 12.5pt; margin: 22px 0 6px; border-bottom: 1px solid #ccc; padding-bottom: 3px; }
  .sub { color: #666; font-size: 9.5pt; margin-bottom: 18px; }
  table { border-collapse: collapse; width: 100%; margin: 8px 0 14px; font-size: 10.5pt; }
  th, td { border: 1px solid #bbb; padding: 5px 8px; text-align: left; }
  th { background: #f0f0f0; } td.n, th.n { text-align: right; font-variant-numeric: tabular-nums; }
  .kpis td { font-size: 12pt; font-weight: bold; } .kpis th { font-weight: normal; color: #555; font-size: 9pt; }
  .tag { font-size: 8.5pt; color: #555; font-weight: normal; border: 1px solid #ccc; padding: 1px 6px; border-radius: 8px; }
  .muted { color: #666; } pre { white-space: pre-wrap; font-size: 8.5pt; color: #444; background: #f7f7f7; border: 1px solid #ddd; padding: 10px; }
  .assume { background: #f2f6fc; border: 1px solid #c9d8ef; padding: 10px 12px; font-size: 9.5pt; }
</style></head><body>
<h1>Monthly MIS Pack — ${esc(m.companyName)}</h1>
<div class="sub">Reporting period: <b>${esc(m.anchorLabel ?? "—")}</b> · prepared by Riko at ${esc(m.generatedAt)} from the live read-only AWS copy of the Tally books · reviewer required</div>

<table class="kpis"><tr>
  <th>Revenue · ${esc(m.anchorLabel ?? "")}</th><th>Gross margin</th><th>Net profit</th><th>Cash &amp; bank</th><th>Working capital</th></tr><tr>
  <td>${p ? L(p.revenue) : "—"}</td><td>${p ? `${p.grossMarginPct}%` : "—"}</td><td>${p ? SL(p.netProfit) : "—"}</td><td>${m.cash ? L(m.cash.total) : "—"}</td><td>${m.workingCapital !== null ? SL(m.workingCapital) : "—"}</td>
</tr></table>

<h2>P&amp;L — ${esc(m.anchorLabel ?? "")} vs ${esc(m.prevLabel ?? "prior period")}</h2>
<table><tr><th>Line</th><th class="n">${esc(m.anchorLabel ?? "This period")}</th><th class="n">${esc(m.prevLabel ?? "Prior period")}</th></tr>
${pnlRow("Revenue", p?.revenue, q?.revenue)}
${pnlRow("COGS (direct expenses)", p?.cogs, q?.cogs)}
${pnlRow("Gross profit", p?.grossProfit, q?.grossProfit, true)}
${pnlRow("Indirect expenses", p?.indirectExpenses, q?.indirectExpenses)}
${pnlRow("Net profit", p?.netProfit, q?.netProfit, true)}
<tr><td>Gross margin</td><td class="n">${p ? `${p.grossMarginPct}%` : "—"}</td><td class="n">${q ? `${q.grossMarginPct}%` : "—"}</td></tr>
<tr><td>Net margin</td><td class="n">${p ? `${p.netMarginPct}%` : "—"}</td><td class="n">${q ? `${q.netMarginPct}%` : "—"}</td></tr></table>
${t ? `<p class="muted">Trailing 12 months: revenue ${L(t.revenue)} · gross margin ${t.grossMarginPct}% · net ${SL(t.netProfit)} across ${t.revenueTxns.toLocaleString("en-IN")} sales vouchers.</p>` : ""}

<h2>Revenue trend (last ${m.monthlySeries.length} months)</h2>
<table><tr><th>Month</th><th class="n">Revenue</th></tr>
${m.monthlySeries.map((s) => `<tr><td>${esc(s.label)}</td><td class="n">${L(s.total)}</td></tr>`).join("\n")}</table>

<h2>Working capital &amp; liquidity</h2>
<table><tr><th>Item</th><th class="n">Amount</th></tr>
<tr><td>Cash &amp; bank${m.cash ? ` (in hand ${L(m.cash.inHand)} · bank ${L(m.cash.bank)})` : ""}</td><td class="n">${m.cash ? L(m.cash.total) : "—"}</td></tr>
<tr><td>Receivables${m.receivables ? ` (${m.receivables.parties} parties)` : ""}</td><td class="n">${m.receivables ? L(m.receivables.total) : "—"}</td></tr>
<tr><td>Payables${m.payables ? ` (${m.payables.parties} creditors)` : ""}</td><td class="n">${m.payables ? `(${L(m.payables.total)})` : "—"}</td></tr>
<tr><td><b>Net working capital</b></td><td class="n"><b>${m.workingCapital !== null ? SL(m.workingCapital) : "—"}</b></td></tr></table>
${m.flow90 ? `<p class="muted">Cash flow, 90 days to ${esc(m.anchorLabel ?? "")}: ${L(m.flow90.receipts)} in · ${L(m.flow90.payments)} out · net ${SL(m.flow90.net)} across ${m.flow90.txns.toLocaleString("en-IN")} vouchers.</p>` : ""}
${m.receivables?.top.length ? `<p class="muted">Largest debtors: ${m.receivables.top.map((r) => `${esc(r.party_name)} ${L(num(r.outstanding_amount))}`).join(" · ")}.</p>` : ""}
${m.payables?.top.length ? `<p class="muted">Largest creditors: ${m.payables.top.map((r) => `${esc(r.party_name)} ${L(num(r.outstanding_amount))}`).join(" · ")}.</p>` : ""}

${m.topCustomers.length ? `<h2>Top customers — reporting period</h2>
<table><tr><th>Customer</th><th class="n">Sales</th><th class="n">Invoices</th></tr>
${m.topCustomers.map((c) => `<tr><td>${esc(c.party_name)}</td><td class="n">${L(c.total_sales)}</td><td class="n">${c.invoice_count}</td></tr>`).join("\n")}</table>` : ""}

${commentaryHtml}

<h2>Here's what I assumed</h2>
<div class="assume"><ul>${liveMisAssumptions(m).map((a) => `<li>${esc(a)}</li>`).join("\n")}</ul></div>

${reasoningHtml}

${clientSafe(
  `<p class="muted" style="margin-top:24px;border-top:1px solid #ccc;padding-top:8px;">Prepared by Riko · figures from API Gateway → Lambda rpc-api → RDS (functions: get_profit_and_loss_statement, get_monthly_sales_data, get_expenses_by_date_range, get_cash_bank_breakdown, get_cash_flow_summary, get_receivables_from_ledger, get_payables_from_ledger, get_top_customers_by_sales)${m.commentary ? ` · commentary via POST /chat/bedrock-chat (${esc(m.commentary.model)})` : ""}.</p>`,
  `<p class="muted" style="margin-top:24px;border-top:1px solid #ccc;padding-top:8px;">Prepared by Riko · figures read live from your Tally books (read-only).</p>`,
)}
</body></html>`;
}

/** The workbook as Excel-openable HTML tables (.xls) — one stacked
 *  sheet carrying every LIVE table: summary, P&L (month/prior/T12),
 *  revenue trend, working capital, top customers, assumptions. */
export function buildMisWorkbookHtml(m: LiveMis): string {
  const p = m.pnlMonth;
  const q = m.pnlPrev;
  const t = m.pnlTrailing12;
  const F = (v: number) => formatINR(v);
  const FS = (v: number) => formatINR(v, { showSign: true });
  const row = (cells: (string | number)[]) =>
    `<tr>${cells.map((c, i) => `<td${i > 0 ? ' style="text-align:right"' : ""}>${esc(String(c))}</td>`).join("")}</tr>`;
  const head = (cells: string[]) =>
    `<tr>${cells.map((c) => `<th style="background:#f0f0f0;text-align:left">${esc(c)}</th>`).join("")}</tr>`;
  const section = (title: string, table: string) =>
    `<h2 style="font-size:13pt">${esc(title)}</h2><table border="1" style="border-collapse:collapse;font-size:10pt" cellpadding="5">${table}</table>`;

  return `<html><head><meta charset="utf-8"></head><body style="font-family:Calibri,Arial,sans-serif">
<h1 style="font-size:15pt">Monthly MIS Workbook — ${esc(m.companyName)} — ${esc(m.anchorLabel ?? "")}</h1>
<p style="color:#666;font-size:9pt">Prepared by Riko at ${esc(m.generatedAt)} · live read-only AWS copy of the Tally books · reviewer required. Bridges (CM1/CM2/EBITDA) and trial-balance tie-outs are not included: no spend-classification or trial-balance source exists in this extract — flagged, not estimated.</p>
${section(`P&L — ${m.anchorLabel} vs ${m.prevLabel ?? "prior"} vs trailing 12`,
  head(["Line", m.anchorLabel ?? "Month", m.prevLabel ?? "Prior", "Trailing 12m"]) +
  row(["Revenue", p ? F(p.revenue) : "—", q ? F(q.revenue) : "—", t ? F(t.revenue) : "—"]) +
  row(["Sales vouchers", p?.revenueTxns ?? "—", q?.revenueTxns ?? "—", t?.revenueTxns ?? "—"]) +
  row(["COGS", p ? F(p.cogs) : "—", q ? F(q.cogs) : "—", t ? F(t.cogs) : "—"]) +
  row(["Gross profit", p ? FS(p.grossProfit) : "—", q ? FS(q.grossProfit) : "—", t ? FS(t.grossProfit) : "—"]) +
  row(["Gross margin", p ? `${p.grossMarginPct}%` : "—", q ? `${q.grossMarginPct}%` : "—", t ? `${t.grossMarginPct}%` : "—"]) +
  row(["Indirect expenses", p ? F(p.indirectExpenses) : "—", q ? F(q.indirectExpenses) : "—", t ? F(t.indirectExpenses) : "—"]) +
  row(["Net profit", p ? FS(p.netProfit) : "—", q ? FS(q.netProfit) : "—", t ? FS(t.netProfit) : "—"]) +
  row(["Net margin", p ? `${p.netMarginPct}%` : "—", q ? `${q.netMarginPct}%` : "—", t ? `${t.netMarginPct}%` : "—"]))}
${section(`Revenue trend (last ${m.monthlySeries.length} months)`,
  head(["Month", "Revenue"]) + m.monthlySeries.map((s) => row([s.label, F(s.total)])).join(""))}
${section("Working capital & liquidity",
  head(["Item", "Amount"]) +
  row([`Cash & bank${m.cash ? ` (in hand ${F(m.cash.inHand)} / bank ${F(m.cash.bank)})` : ""}`, m.cash ? F(m.cash.total) : "—"]) +
  row([`Receivables (${m.receivables?.parties ?? 0} parties)`, m.receivables ? F(m.receivables.total) : "—"]) +
  row([`Payables (${m.payables?.parties ?? 0} creditors)`, m.payables ? `(${F(m.payables.total)})` : "—"]) +
  row(["Net working capital", m.workingCapital !== null ? FS(m.workingCapital) : "—"]) +
  (m.flow90 ? row([`Cash flow 90d to ${m.anchorLabel} (${m.flow90.txns} vouchers)`, `${F(m.flow90.receipts)} in / ${F(m.flow90.payments)} out / net ${FS(m.flow90.net)}`]) : ""))}
${m.topCustomers.length ? section("Top customers — reporting period",
  head(["Customer", "Sales", "Invoices"]) + m.topCustomers.map((c) => row([c.party_name, F(c.total_sales), c.invoice_count])).join("")) : ""}
${section("Here's what I assumed", liveMisAssumptions(m).map((a) => row([a])).join(""))}
</body></html>`;
}

function downloadBlob(html: string, filename: string, mime: string): string {
  const blob = new Blob(["﻿", html], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  return filename;
}

/** Trigger a real download of the live workbook as Excel-openable .xls. */
export function downloadMisWorkbook(m: LiveMis): string {
  const filename = `${m.companyName.replace(/[^a-z0-9]+/gi, "-")}-Monthly-MIS-Workbook-${(m.anchorLabel ?? "report").replace(/\s+/g, "-")}.xls`;
  return downloadBlob(buildMisWorkbookHtml(m), filename, "application/vnd.ms-excel");
}

/** Trigger a real browser download of the MIS as a Word-openable .doc. */
export function downloadMisReport(m: LiveMis): string {
  const filename = `${m.companyName.replace(/[^a-z0-9]+/gi, "-")}-Monthly-MIS-${(m.anchorLabel ?? "report").replace(/\s+/g, "-")}.doc`;
  const blob = new Blob(["﻿", buildMisReportHtml(m)], { type: "application/msword" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  return filename;
}
