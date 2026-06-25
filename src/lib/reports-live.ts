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
import { rpc, num } from "./founder-briefing-live";
import { useLiveMode, useLiveCompany } from "./live-data";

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
    return {
      key: p.key,
      label: p.label,
      from: ref?.period_from,
      to: ref?.period_to,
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
}
