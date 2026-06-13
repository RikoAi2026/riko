"use client";

/* ═══════════════════════════════════════════════════════════════
   reports-live — the Reports screen's data source.

   Reuses useDashboardData() for the heavy lifting (P&L, cash, monthly
   cash flow, expense ledgers, receivables total + window) so Reports
   show the SAME numbers as the Dashboard, then adds report-specific
   pulls the dashboard doesn't carry:
     - get_receivables_from_ledger   → top-5 outstanding parties
     - get_top_customers_by_sales    → top customers / channel mix
     - get_profit_and_loss_statement → the PRIOR 12-month window, for
                                        a YoY comparison (Board deck)

   Notes / honesty:
   - YoY is "current 12-mo window vs the prior 12-mo window" computed
     from the dashboard's anchored window — NOT an Apr–Mar FY, because
     book years differ per company and the today-anchored FY fns return
     null on historical books.
   - get_gst_bifurcation is NOT on the gateway allowlist, so GST stays
     unbacked (the screen shows an honest "not connected" panel).
   - No balance-sheet RPC exists, so CR/QR/CCC aren't derivable; GM and
     DSO are (DSO = receivables ÷ (revenue ÷ 365)).
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { rpc, num, iso, addDays } from "./founder-briefing-live";
import { useLiveMode, useLiveCompany } from "./live-data";
import { useDashboardData, type ExpenseLedger } from "./dashboard-live";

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
}

interface Extras {
  receivablesTop: NamedAmount[];
  topCustomers: NamedAmount[];
  pnlPrev: ReportsPnl | null;
  prevWindowFrom: string;
  prevWindowTo: string;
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

/* ── module cache for the report-specific extras (keyed by company) ── */
const cache = new Map<number, Extras>();
const errors = new Map<number, string>();
const pending = new Set<number>();
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

/** The prior 12-month window ending the day before `windowFrom`. */
function priorWindow(windowFrom: string): { from: string; to: string } {
  const wf = new Date(windowFrom);
  const to = addDays(wf, -1);
  const from = new Date(wf);
  from.setFullYear(from.getFullYear() - 1);
  return { from: iso(from), to: iso(to) };
}

async function fetchExtras(cid: number, windowFrom: string): Promise<void> {
  if (pending.has(cid) || cache.has(cid)) return;
  pending.add(cid);
  errors.delete(cid);
  try {
    const prev = priorWindow(windowFrom);
    const [recv, customers, pnlPrev] = await Promise.all([
      rpc<Record<string, unknown>>("get_receivables_from_ledger", { p_company_id: cid }).catch(() => []),
      rpc<Record<string, unknown>>("get_top_customers_by_sales", { p_company_id: cid }).catch(() => []),
      rpc<Record<string, unknown>>("get_profit_and_loss_statement", {
        p_company_id: cid,
        start_date: prev.from,
        end_date: prev.to,
      }).catch(() => []),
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

    cache.set(cid, {
      receivablesTop,
      topCustomers,
      pnlPrev: toPnl((pnlPrev as Record<string, unknown>[])[0]),
      prevWindowFrom: prev.from,
      prevWindowTo: prev.to,
    });
    notify();
  } catch (e) {
    errors.set(cid, e instanceof Error ? e.message : "Live reports fetch failed");
    notify();
  } finally {
    pending.delete(cid);
  }
}

export function retryLiveReports(): void {
  cache.clear();
  errors.clear();
  notify();
}

export function useReportsData(): ReportsData {
  const live = useLiveMode();
  const cid = useLiveCompany();
  const dash = useDashboardData();
  const [, setTick] = useState(0);

  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    subs.add(bump);
    return () => {
      subs.delete(bump);
    };
  }, []);

  const windowFrom = dash.data?.windowFrom ?? null;
  useEffect(() => {
    if (live && windowFrom) void fetchExtras(cid, windowFrom);
  }, [live, cid, windowFrom]);

  const d = dash.data;
  const extras = live ? cache.get(cid) ?? null : null;

  // P&L (current window) — straight from the dashboard's fn call.
  const pnl: ReportsPnl | null = d?.pnl
    ? {
        revenue: d.pnl.total_revenue,
        cogs: d.pnl.total_cogs,
        grossProfit: d.pnl.gross_profit,
        grossMarginPct: d.pnl.gross_margin_percent,
        indirectExpenses: d.pnl.indirect_expenses,
        netProfit: d.pnl.net_profit,
        netMarginPct: d.pnl.net_margin_percent,
      }
    : null;

  // Burn = average monthly net cash; runway = cash ÷ |burn| when burning.
  const flows = d?.cashFlow ?? [];
  const burnMonthly = flows.length
    ? flows.reduce((s, r) => s + num(r.net_cash_flow), 0) / flows.length
    : null;
  const cash = d?.cash?.total ?? null;
  const runwayMonths =
    cash != null && burnMonthly != null && burnMonthly < 0 ? cash / Math.abs(burnMonthly) : null;

  // Latest month revenue + MoM, from the monthly P&L rows.
  const months = d?.profitMonths ?? [];
  const last = months[months.length - 1];
  const prevM = months[months.length - 2];
  const latestMonth = last
    ? {
        label: String(last.month ?? ""),
        revenue: num(last.total_revenue),
        momPct:
          prevM && num(prevM.total_revenue) !== 0
            ? ((num(last.total_revenue) - num(prevM.total_revenue)) / num(prevM.total_revenue)) * 100
            : null,
      }
    : null;

  const receivablesTotal = d?.receivablesTotal ?? null;
  const dsoDays =
    receivablesTotal != null && pnl && pnl.revenue > 0
      ? receivablesTotal / (pnl.revenue / 365)
      : null;

  const loading = live === true && !d && !dash.error;
  const error = live ? dash.error ?? (cid ? errors.get(cid) ?? null : null) : null;

  return {
    isLive: live,
    loading,
    error,
    windowFrom,
    windowTo: d?.windowTo ?? null,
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
    expenseLedgers: d?.expenseLedgers ?? [],
    topCustomers: extras?.topCustomers ?? [],
    dsoDays,
  };
}
