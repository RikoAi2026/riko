"use client";

/* ═══════════════════════════════════════════════════════════════
   dashboard-live — the Dashboard's ONLY data source.

   Functions used (curated rpc catalog — all financial computation
   happens inside them; the frontend formats):
   - get_profit_and_loss_statement(start_date, end_date, p_company_id)
       → revenue, COGS, gross profit + %, indirect expenses, net
         profit + % over the anchored 12-month window
       CAVEAT (from the MIS lineage audit): revenue is voucher-gross
       (GST not netted); COGS = purchases + Direct-Expenses entries.
   - get_sales_total(p_company_id, p_start_date, p_end_date)
   - get_cash_bank_breakdown(p_company_id) → cash/bank (fn uses ABS —
       documented caveat: an overdrawn bank reads positive)
   - get_receivables_from_ledger / get_payables_from_ledger →
       per-party outstanding rows; the tile shows Σ outstanding_amount.
       FLAGGED source bug: get_total_receivables_summary /
       get_total_payables_summary return NULL on this dataset (verified
       identical on the Supabase source AND via the finance route), so
       the one-call aggregates are unusable — the sum of the per-party
       fn rows is the documented fallback, same as the live panel and
       the Outstanding screen. On payables, total_outstanding is the
       grand total repeated on every row — summing it overcounts N×;
       outstanding_amount is the per-party column.
   - get_monthly_profit_breakdown(p_year, p_company_id) — called for
       each calendar year the window spans, filtered to the window
   - get_voucher_total_amount('Receipt'/'Payment', month range) — the
       cash-flow chart sums Receipts (inflow) and Payments (outflow)
       per month, client-side, in place of get_comprehensive_cash_flow
   - get_expense_breakdown_by_ledger(start_date, end_date) — the
       `breakdown` jsonb carries REAL per-ledger rows (ledger_name,
       total_amount, transaction_count…) → the expense-composition
       chart; the 3 headline totals come from the same row
   - forecast_cash_flow(p_company_id, p_months_ahead) — fn-computed
       forward view (tolerated empty on the frozen snapshot)

   FLAGGED source bug: calculate_financial_kpis 500s at source — it
   would have been the one-call KPI source; the widgets above map to
   the working functions instead. Mock ALERTS / HEALTH_SCORES /
   WATERFALL / CASH_FORECAST_* have no function equivalents → those
   sections are gone, replaced by fn-backed widgets + gap notes.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import {
  rpc,
  num,
  iso,
  addDays,
  parseMonthLabel,
  resolveLiveCompany,
} from "./founder-briefing-live";
import { useLiveMode, useLiveCompany } from "./live-data";
import type { LiveStripProposal } from "./data";
import { fnCite } from "./feature-flags";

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
}
interface CashRow {
  total_cash_bank: number;
  cash_in_hand: number;
  bank_accounts: number;
}
interface LedgerRecvRow {
  party_name: string | null;
  outstanding_amount: number | null;
}
interface LedgerPayRow {
  party_name: string | null;
  /** Per-party column — total_outstanding repeats the grand total. */
  outstanding_amount: number | null;
}
/** One row of get_expense_breakdown_by_ledger's `breakdown` jsonb. */
export interface ExpenseLedger {
  ledger_name: string;
  ledger_group: string | null;
  expense_type: string | null;
  total_amount: number;
  transaction_count: number;
}
interface ProfitMonthRow {
  month: string;
  month_number: number;
  period_start: string;
  total_revenue: number;
  total_cogs: number;
  gross_profit: number;
  indirect_expenses: number;
  net_profit: number;
  net_margin_percent: number;
}
interface CashFlowRow {
  period: string;
  total_inflows: number;
  total_outflows: number;
  net_cash_flow: number;
}
interface ExpenseRow {
  total_expense: number;
  direct_expense: number;
  indirect_expense: number;
  /** Per-ledger jsonb array — typed after parse as ExpenseLedger[]. */
  breakdown: unknown;
}
interface ForecastRow {
  forecast_month: string;
  expected_inflows: number;
  expected_outflows: number;
  net_cash_flow: number;
  cumulative_balance: number;
  scenario: string | null;
}

export interface LiveDashboard {
  windowFrom: string;
  windowTo: string;
  /** Same window one year earlier — powers the YoY deltas on the tiles. */
  prev: {
    salesTotal: number | null;
    purchasesTotal: number | null;
    receiptsTotal: number | null;
    paymentsTotal: number | null;
    salesOrderTotal: number | null;
    purchaseOrderTotal: number | null;
    totalVouchers: number | null;
    netProfit: number | null;
    grossMarginPct: number | null;
    from: string;
    to: string;
  } | null;
  pnl: PnlRow | null;
  salesTotal: number | null;
  cash: { total: number; inHand: number; bank: number } | null;
  /** Final net (Assets − Liabilities) across the bank/cash ledgers: opening
   *  balance (applied by its Dr/Cr type) + voucher_ledger_entries +
   *  voucher_accounting_allocations, signed so assets are positive and
   *  liabilities (e.g. bank OD) negative. Σ of get_drill_cash_bank_accounts.balance. */
  cashBankNet: number | null;
  /** Σ get_receivables_from_ledger.outstanding_amount + party count
   *  (the summary fn is NULL at source — see header). */
  receivablesTotal: number | null;
  receivableParties: number | null;
  /** Σ get_payables_from_ledger.outstanding_amount + party count. */
  payablesTotal: number | null;
  payableParties: number | null;
  /** Drill tiles: GROSS purchases — all 'Purchase' vouchers over the window
   *  (get_voucher_total_amount 'Purchase', before Debit-Note returns), and
   *  money in/out over the window (get_voucher_total_amount Receipt/Payment). */
  purchasesTotal: number | null;
  receiptsTotal: number | null;
  paymentsTotal: number | null;
  /** Booked order value over the window (get_voucher_total_amount with
   *  voucher_type 'Sales Order' / 'Purchase Order'). */
  salesOrderTotal: number | null;
  purchaseOrderTotal: number | null;
  /** Journal voucher total over the window (get_voucher_total_amount 'Journal'). */
  journalTotal: number | null;
  /** Count of ALL vouchers in the window (get_voucher_count — distinct
   *  vouchers excl. cancelled/deleted/optional; ties to the daybook count). */
  totalVouchers: number | null;
  /** get_monthly_profit_breakdown rows inside the window, in order. */
  profitMonths: ProfitMonthRow[];
  /** Per-month cash flow: inflow = Σ Receipt vouchers, outflow = Σ Payment
   *  vouchers over each month in the window (get_voucher_total_amount). */
  cashFlow: CashFlowRow[];
  expenses: { total: number; direct: number; indirect: number } | null;
  /** Per-ledger rows from the fn's breakdown jsonb, largest first. */
  expenseLedgers: ExpenseLedger[];
  forecast: ForecastRow[];
  /** Largest debtor / creditor by net ledger balance (fn rows). */
  topReceivable: { name: string; amount: number } | null;
  topCreditor: { name: string; amount: number } | null;
  /** Proposals DERIVED from the figures above — replaces the sample
   *  AGENT_PROPOSALS feed in live mode (never mix real + sample). */
  liveProposals: LiveStripProposal[];
}

interface State {
  data: LiveDashboard | null;
  loading: boolean;
  error: string | null;
}

/* Cache/errors/pending are keyed by company id + selected period, so
   switching the dashboard window fetches + caches each period separately
   (re-selecting a window you've seen before is instant). */
const cache = new Map<string, LiveDashboard>();
// When each cache entry was written — powers a stale-while-revalidate refetch so
// a dashboard re-visited via SPA navigation picks up newly-synced vouchers
// instead of serving the first-fetched snapshot for the whole session.
const cachedAt = new Map<string, number>();
const CACHE_TTL_MS = 30_000;
const errors = new Map<string, string>();
const pending = new Set<string>();
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

/** A reporting window the dashboard can be scoped to. null = the default
    trailing 12 months ending at the latest month with sales. */
export interface DashboardPeriod { label: string; from: string; to: string }
let selectedPeriod: DashboardPeriod | null = null;
const keyOf = (cid: number): string => `${cid}|${selectedPeriod?.label ?? "latest12"}`;

export function getDashboardPeriod(): DashboardPeriod | null {
  return selectedPeriod;
}
export function setDashboardPeriod(p: DashboardPeriod | null): void {
  selectedPeriod = p;
  void fetchLiveDashboard(); // fetch the new window (cached if seen before)
  notify(); // re-render readers onto the new key
}

/** Window options the picker offers, company-aware: "Latest 12 months"
    (default) + one entry per financial year (Apr–Mar) present in the
    books, newest first. Same month source as the fetch, so the options
    always match the data. */
export async function fetchDashboardPeriods(): Promise<
  { company: { id: number; name: string }; periods: DashboardPeriod[]; defaultLabel: string } | null
> {
  const company = await resolveLiveCompany();
  if (!company) return null;
  let monthly: MonthlyRow[] = [];
  try {
    monthly = await rpc<MonthlyRow>("get_monthly_sales_data", { p_company_id: company.id });
  } catch {
    monthly = []; // fall through → synthesize default periods so the calendar still shows
  }
  const parsed = monthly
    .map((m) => ({ p: parseMonthLabel(m.month_label), total: num(m.total_sales) }))
    .filter((x): x is { p: NonNullable<ReturnType<typeof parseMonthLabel>>; total: number } => x.p !== null)
    .sort((a, b) => a.p.end.getTime() - b.p.end.getTime());
  const withSales = parsed.filter((x) => x.total > 0);
  const months = withSales.length ? withSales : parsed;
  const periods: DashboardPeriod[] = [];
  // Anchor to the latest month that has data, or to TODAY when the company has
  // no sales months at all — so the reporting-window calendar is ALWAYS shown.
  const anchorEnd = months.length ? months[months.length - 1].p.end : new Date();
  periods.push({ label: "Latest 12 months", from: iso(addDays(anchorEnd, -364)), to: iso(anchorEnd) });
  const fyStarts = new Set<number>();
  if (months.length) {
    for (const x of months) {
      const e = x.p.end;
      fyStarts.add(e.getMonth() >= 3 ? e.getFullYear() : e.getFullYear() - 1); // Apr+ → FY starts this year
    }
  } else {
    // No sales months: offer the current FY + the four prior (anchored to today)
    // so the picker has real, selectable windows even with an empty ledger.
    const cy = anchorEnd.getFullYear();
    const curFy = anchorEnd.getMonth() >= 3 ? cy : cy - 1; // Apr+ → FY starts this year
    for (let y = curFy; y >= curFy - 4; y--) fyStarts.add(y);
  }
  [...fyStarts]
    .sort((a, b) => b - a)
    .forEach((y) => periods.push({ label: `FY ${y}-${String(y + 1).slice(2)}`, from: `${y}-04-01`, to: `${y + 1}-03-31` }));
  return { company, periods, defaultLabel: "Latest 12 months" };
}

const fmtAmt = (v: number): string => {
  const a = Math.abs(v), sign = v < 0 ? "−" : "";
  // ≥ 1 crore (100 lakh) → crores; ≥ 1 lakh → lakhs; else full rupees.
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(2)}Cr`;
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(1)}L`;
  return `${sign}₹${Math.round(a).toLocaleString("en-IN")}`;
};

/** Owner-facing proposals derived from fn outputs only — every number
 *  in the copy is traceable to a row already in the cache. */
function buildLiveProposals(d: Omit<LiveDashboard, "liveProposals">): LiveStripProposal[] {
  const out: LiveStripProposal[] = [];
  if (d.topReceivable) {
    out.push({
      id: "live-dash-collect-top",
      urgency: "urgent",
      icon: "📞",
      headline: `Collect from ${d.topReceivable.name}`,
      subtitle: `${fmtAmt(d.topReceivable.amount)} — your single largest receivable (net ledger balance${fnCite(", get_receivables_from_ledger")})`,
      expectedValue: d.topReceivable.amount,
      ask: `Show ${d.topReceivable.name}'s outstanding balance and bills.`,
      askMode: "brain",
    });
  }
  const negMonths = d.cashFlow.filter((c) => num(c.net_cash_flow) < 0);
  if (negMonths.length > 0) {
    const worst = [...negMonths].sort((a, b) => num(a.net_cash_flow) - num(b.net_cash_flow))[0];
    // cashFlow buckets are per-FY ("FY 24-25") for wide windows, per-month
    // ("YYYY-MM") otherwise.
    const cfUnit = d.cashFlow[0] && !/^\d{4}-\d{2}$/.test(String(d.cashFlow[0].period)) ? "year" : "month";
    out.push({
      id: "live-dash-negative-months",
      urgency: negMonths.length >= 6 ? "urgent" : "high",
      icon: "📉",
      headline: `${negMonths.length} of ${d.cashFlow.length} ${cfUnit}s burned cash`,
      subtitle: `Worst: ${worst.period} at ${fmtAmt(num(worst.net_cash_flow))} net${fnCite(` (Receipts − Payments per ${cfUnit})`)}`,
      ask: "Break down my monthly cash flow and show which months were cash-negative.",
      askMode: "brain",
    });
  }
  if (d.expenseLedgers[0] && d.expenses && d.expenses.total > 0) {
    const top = d.expenseLedgers[0];
    out.push({
      id: "live-dash-top-expense",
      urgency: "high",
      icon: "🔥",
      headline: `Biggest spend line: ${top.ledger_name}`,
      subtitle: `${fmtAmt(top.total_amount)} over the window across ${top.transaction_count} transactions (expense breakdown by ledger)`,
      expectedValue: -top.total_amount,
      ask: `Show my spend on ${top.ledger_name}, month by month.`,
      askMode: "brain",
    });
  }
  if (d.topCreditor && d.payablesTotal && d.payablesTotal > 0) {
    out.push({
      id: "live-dash-creditor-concentration",
      urgency: "high",
      icon: "🏛",
      headline: `${d.topCreditor.name} holds ${Math.round((d.topCreditor.amount / d.payablesTotal) * 100)}% of payables`,
      subtitle: `${fmtAmt(d.topCreditor.amount)} of ${fmtAmt(d.payablesTotal)} total — concentration worth a conversation${fnCite(" (get_payables_from_ledger)")}`,
      expectedValue: -d.topCreditor.amount,
      ask: `Show ${d.topCreditor.name}'s outstanding balance and bills.`,
      askMode: "brain",
    });
  }
  return out;
}

async function fetchLiveDashboard(force = false): Promise<void> {
  const company = await resolveLiveCompany();
  if (!company) return;
  const cid = company.id;
  const key = keyOf(cid);
  if (pending.has(key)) return; // a fetch for this key is already in flight
  // Serve the cache only while fresh. Once stale, fall through and refetch —
  // the old value keeps rendering (no loading flash) until the new one lands, so
  // returning to the dashboard reflects vouchers added since the first load.
  const fresh = cache.has(key) && Date.now() - (cachedAt.get(key) ?? 0) < CACHE_TTL_MS;
  if (!force && fresh) return;
  pending.add(key);
  errors.delete(key);
  try {
    const monthly = await rpc<MonthlyRow>("get_monthly_sales_data", { p_company_id: cid });
    const parsed = monthly
      .map((m) => ({ p: parseMonthLabel(m.month_label), total: num(m.total_sales) }))
      .filter((x): x is { p: NonNullable<ReturnType<typeof parseMonthLabel>>; total: number } => x.p !== null)
      .sort((a, b) => a.p.end.getTime() - b.p.end.getTime());
    const latest = parsed.filter((x) => x.total > 0).pop();
    // A company can legitimately have NO sales months (accounting-only books:
    // journals / payments / receipts — e.g. a holding or ops entity). Don't
    // hard-fail — anchor the default window to the latest sales month when one
    // exists, otherwise to today (trailing 12 months). P&L / cash / receipts /
    // payables still populate from their own RPCs over that window.
    const anchorEnd = latest ? latest.p.end : new Date();
    // Default window = trailing 12 months ending at the anchor; a picked period
    // (e.g. an FY) overrides both ends.
    const windowTo = selectedPeriod ? selectedPeriod.to : iso(anchorEnd);
    const windowFrom = selectedPeriod ? selectedPeriod.from : iso(addDays(anchorEnd, -364));
    const yearTo = new Date(windowTo).getFullYear();
    const yearFrom = new Date(windowFrom).getFullYear();
    // Calendar years to pull the monthly profit breakdown for. The fn is
    // per-year, so a window spanning N calendar years needs N calls — not
    // just the two endpoints, which would drop every year in between for a
    // wide window like "All time" (2000→2027). Derive strictly from the
    // months actually on the books (`parsed`) within the window, so empty
    // boundary years like 2000/2027 aren't fetched — the fn would return
    // zero-filled rows for them and paint flat placeholder bars on the chart.
    const years = (() => {
      const set = new Set<number>();
      for (const x of parsed) {
        const y = x.p.end.getFullYear();
        if (y >= yearFrom && y <= yearTo) set.add(y);
      }
      // Fall back to the endpoints only when the window has no parsed sales
      // months at all (e.g. a freshly-picked range over a data gap), so the
      // fetch isn't empty.
      if (set.size === 0) {
        set.add(yearFrom);
        if (yearTo !== yearFrom) set.add(yearTo);
      }
      return [...set].sort((a, b) => a - b);
    })();
    // Prior-year comparison window — shift both ends back exactly one year.
    const prevYrStr = (s: string) => `${Number(s.slice(0, 4)) - 1}${s.slice(4)}`;
    const prevFrom = prevYrStr(windowFrom);
    const prevTo = prevYrStr(windowTo);

    const safe = async <T,>(p: Promise<T[]>): Promise<T[]> => {
      try {
        return await p;
      } catch {
        return [];
      }
    };

    // Cash-flow bars are built HERE, client-side, not from
    // get_comprehensive_cash_flow: inflow = Σ Receipt vouchers, outflow = Σ
    // Payment vouchers over the window (get_voucher_total_amount — the same
    // scalar fn the receipts/payments tiles use).
    //
    // Granularity mirrors ProfitChart: a window of ≤ 15 months renders one
    // bucket per MONTH; a wider one (a multi-year range / a full FY picked as
    // "yearly" / "All time") rolls up to one bucket per calendar YEAR — so the
    // two charts share the same time buckets, and a wide window neither fans out
    // to hundreds of RPC calls nor slices to the most-recent 12 months (which
    // would blank out every earlier year's data). Each bucket is clamped to the
    // window edges so a partial first/last period only counts vouchers inside it.
    const windowMonthSpan =
      (Number(windowTo.slice(0, 4)) - Number(windowFrom.slice(0, 4))) * 12
      + (Number(windowTo.slice(5, 7)) - Number(windowFrom.slice(5, 7))) + 1;
    const cashFlowByYear = windowMonthSpan > 15;
    const clampFrom = (d: string) => (d < windowFrom ? windowFrom : d);
    const clampTo = (d: string) => (d > windowTo ? windowTo : d);
    // Yearly buckets follow the Indian FINANCIAL year (Apr–Mar), NOT the
    // calendar year — so the "FY 24-25" bar sums exactly the same range as the
    // FY 24-25 receipts/payments tiles (a calendar-2024 bucket would instead
    // straddle two FYs and never match any tile). FY start-years are derived
    // from the sales months on the books that overlap the window.
    const fyStartsWithData = (() => {
      const set = new Set<number>();
      for (const x of parsed) {
        const d = x.p.end;
        const fy = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
        if (`${fy + 1}-03-31` >= windowFrom && `${fy}-04-01` <= windowTo) set.add(fy);
      }
      if (set.size === 0) {
        const fyOf = (s: string) => (Number(s.slice(5, 7)) >= 4 ? Number(s.slice(0, 4)) : Number(s.slice(0, 4)) - 1);
        set.add(fyOf(windowFrom));
        set.add(fyOf(windowTo));
      }
      return [...set].sort((a, b) => a - b);
    })();
    const cashFlowBuckets: { key: string; from: string; to: string }[] = cashFlowByYear
      ? fyStartsWithData.map((fy) => ({
          key: `FY ${String(fy).slice(2)}-${String(fy + 1).slice(2)}`,
          from: clampFrom(`${fy}-04-01`),
          to: clampTo(`${fy + 1}-03-31`),
        }))
      : (() => {
          const out: { key: string; from: string; to: string }[] = [];
          let y = Number(windowFrom.slice(0, 4));
          let m = Number(windowFrom.slice(5, 7));
          const endY = Number(windowTo.slice(0, 4));
          const endM = Number(windowTo.slice(5, 7));
          while (y < endY || (y === endY && m <= endM)) {
            const mm = String(m).padStart(2, "0");
            const lastDay = String(new Date(y, m, 0).getDate()).padStart(2, "0");
            out.push({ key: `${y}-${mm}`, from: clampFrom(`${y}-${mm}-01`), to: clampTo(`${y}-${mm}-${lastDay}`) });
            m += 1;
            if (m > 12) { m = 1; y += 1; }
          }
          return out;
        })();
    const cashFlowFromReceiptsPayments = (): Promise<CashFlowRow[]> =>
      Promise.all(
        cashFlowBuckets.map(async (b): Promise<CashFlowRow> => {
          const [rcpt, paid] = await Promise.all([
            safe(rpc<number>("get_voucher_total_amount", { p_company_id: cid, p_voucher_type: "Receipt", p_start_date: b.from, p_end_date: b.to })),
            safe(rpc<number>("get_voucher_total_amount", { p_company_id: cid, p_voucher_type: "Payment", p_start_date: b.from, p_end_date: b.to })),
          ]);
          const total_inflows = rcpt.length ? num(rcpt[0]) : 0;
          const total_outflows = paid.length ? num(paid[0]) : 0;
          return { period: b.key, total_inflows, total_outflows, net_cash_flow: total_inflows - total_outflows };
        }),
      );

    const [pnl, salesTotal, cashRows, recvSum, paySum, profitYears, cashFlow, expenses, forecast, purchTot, rcptTot, payTot,
           prevSales, prevPurch, prevRcpt, prevPay, prevPnl, cashBankAccts,
           soTot, poTot, prevSo, prevPo, vchCount, prevVchCount, jrnlTot] =
      await Promise.all([
        safe(rpc<PnlRow>("get_profit_and_loss_statement", { start_date: windowFrom, end_date: windowTo, p_company_id: cid })),
        // LOCAL EXPERIMENT: Sales via get_voucher_total_amount('Sales') instead of
        // get_sales_total — comparing outputs. Revert to get_sales_total for prod.
        safe(rpc<number>("get_voucher_total_amount", { p_company_id: cid, p_voucher_type: "Sales", p_start_date: windowFrom, p_end_date: windowTo })),
        safe(rpc<CashRow>("get_cash_bank_breakdown", { p_company_id: cid })),
        // Per-party rows — the one-call summary fns are NULL at source.
        safe(rpc<LedgerRecvRow>("get_receivables_from_ledger", { p_company_id: cid })),
        safe(rpc<LedgerPayRow>("get_payables_from_ledger", { p_company_id: cid })),
        Promise.all(years.map((y) => safe(rpc<ProfitMonthRow>("get_monthly_profit_breakdown", { p_year: y, p_company_id: cid })))),
        safe(cashFlowFromReceiptsPayments()),
        safe(rpc<ExpenseRow>("get_expense_breakdown_by_ledger", { p_company_id: cid, start_date: windowFrom, end_date: windowTo })),
        safe(rpc<ForecastRow>("forecast_cash_flow", { p_company_id: cid, p_months_ahead: 3 })),
        safe(rpc<number>("get_voucher_total_amount", { p_company_id: cid, p_voucher_type: "Purchase", p_start_date: windowFrom, p_end_date: windowTo })),
        safe(rpc<number>("get_voucher_total_amount", { p_company_id: cid, p_voucher_type: "Receipt", p_start_date: windowFrom, p_end_date: windowTo })),
        safe(rpc<number>("get_voucher_total_amount", { p_company_id: cid, p_voucher_type: "Payment", p_start_date: windowFrom, p_end_date: windowTo })),
        // Prior-year same-window scalars (for the YoY deltas on the tiles).
        // LOCAL EXPERIMENT: prior-year Sales via get_voucher_total_amount('Sales').
        safe(rpc<number>("get_voucher_total_amount", { p_company_id: cid, p_voucher_type: "Sales", p_start_date: prevFrom, p_end_date: prevTo })),
        safe(rpc<number>("get_voucher_total_amount", { p_company_id: cid, p_voucher_type: "Purchase", p_start_date: prevFrom, p_end_date: prevTo })),
        safe(rpc<number>("get_voucher_total_amount", { p_company_id: cid, p_voucher_type: "Receipt", p_start_date: prevFrom, p_end_date: prevTo })),
        safe(rpc<number>("get_voucher_total_amount", { p_company_id: cid, p_voucher_type: "Payment", p_start_date: prevFrom, p_end_date: prevTo })),
        safe(rpc<PnlRow>("get_profit_and_loss_statement", { start_date: prevFrom, end_date: prevTo, p_company_id: cid })),
        // Final net (Assets − Liabilities) across bank/cash ledgers — the drill
        // RPC now returns signed per-ledger balances; we sum them for the headline.
        safe(rpc<{ balance: number }>("get_drill_cash_bank_accounts", { p_company_id: cid })),
        // Booked order value over the window + prior-year window (YoY delta).
        safe(rpc<number>("get_voucher_total_amount", { p_company_id: cid, p_voucher_type: "Sales Order", p_start_date: windowFrom, p_end_date: windowTo })),
        safe(rpc<number>("get_voucher_total_amount", { p_company_id: cid, p_voucher_type: "Purchase Order", p_start_date: windowFrom, p_end_date: windowTo })),
        safe(rpc<number>("get_voucher_total_amount", { p_company_id: cid, p_voucher_type: "Sales Order", p_start_date: prevFrom, p_end_date: prevTo })),
        safe(rpc<number>("get_voucher_total_amount", { p_company_id: cid, p_voucher_type: "Purchase Order", p_start_date: prevFrom, p_end_date: prevTo })),
        // Total voucher count (all types) over the window + prior-year window.
        safe(rpc<number>("get_voucher_count_by_date_range", { p_company_id: cid, p_start_date: windowFrom, p_end_date: windowTo })),
        safe(rpc<number>("get_voucher_count_by_date_range", { p_company_id: cid, p_start_date: prevFrom, p_end_date: prevTo })),
        // Journal voucher total over the window.
        safe(rpc<number>("get_voucher_total_amount", { p_company_id: cid, p_voucher_type: "Journal", p_start_date: windowFrom, p_end_date: windowTo })),
      ]);

    // Window filter on the per-year profit rows (fn is calendar-year).
    const profitMonths = profitYears
      .flat()
      .filter((m) => m.period_start >= windowFrom.slice(0, 7) + "-01" && m.period_start <= windowTo)
      .sort((a, b) => a.period_start.localeCompare(b.period_start));

    if (!pnl.length && !salesTotal.length) {
      errors.set(key, "Dashboard functions returned no rows for this window");
      notify();
      return;
    }

    // Per-ledger expense rows from the fn's breakdown jsonb.
    const rawBreakdown = expenses[0]?.breakdown;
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

    const topOf = (rows: { party_name: string | null; outstanding_amount: number | null }[]) => {
      const best = rows
        .filter((r) => r.party_name && num(r.outstanding_amount) > 0)
        .sort((a, b) => num(b.outstanding_amount) - num(a.outstanding_amount))[0];
      return best ? { name: best.party_name as string, amount: num(best.outstanding_amount) } : null;
    };

    const base: Omit<LiveDashboard, "liveProposals"> = {
      windowFrom,
      windowTo,
      prev: {
        salesTotal: prevSales.length ? num(prevSales[0]) : null, // LOCAL: get_voucher_total_amount scalar
        purchasesTotal: prevPurch.length ? num(prevPurch[0]) : null,
        receiptsTotal: prevRcpt.length ? num(prevRcpt[0]) : null,
        paymentsTotal: prevPay.length ? num(prevPay[0]) : null,
        salesOrderTotal: prevSo.length ? num(prevSo[0]) : null,
        purchaseOrderTotal: prevPo.length ? num(prevPo[0]) : null,
        totalVouchers: prevVchCount.length ? num(prevVchCount[0]) : null,
        netProfit: prevPnl[0] ? num(prevPnl[0].net_profit) : null,
        grossMarginPct: prevPnl[0] ? num(prevPnl[0].gross_margin_percent) : null,
        from: prevFrom,
        to: prevTo,
      },
      pnl: pnl[0] ?? null,
      salesTotal: salesTotal.length ? num(salesTotal[0]) : null, // LOCAL: get_voucher_total_amount scalar
      cash: cashRows[0]
        ? { total: num(cashRows[0].total_cash_bank), inHand: num(cashRows[0].cash_in_hand), bank: num(cashRows[0].bank_accounts) }
        : null,
      cashBankNet: cashBankAccts.length ? cashBankAccts.reduce((s, a) => s + num(a.balance), 0) : null,
      // Σ of the per-party fn rows (documented fallback — summary fns
      // NULL at source). Same numbers the Outstanding screen shows.
      receivablesTotal: recvSum.length ? recvSum.reduce((s, r) => s + num(r.outstanding_amount ?? 0), 0) : null,
      receivableParties: recvSum.length || null,
      payablesTotal: paySum.length ? paySum.reduce((s, r) => s + num(r.outstanding_amount ?? 0), 0) : null,
      payableParties: paySum.length || null,
      purchasesTotal: purchTot.length ? num(purchTot[0]) : null,
      receiptsTotal: rcptTot.length ? num(rcptTot[0]) : null,
      paymentsTotal: payTot.length ? num(payTot[0]) : null,
      salesOrderTotal: soTot.length ? num(soTot[0]) : null,
      purchaseOrderTotal: poTot.length ? num(poTot[0]) : null,
      journalTotal: jrnlTot.length ? num(jrnlTot[0]) : null,
      totalVouchers: vchCount.length ? num(vchCount[0]) : null,
      profitMonths,
      cashFlow,
      expenses: expenses[0]
        ? { total: num(expenses[0].total_expense), direct: num(expenses[0].direct_expense), indirect: num(expenses[0].indirect_expense) }
        : null,
      expenseLedgers,
      forecast,
      topReceivable: topOf(recvSum),
      topCreditor: topOf(paySum),
    };
    cache.set(key, { ...base, liveProposals: buildLiveProposals(base) });
    cachedAt.set(key, Date.now());
    notify();
  } catch (e) {
    errors.set(key, e instanceof Error ? e.message : "Live dashboard fetch failed");
    notify();
  } finally {
    pending.delete(key);
  }
}

export function retryLiveDashboard(): void {
  void fetchLiveDashboard(true);
}

export function useDashboardData(): State & { isLive: boolean | null } {
  const live = useLiveMode();
  const cid = useLiveCompany();
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    subs.add(bump);
    return () => {
      subs.delete(bump);
    };
  }, []);
  useEffect(() => {
    if (live) void fetchLiveDashboard();
  }, [live, cid]);

  const data = live ? (cache.get(keyOf(cid)) ?? null) : null;
  const error = live ? (errors.get(keyOf(cid)) ?? null) : null;
  const loading = live === true && !data && !error;
  return { data, loading, error, isLive: live };
}
