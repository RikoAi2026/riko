"use client";

/* ═══════════════════════════════════════════════════════════════
   reports-live — data source for the Reports module (P&L + Balance Sheet).

   Reads Tally's OWN computed reports, synced by the desktop connector
   (extract-financials.ps1) into tally_financial_snapshots + _lines for the
   five standard periods: This Month, Last Month, This Quarter, This Year,
   Last Year. Default = This Year. Each snapshot carries the full group
   hierarchy (level 0 = group, level 1 = ledger) exactly as Tally reports it,
   so every group is present and figures (incl. stock/COGS) match Tally.

   Gateway RPCs:
     - get_financial_snapshots(p_company_id)            → which periods exist + totals
     - get_financial_snapshot_lines(company, type, key) → the group/ledger lines
   ═══════════════════════════════════════════════════════════════ */

import { useCallback, useEffect, useRef, useState } from "react";
import { rpc, num, iso, addDays, parseMonthLabel } from "./founder-briefing-live";
import { useLiveMode, useLiveCompany } from "./live-data";
import { type ExpenseLedger } from "./dashboard-live";

export type ReportType = "profit_and_loss" | "balance_sheet";

export const PERIODS = [
  { key: "this_month", label: "This Month" },
  { key: "last_month", label: "Last Month" },
  { key: "this_quarter", label: "This Quarter" },
  { key: "this_year", label: "This Year" },
  { key: "last_year", label: "Last Year" },
] as const;
export type PeriodKey = (typeof PERIODS)[number]["key"];
export const DEFAULT_PERIOD: PeriodKey = "this_year";

/** Window for a report period, computed deterministically from `asOf` so the
    picker ALWAYS has a window — even for periods with no synced snapshot (without
    this the rich reports silently fall back to a default FY and ignore the
    picker). `asOf` is the company's LATEST data month-end (not calendar today),
    so "This Year/Month/Quarter" track the most recent books rather than going
    empty when a company is behind on sync. Mirrors the server's p_period_key
    semantics: India FY (Apr–Mar) for this_year/last_year, calendar quarter/months
    otherwise. The current-period end is `asOf` itself. */
export function computePeriodWindow(
  key: PeriodKey,
  asOf: Date = new Date(),
): { from: string; to: string } {
  const y = asOf.getFullYear();
  const m = asOf.getMonth(); // 0-indexed; April = 3
  const fyStart = m >= 3 ? y : y - 1; // India FY starts in April
  let from: Date;
  let to: Date;
  switch (key) {
    case "this_month":
      from = new Date(y, m, 1);
      to = asOf;
      break;
    case "last_month":
      from = new Date(y, m - 1, 1);
      to = new Date(y, m, 0); // day 0 = last day of previous month
      break;
    case "this_quarter":
      from = new Date(y, Math.floor(m / 3) * 3, 1);
      to = asOf;
      break;
    case "last_year":
      from = new Date(fyStart - 1, 3, 1); // Apr 1, prior FY
      to = new Date(fyStart, 2, 31); // Mar 31, prior FY
      break;
    case "this_year":
    default:
      from = new Date(fyStart, 3, 1); // Apr 1, current FY
      to = asOf;
      break;
  }
  return { from: iso(from), to: capWindowEnd(iso(to)) };
}

/* ── Data anchor: a company's latest month-end WITH sales, so the period windows
   track the most recent books (matches the dashboard) instead of calendar today.
   Cached per company; null = unknown/none (callers fall back to today). ── */
const anchorCache = new Map<number, string | null>();
const anchorPending = new Set<number>();
const anchorSubs = new Set<() => void>();

async function fetchDataAnchor(cid: number): Promise<void> {
  if (anchorCache.has(cid) || anchorPending.has(cid)) return;
  anchorPending.add(cid);
  try {
    const rows = await rpc<{ month_label: string; total_sales: number }>(
      "get_monthly_sales_data",
      { p_company_id: cid },
    ).catch(() => []);
    const latest = rows
      .map((r) => ({ end: parseMonthLabel(r.month_label)?.end ?? null, total: num(r.total_sales) }))
      .filter((x): x is { end: Date; total: number } => x.end !== null && x.total > 0)
      .sort((a, b) => a.end.getTime() - b.end.getTime())
      .pop();
    anchorCache.set(cid, latest ? iso(latest.end) : null);
  } finally {
    anchorPending.delete(cid);
    anchorSubs.forEach((f) => f());
  }
}

/** The company's latest data month-end (or null while loading / no sales). */
function useDataAnchor(): Date | null {
  const live = useLiveMode();
  const cid = useLiveCompany();
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    anchorSubs.add(bump);
    return () => {
      anchorSubs.delete(bump);
    };
  }, []);
  useEffect(() => {
    if (live) void fetchDataAnchor(cid);
  }, [live, cid]);
  const v = anchorCache.get(cid);
  return v ? new Date(v) : null;
}

export interface ReportPeriod {
  key: string;
  label: string;
  from?: string;
  to?: string;
  hasPnl: boolean;
  hasBs: boolean;
}

export interface ReportHeader {
  periodFrom: string | null;
  periodTo: string | null;
  totalAssets: number | null;
  totalLiabilities: number | null;
  difference: number | null;
  grossProfit: number | null;
  netProfit: number | null;
  sales: number | null;
  closingStock: number | null;
}

export interface ReportLedger {
  name: string;
  amount: number; // signed (Tally convention)
  display: number; // absolute
}
export interface ReportGroup {
  name: string;
  side: string | null; // 'asset'|'liability' (BS) | 'income'|'expense' (P&L, sign-based)
  amount: number; // signed
  display: number; // absolute
  lines: ReportLedger[];
}

export interface ReportsModule {
  isLive: boolean | null;
  periods: ReportPeriod[];
  selectedKey: string;
  setSelectedKey: (k: string) => void;
  report: ReportType;
  setReport: (r: ReportType) => void;
  header: ReportHeader | null;
  groups: ReportGroup[] | null;
  available: boolean; // does a snapshot exist for the current report+period
  loading: boolean;
  error: string | null;
}

interface RawHeader {
  report_type: string;
  period_key: string;
  period_from: string;
  period_to: string;
  total_assets: unknown;
  total_liabilities: unknown;
  difference_in_opening: unknown;
  gross_profit: unknown;
  net_profit: unknown;
  sales: unknown;
  closing_stock: unknown;
}
interface RawLine {
  level: number;
  sort_order: number;
  line_name: string;
  line_kind: string;
  side: string | null;
  amount: unknown;
  display_amount: unknown;
}

/* ── group reconstruction: level-0 starts a group, level-1 nests under it ── */
function buildGroups(rows: RawLine[]): ReportGroup[] {
  const groups: ReportGroup[] = [];
  let cur: ReportGroup | null = null;
  for (const l of [...rows].sort((a, b) => a.sort_order - b.sort_order)) {
    if (l.level === 0) {
      cur = { name: l.line_name, side: l.side, amount: num(l.amount), display: num(l.display_amount), lines: [] };
      groups.push(cur);
    } else {
      const led: ReportLedger = { name: l.line_name, amount: num(l.amount), display: num(l.display_amount) };
      if (cur) cur.lines.push(led);
      else groups.push({ name: l.line_name, side: l.side, amount: led.amount, display: led.display, lines: [] });
    }
  }
  return groups;
}

const headerOf = (h: RawHeader | undefined): ReportHeader => ({
  periodFrom: h?.period_from ?? null,
  periodTo: h?.period_to ?? null,
  totalAssets: h ? num(h.total_assets) : null,
  totalLiabilities: h ? num(h.total_liabilities) : null,
  difference: h ? num(h.difference_in_opening) : null,
  grossProfit: h ? num(h.gross_profit) : null,
  netProfit: h ? num(h.net_profit) : null,
  sales: h ? num(h.sales) : null,
  closingStock: h ? num(h.closing_stock) : null,
});

/* ── caches ── */
const headersCache = new Map<number, RawHeader[]>();
const linesCache = new Map<string, ReportGroup[]>();
const lk = (cid: number, rt: string, pk: string) => `${cid}:${rt}:${pk}`;

export function useReportsModule(): ReportsModule {
  const live = useLiveMode();
  const cid = useLiveCompany();
  const [headers, setHeaders] = useState<RawHeader[]>(() => headersCache.get(cid) ?? []);
  const [selectedKey, setSelectedKey] = useState<string>(DEFAULT_PERIOD);
  const [report, setReport] = useState<ReportType>("profit_and_loss");
  const [groups, setGroups] = useState<ReportGroup[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const anchor = useDataAnchor(); // latest data month → anchors computed period windows
  const reqId = useRef(0);

  // 1) Load the snapshot headers for the active company (which periods exist).
  useEffect(() => {
    if (!live || !cid) return;
    const cached = headersCache.get(cid);
    if (cached) {
      setHeaders(cached);
      return;
    }
    let cancelled = false;
    rpc<RawHeader>("get_financial_snapshots", { p_company_id: cid })
      .then((rows) => {
        if (cancelled) return;
        headersCache.set(cid, rows);
        setHeaders(rows);
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "Failed to load reports"));
    return () => {
      cancelled = true;
    };
  }, [live, cid]);

  useEffect(() => {
    setGroups(null);
  }, [cid]);

  const has = (rt: string, pk: string) => headers.some((h) => h.report_type === rt && h.period_key === pk);
  const header = headerOf(headers.find((h) => h.report_type === report && h.period_key === selectedKey));
  const available = has(report, selectedKey);

  // 2) Fetch the line hierarchy for the current report + period.
  useEffect(() => {
    if (!live || !cid) return;
    if (!has(report, selectedKey)) {
      setGroups([]); // snapshot doesn't exist for this combo (e.g. no P&L activity)
      setError(null);
      return;
    }
    const key = lk(cid, report, selectedKey);
    const cached = linesCache.get(key);
    if (cached) {
      setGroups(cached);
      setError(null);
      return;
    }
    const myReq = ++reqId.current;
    setLoading(true);
    setError(null);
    rpc<RawLine>("get_financial_snapshot_lines", {
      p_company_id: cid,
      p_report_type: report,
      p_period_key: selectedKey,
    })
      .then((rows) => {
        if (myReq !== reqId.current) return;
        const g = buildGroups(rows);
        linesCache.set(key, g);
        setGroups(g);
      })
      .catch((e) => {
        if (myReq !== reqId.current) return;
        setError(e instanceof Error ? e.message : "Failed to load report");
        setGroups(null);
      })
      .finally(() => {
        if (myReq === reqId.current) setLoading(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, cid, report, selectedKey, headers]);

  // Period list (fixed order) annotated with availability + date range (prefer BS, which exists for every period).
  const periods: ReportPeriod[] = PERIODS.map((p) => {
    const ref = headers.find((h) => h.period_key === p.key && h.report_type === "balance_sheet")
      ?? headers.find((h) => h.period_key === p.key);
    // Snapshot dates are authoritative when present; otherwise compute the
    // window anchored to the company's latest data month so the period ALWAYS
    // carries from/to (the rich reports depend on this to follow the picker)
    // and current periods track the most recent books instead of going empty.
    const fallback = computePeriodWindow(p.key, anchor ?? new Date());
    return {
      key: p.key,
      label: p.label,
      from: ref?.period_from ?? fallback.from,
      to: ref?.period_to ?? fallback.to,
      hasPnl: has("profit_and_loss", p.key),
      hasBs: has("balance_sheet", p.key),
    };
  });

  const choosePeriod = useCallback((k: string) => setSelectedKey(k), []);
  const chooseReport = useCallback((r: ReportType) => setReport(r), []);

  return {
    isLive: live,
    periods,
    selectedKey,
    setSelectedKey: choosePeriod,
    report,
    setReport: chooseReport,
    header,
    groups,
    available,
    loading,
    error,
  };
}

export function retryLiveReports(): void {
  headersCache.clear();
  linesCache.clear();
  extrasCache.clear();
  extrasErrors.clear();
  notifyExtras();
}

/* ═══════════════════════════════════════════════════════════════
   useReportsData — the rich "More reports" data source (ADDITIVE).

   Self-contained for its EXPLICIT reports window: fetchExtras fetches ALL
   window-bound figures for the picked statement period (no dependence on the
   global dashboard cache/window, which is driven by the Dashboard screen and
   would race the picker). Window-bound primaries (mirroring the dashboard):
     - get_profit_and_loss_statement   → window P&L (+ prior 12-mo for YoY)
     - get_comprehensive_cash_flow     → monthly cash flow / burn
     - get_expense_breakdown_by_ledger → per-ledger expenses
     - get_cash_bank_breakdown         → cash (point-in-time)
     - get_monthly_profit_breakdown    → monthly revenue/net (calendar-year, window-filtered)
   plus report-specific pulls:
     - get_receivables_from_ledger   → top-5 parties + receivables total (allowlisted)
     - get_top_customers_by_sales    → top customers (allowlisted)
     - get_voucher_total_amount      → window receipts / payments (allowlisted)

   Graceful degradation on the master gateway: get_bank_balance_summary,
   get_tds_summary and get_gst_bifurcation are NOT allowlisted (they 403),
   so each is wrapped in `.catch(() => [])` → bank / tds / gst resolve to
   null and the corresponding reports show an honest "coming soon" panel
   instead of fabricated numbers.
   ═══════════════════════════════════════════════════════════════ */

export interface ReportsPnl {
  revenue: number;
  cogs: number;
  grossProfit: number;
  grossMarginPct: number;
  indirectExpenses: number;
  netProfit: number;
  netMarginPct: number;
}

interface NamedAmount {
  name: string;
  amount: number;
}
export interface LedgerLine {
  name: string;
  opening: number;
  debit: number;
  credit: number;
  closing: number;
}
export interface GstParts {
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
}

export interface ReportsData {
  isLive: boolean | null;
  loading: boolean;
  error: string | null;
  windowFrom: string | null;
  windowTo: string | null;
  prevWindowFrom: string | null;
  prevWindowTo: string | null;
  pnl: ReportsPnl | null;
  pnlPrev: ReportsPnl | null;
  latestMonth: { label: string; revenue: number; momPct: number | null } | null;
  cash: number | null;
  burnMonthly: number | null; // avg monthly net cash (negative = burning)
  runwayMonths: number | null; // cash ÷ |burn| when burning, else null
  receivablesTop: NamedAmount[];
  receivablesTotal: number | null;
  expenseLedgers: ExpenseLedger[];
  topCustomers: NamedAmount[];
  dsoDays: number | null;
  /** Books-side bank ledgers (get_bank_balance_summary). null on master (403). */
  bank: { rows: LedgerLine[]; total: number } | null;
  /** TDS ledgers (get_tds_summary). null on master (403). */
  tds: { rows: LedgerLine[]; total: number } | null;
  /** Books-side GST (get_gst_bifurcation). null on master (403). */
  gst: { output: GstParts; itc: GstParts; net: number } | null;
  receipts: number | null;
  payments: number | null;
  /** Monthly cash in/out (from the dashboard's comprehensive cash flow). */
  monthlyFlow: { label: string; inflow: number; outflow: number }[];
  /** Monthly revenue + net (from the dashboard's monthly P&L rows). */
  salesMonths: { label: string; revenue: number; net: number }[];
}

/** A monthly cash-flow row (subset of dashboard's CashFlowRow) used downstream. */
interface ReportsCashFlowRow {
  period: string;
  total_inflows: number;
  total_outflows: number;
  net_cash_flow: number;
}
/** A monthly profit row (subset of dashboard's ProfitMonthRow) used downstream. */
interface ReportsProfitMonthRow {
  month: string;
  period_start: string;
  total_revenue: number;
  net_profit: number;
}

interface Extras {
  receivablesTop: NamedAmount[];
  topCustomers: NamedAmount[];
  pnlPrev: ReportsPnl | null;
  prevWindowFrom: string;
  prevWindowTo: string;
  bank: { rows: LedgerLine[]; total: number } | null;
  tds: { rows: LedgerLine[]; total: number } | null;
  gst: { output: GstParts; itc: GstParts; net: number } | null;
  receipts: number | null;
  payments: number | null;
  // Window-bound primaries — now fetched for the EXPLICIT reports window
  // (previously read from the global dashboard cache, which raced the
  // Dashboard screen's own picker).
  pnl: ReportsPnl | null;
  cashFlow: ReportsCashFlowRow[];
  expenseLedgers: ExpenseLedger[];
  cash: number | null;
  profitMonths: ReportsProfitMonthRow[];
  receivablesTotal: number | null;
}

const toPnl = (r: Record<string, unknown> | undefined): ReportsPnl | null =>
  r
    ? {
        revenue: num(r.total_revenue),
        cogs: num(r.total_cogs),
        grossProfit: num(r.gross_profit),
        grossMarginPct: num(r.gross_margin_percent),
        indirectExpenses: num(r.indirect_expenses),
        netProfit: num(r.net_profit),
        netMarginPct: num(r.net_margin_percent),
      }
    : null;

/* ── module cache for the report-specific extras (keyed by company +
   reporting window, so changing the date picker refetches the window) ── */
const extrasCache = new Map<string, Extras>();
const extrasErrors = new Map<string, string>();
const extrasPending = new Set<string>();
const extrasSubs = new Set<() => void>();
const notifyExtras = () => extrasSubs.forEach((f) => f());
const extrasKey = (cid: number, from: string, to: string): string => `${cid}|${from}|${to}`;

/** A period that runs to/past today (the current FY/quarter/month) is capped
    at today — the books only carry data up to now, so fetching a future end
    date just wastes the window. */
function capWindowEnd(to: string): string {
  const dt = new Date(to);
  if (Number.isNaN(dt.getTime())) return to;
  const today = iso(new Date());
  return to > today ? today : to;
}

/** The prior 12-month window ending the day before `windowFrom`. */
function priorWindow(windowFrom: string): { from: string; to: string } {
  const wf = new Date(windowFrom);
  const to = addDays(wf, -1);
  const from = new Date(wf);
  from.setFullYear(from.getFullYear() - 1);
  return { from: iso(from), to: iso(to) };
}

async function fetchExtras(cid: number, windowFrom: string, windowTo: string): Promise<void> {
  const key = extrasKey(cid, windowFrom, windowTo);
  if (extrasPending.has(key) || extrasCache.has(key)) return;
  extrasPending.add(key);
  extrasErrors.delete(key);
  try {
    const prev = priorWindow(windowFrom);
    const win = { p_company_id: cid, p_start_date: windowFrom, p_end_date: windowTo };
    // Calendar years spanning the window (the monthly-profit fn is calendar-year).
    const yearFrom = new Date(windowFrom).getFullYear();
    const yearTo = new Date(windowTo).getFullYear();
    const years = yearFrom === yearTo ? [yearFrom] : [yearFrom, yearTo];
    const [
      recv, customers, pnlPrev, bankRows, tdsRows, gstSales, gstPurch, rcptT, payT,
      pnlCur, cashFlowRows, expensesRes, cashRows, profitYears,
    ] = await Promise.all([
      rpc<Record<string, unknown>>("get_receivables_from_ledger", { p_company_id: cid }).catch(() => []),
      rpc<Record<string, unknown>>("get_top_customers_by_sales", { p_company_id: cid }).catch(() => []),
      rpc<Record<string, unknown>>("get_profit_and_loss_statement", {
        p_company_id: cid,
        start_date: prev.from,
        end_date: prev.to,
      }).catch(() => []),
      // Not allowlisted on master → 403 → degrade to [] (bank stays null).
      rpc<Record<string, unknown>>("get_bank_balance_summary", win).catch(() => []),
      // Not allowlisted on master → 403 → degrade to [] (tds stays null).
      rpc<Record<string, unknown>>("get_tds_summary", win).catch(() => []),
      // Not allowlisted on master → 403 → degrade to [] (gst stays null).
      rpc<Record<string, unknown>>("get_gst_bifurcation", { ...win, p_party_name: null, p_voucher_type: "Sales" }).catch(() => []),
      rpc<Record<string, unknown>>("get_gst_bifurcation", { ...win, p_party_name: null, p_voucher_type: "Purchase" }).catch(() => []),
      rpc<number>("get_voucher_total_amount", { p_company_id: cid, p_voucher_type: "Receipt", p_start_date: windowFrom, p_end_date: windowTo }).catch(() => []),
      rpc<number>("get_voucher_total_amount", { p_company_id: cid, p_voucher_type: "Payment", p_start_date: windowFrom, p_end_date: windowTo }).catch(() => []),
      // Window-bound primaries for the EXPLICIT reports window (mirror dashboard-live.ts).
      rpc<Record<string, unknown>>("get_profit_and_loss_statement", { start_date: windowFrom, end_date: windowTo, p_company_id: cid }).catch(() => []),
      rpc<Record<string, unknown>>("get_comprehensive_cash_flow", { p_company_id: cid, start_date: windowFrom, end_date: windowTo, p_period: "month" }).catch(() => []),
      rpc<Record<string, unknown>>("get_expense_breakdown_by_ledger", { p_company_id: cid, start_date: windowFrom, end_date: windowTo }).catch(() => []),
      rpc<Record<string, unknown>>("get_cash_bank_breakdown", { p_company_id: cid }).catch(() => []),
      Promise.all(years.map((y) =>
        rpc<Record<string, unknown>>("get_monthly_profit_breakdown", { p_year: y, p_company_id: cid }).catch(() => []),
      )),
    ]);

    const receivablesTop: NamedAmount[] = (recv as Record<string, unknown>[])
      .map((r) => ({ name: String(r.party_name ?? "—"), amount: num(r.outstanding_amount ?? 0) }))
      .filter((r) => r.amount > 0)
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 5);

    const topCustomers: NamedAmount[] = (customers as Record<string, unknown>[])
      .map((r) => ({ name: String(r.party_name ?? "—"), amount: num(r.total_sales ?? 0) }))
      .filter((r) => r.amount > 0)
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 5);

    const ledgerRow = (r: Record<string, unknown>): LedgerLine => ({
      name: String(r.ledger_name ?? r.bank_name ?? r.name ?? "—"),
      opening: num(r.opening_balance ?? r.opening),
      debit: num(r.total_debit ?? r.debit),
      credit: num(r.total_credit ?? r.credit),
      closing: num(r.closing_balance ?? r.closing ?? r.balance),
    });
    const bankAll = (bankRows as Record<string, unknown>[])
      .map(ledgerRow)
      .filter((b) => b.name !== "—" && !/^total/i.test(b.name));
    const bank = bankAll.length ? { rows: bankAll, total: bankAll.reduce((s, b) => s + b.closing, 0) } : null;

    const tdsAll = (tdsRows as Record<string, unknown>[])
      .map(ledgerRow)
      .filter((t) => t.name !== "—" && !/^total/i.test(t.name) && (t.closing !== 0 || t.debit !== 0 || t.credit !== 0));
    const tds = tdsAll.length ? { rows: tdsAll, total: tdsAll.reduce((s, t) => s + t.closing, 0) } : null;

    const gstPart = (r: Record<string, unknown> | undefined): GstParts => ({
      cgst: num(r?.total_cgst),
      sgst: num(r?.total_sgst),
      igst: num(r?.total_igst),
      total: num(r?.total_gst),
    });
    const gOut = gstPart((gstSales as Record<string, unknown>[])[0]);
    const gItc = gstPart((gstPurch as Record<string, unknown>[])[0]);
    const gst = gOut.total || gItc.total ? { output: gOut, itc: gItc, net: gOut.total - gItc.total } : null;

    const receipts = (rcptT as unknown[]).length ? num((rcptT as unknown[])[0]) : null;
    const payments = (payT as unknown[]).length ? num((payT as unknown[])[0]) : null;

    // ── Window-bound primaries (computed for the explicit reports window) ──
    const pnl = toPnl((pnlCur as Record<string, unknown>[])[0]);

    const cashFlow: ReportsCashFlowRow[] = (cashFlowRows as Record<string, unknown>[]).map((r) => ({
      period: String(r.period ?? ""),
      total_inflows: num(r.total_inflows),
      total_outflows: num(r.total_outflows),
      net_cash_flow: num(r.net_cash_flow),
    }));

    // Per-ledger expense rows from the fn's breakdown jsonb (mirror dashboard-live.ts:382-394).
    const rawBreakdown = (expensesRes as Record<string, unknown>[])[0]?.breakdown;
    const expenseLedgers: ExpenseLedger[] = Array.isArray(rawBreakdown)
      ? (rawBreakdown as Record<string, unknown>[])
          .map((b) => ({
            ledger_name: String(b.ledger_name ?? ""),
            ledger_group: b.ledger_group != null ? String(b.ledger_group) : null,
            expense_type: b.expense_type != null ? String(b.expense_type) : null,
            total_amount: num(b.total_amount),
            transaction_count: num(b.transaction_count),
          }))
          .filter((b) => b.ledger_name && b.total_amount > 0)
          .sort((a, b) => b.total_amount - a.total_amount)
      : [];

    const cashRow = (cashRows as Record<string, unknown>[])[0];
    const cash = cashRow ? num(cashRow.total_cash_bank) : null;

    // Window filter on the per-year profit rows (fn is calendar-year; mirror dashboard-live.ts:369-373).
    const profitMonths: ReportsProfitMonthRow[] = (profitYears as Record<string, unknown>[][])
      .flat()
      .map((m) => ({
        month: String(m.month ?? ""),
        period_start: String(m.period_start ?? ""),
        total_revenue: num(m.total_revenue),
        net_profit: num(m.net_profit),
      }))
      .filter((m) => m.period_start >= windowFrom.slice(0, 7) + "-01" && m.period_start <= windowTo)
      .sort((a, b) => a.period_start.localeCompare(b.period_start));

    const receivablesTotal = (recv as Record<string, unknown>[]).length
      ? (recv as Record<string, unknown>[]).reduce((s, r) => s + num(r.outstanding_amount ?? 0), 0)
      : null;

    extrasCache.set(key, {
      receivablesTop,
      topCustomers,
      pnlPrev: toPnl((pnlPrev as Record<string, unknown>[])[0]),
      prevWindowFrom: prev.from,
      prevWindowTo: prev.to,
      bank,
      tds,
      gst,
      receipts,
      payments,
      pnl,
      cashFlow,
      expenseLedgers,
      cash,
      profitMonths,
      receivablesTotal,
    });
    notifyExtras();
  } catch (e) {
    extrasErrors.set(key, e instanceof Error ? e.message : "Live reports fetch failed");
    notifyExtras();
  } finally {
    extrasPending.delete(key);
  }
}

/** An explicit reporting window (from the selected statement period) that the
    rich reports must follow. When supplied, it becomes the SINGLE source of
    truth: we point the shared dashboard window at it so every figure (P&L,
    cash, monthly flow, receipts/payments) is computed for the same dates the
    P&L / Balance Sheet statement uses. */
export interface ReportsWindow {
  label: string;
  from: string;
  to: string;
}

export function useReportsData(window?: ReportsWindow | null): ReportsData {
  const live = useLiveMode();
  const cid = useLiveCompany();
  const [, setTick] = useState(0);

  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    extrasSubs.add(bump);
    return () => {
      extrasSubs.delete(bump);
    };
  }, []);

  // The explicit reports window (from the selected statement period) is the
  // SINGLE source of truth — all window-bound figures are fetched for it via
  // fetchExtras. No dependence on the global dashboard cache/window, so the
  // picker can't race the Dashboard screen. Cap the end at today (a current
  // period's `to` may be a future FY-end; the books only run to now).
  const w = window ?? { label: DEFAULT_PERIOD, ...computePeriodWindow(DEFAULT_PERIOD) };
  const wFrom = w.from;
  const wTo = capWindowEnd(w.to);

  useEffect(() => {
    if (live && wFrom && wTo) void fetchExtras(cid, wFrom, wTo);
  }, [live, cid, wFrom, wTo]);

  const extras = live && wFrom && wTo ? extrasCache.get(extrasKey(cid, wFrom, wTo)) ?? null : null;

  // P&L (current window) — from the reports-window fn call.
  const pnl: ReportsPnl | null = extras?.pnl ?? null;

  // Burn = average monthly net cash; runway = cash ÷ |burn| when burning.
  const flows = extras?.cashFlow ?? [];
  const burnMonthly = flows.length
    ? flows.reduce((s, r) => s + r.net_cash_flow, 0) / flows.length
    : null;
  const cash = extras?.cash ?? null;
  const runwayMonths =
    cash != null && burnMonthly != null && burnMonthly < 0 ? cash / Math.abs(burnMonthly) : null;

  // Latest month revenue + MoM, from the monthly P&L rows.
  const months = extras?.profitMonths ?? [];
  const last = months[months.length - 1];
  const prevM = months[months.length - 2];
  const latestMonth = last
    ? {
        label: last.month,
        revenue: last.total_revenue,
        momPct:
          prevM && prevM.total_revenue !== 0
            ? ((last.total_revenue - prevM.total_revenue) / prevM.total_revenue) * 100
            : null,
      }
    : null;

  const receivablesTotal = extras?.receivablesTotal ?? null;
  const dsoDays =
    receivablesTotal != null && pnl && pnl.revenue > 0
      ? receivablesTotal / (pnl.revenue / 365)
      : null;

  const monthlyFlow = (extras?.cashFlow ?? []).map((r) => ({
    label: r.period,
    inflow: r.total_inflows,
    outflow: r.total_outflows,
  }));
  const salesMonths = (extras?.profitMonths ?? []).map((m) => ({
    label: m.month,
    revenue: m.total_revenue,
    net: m.net_profit,
  }));

  const errKey = extrasErrors.get(extrasKey(cid, wFrom, wTo));
  const loading = live === true && !extras && !errKey;
  const error = live ? errKey ?? null : null;

  return {
    isLive: live,
    loading,
    error,
    windowFrom: wFrom,
    windowTo: wTo,
    prevWindowFrom: extras?.prevWindowFrom ?? null,
    prevWindowTo: extras?.prevWindowTo ?? null,
    pnl,
    pnlPrev: extras?.pnlPrev ?? null,
    latestMonth,
    cash,
    burnMonthly,
    runwayMonths,
    receivablesTop: extras?.receivablesTop ?? [],
    receivablesTotal,
    expenseLedgers: extras?.expenseLedgers ?? [],
    topCustomers: extras?.topCustomers ?? [],
    dsoDays,
    bank: extras?.bank ?? null,
    tds: extras?.tds ?? null,
    gst: extras?.gst ?? null,
    receipts: extras?.receipts ?? null,
    payments: extras?.payments ?? null,
    monthlyFlow,
    salesMonths,
  };
}

/* ── Expense tree (Reports → Expense) ────────────────────────────────
   get_expense_tree (riko-aws-migration migration 017) returns Direct/
   Indirect Expenses ledger rows shaped like Tally's own P&L explode:
   primary → top_group (the immediate child group of the primary; NULL
   when the ledger sits directly on the primary) → ledger, with windowed
   period activity SUM(ABS(debit)-ABS(credit)). Tally-verified to the
   paisa on co 77 across three windows (see the migration header).
   Positive = expense, negative = net recovery (e.g. a Bad Debts
   write-back), matching Tally's P&L signs. */

export interface ExpenseTreeLedger {
  name: string;
  amount: number;
  txns: number;
}
export interface ExpenseTreeGroup {
  /** Tally's P&L line — the immediate child group of the primary; null = ledgers directly on the primary. */
  name: string | null;
  total: number;
  ledgers: ExpenseTreeLedger[];
}
export interface ExpenseTreeSide {
  total: number;
  ledgerCount: number;
  groups: ExpenseTreeGroup[];
}
export interface ExpenseTreeData {
  direct: ExpenseTreeSide;
  indirect: ExpenseTreeSide;
}

export async function fetchExpenseTree(
  cid: number,
  from: string | null,
  to: string | null,
): Promise<ExpenseTreeData> {
  const rows = await rpc<Record<string, unknown>>("get_expense_tree", {
    p_company_id: cid,
    p_from: from ?? null,
    p_to: to ?? null,
  });
  const side = (primary: string): ExpenseTreeSide => {
    const mine = rows.filter((r) => String(r.primary_group ?? "") === primary);
    const byGroup = new Map<string, ExpenseTreeGroup>();
    for (const r of mine) {
      const key = r.top_group == null ? "" : String(r.top_group);
      let g = byGroup.get(key);
      if (!g) {
        g = { name: key === "" ? null : key, total: 0, ledgers: [] };
        byGroup.set(key, g);
      }
      const amount = num(r.amount);
      g.total += amount;
      g.ledgers.push({ name: String(r.ledger_name ?? ""), amount, txns: num(r.txn_count) });
    }
    const groups = [...byGroup.values()];
    // Tally's P&L order: named subgroups A→Z (the "1./2./3." prefixes sort
    // naturally), ledgers directly on the primary last.
    groups.sort((a, b) => (a.name === null ? 1 : b.name === null ? -1 : a.name.localeCompare(b.name)));
    for (const g of groups) g.ledgers.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
    return {
      total: groups.reduce((s, g) => s + g.total, 0),
      ledgerCount: mine.length,
      groups,
    };
  };
  return { direct: side("Direct Expenses"), indirect: side("Indirect Expenses") };
}

/* ── Top sellers (Reports → Top Selling Product / Top Selling Customers) ──
   Same fns the Sales screen uses, honoring the report window:
   - get_top_customers_by_sales(p_company_id, p_limit, p_start_date, p_end_date)
   - get_product_sales_metrics(p_company_id, p_start_date, p_end_date, p_limit)
   Margin honesty: a product's margin is shown only when the fn flags
   has_accurate_margin — otherwise the column renders "—". */

export interface TopCustomerReportRow {
  party_name: string;
  total_sales: number;
  invoice_count: number;
  avg_invoice_value: number;
  last_sale_date: string | null;
}
export interface TopProductReportRow {
  name: string;
  revenue: number;
  units_sold: number;
  margin: number | null;
  has_accurate_margin: boolean | null;
}

export async function fetchTopCustomersReport(
  cid: number,
  from: string | null,
  to: string | null,
  limit = 25,
): Promise<TopCustomerReportRow[]> {
  const rows = await rpc<Record<string, unknown>>("get_top_customers_by_sales", {
    p_company_id: cid,
    p_limit: limit,
    p_start_date: from ?? null,
    p_end_date: to ?? null,
  });
  return rows
    .map((r) => ({
      party_name: String(r.party_name ?? ""),
      total_sales: num(r.total_sales),
      invoice_count: num(r.invoice_count),
      avg_invoice_value: num(r.avg_invoice_value),
      last_sale_date: r.last_sale_date ? String(r.last_sale_date).slice(0, 10) : null,
    }))
    .filter((r) => r.party_name && r.total_sales !== 0)
    .sort((a, b) => b.total_sales - a.total_sales);
}

export async function fetchTopProductsReport(
  cid: number,
  from: string | null,
  to: string | null,
  limit = 25,
): Promise<TopProductReportRow[]> {
  const rows = await rpc<Record<string, unknown>>("get_product_sales_metrics", {
    p_company_id: cid,
    p_start_date: from ?? null,
    p_end_date: to ?? null,
    p_limit: limit,
  });
  return rows
    .map((r) => ({
      name: String(r.name ?? ""),
      revenue: num(r.revenue),
      units_sold: num(r.units_sold),
      margin: r.margin == null ? null : num(r.margin),
      has_accurate_margin: r.has_accurate_margin == null ? null : Boolean(r.has_accurate_margin),
    }))
    .filter((r) => r.name && r.revenue !== 0)
    .sort((a, b) => b.revenue - a.revenue);
}
