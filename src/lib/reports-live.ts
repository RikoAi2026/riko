"use client";

/* ═══════════════════════════════════════════════════════════════
   reports-live — data source for the Reports module (P&L + Balance Sheet).

   Five reporting periods = the 5 most recent financial years (Apr–Mar)
   present in the company's data, derived from get_monthly_sales_data.
   Default = the latest FY ("This Year").

   Per selected period we fetch, from the gateway:
     - get_pnl_ledger_lines(p_company_id, start_date, end_date)
         ledger-level P&L lines (income Cr-negative, expense Dr-positive).
     - get_balance_sheet_calc(p_company_id, p_as_of_date)
         computed Balance Sheet as of the FY end (Dr +, Cr −).

   Both are period-accurate (computed from vouchers in/up-to the range), so
   switching the period re-fetches real figures for that FY. The Balance
   Sheet balances to the data's own residual, surfaced as a "Difference" row.
   ═══════════════════════════════════════════════════════════════ */

import { useCallback, useEffect, useRef, useState } from "react";
import { rpc, num, parseMonthLabel } from "./founder-briefing-live";
import { useLiveMode, useLiveCompany } from "./live-data";

export interface FyPeriod {
  key: string;
  label: string;
  from: string; // YYYY-04-01
  to: string; // (YYYY+1)-03-31
}

export interface StatementLine {
  name: string;
  amount: number; // positive display value
}
export interface StatementGroup {
  key: string;
  label: string;
  total: number;
  lines: StatementLine[];
}

export interface PnlData {
  revenue: number;
  otherIncome: number;
  cogs: number;
  grossProfit: number;
  grossMarginPct: number;
  indirectExpenses: number;
  netProfit: number;
  netMarginPct: number;
  incomeGroups: StatementGroup[];
  expenseGroups: StatementGroup[];
}

export interface BsData {
  assets: StatementGroup[];
  liabilities: StatementGroup[];
  assetsTotal: number;
  liabilitiesTotal: number;
  difference: number; // assets − liabilities (data residual)
}

export interface ReportsModule {
  isLive: boolean | null;
  periods: FyPeriod[];
  selectedKey: string | null;
  setSelectedKey: (key: string) => void;
  periodsLoading: boolean;
  loading: boolean;
  error: string | null;
  pnl: PnlData | null;
  bs: BsData | null;
}

/* ── FY derivation (Apr→Mar), reusing the dashboard's fyStarts logic ── */
function deriveFyPeriods(monthLabels: string[]): FyPeriod[] {
  const fyStarts = new Set<number>();
  for (const label of monthLabels) {
    const p = parseMonthLabel(label);
    if (!p) continue;
    const e = p.end;
    fyStarts.add(e.getMonth() >= 3 ? e.getFullYear() : e.getFullYear() - 1); // Apr+ → FY starts this year
  }
  return [...fyStarts]
    .sort((a, b) => b - a)
    .slice(0, 5)
    .map((y, i) => ({
      key: `fy-${y}`,
      label: `${i === 0 ? "This Year · " : ""}FY ${y}-${String(y + 1).slice(2)}`,
      from: `${y}-04-01`,
      to: `${y + 1}-03-31`,
    }));
}

/* ── transforms ── */
const INCOME_SECTIONS = new Set(["Revenue", "Direct Income", "Indirect Income"]);

function buildPnl(rows: { section: string | null; ledger_name: string; amount: unknown }[]): PnlData {
  const bySection = new Map<string, StatementLine[]>();
  for (const r of rows) {
    if (!r.section) continue;
    const amt = num(r.amount);
    const disp = INCOME_SECTIONS.has(r.section) ? -amt : amt; // income Cr→positive, expense Dr→positive
    if (!bySection.has(r.section)) bySection.set(r.section, []);
    bySection.get(r.section)!.push({ name: r.ledger_name, amount: disp });
  }
  const group = (key: string, label: string): StatementGroup => {
    const lines = (bySection.get(key) ?? []).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
    return { key, label, total: lines.reduce((s, l) => s + l.amount, 0), lines };
  };
  const revenue = group("Revenue", "Sales / Revenue");
  const directInc = group("Direct Income", "Direct Income");
  const indirectInc = group("Indirect Income", "Indirect Income");
  const purchases = group("Purchases", "Purchases");
  const directExp = group("Direct Expenses", "Direct Expenses");
  const indirectExp = group("Indirect Expenses", "Indirect / Operating Expenses");

  const cogs = purchases.total + directExp.total;
  const grossProfit = revenue.total + directInc.total - cogs;
  const netProfit = grossProfit + indirectInc.total - indirectExp.total;
  const base = revenue.total || 1;
  return {
    revenue: revenue.total,
    otherIncome: directInc.total + indirectInc.total,
    cogs,
    grossProfit,
    grossMarginPct: revenue.total > 0 ? (grossProfit / base) * 100 : 0,
    indirectExpenses: indirectExp.total,
    netProfit,
    netMarginPct: revenue.total > 0 ? (netProfit / base) * 100 : 0,
    incomeGroups: [revenue, directInc, indirectInc].filter((g) => g.lines.length),
    expenseGroups: [purchases, directExp, indirectExp].filter((g) => g.lines.length),
  };
}

const ASSET_ORDER = ["Fixed Assets", "Investments", "Current Assets", "Branch / Divisions", "Misc. Expenses (Asset)", "Suspense / Other"];
const LIAB_ORDER = ["Capital Account", "Loans (Liability)", "Current Liabilities", "Profit & Loss A/c", "Suspense / Other"];

function buildBs(rows: { side: string; section: string; ledger_name: string; amount: unknown }[]): BsData {
  const groupsFor = (side: "Assets" | "Liabilities", order: string[]): StatementGroup[] => {
    const map = new Map<string, StatementLine[]>();
    for (const r of rows) {
      if (r.side !== side) continue;
      const disp = side === "Assets" ? num(r.amount) : -num(r.amount);
      if (!map.has(r.section)) map.set(r.section, []);
      map.get(r.section)!.push({ name: r.ledger_name, amount: disp });
    }
    return [...map.entries()]
      .map(([key, lines]) => ({
        key,
        label: key,
        total: lines.reduce((s, l) => s + l.amount, 0),
        lines: lines.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)),
      }))
      .sort((a, b) => {
        const ia = order.indexOf(a.key), ib = order.indexOf(b.key);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      });
  };
  const assets = groupsFor("Assets", ASSET_ORDER);
  const liabilities = groupsFor("Liabilities", LIAB_ORDER);
  const assetsTotal = assets.reduce((s, g) => s + g.total, 0);
  const liabilitiesTotal = liabilities.reduce((s, g) => s + g.total, 0);
  return { assets, liabilities, assetsTotal, liabilitiesTotal, difference: assetsTotal - liabilitiesTotal };
}

/* ── module caches (avoid refetch across remounts / tab switches) ── */
const periodsCache = new Map<number, FyPeriod[]>();
const dataCache = new Map<string, { pnl: PnlData | null; bs: BsData | null }>();
const keyOf = (cid: number, periodKey: string) => `${cid}:${periodKey}`;

export function useReportsModule(): ReportsModule {
  const live = useLiveMode();
  const cid = useLiveCompany();
  const [periods, setPeriods] = useState<FyPeriod[]>(() => periodsCache.get(cid) ?? []);
  const [periodsLoading, setPeriodsLoading] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [data, setData] = useState<{ pnl: PnlData | null; bs: BsData | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqId = useRef(0);

  // 1) Load the FY periods for the active company.
  useEffect(() => {
    if (!live || !cid) return;
    const cached = periodsCache.get(cid);
    if (cached) {
      setPeriods(cached);
      setSelectedKey((k) => k ?? cached[0]?.key ?? null);
      return;
    }
    let cancelled = false;
    setPeriodsLoading(true);
    rpc<{ month_label: string }>("get_monthly_sales_data", { p_company_id: cid })
      .then((rows) => {
        if (cancelled) return;
        const fys = deriveFyPeriods(rows.map((r) => r.month_label));
        periodsCache.set(cid, fys);
        setPeriods(fys);
        setSelectedKey(fys[0]?.key ?? null);
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "Failed to load periods"))
      .finally(() => !cancelled && setPeriodsLoading(false));
    return () => {
      cancelled = true;
    };
  }, [live, cid]);

  // Reset selection when the company changes.
  useEffect(() => {
    setSelectedKey(periodsCache.get(cid)?.[0]?.key ?? null);
    setData(null);
  }, [cid]);

  // 2) Fetch P&L + BS for the selected period.
  useEffect(() => {
    if (!live || !cid || !selectedKey) return;
    const period = (periodsCache.get(cid) ?? periods).find((p) => p.key === selectedKey);
    if (!period) return;
    const ck = keyOf(cid, selectedKey);
    const cached = dataCache.get(ck);
    if (cached) {
      setData(cached);
      setError(null);
      return;
    }
    const myReq = ++reqId.current;
    setLoading(true);
    setError(null);
    Promise.all([
      rpc<{ section: string | null; ledger_name: string; amount: unknown }>("get_pnl_ledger_lines", {
        p_company_id: cid,
        start_date: period.from,
        end_date: period.to,
      }),
      rpc<{ side: string; section: string; ledger_name: string; amount: unknown }>("get_balance_sheet_calc", {
        p_company_id: cid,
        p_as_of_date: period.to,
      }),
    ])
      .then(([pnlRows, bsRows]) => {
        if (myReq !== reqId.current) return;
        const out = { pnl: buildPnl(pnlRows), bs: buildBs(bsRows) };
        dataCache.set(ck, out);
        setData(out);
      })
      .catch((e) => {
        if (myReq !== reqId.current) return;
        setError(e instanceof Error ? e.message : "Failed to load report");
        setData(null);
      })
      .finally(() => {
        if (myReq === reqId.current) setLoading(false);
      });
  }, [live, cid, selectedKey, periods]);

  const choosePeriod = useCallback((key: string) => setSelectedKey(key), []);

  return {
    isLive: live,
    periods,
    selectedKey,
    setSelectedKey: choosePeriod,
    periodsLoading,
    loading,
    error,
    pnl: data?.pnl ?? null,
    bs: data?.bs ?? null,
  };
}

/** Clear caches (e.g. a manual "refresh"). */
export function retryLiveReports(): void {
  periodsCache.clear();
  dataCache.clear();
}
