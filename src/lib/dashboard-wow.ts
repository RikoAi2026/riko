"use client";

/* ═══════════════════════════════════════════════════════════════
   dashboard-wow — the first-impression engine.

   Pure COMPOSITION of the existing live hooks (useDashboardData +
   useSalesData + useInventoryData). No new RPC functions, no gateway
   change — every figure here already comes back on a screen the app
   loads elsewhere. Runway + MoM are recomputed locally with the
   founder-briefing formulas so we never fire the briefing's ~9 extra
   RPCs on first paint.

   Returns three things for the reworked Dashboard:
   - reveal : one-time "Riko read your books" facts (years, vouchers,
              lifetime ₹, SKUs) — gates the first-run overlay.
   - hero   : the persistent at-a-glance vitals (cash, revenue, net,
              receivables) as preformatted chips.
   - ticker : a rotating pool of real insights across cash / growth /
              customers / cost / fact families. The lead item advances
              one slot each login (deterministic, SSR-safe — count % len,
              never Date.now()/Math.random()).

   Honesty: data is the shared demo company's REAL books, frozen at the
   anchor month (tenancy is pending). Copy is neutral and books-anchored
   ("these books", named company), never "your business"; everything is
   NA-safe (a builder returns null rather than a fake zero); fn citations
   are dev-only via fnCite.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { useDashboardData } from "./dashboard-live";
import { useSalesData } from "./sales-live";
import { useInventoryData } from "./inventory-live";
import { useCompany } from "./company-context";
import { useAuth } from "./auth-context";
import { useLiveCompany } from "./live-data";
import { resolveLiveCompany } from "./founder-briefing-live";
import { formatINR, type LiveStripProposal } from "./data";
import { fnCite, IS_CLIENT_MODE } from "./feature-flags";

/* ---------- types ---------- */

export type InsightFamily = "cash" | "growth" | "customers" | "cost" | "fact";
export type InsightTone = "neutral" | "good" | "watch";

export type InsightDrill =
  | { kind: "tab"; tab: string }
  | { kind: "outstanding"; sub: "receivables" | "payables" }
  | { kind: "chart"; id: string }
  | { kind: "ask"; text: string }
  | { kind: "none" };

export interface InsightItem {
  id: string;
  family: InsightFamily;
  /** Emoji key — the renderer maps it to a Lucide icon (never shown raw). */
  icon: string;
  headline: string;
  valueDisplay?: string;
  /** Context / freshness; fn citation is dev-only. */
  sub?: string;
  tone?: InsightTone;
  drill: InsightDrill;
}

export interface WowReveal {
  companyName: string;
  years: number | null;
  months: number | null;
  vouchers: number | null;
  lifetimeSalesDisplay: string | null;
  skus: number | null;
  anchorLabel: string | null;
}

export interface WowStat {
  key: string;
  label: string;
  valueDisplay: string;
  tone?: InsightTone;
}

export interface WowHero {
  companyName: string;
  headline: string;
  anchorLabel: string | null;
  stats: WowStat[];
}

export interface DashboardWow {
  loading: boolean;
  isLive: boolean | null;
  reveal: WowReveal | null;
  hero: WowHero | null;
  ticker: InsightItem[];
  leadId: string | null;
  shouldShowReveal: boolean;
  markRevealSeen: () => void;
  /** First-login welcome gate (client mode only). The whole wow layer
   *  (hero + ticker + "Riko noticed") holds behind this until the founder
   *  taps "Get started", which marks onboarding done and lets the reveal
   *  fire. Always false in dev mode (the playground shows everything). */
  shouldShowWelcome: boolean;
  markOnboarded: () => void;
}

/* ---------- small utils ---------- */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2025-04-30" → "Apr 2025" (no locale dependency, no Date math at render). */
function fmtMonth(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})/.exec(iso);
  if (!m) return null;
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  return `${MONTHS[mo - 1]} ${m[1]}`;
}
const pct = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
const cite = (fn: string) => fnCite(` · ${fn}`);

/* ---------- localStorage: reveal-seen + per-login rotation ---------- */

const REVEAL_KEY = (id: string) => `riko_dash_reveal_seen_v1_${id}`;
const ONBOARDED_KEY = (id: string) => `riko_dash_onboarded_v1_${id}`;
const LOGIN_COUNT_KEY = "riko_dash_login_count";
const SESSION_SENTINEL = "riko_dash_session";

function readLoginCountAndBump(): number {
  try {
    const raw = Number(localStorage.getItem(LOGIN_COUNT_KEY) ?? "0") || 0;
    // Bump once per browser session (a fresh tab/login), not per render.
    if (!sessionStorage.getItem(SESSION_SENTINEL)) {
      const next = raw + 1;
      localStorage.setItem(LOGIN_COUNT_KEY, String(next));
      sessionStorage.setItem(SESSION_SENTINEL, "1");
      return next;
    }
    return raw || 1;
  } catch {
    return 0;
  }
}

/* ---------- insight builders (each returns InsightItem | null, NA-safe) ---------- */

type Dash = NonNullable<ReturnType<typeof useDashboardData>["data"]>;
type Sales = NonNullable<ReturnType<typeof useSalesData>["data"]>;

function buildPool(dash: Dash | null, sales: Sales | null, skus: number | null): InsightItem[] {
  const out: InsightItem[] = [];
  const anchor = dash ? fmtMonth(dash.windowTo) : null;
  const asOf = anchor ? ` as of ${anchor}` : "";

  /* ── cash / runway / working capital ── */
  if (dash?.cashFlow && dash.cashFlow.length > 0 && dash.cash) {
    const nets = dash.cashFlow.map((c) => c.net_cash_flow);
    const avgNet = nets.reduce((s, n) => s + n, 0) / nets.length;
    if (avgNet < 0 && dash.cash.total > 0) {
      const months = dash.cash.total / Math.abs(avgNet);
      const weeks = Math.min(104, Math.max(1, Math.round(months * 4.345)));
      out.push({
        id: "wow-runway",
        family: "cash",
        icon: "⏰",
        headline: `Runway is about ${weeks} weeks at the current burn`,
        tone: weeks <= 12 ? "watch" : "neutral",
        sub: `Cash ÷ average monthly burn${cite("get_comprehensive_cash_flow")}`,
        drill: { kind: "ask", text: "What's my cash runway and which lever extends it?" },
      });
    } else if (avgNet >= 0) {
      out.push({
        id: "wow-cash-positive",
        family: "cash",
        icon: "💰",
        headline: "Cash-positive over the window — no burn to fund",
        tone: "good",
        sub: `Average monthly cash flow is positive${cite("get_comprehensive_cash_flow")}`,
        drill: { kind: "chart", id: "dash-cashflow" },
      });
    }
  }
  if (dash?.cash) {
    out.push({
      id: "wow-cash-position",
      family: "cash",
      icon: "💰",
      headline: `${formatINR(dash.cash.total)} in cash and bank${asOf}`,
      valueDisplay: formatINR(dash.cash.total),
      sub: `Cash in hand + bank balances${cite("get_cash_bank_breakdown")}`,
      drill: { kind: "chart", id: "dash-cashflow" },
    });
  }
  if (dash?.receivablesTotal != null && dash.payablesTotal != null) {
    const wc = dash.receivablesTotal - dash.payablesTotal;
    out.push({
      id: "wow-working-capital",
      family: "cash",
      icon: "⚖",
      headline: `Net working capital is ${formatINR(wc, { showSign: true })}`,
      valueDisplay: formatINR(wc, { showSign: true }),
      tone: wc >= 0 ? "good" : "watch",
      sub: `Receivables ${formatINR(dash.receivablesTotal)} minus payables ${formatINR(dash.payablesTotal)}`,
      drill: { kind: "outstanding", sub: "receivables" },
    });
  }
  if (dash?.cashFlow && dash.cashFlow.length > 0) {
    const neg = dash.cashFlow.filter((c) => c.net_cash_flow < 0);
    if (neg.length > 0) {
      const worst = [...neg].sort((a, b) => a.net_cash_flow - b.net_cash_flow)[0];
      out.push({
        id: "wow-cash-neg-months",
        family: "cash",
        icon: "📉",
        headline: `${neg.length} of ${dash.cashFlow.length} months were cash-negative`,
        tone: neg.length >= dash.cashFlow.length / 2 ? "watch" : "neutral",
        sub: `Worst: ${worst.period} at ${formatINR(worst.net_cash_flow)} net${cite("get_comprehensive_cash_flow")}`,
        drill: { kind: "chart", id: "dash-cashflow" },
      });
    }
  }

  /* ── growth ── */
  if (sales?.monthly && sales.monthly.length >= 2) {
    const last = sales.monthly[sales.monthly.length - 1];
    const prev = sales.monthly[sales.monthly.length - 2];
    if (prev.total_sales > 0) {
      const mom = ((last.total_sales - prev.total_sales) / prev.total_sales) * 100;
      out.push({
        id: "wow-mom",
        family: "growth",
        icon: "📈",
        headline: `${last.month_year} revenue ${formatINR(last.total_sales)}, ${pct(mom)} vs ${prev.month_year}`,
        valueDisplay: pct(mom),
        tone: mom >= 0 ? "good" : "watch",
        sub: `Month-over-month sales${cite("get_monthly_sales_breakdown")}`,
        drill: { kind: "chart", id: "dash-monthly" },
      });
    }
  }
  if (sales?.yearly && sales.yearly.length >= 2) {
    const lastY = sales.yearly[sales.yearly.length - 1];
    if (lastY.growthPct != null) {
      out.push({
        id: "wow-yoy",
        family: "growth",
        icon: "📈",
        headline: `${lastY.year} ${lastY.growthPct >= 0 ? "grew" : "fell"} ${pct(lastY.growthPct)} over the prior year`,
        valueDisplay: pct(lastY.growthPct),
        tone: lastY.growthPct >= 0 ? "good" : "watch",
        sub: `Calendar-year revenue change${cite("get_monthly_sales_data")}`,
        drill: { kind: "tab", tab: "sales" },
      });
    }
  }
  if (dash?.profitMonths && dash.profitMonths.length > 0) {
    const best = [...dash.profitMonths].sort((a, b) => b.total_revenue - a.total_revenue)[0];
    if (best && best.total_revenue > 0) {
      out.push({
        id: "wow-record-month",
        family: "growth",
        icon: "🔥",
        headline: `${best.month} was the best month here at ${formatINR(best.total_revenue)}`,
        valueDisplay: formatINR(best.total_revenue),
        tone: "good",
        sub: `Highest revenue month in the window${cite("get_monthly_profit_breakdown")}`,
        drill: { kind: "chart", id: "dash-monthly" },
      });
    }
  }
  if (sales?.fyTotal && sales.fyTotal > 0) {
    out.push({
      id: "wow-trailing12",
      family: "growth",
      icon: "📊",
      headline: `${formatINR(sales.fyTotal)} in revenue over the last 12 months`,
      valueDisplay: formatINR(sales.fyTotal),
      sub: `Trailing-12-month sales${cite("get_sales_total")}`,
      drill: { kind: "tab", tab: "sales" },
    });
  }

  /* ── customers ── */
  if (sales?.partyWise && sales.partyWise.length > 0 && dash?.salesTotal && dash.salesTotal > 0) {
    const top = sales.partyWise[0];
    const share = Math.round((top.net_amount / dash.salesTotal) * 100);
    if (share > 0) {
      out.push({
        id: "wow-top-customer-share",
        family: "customers",
        icon: "👤",
        headline: `${top.party_name} is ${share}% of revenue`,
        valueDisplay: `${share}%`,
        tone: share >= 40 ? "watch" : "neutral",
        sub: `Concentration worth watching${cite("get_party_wise_sales")}`,
        drill: { kind: "tab", tab: "sales" },
      });
    }
    if (sales.partyWise.length >= 3) {
      const top3 = sales.partyWise.slice(0, 3).reduce((s, p) => s + p.net_amount, 0);
      const share3 = Math.round((top3 / dash.salesTotal) * 100);
      if (share3 > 0) {
        out.push({
          id: "wow-top3-share",
          family: "customers",
          icon: "📊",
          headline: `Your top 3 customers are ${share3}% of revenue`,
          valueDisplay: `${share3}%`,
          tone: share3 >= 70 ? "watch" : "neutral",
          sub: `Top-3 net sales as a share of the window${cite("get_party_wise_sales")}`,
          drill: { kind: "tab", tab: "sales" },
        });
      }
    }
  }
  if (dash?.topReceivable) {
    out.push({
      id: "wow-top-receivable",
      family: "customers",
      icon: "💔",
      headline: `${dash.topReceivable.name} owes the most, ${formatINR(dash.topReceivable.amount)}`,
      valueDisplay: formatINR(dash.topReceivable.amount),
      tone: "watch",
      sub: `Single largest receivable${cite("get_receivables_from_ledger")}`,
      drill: { kind: "outstanding", sub: "receivables" },
    });
  }
  if (sales?.totalCustomers && sales.totalCustomers > 0) {
    out.push({
      id: "wow-customer-count",
      family: "customers",
      icon: "👤",
      headline: `${sales.totalCustomers.toLocaleString("en-IN")} customers have bought from these books`,
      valueDisplay: sales.totalCustomers.toLocaleString("en-IN"),
      sub: `Distinct customers on record${cite("get_total_customers")}`,
      drill: { kind: "tab", tab: "sales" },
    });
  }

  /* ── cost ── */
  if (dash?.expenseLedgers && dash.expenseLedgers[0] && dash.expenses && dash.expenses.total > 0) {
    const tc = dash.expenseLedgers[0];
    out.push({
      id: "wow-top-cost",
      family: "cost",
      icon: "📉",
      headline: `Biggest cost line is ${tc.ledger_name} at ${formatINR(tc.total_amount)}`,
      valueDisplay: formatINR(tc.total_amount),
      sub: `${tc.transaction_count} transactions${cite("get_expense_breakdown_by_ledger")}`,
      drill: { kind: "ask", text: `What if I cut ${tc.ledger_name} by 30%?` },
    });
  }
  if (dash?.pnl) {
    out.push({
      id: "wow-gross-margin",
      family: "cost",
      icon: "📊",
      headline: `Gross margin is ${dash.pnl.gross_margin_percent.toFixed(1)}% over the window`,
      valueDisplay: `${dash.pnl.gross_margin_percent.toFixed(1)}%`,
      tone: dash.pnl.gross_margin_percent >= 0 ? "neutral" : "watch",
      sub: `Revenue less COGS${cite("get_profit_and_loss_statement")}`,
      drill: { kind: "chart", id: "dash-pnl" },
    });
  }

  /* ── fact ("did you know") ── */
  if (sales?.lifetimeInvoices && sales.lifetimeInvoices > 0) {
    out.push({
      id: "wow-fact-vouchers",
      family: "fact",
      icon: "📄",
      headline: `Riko has read ${sales.lifetimeInvoices.toLocaleString("en-IN")} sales vouchers from these books`,
      valueDisplay: sales.lifetimeInvoices.toLocaleString("en-IN"),
      sub: `Lifetime sales-voucher count${cite("get_sales_total")}`,
      drill: { kind: "none" },
    });
  }
  if (sales?.lifetimeSales && sales.lifetimeSales > 0) {
    out.push({
      id: "wow-fact-lifetime",
      family: "fact",
      icon: "💰",
      headline: `${formatINR(sales.lifetimeSales)} in lifetime sales runs through these books`,
      valueDisplay: formatINR(sales.lifetimeSales),
      sub: `All-time sales total${cite("get_sales_total")}`,
      drill: { kind: "none" },
    });
  }
  if (sales?.monthSpan && sales.monthSpan.count > 0) {
    out.push({
      id: "wow-fact-history",
      family: "fact",
      icon: "🔍",
      headline: `These books span ${sales.monthSpan.count} months, ${sales.monthSpan.first} to ${sales.monthSpan.last}`,
      sub: `History on record${cite("get_monthly_sales_data")}`,
      drill: { kind: "none" },
    });
  }
  if (skus && skus > 0) {
    out.push({
      id: "wow-fact-skus",
      family: "fact",
      icon: "📦",
      headline: `${skus.toLocaleString("en-IN")} stock items (SKUs) are tracked here`,
      valueDisplay: skus.toLocaleString("en-IN"),
      sub: `Items on the stock master${cite("get_stock_items_paginated")}`,
      drill: { kind: "tab", tab: "inventory" },
    });
  }

  return out;
}

/** Map a live proposal (already fnCite-stripped) to a ticker item. */
function proposalToItem(p: LiveStripProposal): InsightItem {
  const family: InsightFamily = /expense|cost|spend/i.test(p.id)
    ? "cost"
    : /creditor|payable|cash|negative|burn/i.test(p.id)
      ? "cash"
      : "customers";
  return {
    id: `prop-${p.id}`,
    family,
    icon: p.icon ?? "🎯",
    headline: p.headline,
    valueDisplay: p.expectedValue != null ? formatINR(p.expectedValue) : undefined,
    sub: p.subtitle,
    tone: p.urgency === "urgent" || p.urgency === "high" ? "watch" : "neutral",
    drill: { kind: "ask", text: p.ask },
  };
}

/* ---------- the hook ---------- */

export function useDashboardWow(): DashboardWow {
  const dash = useDashboardData();
  const sales = useSalesData();
  const inv = useInventoryData();
  const { current } = useCompany();
  const { user } = useAuth();
  const liveCid = useLiveCompany();

  const [loginCount, setLoginCount] = useState(0);
  const [revealSeen, setRevealSeen] = useState(true); // default-suppressed until confirmed (no flash)
  const [onboarded, setOnboarded] = useState(true); // default-suppressed until confirmed (no welcome flash)
  // The live-books switcher updates the live-data company (every *-live hook
  // follows it via useLiveCompany) but NOT the React company context — so the
  // hero name must come from the LIVE company, or it sticks on the context
  // default ("Bandra Soap") while the figures already show another company.
  const [liveCompanyName, setLiveCompanyName] = useState<string | null>(null);
  const identity = user?.id || user?.email || "anon";

  useEffect(() => {
    let alive = true;
    resolveLiveCompany()
      .then((c) => {
        if (!alive) return;
        // Clean the raw DB name for the headline: drop a trailing parenthetical
        // ("(2020-2024)", "(Nehaa)"), an FY suffix ("- 24-25"), and the legal
        // suffix ("Pvt Ltd") so "Bandra Soap Pvt Ltd(2020-2024)" reads
        // "Bandra Soap" and "Purple Company M - 24-25" reads "Purple Company M".
        const clean = c
          ? c.name
              .replace(/\s*\([^)]*\)\s*$/, "")
              .replace(/\s*-\s*\d{2}-\d{2,4}\s*$/, "")
              .replace(/\s+(pvt\.?\s*ltd\.?|private\s+limited|ltd\.?)\s*$/i, "")
              .trim()
          : "";
        setLiveCompanyName(clean || null);
      })
      .catch(() => {
        if (alive) setLiveCompanyName(null);
      });
    return () => {
      alive = false;
    };
  }, [liveCid]);

  useEffect(() => {
    setLoginCount(readLoginCountAndBump());
    try {
      setOnboarded(localStorage.getItem(ONBOARDED_KEY(identity)) === "1");
    } catch {
      setOnboarded(false);
    }
    try {
      setRevealSeen(localStorage.getItem(REVEAL_KEY(identity)) === "1");
    } catch {
      setRevealSeen(false);
    }
  }, [identity]);

  const markRevealSeen = () => {
    try {
      localStorage.setItem(REVEAL_KEY(identity), "1");
    } catch {
      /* ignore (private mode → at worst one replay) */
    }
    setRevealSeen(true);
  };

  const markOnboarded = () => {
    try {
      localStorage.setItem(ONBOARDED_KEY(identity), "1");
    } catch {
      /* ignore (private mode → welcome may replay next session) */
    }
    setOnboarded(true);
  };

  const d = dash.data;
  const s = sales.data;
  const skus = inv.data?.totalSkus ?? null;
  // In live mode the company name MUST come from the live books — never the mock
  // context default ("Bandra Soap"). If the live name hasn't resolved yet (or
  // resolves empty), show a neutral label, not a hardcoded third-party company.
  // The mock fallback (current.shortName) is correct ONLY for the offline demo
  // build (Vercel, live off), where that context IS the company being shown.
  const companyName = liveCompanyName ?? (dash.isLive ? "your company" : current.shortName);
  const loading = dash.loading || sales.loading || inv.loading;
  const isLive = dash.isLive;
  const anchorLabel = d ? fmtMonth(d.windowTo) : null;

  /* reveal — book facts (gates the one-time overlay) */
  let reveal: WowReveal | null = null;
  if (d || s) {
    const r: WowReveal = {
      companyName,
      years: s?.yearly && s.yearly.length > 0 ? s.yearly.length : null,
      months: s?.monthSpan?.count ?? null,
      vouchers: s?.lifetimeInvoices ?? null,
      lifetimeSalesDisplay: s?.lifetimeSales != null ? formatINR(s.lifetimeSales) : null,
      skus,
      anchorLabel,
    };
    const filled = [r.vouchers, r.lifetimeSalesDisplay, r.months, r.skus].filter((v) => v != null).length;
    reveal = filled >= 2 ? r : null;
  }

  /* hero — persistent "how much Riko has read" band. Book-scope facts
     (months / vouchers / lifetime / SKUs), NOT the period vitals: cash,
     revenue, net and receivables all live in the KPI grid right below, so
     repeating them here would just echo the same four numbers a screenful
     apart. These lifetime facts appear nowhere else on the dashboard and
     carry the "Riko read the whole book" weight the one-time reveal opens
     with — the reveal introduces them once, the hero keeps them in view. */
  let hero: WowHero | null = null;
  {
    const n = (v: number) => v.toLocaleString("en-IN");
    const stats: WowStat[] = [];
    if (s?.monthSpan?.count != null) stats.push({ key: "months", label: "Months on books", valueDisplay: n(s.monthSpan.count) });
    if (s?.lifetimeInvoices != null) stats.push({ key: "vouchers", label: "Sales vouchers", valueDisplay: n(s.lifetimeInvoices) });
    if (s?.lifetimeSales != null) stats.push({ key: "lifetime", label: "Lifetime sales", valueDisplay: formatINR(s.lifetimeSales), tone: "good" });
    if (skus != null) stats.push({ key: "skus", label: "Stock items", valueDisplay: n(skus) });
    if (stats.length > 0) {
      hero = {
        companyName,
        headline: `Here is ${companyName} at a glance`,
        anchorLabel,
        stats: stats.slice(0, 4),
      };
    }
  }

  /* ticker — pool (computed + live proposals), deduped, lead-rotated per login */
  const pool = buildPool(d, s, skus);
  const propItems = (d?.liveProposals ?? []).map(proposalToItem);
  const seenHeadlines = new Set(pool.map((i) => i.headline));
  const merged = [...pool, ...propItems.filter((i) => !seenHeadlines.has(i.headline))];
  let ticker: InsightItem[] = merged;
  if (merged.length > 1) {
    const lead = ((loginCount % merged.length) + merged.length) % merged.length;
    ticker = [...merged.slice(lead), ...merged.slice(0, lead)];
  }

  // Dev mode has no welcome gate, so it's always "onboarded". On the client
  // box the whole wow layer (and the reveal) waits for the welcome's
  // "Get started", so a first-time prospect isn't dropped straight into a
  // wall of (demo) numbers.
  const onboardedEffective = !IS_CLIENT_MODE || onboarded;
  const shouldShowWelcome = IS_CLIENT_MODE && !onboarded;
  const shouldShowReveal =
    isLive === true && reveal != null && !revealSeen && onboardedEffective;

  return {
    loading,
    isLive,
    reveal,
    hero,
    ticker,
    leadId: ticker[0]?.id ?? null,
    shouldShowReveal,
    markRevealSeen,
    shouldShowWelcome,
    markOnboarded,
  };
}
