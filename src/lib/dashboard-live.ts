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
   - get_comprehensive_cash_flow(start_date, end_date, p_period)
   - get_expense_breakdown_by_ledger(start_date, end_date)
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
  outstanding_amount: number | null;
}
interface LedgerPayRow {
  /** Per-party column — total_outstanding repeats the grand total. */
  outstanding_amount: number | null;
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
  pnl: PnlRow | null;
  salesTotal: number | null;
  cash: { total: number; inHand: number; bank: number } | null;
  /** Σ get_receivables_from_ledger.outstanding_amount + party count
   *  (the summary fn is NULL at source — see header). */
  receivablesTotal: number | null;
  receivableParties: number | null;
  /** Σ get_payables_from_ledger.outstanding_amount + party count. */
  payablesTotal: number | null;
  payableParties: number | null;
  /** get_monthly_profit_breakdown rows inside the window, in order. */
  profitMonths: ProfitMonthRow[];
  /** get_comprehensive_cash_flow monthly rows. */
  cashFlow: CashFlowRow[];
  expenses: { total: number; direct: number; indirect: number } | null;
  forecast: ForecastRow[];
}

interface State {
  data: LiveDashboard | null;
  loading: boolean;
  error: string | null;
}

const cache = new Map<number, LiveDashboard>();
const errors = new Map<number, string>();
const pending = new Set<number>();
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

async function fetchLiveDashboard(force = false): Promise<void> {
  const company = await resolveLiveCompany();
  if (!company) return;
  const cid = company.id;
  if (!force && (cache.has(cid) || pending.has(cid))) return;
  if (pending.has(cid)) return;
  pending.add(cid);
  errors.delete(cid);
  try {
    const monthly = await rpc<MonthlyRow>("get_monthly_sales_data", { p_company_id: cid });
    const parsed = monthly
      .map((m) => ({ p: parseMonthLabel(m.month_label), total: num(m.total_sales) }))
      .filter((x): x is { p: NonNullable<ReturnType<typeof parseMonthLabel>>; total: number } => x.p !== null)
      .sort((a, b) => a.p.end.getTime() - b.p.end.getTime());
    const latest = parsed.filter((x) => x.total > 0).pop();
    if (!latest) {
      errors.set(cid, "No sales months on the books for this company");
      notify();
      return;
    }
    const windowTo = iso(latest.p.end);
    const windowFrom = iso(addDays(latest.p.end, -364));
    const yearTo = latest.p.end.getFullYear();
    const yearFrom = new Date(windowFrom).getFullYear();
    const years = yearFrom === yearTo ? [yearTo] : [yearFrom, yearTo];

    const safe = async <T,>(p: Promise<T[]>): Promise<T[]> => {
      try {
        return await p;
      } catch {
        return [];
      }
    };

    const [pnl, salesTotal, cashRows, recvSum, paySum, profitYears, cashFlow, expenses, forecast] =
      await Promise.all([
        safe(rpc<PnlRow>("get_profit_and_loss_statement", { start_date: windowFrom, end_date: windowTo, p_company_id: cid })),
        safe(rpc<{ total_sales: number; record_count: number }>("get_sales_total", { p_company_id: cid, p_start_date: windowFrom, p_end_date: windowTo })),
        safe(rpc<CashRow>("get_cash_bank_breakdown", { p_company_id: cid })),
        // Per-party rows — the one-call summary fns are NULL at source.
        safe(rpc<LedgerRecvRow>("get_receivables_from_ledger", { p_company_id: cid })),
        safe(rpc<LedgerPayRow>("get_payables_from_ledger", { p_company_id: cid })),
        Promise.all(years.map((y) => safe(rpc<ProfitMonthRow>("get_monthly_profit_breakdown", { p_year: y, p_company_id: cid })))),
        safe(rpc<CashFlowRow>("get_comprehensive_cash_flow", { p_company_id: cid, start_date: windowFrom, end_date: windowTo, p_period: "month" })),
        safe(rpc<ExpenseRow>("get_expense_breakdown_by_ledger", { p_company_id: cid, start_date: windowFrom, end_date: windowTo })),
        safe(rpc<ForecastRow>("forecast_cash_flow", { p_company_id: cid, p_months_ahead: 3 })),
      ]);

    // Window filter on the per-year profit rows (fn is calendar-year).
    const profitMonths = profitYears
      .flat()
      .filter((m) => m.period_start >= windowFrom.slice(0, 7) + "-01" && m.period_start <= windowTo)
      .sort((a, b) => a.period_start.localeCompare(b.period_start));

    if (!pnl.length && !salesTotal.length) {
      errors.set(cid, "Dashboard functions returned no rows for the anchored window");
      notify();
      return;
    }

    cache.set(cid, {
      windowFrom,
      windowTo,
      pnl: pnl[0] ?? null,
      salesTotal: salesTotal[0] ? num(salesTotal[0].total_sales) : null,
      cash: cashRows[0]
        ? { total: num(cashRows[0].total_cash_bank), inHand: num(cashRows[0].cash_in_hand), bank: num(cashRows[0].bank_accounts) }
        : null,
      // Σ of the per-party fn rows (documented fallback — summary fns
      // NULL at source). Same numbers the Outstanding screen shows.
      receivablesTotal: recvSum.length ? recvSum.reduce((s, r) => s + num(r.outstanding_amount ?? 0), 0) : null,
      receivableParties: recvSum.length || null,
      payablesTotal: paySum.length ? paySum.reduce((s, r) => s + num(r.outstanding_amount ?? 0), 0) : null,
      payableParties: paySum.length || null,
      profitMonths,
      cashFlow,
      expenses: expenses[0]
        ? { total: num(expenses[0].total_expense), direct: num(expenses[0].direct_expense), indirect: num(expenses[0].indirect_expense) }
        : null,
      forecast,
    });
    notify();
  } catch (e) {
    errors.set(cid, e instanceof Error ? e.message : "Live dashboard fetch failed");
    notify();
  } finally {
    pending.delete(cid);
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

  const data = live ? (cache.get(cid) ?? null) : null;
  const error = live ? (errors.get(cid) ?? null) : null;
  const loading = live === true && !data && !error;
  return { data, loading, error, isLive: live };
}
