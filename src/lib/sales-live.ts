"use client";

/* ═══════════════════════════════════════════════════════════════
   sales-live — the Sales screen's ONLY data source.

   Functions used (curated rpc catalog — no raw SQL, ever). All
   amounts are computed INSIDE these functions; the frontend only
   formats. Sales-type filtering and the is_cancelled / is_deleted /
   is_optional exclusions live in the function bodies (verified via
   pg_get_functiondef during the MIS lineage audit).

   - get_monthly_sales_breakdown(p_start_date, p_end_date, p_company_id)
       → month_year, total_sales, invoice_count, avg_invoice_value
         (current FY series + prior FY ghost series + AOV trend)
   - get_sales_total(p_company_id, p_start_date, p_end_date)
       → total_sales, record_count           (the headline FY total)
   - get_party_wise_sales(p_company_id, p_start_date, p_end_date)
       → party_name, sales_amount, credit_note_amount, net_amount
         (NET ≠ gross: credit notes are netted by the fn, not by us)
   - get_top_customers_by_sales(p_company_id, p_limit, p_start_date,
       p_end_date) → total_sales, invoice_count, avg_invoice_value,
       first/last_sale_date
       CAVEAT (from the lineage audit): this fn also counts Sales
       Order / Delivery Note voucher types — totals can exceed pure
       Sales-invoice revenue for marketplace ledgers.
   - get_customer_sales_metrics(p_company_id, p_start_date,
       p_end_date, p_limit) → revenue, order_count, avg_order_value,
       lifetime_value, churn_risk, first/last_order_date
   - get_total_customers(p_company_id) · get_average_customer_value(
       p_company_id) — single-value KPIs
   - get_product_sales_metrics(p_company_id, p_start_date, p_end_date,
       p_limit) → name, revenue, margin, units_sold,
       has_accurate_margin (margin honesty flag is the FN'S own)
   - get_monthly_revenue_breakdown(p_company_id, p_start_date,
       p_end_date) → month, revenue, new_customers, existing_customers
   - get_credit_note_total(p_company_id, p_start_date, p_end_date)
       → returns/credit-note value for the window (tried first;
         falls back to Σ party_wise.credit_note_amount with an
         explicit aggregation note if the fn overload rejects)

   Drill chain (rikoai.in parity — customer → ledger → voucher → invoice):
   - get_party_wise_sales_paginated(p_company_id, dates, p_search,
       p_limit, p_offset) → party_id, party_name, sales_amount,
       credit_note_amount, net_amount, total_count — the LIFETIME
       ledger row per party + server-side search over the full books.
   - get_sales_bills_data_paginated(... p_search=party) → tally_id,
       invoice_number, invoice_date, total_amount — the party's
       invoice trail (tally_id is the voucher identity).
   - get_order_gross_profit(p_company_id, p_voucher_tally_id) →
       total_sales_amount (NET of GST), total_cogs, gross_profit,
       gross_margin_percent — single-voucher economics. (The range
       overload returns empty on this snapshot; only the per-voucher
       one is used.)
   - Lifetime headlines: get_sales_total + get_credit_note_total over
       a wide fixed range — both verified equal to rikoai.in's Sales
       Analytics header to the paisa (₹11,59,64,957.32 / ₹79,89,360.52
       on company 77).
   - Yearly growth series: get_monthly_sales_data months grouped by
       calendar year IN THE CLIENT (Σ of fn rows — labeled in the UI;
       growth % = Δ vs prior year of the same fn series). Σ(years)
       must equal get_sales_total lifetime — the UI shows the tie.

   Known catalog gaps (flagged, NOT improvised):
   - No sales-by-ledger/channel function → channel mix not shown.
   - No state-wise (place-of-supply) function → state split not shown.
   - No HSN-wise sales function → HSN table not shown.
   - No cohort-retention function → cohort heatmap not shown.
   - No per-voucher LINE-ITEMS function for sales (purchase side has
     get_purchase_with_inventory_details; the sales mirror is missing)
     → the live invoice document states the gap instead of inventing
     line rows.
   - No credit-note LIST function → a party's trail shows its CN
     total (party_wise fn) but not individual credit notes.
   - get_product_gross_margin (date-range overload) 500s at source —
     get_product_sales_metrics is the margin source instead.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import {
  rpc,
  num,
  iso,
  addDays,
  parseMonthLabel,
  resolveLiveCompany,
  scalarOf,
} from "./founder-briefing-live";
import { useLiveMode, useLiveCompany } from "./live-data";
import { formatINR } from "./data";
import type { LiveInsight, Advisory, RiskMatrix } from "./insights-types";

/* ---------- row shapes ---------- */

interface MonthlyRow {
  month_label: string;
  total_sales: number;
}
interface BreakdownRow {
  month_year: string;
  month_start: string;
  total_sales: number;
  invoice_count: number;
  avg_invoice_value: number;
}
interface SalesTotalRow {
  total_sales: number;
  record_count: number;
}
interface PartyWiseRow {
  party_name: string;
  sales_amount: number;
  credit_note_amount: number;
  net_amount: number;
}
interface TopCustomerRow {
  party_name: string;
  total_sales: number;
  invoice_count: number;
  avg_invoice_value: number;
  first_sale_date: string | null;
  last_sale_date: string | null;
}
interface CustomerMetricRow {
  name: string;
  revenue: number;
  order_count: number;
  avg_order_value: number;
  lifetime_value: number;
  churn_risk: string | null;
  last_order_date: string | null;
}
interface ProductMetricRow {
  name: string;
  revenue: number;
  margin: number | null;
  units_sold: number;
  has_accurate_margin: boolean | null;
}
interface RevBreakdownRow {
  month: string;
  revenue: number;
  new_customers: number;
  existing_customers: number;
}
/* Single-OUT fns (get_total_customers, get_average_customer_value,
   get_credit_note_total) come back from the gateway as RAW scalars —
   data: [13240] — parsed via scalarOf, never Object.values. */

/* ---------- drill-chain shapes ---------- */

/** Calendar-year bucket of get_monthly_sales_data rows (Σ in client,
 *  labeled). growthPct = Δ vs prior year of the same fn series. */
export interface YearlyRow {
  year: number;
  total: number;
  monthsWithSales: number;
  growthPct: number | null;
}
/** get_sales_bills_data_paginated row — tally_id is the voucher key. */
export interface SalesInvoiceRow {
  tally_id: number;
  party_id: string | null;
  party_name: string;
  invoice_date: string;
  invoice_number: string;
  total_amount: number;
  total_count: number;
}
/** get_party_wise_sales_paginated row (lifetime ledger line). */
export interface PartyLifetimeRow {
  party_id: string | null;
  party_name: string;
  sales_amount: number;
  credit_note_amount: number;
  net_amount: number;
  total_count: number;
}
export interface PartyTrail {
  lifetime: PartyLifetimeRow | null;
  invoices: SalesInvoiceRow[];
}
/** get_order_gross_profit(p_company_id, p_voucher_tally_id) row.
 *  total_sales_amount is NET of GST (≈ invoice total ÷ 1.18 on 18%
 *  items) — the invoice's total_amount from the bills fn includes it. */
export interface VoucherGP {
  voucher_id: number;
  invoice_number: string;
  party_name: string;
  invoice_date: string;
  total_sales_amount: number;
  total_cogs: number;
  gross_profit: number;
  gross_margin_percent: number;
}

/* Wide fixed range for lifetime pulls — same convention as
   outstanding-live's fetchPartyMonthlySales (dates are compared inside
   the fns against invoice_date; the books decide what exists). */
const WIDE_FROM = "2018-04-01";
const WIDE_TO = "2026-03-31";

/* ---------- screen shape ---------- */

export interface LiveSales {
  windowFrom: string;
  windowTo: string;
  prevFrom: string;
  prevTo: string;
  /** get_sales_total over the window. */
  fyTotal: number;
  fyInvoices: number;
  /** get_monthly_sales_breakdown — current + prior windows. */
  monthly: BreakdownRow[];
  monthlyPrev: BreakdownRow[];
  /** get_party_wise_sales (gross, credit notes, net per party). */
  partyWise: PartyWiseRow[];
  /** get_credit_note_total (fn) or Σ partyWise.credit_note_amount
   *  (aggregation fallback — creditNoteSource says which). */
  creditNoteTotal: number;
  creditNoteSource: "get_credit_note_total" | "sum(party_wise.credit_note_amount)";
  /** get_top_customers_by_sales. */
  topCustomers: TopCustomerRow[];
  /** get_customer_sales_metrics. */
  customerMetrics: CustomerMetricRow[];
  totalCustomers: number | null;
  avgCustomerValue: number | null;
  /** get_product_sales_metrics (margin honesty per fn flag). */
  products: ProductMetricRow[];
  /** get_monthly_revenue_breakdown (new vs existing customers). */
  revBreakdown: RevBreakdownRow[];
  /** get_sales_total over WIDE range — equals rikoai's lifetime Sales
   *  header (verified ₹11,59,64,957.32 on company 77). */
  lifetimeSales: number | null;
  lifetimeInvoices: number | null;
  /** get_credit_note_total over WIDE range (verified ₹79,89,360.52). */
  lifetimeCreditNotes: number | null;
  /** Calendar-year buckets of get_monthly_sales_data (Σ in client —
   *  labeled in the UI; Σ(years) ties to lifetimeSales). */
  yearly: YearlyRow[];
  /** First/last month labels of the lifetime series, for captions. */
  monthSpan: { first: string; last: string; count: number } | null;
}

/* ---------- sales insight block (mirrors the Outstanding pattern) ----------
   Ranked insights, advisories and a customer risk matrix — all derived from
   the live sales rows, each carrying its own audit trail. Shapes are shared
   with the Outstanding screen (insights-types.ts) so the same UI renders all. */
export interface SalesInsightBundle {
  insights: LiveInsight[];
  advisories: Advisory[];
  riskMatrix: RiskMatrix;
  riskMethod: string;
}

const sTrunc = (n: string) => (n.length > 22 ? `${n.slice(0, 21)}…` : n);
const isAtRisk = (c: CustomerMetricRow) => {
  const r = (c.churn_risk ?? "").toLowerCase();
  return r === "high" || r === "medium" || r === "at_risk" || r === "at risk";
};

export function computeSalesInsights(s: LiveSales): SalesInsightBundle {
  const src = "get_sales_total + get_party_wise_sales + get_customer_sales_metrics · RDS live";
  const insights: LiveInsight[] = [];

  /* 1. Revenue trend — current window vs the prior-year window. */
  const cur = num(s.fyTotal);
  const prev = s.monthlyPrev.reduce((a, m) => a + num(m.total_sales), 0);
  if (prev > 0) {
    const pct = Math.round(((cur - prev) / prev) * 100);
    const up = pct >= 0;
    insights.push({
      num: 1,
      text: `Revenue is ${up ? "up" : "down"} ${Math.abs(pct)}% vs the prior year (${formatINR(prev)} → ${formatINR(cur)})`,
      source: src,
      detail: [
        `Rule: current window total ÷ prior-year window total − 1.`,
        `Current: ${formatINR(cur)} across ${s.fyInvoices} invoices. Prior year: ${formatINR(prev)}.`,
        up ? `Momentum is positive — protect the channels driving it.` : `Decline — check which months and customers fell away.`,
      ],
      action: { label: "Generate MIS", ask: "Generate an MIS report" },
    });
  } else if (cur > 0) {
    insights.push({
      num: 1,
      text: `Revenue this window: ${formatINR(cur)} across ${s.fyInvoices} invoices`,
      source: src,
      detail: [`No prior-year window on the books to compare against.`],
      action: { label: "Generate MIS", ask: "Generate an MIS report" },
    });
  }

  /* Party net totals (gross − credit notes) for the window. */
  const parties = [...s.partyWise].sort((a, b) => num(b.net_amount) - num(a.net_amount));
  const totalNet = parties.reduce((a, p) => a + num(p.net_amount), 0);

  /* 2. Largest customer. */
  const topP = parties[0];
  if (topP && totalNet > 0) {
    const share = Math.round((num(topP.net_amount) / totalNet) * 100);
    insights.push({
      num: insights.length + 1,
      text: `${topP.party_name} is your largest customer — ${formatINR(num(topP.net_amount))} (${share}% of net sales)`,
      source: src,
      detail: [
        `Rule: largest net sales (gross − credit notes) ÷ total net sales this window.`,
        `${topP.party_name}: ${formatINR(num(topP.net_amount))} of ${formatINR(totalNet)} = ${share}%.`,
        parties[1] ? `Next: ${parties[1].party_name} at ${formatINR(num(parties[1].net_amount))}.` : `Only one customer this window.`,
      ],
      action: { label: "Brief me on them", ask: `Tell me about ${topP.party_name} — sales, history and payment behaviour` },
    });
  }

  /* 3. At-risk customer (churn) — else margin-leader product. */
  const risk = [...s.customerMetrics]
    .filter(isAtRisk)
    .sort((a, b) => num(b.lifetime_value) - num(a.lifetime_value))[0];
  if (risk) {
    insights.push({
      num: insights.length + 1,
      text: `${risk.name} is at ${String(risk.churn_risk).toLowerCase()} churn risk — ${formatINR(num(risk.lifetime_value))} lifetime value${risk.last_order_date ? `, last order ${risk.last_order_date}` : ""}`,
      source: src,
      detail: [
        `Rule: customers flagged churn_risk by get_customer_sales_metrics, ranked by lifetime value.`,
        `${risk.name}: lifetime ${formatINR(num(risk.lifetime_value))}${risk.last_order_date ? ` · last order ${risk.last_order_date}` : ""}.`,
        `High-value accounts going quiet cost more to lose than to win back.`,
      ],
      action: { label: "Draft win-back", ask: `Draft a win-back message for ${risk.name}` },
    });
  } else {
    const mp = [...s.products]
      .filter((p) => p.has_accurate_margin && p.margin != null)
      .sort((a, b) => num(b.margin) - num(a.margin))[0];
    if (mp) {
      insights.push({
        num: insights.length + 1,
        text: `${mp.name} is your margin leader at ${Math.round(num(mp.margin))}%${mp.units_sold ? ` on ${mp.units_sold} units` : ""}`,
        source: "get_product_sales_metrics · RDS live",
        detail: [
          `Rule: highest margin among products where the function reports has_accurate_margin = true.`,
          `${mp.name}: ${Math.round(num(mp.margin))}% margin · ${formatINR(num(mp.revenue))} revenue.`,
          `Lean into the mix that earns — push the high-margin lines.`,
        ],
        action: { label: "Generate MIS", ask: "Generate an MIS report" },
      });
    }
  }
  insights.forEach((it, i) => (it.num = i + 1)); // renumber after any skips

  /* ---- Advisories ---- */
  const advisories: Advisory[] = [];
  if (topP && totalNet > 0) {
    const share = Math.round((num(topP.net_amount) / totalNet) * 100);
    if (share >= 30) {
      advisories.push({
        id: "sales-concentration",
        severity: "info",
        title: "Revenue concentration",
        text: `${topP.party_name} is ${share}% of net sales (${formatINR(num(topP.net_amount))} of ${formatINR(totalNet)}) — revenue is concentrated in one account.`,
        detail: [
          `Rule: largest customer net sales ÷ total net sales this window.`,
          `${topP.party_name}: ${formatINR(num(topP.net_amount))} = ${share}%.`,
          parties[1] ? `Next: ${parties[1].party_name} at ${Math.round((num(parties[1].net_amount) / totalNet) * 100)}%.` : `Single customer this window.`,
        ],
        source: src,
      });
    }
  }
  if (cur > 0 && num(s.creditNoteTotal) > 0) {
    const rate = Math.round((num(s.creditNoteTotal) / cur) * 100);
    if (rate >= 5) {
      advisories.push({
        id: "returns-rate",
        severity: "warning",
        title: "High returns / credit-note rate",
        text: `Credit notes are ${rate}% of sales (${formatINR(num(s.creditNoteTotal))} of ${formatINR(cur)}) — returns or post-sale adjustments are denting revenue.`,
        detail: [
          `Rule: credit-note total ÷ gross sales this window (${s.creditNoteSource}).`,
          `${formatINR(num(s.creditNoteTotal))} credit notes vs ${formatINR(cur)} sales = ${rate}%.`,
          `Investigate the products / customers driving the returns.`,
        ],
        source: "get_credit_note_total · RDS live",
      });
    }
  }
  const ms = s.monthly.map((m) => num(m.total_sales));
  let decl = 0;
  for (let i = ms.length - 1; i > 0; i--) {
    if (ms[i] < ms[i - 1]) decl++;
    else break;
  }
  if (decl >= 2) {
    advisories.push({
      id: "sales-decline",
      severity: "warning",
      title: "Falling monthly sales",
      text: `Sales have fallen for ${decl} consecutive months — the latest month is ${formatINR(ms[ms.length - 1])}.`,
      detail: [
        `Rule: consecutive month-over-month declines at the tail of the current series.`,
        `Recent: ${s.monthly.slice(-(decl + 1)).map((m) => `${m.month_year} ${formatINR(num(m.total_sales))}`).join(" → ")}.`,
      ],
      source: "get_monthly_sales_breakdown · RDS live",
    });
  }

  /* ---- Customer Risk Matrix: revenue × churn risk ---- */
  const byRev = [...s.customerMetrics].sort((a, b) => num(b.revenue) - num(a.revenue));
  const medRev = byRev[Math.floor(byRev.length / 2)]?.revenue ?? 0;
  const cq = (hiRev: boolean, atRisk: boolean) =>
    s.customerMetrics
      .filter((c) => (num(c.revenue) >= num(medRev)) === hiRev && isAtRisk(c) === atRisk)
      .sort((a, b) => num(b.revenue) - num(a.revenue))
      .slice(0, 2)
      .map((c) => sTrunc(c.name));
  const riskMatrix: RiskMatrix = {
    topLeft: { label: "High Value + Active", color: "var(--green)", parties: cq(true, false) },
    topRight: { label: "High Value + At Risk", color: "var(--red)", parties: cq(true, true) },
    bottomLeft: { label: "Low Value + Active", color: "var(--yellow)", parties: cq(false, false) },
    bottomRight: { label: "Low Value + At Risk", color: "var(--orange)", parties: cq(false, true) },
  };
  const riskMethod = `Split at the median customer revenue (${formatINR(num(medRev))}) × churn risk (get_customer_sales_metrics) · top 2 by revenue per quadrant · RDS live`;

  return { insights, advisories, riskMatrix, riskMethod };
}

interface State {
  data: LiveSales | null;
  loading: boolean;
  error: string | null;
}

/* Cache keyed by company + selected window, so switching periods keeps
   each window's result hot. Mirrors dashboard-live's keyOf. */
const cache = new Map<string, LiveSales>();
const errors = new Map<string, string>();
const pending = new Set<string>();
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

/** A reporting window the Sales screen can be scoped to. null = the
    default trailing 12 months ending at the latest month with sales. */
export interface SalesPeriod { label: string; from: string; to: string }
let selectedPeriod: SalesPeriod | null = null;
const keyOf = (cid: number): string => `${cid}|${selectedPeriod?.label ?? "latest12"}`;

export function getSalesPeriod(): SalesPeriod | null {
  return selectedPeriod;
}
export function setSalesPeriod(p: SalesPeriod | null): void {
  selectedPeriod = p;
  void fetchLiveSales(); // fetch the new window (cached if seen before)
  notify(); // re-render readers onto the new key
}

/** Window options the picker offers, company-aware: "Latest 12 months"
    (default) + one entry per financial year (Apr–Mar) present in the
    books, newest first. Same month source as the fetch, so options
    always match the data. */
export async function fetchSalesPeriods(): Promise<
  { company: { id: number; name: string }; periods: SalesPeriod[]; defaultLabel: string } | null
> {
  const company = await resolveLiveCompany();
  if (!company) return null;
  let monthly: MonthlyRow[] = [];
  try {
    monthly = await rpc<MonthlyRow>("get_monthly_sales_data", { p_company_id: company.id });
  } catch {
    return { company, periods: [], defaultLabel: "Latest 12 months" };
  }
  const parsed = monthly
    .map((m) => ({ p: parseMonthLabel(m.month_label), total: num(m.total_sales) }))
    .filter((x): x is { p: NonNullable<ReturnType<typeof parseMonthLabel>>; total: number } => x.p !== null)
    .sort((a, b) => a.p.end.getTime() - b.p.end.getTime());
  const withSales = parsed.filter((x) => x.total > 0);
  const months = withSales.length ? withSales : parsed;
  const periods: SalesPeriod[] = [];
  const latest = months[months.length - 1];
  if (latest) {
    periods.push({ label: "Latest 12 months", from: iso(addDays(latest.p.end, -364)), to: iso(latest.p.end) });
  }
  const fyStarts = new Set<number>();
  for (const x of months) {
    const e = x.p.end;
    fyStarts.add(e.getMonth() >= 3 ? e.getFullYear() : e.getFullYear() - 1); // Apr+ → FY starts this year
  }
  [...fyStarts]
    .sort((a, b) => b - a)
    .forEach((y) => periods.push({ label: `FY ${y}-${String(y + 1).slice(2)}`, from: `${y}-04-01`, to: `${y + 1}-03-31` }));
  return { company, periods, defaultLabel: "Latest 12 months" };
}

async function fetchLiveSales(force = false): Promise<void> {
  const company = await resolveLiveCompany();
  if (!company) return;
  const cid = company.id;
  const key = keyOf(cid);
  if (!force && (cache.has(key) || pending.has(key))) return;
  if (pending.has(key)) return;
  pending.add(key);
  errors.delete(key);
  try {
    /* Anchor the FY window to the latest month WITH sales (frozen
       snapshot — never "today"). Prior window = same span, -1 year.
       When a period is picked, use its from/to and shift the prior
       window back exactly one year. */
    const monthlyAll = await rpc<MonthlyRow>("get_monthly_sales_data", { p_company_id: cid });
    const parsed = monthlyAll
      .map((m) => ({ p: parseMonthLabel(m.month_label), total: num(m.total_sales) }))
      .filter((x): x is { p: NonNullable<ReturnType<typeof parseMonthLabel>>; total: number } => x.p !== null)
      .sort((a, b) => a.p.end.getTime() - b.p.end.getTime());
    const latest = parsed.filter((x) => x.total > 0).pop();
    if (!latest) {
      errors.set(key, "No sales months on the books for this company");
      notify();
      return;
    }
    const windowTo = selectedPeriod ? selectedPeriod.to : iso(latest.p.end);
    const windowFrom = selectedPeriod ? selectedPeriod.from : iso(addDays(latest.p.end, -364));
    const prevTo = selectedPeriod ? iso(addDays(new Date(selectedPeriod.to), -365)) : iso(addDays(latest.p.end, -365));
    const prevFrom = selectedPeriod ? iso(addDays(new Date(selectedPeriod.from), -365)) : iso(addDays(latest.p.end, -729));

    /* Yearly growth series — calendar-year Σ of the SAME fn rows used
       for anchoring (get_monthly_sales_data). Growth % is Δ vs the
       prior year of this series; both facts are labeled in the UI and
       Σ(years) is tie-checked against get_sales_total lifetime. */
    const byYear = new Map<number, { total: number; months: number }>();
    for (const x of parsed) {
      const y = x.p.end.getFullYear();
      const cur = byYear.get(y) ?? { total: 0, months: 0 };
      cur.total += x.total;
      if (x.total !== 0) cur.months += 1;
      byYear.set(y, cur);
    }
    const yearly: YearlyRow[] = [...byYear.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([year, v], i, arr) => {
        const prev = i > 0 ? arr[i - 1][1].total : 0;
        return {
          year,
          total: v.total,
          monthsWithSales: v.months,
          growthPct: prev > 0 ? ((v.total - prev) / prev) * 100 : null,
        };
      });
    const monthSpan =
      parsed.length > 0
        ? { first: parsed[0].p.pretty, last: parsed[parsed.length - 1].p.pretty, count: parsed.length }
        : null;

    const safe = async <T,>(p: Promise<T[]>): Promise<T[]> => {
      try {
        return await p;
      } catch {
        return [];
      }
    };

    const [monthly, monthlyPrev, fyTotal, partyWise, topCustomers, customerMetrics, totalCust, avgCust, products, revBreakdown, creditTotal, lifeTotal, lifeCredit] =
      await Promise.all([
        safe(rpc<BreakdownRow>("get_monthly_sales_breakdown", { p_start_date: windowFrom, p_end_date: windowTo, p_company_id: cid })),
        safe(rpc<BreakdownRow>("get_monthly_sales_breakdown", { p_start_date: prevFrom, p_end_date: prevTo, p_company_id: cid })),
        safe(rpc<SalesTotalRow>("get_sales_total", { p_company_id: cid, p_start_date: windowFrom, p_end_date: windowTo })),
        safe(rpc<PartyWiseRow>("get_party_wise_sales", { p_company_id: cid, p_start_date: windowFrom, p_end_date: windowTo })),
        safe(rpc<TopCustomerRow>("get_top_customers_by_sales", { p_company_id: cid, p_limit: 20, p_start_date: windowFrom, p_end_date: windowTo })),
        safe(rpc<CustomerMetricRow>("get_customer_sales_metrics", { p_company_id: cid, p_start_date: windowFrom, p_end_date: windowTo, p_limit: 20 })),
        safe(rpc<unknown>("get_total_customers", { p_company_id: cid })),
        safe(rpc<unknown>("get_average_customer_value", { p_company_id: cid })),
        safe(rpc<ProductMetricRow>("get_product_sales_metrics", { p_company_id: cid, p_start_date: windowFrom, p_end_date: windowTo, p_limit: 250 })),
        safe(rpc<RevBreakdownRow>("get_monthly_revenue_breakdown", { p_company_id: cid, p_start_date: windowFrom, p_end_date: windowTo })),
        safe(rpc<unknown>("get_credit_note_total", { p_company_id: cid, p_start_date: windowFrom, p_end_date: windowTo })),
        safe(rpc<SalesTotalRow>("get_sales_total", { p_company_id: cid, p_start_date: WIDE_FROM, p_end_date: WIDE_TO })),
        safe(rpc<unknown>("get_credit_note_total", { p_company_id: cid, p_start_date: WIDE_FROM, p_end_date: WIDE_TO })),
      ]);

    if (!monthly.length && !partyWise.length) {
      errors.set(key, "Sales functions returned no rows for this window");
      notify();
      return;
    }

    /* Credit-note total: prefer the dedicated fn; fall back to the
       per-party fn's credit column summed for display. */
    const raw = scalarOf(creditTotal);
    const fnCredit = raw !== null && raw !== 0 ? raw : null;
    const sumCredit = partyWise.reduce((s, p) => s + num(p.credit_note_amount), 0);

    cache.set(key, {
      windowFrom,
      windowTo,
      prevFrom,
      prevTo,
      fyTotal: fyTotal[0] ? num(fyTotal[0].total_sales) : monthly.reduce((s, m) => s + num(m.total_sales), 0),
      fyInvoices: fyTotal[0] ? num(fyTotal[0].record_count) : monthly.reduce((s, m) => s + num(m.invoice_count), 0),
      monthly,
      monthlyPrev,
      partyWise: [...partyWise].sort((a, b) => num(b.net_amount) - num(a.net_amount)),
      creditNoteTotal: fnCredit ?? sumCredit,
      creditNoteSource: fnCredit !== null ? "get_credit_note_total" : "sum(party_wise.credit_note_amount)",
      topCustomers,
      customerMetrics,
      totalCustomers: scalarOf(totalCust),
      avgCustomerValue: scalarOf(avgCust),
      products: [...products].sort((a, b) => num(b.revenue) - num(a.revenue)),
      revBreakdown,
      lifetimeSales: lifeTotal[0] ? num(lifeTotal[0].total_sales) : null,
      lifetimeInvoices: lifeTotal[0] ? num(lifeTotal[0].record_count) : null,
      lifetimeCreditNotes: scalarOf(lifeCredit),
      yearly,
      monthSpan,
    });
    notify();
  } catch (e) {
    errors.set(key, e instanceof Error ? e.message : "Live sales fetch failed");
    notify();
  } finally {
    pending.delete(key);
  }
}

export function retryLiveSales(): void {
  void fetchLiveSales(true);
}

/* ---------- drill chain: party → invoices → voucher economics ---------- */

const partyTrailCache = new Map<string, PartyTrail>();

/** The party ledger drill (rikoai party popup): lifetime ledger row via
 *  get_party_wise_sales_paginated(p_search=party) + the invoice trail
 *  via get_sales_bills_data_paginated(p_search=party). Both fns do the
 *  matching server-side (ILIKE); we only pick the exact-name row. */
export async function fetchPartyTrail(cid: number, party: string): Promise<PartyTrail> {
  const key = `${cid}:${party}`;
  const hit = partyTrailCache.get(key);
  if (hit) return hit;
  const [lifetimeRows, invoices] = await Promise.all([
    rpc<PartyLifetimeRow>("get_party_wise_sales_paginated", {
      p_company_id: cid,
      p_start_date: WIDE_FROM,
      p_end_date: WIDE_TO,
      p_search: party,
      p_limit: 10,
      p_offset: 0,
    }).catch(() => [] as PartyLifetimeRow[]),
    rpc<SalesInvoiceRow>("get_sales_bills_data_paginated", {
      p_company_id: cid,
      p_start_date: WIDE_FROM,
      p_end_date: WIDE_TO,
      p_search: party,
      p_limit: 200,
      p_offset: 0,
    }).catch(() => [] as SalesInvoiceRow[]),
  ]);
  const trail: PartyTrail = {
    lifetime: lifetimeRows.find((r) => r.party_name === party) ?? lifetimeRows[0] ?? null,
    // newest first — the rikoai trail order
    invoices: [...invoices]
      .filter((r) => r.party_name === party)
      .sort((a, b) => (a.invoice_date < b.invoice_date ? 1 : -1)),
  };
  partyTrailCache.set(key, trail);
  return trail;
}

const voucherGPCache = new Map<string, VoucherGP | null>();

/** Single-voucher economics — get_order_gross_profit(p_company_id,
 *  p_voucher_tally_id). Returns null when the fn has no row (e.g. a
 *  voucher with no inventory allocations). */
export async function fetchVoucherGP(cid: number, tallyId: number): Promise<VoucherGP | null> {
  const key = `${cid}:${tallyId}`;
  if (voucherGPCache.has(key)) return voucherGPCache.get(key) ?? null;
  const rows = await rpc<VoucherGP>("get_order_gross_profit", {
    p_company_id: cid,
    p_voucher_tally_id: tallyId,
  }).catch(() => [] as VoucherGP[]);
  const gp = rows[0] ?? null;
  voucherGPCache.set(key, gp);
  return gp;
}

const partySearchCache = new Map<string, PartyLifetimeRow[]>();

/** Server-side ledger search over the FULL books (not just the window
 *  list) — get_party_wise_sales_paginated with p_search. */
export async function searchPartiesLifetime(cid: number, q: string): Promise<PartyLifetimeRow[]> {
  const key = `${cid}:${q.toLowerCase()}`;
  const hit = partySearchCache.get(key);
  if (hit) return hit;
  const rows = await rpc<PartyLifetimeRow>("get_party_wise_sales_paginated", {
    p_company_id: cid,
    p_start_date: WIDE_FROM,
    p_end_date: WIDE_TO,
    p_search: q,
    // Surface every match for a search (was capped at 30). 250 is a high
    // ceiling — a 2+ char query never realistically returns more.
    p_limit: 250,
    p_offset: 0,
  }).catch(() => [] as PartyLifetimeRow[]);
  const sorted = [...rows].sort((a, b) => num(b.net_amount) - num(a.net_amount));
  partySearchCache.set(key, sorted);
  return sorted;
}

export function useSalesData(): State & { isLive: boolean | null } {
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
    if (live) void fetchLiveSales();
  }, [live, cid]);

  const data = live ? (cache.get(keyOf(cid)) ?? null) : null;
  const error = live ? (errors.get(keyOf(cid)) ?? null) : null;
  const loading = live === true && !data && !error;
  return { data, loading, error, isLive: live };
}
