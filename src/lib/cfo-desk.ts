"use client";

/* ═══════════════════════════════════════════════════════════════
   cfo-desk — the CFO Desk's data engine.

   A real-CFO advisory read for the business owner, built by pure
   COMPOSITION of the existing live hooks (useDashboardData +
   useSalesData + useInventoryData) plus ONE supplementary fetch the
   three screens don't already make:
     - get_billwise_receivables (p_only_open) → per-party days_overdue,
       aggregated to "who's dragging your cash right now" + the total
       ₹ stuck past due. (The three hooks only carry net ledger
       balances, not bill-level aging.)
     - get_prioritized_payables → the "pay this first" decision.
     - computeCashRunwayLive() → the forward scenario levers (same
       engine the Cash Runway skill uses, so the desk and that skill
       agree to the rupee).

   No new RPC functions, no gateway change — every figure traces to a
   curated fn already in the catalog. Runway / DSO / concentration are
   recomputed locally with the SAME formulas dashboard-wow / reports-
   live / outstanding-live use, so the desk never disagrees with the
   rest of the app.

   Honesty (hard rules):
   - Anchored to the latest month WITH sales ("as of {anchor}"), never
     "today" — the RDS copy is a frozen migration snapshot.
   - NA-safe: a builder returns null/empty rather than a fake zero.
   - There is NO per-customer payment-SPEED data (get_party_average_
     payment_days returns 0 rows), so "fast vs slow payers" is framed
     as CURRENT standing + aging, never historical speed (speedNote).
   - COGS is purchase-based (margin caveat) and working capital is
     receivables − payables (operating proxy — no full balance sheet).
   - Mode-aware voice via clientSafe: dev speaks to "your business";
     the client box says "{company}'s books" (tenancy pending).
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { useDashboardData } from "./dashboard-live";
import { useSalesData } from "./sales-live";
import { useInventoryData } from "./inventory-live";
import { useCompany } from "./company-context";
import { useLiveCompany } from "./live-data";
import {
  rpc,
  num,
  resolveLiveCompany,
  type BriefPrioritizedRow,
} from "./founder-briefing-live";
import { computeCashRunwayLive, type CashRunwayLive } from "./cash-runway-live";
import { formatINR } from "./data";
import { clientSafe } from "./feature-flags";

/* ---------- public types ---------- */

export type Tone = "good" | "watch" | "bad";

export interface CfoVital {
  key: string;
  label: string;
  value: string;
  tone: Tone;
  verdict: string;
}

export interface CfoPoint {
  id: string;
  icon: string; // emoji key (renderer maps to Lucide)
  text: string;
  tone: Tone;
  valueDisplay?: string;
}

export type CfoDrill =
  | { kind: "tab"; tab: string }
  | { kind: "outstanding"; sub: "receivables" | "payables" }
  | { kind: "ask"; text: string };

export interface CfoAction {
  id: string;
  title: string;
  why: string;
  impactDisplay: string | null;
  impactValue: number;
  drill: CfoDrill;
}

export interface CfoCustomer {
  name: string;
  amountDisplay: string;
  daysOverdue?: number;
  oldestBill?: string;
  churnRisk?: string | null;
  note?: string;
}

export interface CfoCashflow {
  cashDisplay: string | null;
  netFlowDisplay: string | null;
  runwayLabel: string | null;
  dsoLabel: string | null;
  workingCapitalDisplay: string | null;
  overdueReceivablesDisplay: string | null;
  trend: { label: string; net: number }[];
}

export interface CfoScenario {
  name: string;
  lever: string;
  runwayLabel: string;
  deltaLabel: string | null;
  basis: "computed" | "assumption";
}

export interface CfoOutlook {
  forecast: { label: string; net: number; cumulative: number }[];
  scenarios: CfoScenario[];
  recommendation: string | null;
}

export interface CfoDesk {
  loading: boolean;
  /** Bill-level + scenario fetch (overdue aging, prioritized payables,
   *  runway scenarios) has landed — the customer-standing and outlook
   *  sections wait on this rather than showing a false empty state. */
  extraReady: boolean;
  isLive: boolean | null;
  companyName: string;
  anchorLabel: string | null;
  narrative: string[];
  vitals: CfoVital[];
  strengths: CfoPoint[];
  drags: CfoPoint[];
  actions: CfoAction[];
  cashflow: CfoCashflow | null;
  customers: { reliable: CfoCustomer[]; dragging: CfoCustomer[]; speedNote: string } | null;
  outlook: CfoOutlook | null;
  starters: string[];
}

/* ---------- supplementary fetch (billwise aging + prioritized + runway) ---------- */

interface BillRow {
  party_name: string | null;
  days_overdue: number;
  outstanding_amount: number;
  invoice_number?: string | null;
  bill_name?: string | null;
  due_date?: string | null;
}
interface OverdueParty {
  party: string;
  maxDays: number;
  totalOpen: number;
  overdueOpen: number;
  oldestBill: string | null;
}
interface CfoExtra {
  hasBillwise: boolean;
  overdueParties: OverdueParty[];
  overdueTotal: number;
  prioritized: BriefPrioritizedRow[];
  runway: CashRunwayLive | null;
}

const extraCache = new Map<number, CfoExtra>();
const extraPending = new Set<number>();
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

const PAGE = 500;
const MAX_PAGES = 8;

async function fetchCfoExtra(force = false): Promise<void> {
  const company = await resolveLiveCompany();
  if (!company) return;
  const cid = company.id;
  if (!force && (extraCache.has(cid) || extraPending.has(cid))) return;
  if (extraPending.has(cid)) return;
  extraPending.add(cid);
  try {
    const safe = async <T,>(p: Promise<T[]>): Promise<T[]> => {
      try {
        return await p;
      } catch {
        return [];
      }
    };

    /* Bill-wise receivables — per-bill days_overdue, paged. Aggregate to
       party level: max days overdue + ₹ open on overdue bills. This is
       the spine of "who's dragging your cash right now". */
    const byParty = new Map<string, OverdueParty>();
    let overdueTotal = 0;
    let hasBillwise = false;
    for (let page = 0; page < MAX_PAGES; page++) {
      const rows = await safe(
        rpc<BillRow>("get_billwise_receivables", {
          p_company_id: cid,
          p_only_open: true,
          _limit: PAGE,
          _offset: page * PAGE,
        }),
      );
      if (rows.length) hasBillwise = true;
      for (const b of rows) {
        const party = b.party_name ?? "";
        if (!party) continue;
        const days = Math.max(0, num(b.days_overdue));
        const open = num(b.outstanding_amount);
        const cur =
          byParty.get(party) ?? { party, maxDays: 0, totalOpen: 0, overdueOpen: 0, oldestBill: null };
        cur.totalOpen += open;
        if (days > 0) {
          cur.overdueOpen += open;
          overdueTotal += open;
        }
        if (days >= cur.maxDays) {
          cur.maxDays = days;
          cur.oldestBill = b.invoice_number || b.bill_name || null;
        }
        byParty.set(party, cur);
      }
      if (rows.length < PAGE) break;
    }
    const overdueParties = [...byParty.values()]
      .filter((p) => p.maxDays > 0 && p.overdueOpen > 0)
      .sort((a, b) => (b.maxDays !== a.maxDays ? b.maxDays - a.maxDays : b.overdueOpen - a.overdueOpen));

    const prioritizedRaw = await safe(
      rpc<BriefPrioritizedRow>("get_prioritized_payables", { p_company_id: cid }),
    );
    const prioritized = [...prioritizedRaw]
      .sort((a, b) => num(b.urgency_score) - num(a.urgency_score))
      .slice(0, 3);

    let runway: CashRunwayLive | null = null;
    try {
      runway = await computeCashRunwayLive();
    } catch {
      runway = null;
    }

    extraCache.set(cid, { hasBillwise, overdueParties, overdueTotal, prioritized, runway });
    notify();
  } catch {
    // Supplementary only — the desk still renders from the three hooks.
  } finally {
    extraPending.delete(cid);
  }
}

export function retryCfoExtra(): void {
  void fetchCfoExtra(true);
}

/* ---------- shared derivations (same formulas as the live libs) ---------- */

type Dash = NonNullable<ReturnType<typeof useDashboardData>["data"]>;
type Sales = NonNullable<ReturnType<typeof useSalesData>["data"]>;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function fmtMonth(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})/.exec(iso);
  if (!m) return null;
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  return `${MONTHS[mo - 1]} ${m[1]}`;
}

/** Runway in MONTHS. Authoritative source is the dedicated cash-runway
 *  engine (recent-6-month burn — what a CFO means by "current runway");
 *  until that supplementary fetch lands we approximate from the last 6 of
 *  the dashboard's monthly cash-flow rows (same fn, same recent window),
 *  so the headline vital never contradicts the scenarios below it. null =
 *  not burning (cash-positive) or no data. */
function runwayMonthsOf(d: Dash | null, extra: CfoExtra | null): number | null {
  if (extra?.runway) return extra.runway.baseRunwayMonths;
  if (!d?.cashFlow?.length || !d.cash) return null;
  const recent = d.cashFlow.slice(-6);
  const avg = recent.reduce((s, c) => s + c.net_cash_flow, 0) / recent.length;
  if (avg >= 0 || d.cash.total <= 0) return null;
  return d.cash.total / Math.abs(avg);
}
function runwayWeeksOf(d: Dash | null, extra: CfoExtra | null): number | null {
  const m = runwayMonthsOf(d, extra);
  return m == null ? null : Math.min(104, Math.max(1, Math.round(m * 4.345)));
}
/** Receivables ÷ daily revenue (reports-live's DSO). */
function dsoOf(d: Dash | null): number | null {
  if (!d || d.receivablesTotal == null || !d.pnl || d.pnl.total_revenue <= 0) return null;
  return d.receivablesTotal / (d.pnl.total_revenue / 365);
}
/** Recent monthly net — matches the runway basis (cash-runway engine when
 *  loaded, else the last 6 dashboard rows), so the burn figure and the
 *  runway always tell the same story. */
function monthlyNetOf(d: Dash | null, extra: CfoExtra | null): number | null {
  if (extra?.runway) return extra.runway.baseMonthlyNet;
  if (!d?.cashFlow?.length) return null;
  const recent = d.cashFlow.slice(-6);
  return recent.reduce((s, c) => s + c.net_cash_flow, 0) / recent.length;
}
function concentrationOf(d: Dash | null, s: Sales | null): { name: string; share: number } | null {
  if (!s?.partyWise?.length || !d?.salesTotal || d.salesTotal <= 0) return null;
  const top = s.partyWise[0];
  const share = Math.round((top.net_amount / d.salesTotal) * 100);
  return share > 0 ? { name: top.party_name, share } : null;
}
const lowerFirst = (t: string) => (t ? t.charAt(0).toLowerCase() + t.slice(1) : t);

/* ---------- builders ---------- */

function buildVitals(d: Dash | null, s: Sales | null, extra: CfoExtra | null): CfoVital[] {
  const out: CfoVital[] = [];

  if (d?.cash) {
    const rw = runwayWeeksOf(d, extra);
    if (rw == null) {
      out.push({
        key: "cash",
        label: "Cash & runway",
        value: formatINR(d.cash.total),
        tone: "good",
        verdict: "Cash-positive — no burn to fund right now",
      });
    } else {
      const tone: Tone = rw <= 12 ? "bad" : rw <= 26 ? "watch" : "good";
      out.push({
        key: "cash",
        label: "Cash & runway",
        value: `${formatINR(d.cash.total)} · ~${rw}w`,
        tone,
        verdict:
          tone === "bad"
            ? `Only about ${rw} weeks of cushion — this is the thing to fix`
            : tone === "watch"
              ? `About ${rw} weeks of runway — worth keeping an eye on`
              : `About ${rw} weeks of runway — comfortable`,
      });
    }
  }

  if (d?.pnl) {
    const nm = d.pnl.net_margin_percent;
    const tone: Tone = nm < 0 ? "bad" : nm < 5 ? "watch" : "good";
    out.push({
      key: "profit",
      label: "Profitability",
      value: `${nm.toFixed(1)}%`,
      tone,
      verdict:
        nm < 0
          ? `Running a loss — net margin is ${nm.toFixed(1)}%`
          : nm < 5
            ? `Thin net margin at ${nm.toFixed(1)}%`
            : `Healthy net margin at ${nm.toFixed(1)}%`,
    });
  }

  const avg = monthlyNetOf(d, extra);
  if (avg != null) {
    const tone: Tone = avg < 0 ? "watch" : "good";
    out.push({
      key: "flow",
      label: "Monthly cash flow",
      value: formatINR(avg, { showSign: true }),
      tone,
      verdict:
        avg < 0
          ? `Burning about ${formatINR(Math.abs(avg))} a month on average`
          : `Net positive — about ${formatINR(avg)} a month`,
    });
  }

  const dso = dsoOf(d);
  if (dso != null) {
    const tone: Tone = dso > 90 ? "bad" : dso > 60 ? "watch" : "good";
    out.push({
      key: "dso",
      label: "Collections (DSO)",
      value: `${Math.round(dso)} days`,
      tone,
      verdict:
        dso > 90
          ? `Customers take ${Math.round(dso)} days to pay — slow`
          : dso > 60
            ? `Collections run ${Math.round(dso)} days`
            : `Customers pay in about ${Math.round(dso)} days — healthy`,
    });
  }

  const conc = concentrationOf(d, s);
  if (conc) {
    const tone: Tone = conc.share >= 60 ? "bad" : conc.share >= 40 ? "watch" : "good";
    out.push({
      key: "conc",
      label: "Customer concentration",
      value: `${conc.share}%`,
      tone,
      verdict:
        conc.share >= 40
          ? `${conc.name} is ${conc.share}% of revenue — concentrated`
          : `Well spread — the top customer is ${conc.share}%`,
    });
  }

  return out;
}

function buildStrengths(d: Dash | null, s: Sales | null): CfoPoint[] {
  const out: CfoPoint[] = [];
  if (d?.pnl && d.pnl.gross_margin_percent >= 25) {
    out.push({
      id: "str-gm",
      icon: "📊",
      tone: "good",
      text: `Gross margin is solid at ${d.pnl.gross_margin_percent.toFixed(1)}%`,
      valueDisplay: `${d.pnl.gross_margin_percent.toFixed(1)}%`,
    });
  }
  if (d?.pnl && d.pnl.net_profit > 0) {
    out.push({
      id: "str-net",
      icon: "💰",
      tone: "good",
      text: `The business is profitable — ${formatINR(d.pnl.net_profit)} net over the window`,
      valueDisplay: formatINR(d.pnl.net_profit),
    });
  }
  if (s?.monthly && s.monthly.length >= 2) {
    const last = s.monthly[s.monthly.length - 1];
    const prev = s.monthly[s.monthly.length - 2];
    if (prev.total_sales > 0) {
      const mom = ((last.total_sales - prev.total_sales) / prev.total_sales) * 100;
      if (mom >= 0) {
        out.push({
          id: "str-mom",
          icon: "📈",
          tone: "good",
          text: `Revenue grew ${mom.toFixed(1)}% last month (${last.month_year})`,
          valueDisplay: `+${mom.toFixed(1)}%`,
        });
      }
    }
  }
  if (s?.yearly && s.yearly.length >= 2) {
    const ly = s.yearly[s.yearly.length - 1];
    if (ly.growthPct != null && ly.growthPct >= 0) {
      out.push({
        id: "str-yoy",
        icon: "📈",
        tone: "good",
        text: `Up ${ly.growthPct.toFixed(1)}% year-on-year in ${ly.year}`,
        valueDisplay: `+${ly.growthPct.toFixed(1)}%`,
      });
    }
  }
  if (d?.cashFlow && d.cashFlow.length) {
    const pos = d.cashFlow.filter((c) => c.net_cash_flow >= 0).length;
    if (pos > d.cashFlow.length / 2) {
      out.push({
        id: "str-cashpos",
        icon: "💰",
        tone: "good",
        text: `${pos} of ${d.cashFlow.length} months ran cash-positive`,
      });
    }
  }
  if (s?.partyWise && s.partyWise.length >= 3 && d?.salesTotal && d.salesTotal > 0) {
    const top3 = s.partyWise.slice(0, 3).reduce((a, p) => a + p.net_amount, 0);
    const sh = Math.round((top3 / d.salesTotal) * 100);
    if (sh > 0 && sh < 50) {
      out.push({
        id: "str-spread",
        icon: "⚖",
        tone: "good",
        text: `Revenue is well spread — your top 3 customers are only ${sh}%`,
        valueDisplay: `${sh}%`,
      });
    }
  }
  return out.slice(0, 4);
}

function buildDrags(d: Dash | null, s: Sales | null, extra: CfoExtra | null): CfoPoint[] {
  const out: CfoPoint[] = [];
  const rw = runwayWeeksOf(d, extra);
  if (rw != null && rw <= 26) {
    out.push({
      id: "drag-runway",
      icon: "⏰",
      tone: rw <= 12 ? "bad" : "watch",
      text: `Runway is ${rw <= 12 ? "tight" : "limited"} at about ${rw} weeks`,
      valueDisplay: `~${rw}w`,
    });
  }
  if (extra?.overdueTotal && extra.overdueTotal > 0) {
    out.push({
      id: "drag-overdue",
      icon: "💔",
      tone: "watch",
      text: `${formatINR(extra.overdueTotal)} is stuck in overdue invoices`,
      valueDisplay: formatINR(extra.overdueTotal),
    });
  }
  const conc = concentrationOf(d, s);
  if (conc && conc.share >= 40) {
    out.push({
      id: "drag-conc",
      icon: "👤",
      tone: conc.share >= 60 ? "bad" : "watch",
      text: `${conc.name} alone is ${conc.share}% of revenue — heavy concentration`,
      valueDisplay: `${conc.share}%`,
    });
  }
  if (d?.cashFlow && d.cashFlow.length) {
    const neg = d.cashFlow.filter((c) => c.net_cash_flow < 0);
    if (neg.length) {
      const worst = [...neg].sort((a, b) => a.net_cash_flow - b.net_cash_flow)[0];
      out.push({
        id: "drag-negmonths",
        icon: "📉",
        tone: neg.length >= d.cashFlow.length / 2 ? "bad" : "watch",
        text: `${neg.length} of ${d.cashFlow.length} months burned cash — worst was ${worst.period}`,
      });
    }
  }
  if (d?.pnl && d.pnl.net_profit < 0) {
    out.push({
      id: "drag-loss",
      icon: "⚠",
      tone: "bad",
      text: `The business is running a loss of ${formatINR(Math.abs(d.pnl.net_profit))} over the window`,
      valueDisplay: formatINR(d.pnl.net_profit, { showSign: true }),
    });
  }
  if (d?.expenseLedgers?.[0] && d?.expenses && d.expenses.total > 0 && d?.pnl && d.pnl.total_revenue > 0) {
    const tc = d.expenseLedgers[0];
    const shareOfRev = Math.round((tc.total_amount / d.pnl.total_revenue) * 100);
    out.push({
      id: "drag-cost",
      icon: "🔥",
      tone: "watch",
      text: `${tc.ledger_name} is your biggest cost line — ${formatINR(tc.total_amount)} (${shareOfRev}% of revenue)`,
      valueDisplay: formatINR(tc.total_amount),
    });
  }
  const dso = dsoOf(d);
  if (dso != null && dso > 60) {
    out.push({
      id: "drag-dso",
      icon: "🐢",
      tone: dso > 90 ? "bad" : "watch",
      text: `Collections are slow — DSO is ${Math.round(dso)} days`,
      valueDisplay: `${Math.round(dso)}d`,
    });
  }
  return out.slice(0, 5);
}

function buildActions(d: Dash | null, extra: CfoExtra | null): CfoAction[] {
  const out: CfoAction[] = [];

  if (extra?.overdueTotal && extra.overdueTotal > 0) {
    const n = extra.overdueParties.length;
    out.push({
      id: "act-collect",
      title: `Chase ${n} overdue account${n === 1 ? "" : "s"}`,
      why: `${formatINR(extra.overdueTotal)} is already past due — collecting it is the fastest cash you have, no new sales needed.`,
      impactDisplay: formatINR(extra.overdueTotal),
      impactValue: extra.overdueTotal,
      drill: { kind: "outstanding", sub: "receivables" },
    });
  } else if (d?.topReceivable) {
    out.push({
      id: "act-collect-top",
      title: `Collect from ${d.topReceivable.name}`,
      why: `${formatINR(d.topReceivable.amount)} is your single largest receivable.`,
      impactDisplay: formatINR(d.topReceivable.amount),
      impactValue: d.topReceivable.amount,
      drill: { kind: "outstanding", sub: "receivables" },
    });
  }

  if (extra?.prioritized?.length) {
    const p = extra.prioritized[0];
    const amt = num(p.recommended_payment ?? p.overdue_amount ?? p.total_payable);
    out.push({
      id: "act-pay",
      title: "Sequence your payables",
      why: `Pay ${p.vendor_name} first and hold the rest to protect your cash floor.`,
      impactDisplay: amt > 0 ? formatINR(amt) : null,
      impactValue: amt || 0,
      drill: { kind: "outstanding", sub: "payables" },
    });
  } else if (d?.topCreditor) {
    out.push({
      id: "act-pay-top",
      title: `Time the ${d.topCreditor.name} payment`,
      why: `${formatINR(d.topCreditor.amount)} is your largest payable — sequence it to keep cash above floor.`,
      impactDisplay: formatINR(d.topCreditor.amount),
      impactValue: d.topCreditor.amount * 0.3,
      drill: { kind: "outstanding", sub: "payables" },
    });
  }

  if (extra?.runway && extra.runway.monthlyRevenue > 0) {
    const priceDelta = extra.runway.monthlyRevenue * 0.05;
    out.push({
      id: "act-price",
      title: "Test a 5% price increase",
      why: `+${formatINR(priceDelta)} a month if volume holds — the biggest lever you fully control.`,
      impactDisplay: formatINR(priceDelta * 12),
      impactValue: priceDelta * 12,
      drill: { kind: "ask", text: "Model a 5% price increase on my cash runway" },
    });
  }

  if (d?.expenseLedgers?.[0] && d?.expenses && d.expenses.total > 0) {
    const tc = d.expenseLedgers[0];
    const save = tc.total_amount * 0.3;
    out.push({
      id: "act-cost",
      title: `Trim ${tc.ledger_name}`,
      why: `${formatINR(tc.total_amount)} over the window — a 30% cut frees about ${formatINR(save)}.`,
      impactDisplay: formatINR(save),
      impactValue: save,
      drill: { kind: "ask", text: `What changes if I cut ${tc.ledger_name} by 30%?` },
    });
  }

  return out.sort((a, b) => b.impactValue - a.impactValue).slice(0, 5);
}

function buildCustomers(
  s: Sales | null,
  extra: CfoExtra | null,
): CfoDesk["customers"] {
  if (!s && !extra) return null;
  const overdueNames = new Set((extra?.overdueParties ?? []).map((p) => p.party));
  const churnByName = new Map((s?.customerMetrics ?? []).map((c) => [c.name, c.churn_risk]));

  const dragging: CfoCustomer[] = (extra?.overdueParties ?? []).slice(0, 6).map((p) => ({
    name: p.party,
    amountDisplay: formatINR(p.overdueOpen || p.totalOpen),
    daysOverdue: p.maxDays,
    oldestBill: p.oldestBill ?? undefined,
    churnRisk: churnByName.get(p.party) ?? null,
  }));

  const reliable: CfoCustomer[] = (s?.topCustomers ?? [])
    .filter((c) => !overdueNames.has(c.party_name))
    .slice(0, 6)
    .map((c) => ({
      name: c.party_name,
      amountDisplay: formatINR(c.total_sales),
      note: "no open overdue",
    }));

  return {
    reliable,
    dragging,
    speedNote:
      "Based on current bill aging, not historical payment speed — that isn't in this books extract.",
  };
}

function buildCashflow(d: Dash | null, extra: CfoExtra | null): CfoCashflow | null {
  if (!d) return null;
  const rw = runwayWeeksOf(d, extra);
  const dso = dsoOf(d);
  const avg = monthlyNetOf(d, extra);
  const wc =
    d.receivablesTotal != null && d.payablesTotal != null ? d.receivablesTotal - d.payablesTotal : null;
  return {
    cashDisplay: d.cash ? formatINR(d.cash.total) : null,
    netFlowDisplay: avg != null ? formatINR(avg, { showSign: true }) : null,
    runwayLabel: rw == null ? "cash-positive" : `about ${rw} weeks`,
    dsoLabel: dso != null ? `${Math.round(dso)} days` : null,
    workingCapitalDisplay: wc != null ? formatINR(wc, { showSign: true }) : null,
    overdueReceivablesDisplay: extra?.overdueTotal ? formatINR(extra.overdueTotal) : null,
    trend: d.cashFlow.slice(-6).map((c) => ({ label: c.period, net: c.net_cash_flow })),
  };
}

function buildOutlook(d: Dash | null, extra: CfoExtra | null): CfoOutlook | null {
  const runway = extra?.runway ?? null;
  const forecast = (d?.forecast ?? []).slice(0, 3).map((f) => ({
    label: f.forecast_month,
    net: num(f.net_cash_flow),
    cumulative: num(f.cumulative_balance),
  }));
  const scenarios: CfoScenario[] = (runway?.scenarios ?? [])
    .filter((sc) => sc.name !== "Current run-rate")
    .slice(0, 4)
    .map((sc) => ({
      name: sc.name,
      lever: sc.lever,
      runwayLabel: sc.runwayAfterMonths == null ? "cash-positive" : `${sc.runwayAfterMonths.toFixed(1)} mo`,
      deltaLabel:
        sc.deltaVsBaseMonths == null
          ? null
          : `${sc.deltaVsBaseMonths >= 0 ? "+" : ""}${sc.deltaVsBaseMonths.toFixed(1)} mo`,
      basis: sc.basis,
    }));
  if (!forecast.length && !scenarios.length) return null;
  return { forecast, scenarios, recommendation: runway?.recommendation ?? null };
}

function buildNarrative(
  companyName: string,
  anchorLabel: string | null,
  vitals: CfoVital[],
  strengths: CfoPoint[],
  drags: CfoPoint[],
  actions: CfoAction[],
): string[] {
  if (!vitals.length && !strengths.length && !drags.length) return [];
  const lead = clientSafe("Here's my read on your business", `Here's my read on ${companyName}'s books`);
  const asOf = anchorLabel ? ` as of ${anchorLabel}` : "";
  const subj = clientSafe("you're", "the business is");
  const bad = vitals.filter((v) => v.tone === "bad").length;
  const watch = vitals.filter((v) => v.tone === "watch").length;
  const overall =
    bad >= 2 ? "under real pressure" : bad >= 1 || watch >= 2 ? "holding, with a couple of things to tighten" : "in good shape";

  const lines: string[] = [`${lead}${asOf}. Overall, ${subj} ${overall}.`];

  const parts: string[] = [];
  if (strengths[0]) parts.push(`What's working: ${lowerFirst(strengths[0].text)}.`);
  if (drags[0]) parts.push(`What I'd watch: ${lowerFirst(drags[0].text)}.`);
  if (parts.length) lines.push(parts.join(" "));

  if (actions[0]) {
    const impact = actions[0].impactDisplay ? ` — ${actions[0].impactDisplay} in play` : "";
    lines.push(
      `First move: ${lowerFirst(actions[0].title)}${impact}. ${clientSafe("Do that", "Doing that")} and the picture eases.`,
    );
  }
  return lines;
}

/* ---------- the hook ---------- */

const STARTERS = [
  "Why is my cash tight right now?",
  "Who should I chase first?",
  "Can I afford to hire?",
  "What's my single biggest risk?",
];

/** Clean the raw DB company name for display (drop a trailing parenthetical,
 *  an FY suffix, and the legal suffix) — same as dashboard-wow. */
function cleanCompanyName(raw: string): string {
  return raw
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/\s*-\s*\d{2}-\d{2,4}\s*$/, "")
    .replace(/\s+(pvt\.?\s*ltd\.?|private\s+limited|ltd\.?)\s*$/i, "")
    .trim();
}

export function useCfoDesk(): CfoDesk {
  const dash = useDashboardData();
  const sales = useSalesData();
  const inv = useInventoryData();
  const { current } = useCompany();
  const liveCid = useLiveCompany();

  const [, setTick] = useState(0);
  const [liveName, setLiveName] = useState<string | null>(null);

  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    subs.add(bump);
    return () => {
      subs.delete(bump);
    };
  }, []);

  useEffect(() => {
    if (dash.isLive) void fetchCfoExtra();
  }, [dash.isLive, liveCid]);

  // The live-books switcher updates the live-data company but NOT the React
  // company context — so the name must come from the LIVE company (same fix
  // dashboard-wow makes), or it sticks on the context default.
  useEffect(() => {
    let alive = true;
    resolveLiveCompany()
      .then((c) => {
        if (!alive) return;
        setLiveName(c ? cleanCompanyName(c.name) || null : null);
      })
      .catch(() => {
        if (alive) setLiveName(null);
      });
    return () => {
      alive = false;
    };
  }, [liveCid]);

  const d = dash.data;
  const s = sales.data;
  const extra = dash.isLive ? (extraCache.get(liveCid) ?? null) : null;
  const companyName = liveName ?? current.shortName;
  const anchorLabel = d ? fmtMonth(d.windowTo) : null;
  const loading = dash.loading || sales.loading || inv.loading;

  const vitals = buildVitals(d, s, extra);
  const strengths = buildStrengths(d, s);
  const drags = buildDrags(d, s, extra);
  const actions = buildActions(d, extra);
  const cashflow = buildCashflow(d, extra);
  const customers = buildCustomers(s, extra);
  const outlook = buildOutlook(d, extra);
  const narrative = buildNarrative(companyName, anchorLabel, vitals, strengths, drags, actions);

  return {
    loading,
    extraReady: dash.isLive ? extraCache.has(liveCid) : false,
    isLive: dash.isLive,
    companyName,
    anchorLabel,
    narrative,
    vitals,
    strengths,
    drags,
    actions,
    cashflow,
    customers,
    outlook,
    starters: STARTERS,
  };
}
