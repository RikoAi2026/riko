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

   Known catalog gaps (flagged, NOT improvised):
   - No sales-by-ledger/channel function → channel mix not shown.
   - No state-wise (place-of-supply) function → state split not shown.
   - No HSN-wise sales function → HSN table not shown.
   - No cohort-retention function → cohort heatmap not shown.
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
}

interface State {
  data: LiveSales | null;
  loading: boolean;
  error: string | null;
}

const cache = new Map<number, LiveSales>();
const errors = new Map<number, string>();
const pending = new Set<number>();
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

async function fetchLiveSales(force = false): Promise<void> {
  const company = await resolveLiveCompany();
  if (!company) return;
  const cid = company.id;
  if (!force && (cache.has(cid) || pending.has(cid))) return;
  if (pending.has(cid)) return;
  pending.add(cid);
  errors.delete(cid);
  try {
    /* Anchor the FY window to the latest month WITH sales (frozen
       snapshot — never "today"). Prior window = same span, -1 year. */
    const monthlyAll = await rpc<MonthlyRow>("get_monthly_sales_data", { p_company_id: cid });
    const parsed = monthlyAll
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
    const prevTo = iso(addDays(latest.p.end, -365));
    const prevFrom = iso(addDays(latest.p.end, -729));

    const safe = async <T,>(p: Promise<T[]>): Promise<T[]> => {
      try {
        return await p;
      } catch {
        return [];
      }
    };

    const [monthly, monthlyPrev, fyTotal, partyWise, topCustomers, customerMetrics, totalCust, avgCust, products, revBreakdown, creditTotal] =
      await Promise.all([
        safe(rpc<BreakdownRow>("get_monthly_sales_breakdown", { p_start_date: windowFrom, p_end_date: windowTo, p_company_id: cid })),
        safe(rpc<BreakdownRow>("get_monthly_sales_breakdown", { p_start_date: prevFrom, p_end_date: prevTo, p_company_id: cid })),
        safe(rpc<SalesTotalRow>("get_sales_total", { p_company_id: cid, p_start_date: windowFrom, p_end_date: windowTo })),
        safe(rpc<PartyWiseRow>("get_party_wise_sales", { p_company_id: cid, p_start_date: windowFrom, p_end_date: windowTo })),
        safe(rpc<TopCustomerRow>("get_top_customers_by_sales", { p_company_id: cid, p_limit: 20, p_start_date: windowFrom, p_end_date: windowTo })),
        safe(rpc<CustomerMetricRow>("get_customer_sales_metrics", { p_company_id: cid, p_start_date: windowFrom, p_end_date: windowTo, p_limit: 20 })),
        safe(rpc<unknown>("get_total_customers", { p_company_id: cid })),
        safe(rpc<unknown>("get_average_customer_value", { p_company_id: cid })),
        safe(rpc<ProductMetricRow>("get_product_sales_metrics", { p_company_id: cid, p_start_date: windowFrom, p_end_date: windowTo, p_limit: 25 })),
        safe(rpc<RevBreakdownRow>("get_monthly_revenue_breakdown", { p_company_id: cid, p_start_date: windowFrom, p_end_date: windowTo })),
        safe(rpc<unknown>("get_credit_note_total", { p_company_id: cid, p_start_date: windowFrom, p_end_date: windowTo })),
      ]);

    if (!monthly.length && !partyWise.length) {
      errors.set(cid, "Sales functions returned no rows for the anchored window");
      notify();
      return;
    }

    /* Credit-note total: prefer the dedicated fn; fall back to the
       per-party fn's credit column summed for display. */
    const raw = scalarOf(creditTotal);
    const fnCredit = raw !== null && raw !== 0 ? raw : null;
    const sumCredit = partyWise.reduce((s, p) => s + num(p.credit_note_amount), 0);

    cache.set(cid, {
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
    });
    notify();
  } catch (e) {
    errors.set(cid, e instanceof Error ? e.message : "Live sales fetch failed");
    notify();
  } finally {
    pending.delete(cid);
  }
}

export function retryLiveSales(): void {
  void fetchLiveSales(true);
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

  const data = live ? (cache.get(cid) ?? null) : null;
  const error = live ? (errors.get(cid) ?? null) : null;
  const loading = live === true && !data && !error;
  return { data, loading, error, isLive: live };
}
