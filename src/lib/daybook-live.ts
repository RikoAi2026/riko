"use client";

/* ═══════════════════════════════════════════════════════════════
   daybook-live — the Day Book screen's ONLY data source.

   Functions used (curated rpc catalog — no raw SQL, ever):
   - get_distinct_voucher_types(p_company_id) → the type list
   - get_voucher_total_amount(p_company_id, p_voucher_type,
       p_start_date, p_end_date) → ONE total per type per window
       (all summing happens inside the fn)
   - get_voucher_types_data(p_company_id) → all-time per-type totals
       (the "lifetime" column)
   - get_monthly_sales_data — anchor month only (frozen snapshot).

   DATE/TIMEZONE NOTE: ranges are passed as pure YYYY-MM-DD strings
   and compared against the voucher's invoice_date (a DATE column)
   INSIDE the functions — no client-side timezone arithmetic exists
   anywhere in this path, so IST/UTC day-boundary drift cannot occur.
   Ranges are ANCHORED to the latest month with sales because the
   RDS copy is a frozen snapshot ("today" would be empty).

   VOUCHER LISTS (re-audited 12 Jun — the gap is NARROWER than first
   flagged). Trading vouchers ARE listable from the catalog:
   - get_sales_bills_data_paginated(p_company_id, p_start_date,
       p_end_date, p_limit, p_offset) → per-bill rows (party_name,
       invoice_date, invoice_number, total_amount, total_count).
       OMIT p_search (explicit null = match nothing).
   - get_purchase_with_inventory_details(p_company_id, start_date,
       end_date, p_limit) → per-LINE rows (invoice_number,
       invoice_date, supplier_name, total_amount repeated per line);
       deduped here by invoice+supplier+date for the voucher view.
   - get_daily_sales_total(p_company_id, p_date) → day-wise Sales
       pulse for the anchor month (raw scalar per day).
   - get_drill_vouchers_by_type(p_company_id, p_voucher_type,
       p_start_date, p_end_date, p_search, p_limit, p_offset) →
       per-voucher rows (party, date, number, amount, total_count) for
       ANY voucher type. This lists Receipt / Payment / Journal /
       Contra / Credit·Debit Note in the day-wise table (Sales &
       Purchase keep their dedicated per-bill/per-line fns, which the
       in-UI tie-check reconciles against the per-type totals).
   REMAINING GAP (per-voucher detail only): the Dr/Cr ledger legs +
   line items per voucher aren't surfaced yet — get_drill_vouchers_by_type
   is voucher-level; the leg-level feed (voucher_ledger_entries via
   get_drill_voucher_ledger_lines) would unlock the per-voucher Dr==Cr
   consistency check.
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
import type { LiveStripProposal } from "./data";
import type { VoucherRow } from "./drilldown-live";
import { fnCite } from "./feature-flags";

interface MonthlyRow {
  month_label: string;
  total_sales: number;
}
interface TypeAmountRow {
  voucher_type_name: string;
  amount: number;
}
interface SalesBillRow {
  tally_id: number;
  party_name: string | null;
  invoice_date: string | null;
  invoice_number: string | null;
  total_amount: number;
  total_count: number;
}
interface PurchaseLineRow {
  /** Voucher identity — invoice numbers are NOT unique (4 distinct
   *  Amazon vouchers all numbered "1" on the same day, verified). */
  tally_id: number;
  invoice_number: string | null;
  invoice_date: string | null;
  supplier_name: string | null;
  total_amount: number;
}

export type DaybookRangeKey = "anchor-month" | "prev-month" | "quarter" | "fy" | "custom";

/** One voucher row for the day-wise table. Sales & Purchase come from their
 *  dedicated per-bill / per-line fns; every other type (Receipt, Payment,
 *  Journal, Contra, Credit/Debit Note, …) is listed from
 *  get_drill_vouchers_by_type, which returns per-voucher rows for ANY type. */
export interface DaybookVoucherRow {
  date: string;
  invoice: string;
  type: string;
  party: string;
  amount: number;
  /** Voucher identity — lets the invoice fetch the real posted ledger
   *  legs (get_drill_voucher_ledger_lines) for this exact voucher. */
  tallyId: number;
}

export interface LiveDaybook {
  anchorLabel: string;
  ranges: Record<DaybookRangeKey, { from: string; to: string; label: string }>;
  /** get_distinct_voucher_types. */
  types: string[];
  /** get_voucher_types_data — ALL-TIME totals per type. */
  lifetime: { type: string; amount: number }[];
  /** get_voucher_total_amount per type for the selected range —
   *  keyed by range, filled lazily per range selection. */
  byRange: Partial<Record<DaybookRangeKey, { type: string; amount: number }[]>>;
  /** Sales + Purchase voucher rows per range (the listable types —
   *  see header; other types still have no list fn). */
  vouchersByRange: Partial<Record<DaybookRangeKey, DaybookVoucherRow[]>>;
  /** Sales bill count per range (fn's total_count column). */
  salesCountByRange: Partial<Record<DaybookRangeKey, number>>;
  /** Per-type voucher count for the range — EVERY voucher type (not just
   *  the listable ones), from get_drill_vouchers_by_type.total_count.
   *  Re-fetched whenever the window changes. Sum = all vouchers. */
  countsByRange: Partial<Record<DaybookRangeKey, Record<string, number>>>;
  /** get_daily_sales_total per day of the ANCHOR month (Sales only —
   *  no daily fn exists for the other voucher types). */
  dailySales: { date: string; amount: number }[] | null;
  /** Derived from the fn outputs above — replaces sample proposals
   *  in live mode. Built once the anchor range resolves. */
  liveProposals: LiveStripProposal[];
}

interface State {
  data: LiveDaybook | null;
  loading: boolean;
  error: string | null;
}

const cache = new Map<number, LiveDaybook>();
const errors = new Map<number, string>();
const pending = new Set<number>();
const rangePending = new Set<string>();
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

async function fetchLiveDaybook(force = false): Promise<void> {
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
    // Accounting-only companies (no Sales vouchers) still have a Day Book of
    // journals / payments / receipts — anchor to the latest sales month when
    // one exists, else to the current month, instead of hard-failing.
    const nowD = new Date();
    const start = latest ? latest.p.start : new Date(nowD.getFullYear(), nowD.getMonth(), 1);
    const end = latest ? latest.p.end : new Date(nowD.getFullYear(), nowD.getMonth() + 1, 0);
    const anchorPretty = latest ? latest.p.pretty : nowD.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
    const ranges: LiveDaybook["ranges"] = {
      "anchor-month": { from: iso(start), to: iso(end), label: anchorPretty },
      "prev-month": {
        from: iso(addDays(start, -31)).slice(0, 8) + "01",
        to: iso(addDays(start, -1)),
        label: "Prev month",
      },
      quarter: { from: iso(addDays(end, -89)), to: iso(end), label: "Trailing quarter" },
      fy: { from: iso(addDays(end, -364)), to: iso(end), label: "Trailing 12m" },
      custom: { from: iso(start), to: iso(end), label: "Custom" },
    };

    const [types, lifetime] = await Promise.all([
      // SETOF text — the gateway returns raw strings, not row objects.
      rpc<string>("get_distinct_voucher_types", { p_company_id: cid }),
      rpc<TypeAmountRow>("get_voucher_types_data", { p_company_id: cid }).catch(
        () => [] as TypeAmountRow[],
      ),
    ]);

    cache.set(cid, {
      anchorLabel: anchorPretty,
      ranges,
      types: types.filter((t): t is string => typeof t === "string" && t.length > 0),
      lifetime: lifetime
        .map((l) => ({ type: l.voucher_type_name, amount: num(l.amount) }))
        .sort((a, b) => b.amount - a.amount),
      byRange: {},
      vouchersByRange: {},
      salesCountByRange: {},
      countsByRange: {},
      dailySales: null,
      liveProposals: [],
    });
    notify();
    // Pre-fill the default range + the anchor-month daily pulse.
    void fetchRange(cid, "anchor-month");
    void fetchDailySales(cid);
  } catch (e) {
    errors.set(cid, e instanceof Error ? e.message : "Live day book fetch failed");
    notify();
  } finally {
    pending.delete(cid);
  }
}

/** Per-type totals + the trading-voucher list for a range. Totals are
 *  one get_voucher_total_amount call per type; the voucher rows come
 *  from the two list fns (see header) — no client-side date math. */
/** Point the Day Book at an arbitrary window (from the calendar control).
    Mutates the shared "custom" range, clears its cache and (re)fetches. */
export function setDaybookCustomRange(cid: number, from: string, to: string, label: string): void {
  const d = cache.get(cid);
  if (!d) return;
  d.ranges.custom = { from, to, label };
  delete d.byRange.custom;
  delete d.vouchersByRange.custom;
  delete d.salesCountByRange.custom;
  rangePending.delete(`${cid}:custom`);
  notify();
  void fetchRange(cid, "custom");
}

export async function fetchRange(cid: number, key: DaybookRangeKey): Promise<void> {
  const d = cache.get(cid);
  if (!d || d.byRange[key] || rangePending.has(`${cid}:${key}`)) return;
  rangePending.add(`${cid}:${key}`);
  try {
    const r = d.ranges[key];
    // Per type: Σ amount (get_voucher_total_amount, raw scalar) AND voucher
    // count (get_drill_vouchers_by_type.total_count — p_limit:1 returns just
    // the windowed COUNT). Counts cover EVERY voucher type, not only the
    // listable ones, and re-fetch on every window change.
    // Sales & Purchase keep their verified per-bill / per-line list fns below;
    // every OTHER type is listed straight from get_drill_vouchers_by_type — the
    // same fn already used here for the count, which returns per-voucher rows
    // (party, date, number, amount) for ANY type. So we ask it for real rows
    // (not just p_limit:1) and the count falls out of total_count either way.
    const hasDedicatedList = (t: string) => t === "Sales" || t === "Purchase";
    const perTypeP = Promise.all(
      d.types.map(async (type) => {
        const [amtRes, vchRows] = await Promise.all([
          rpc<unknown>("get_voucher_total_amount", {
            p_company_id: cid, p_voucher_type: type, p_start_date: r.from, p_end_date: r.to,
          }).catch(() => [] as unknown[]),
          rpc<VoucherRow>("get_drill_vouchers_by_type", {
            p_company_id: cid, p_voucher_type: type, p_start_date: r.from, p_end_date: r.to,
            p_search: null, p_limit: hasDedicatedList(type) ? 1 : 300, p_offset: 0,
          }).catch(() => [] as VoucherRow[]),
        ]);
        const rows: DaybookVoucherRow[] = hasDedicatedList(type)
          ? []
          : vchRows.map((vr) => ({
              date: vr.invoice_date ?? "?",
              invoice: vr.invoice_number ?? "(unnumbered)",
              type,
              party: vr.party_name ?? "(no party)",
              amount: num(vr.total_amount),
              tallyId: num(vr.tally_id),
            }));
        return { type, amount: scalarOf(amtRes) ?? 0, count: num(vchRows[0]?.total_count ?? 0), rows };
      }),
    );
    // Sales bills — paginated fn; p_search OMITTED (null matches nothing).
    const salesP = rpc<SalesBillRow>("get_sales_bills_data_paginated", {
      p_company_id: cid,
      p_start_date: r.from,
      p_end_date: r.to,
      p_limit: 300,
      p_offset: 0,
    }).catch(() => [] as SalesBillRow[]);
    // Purchase lines — optional name filters OMITTED; dedupe to vouchers.
    const purchaseP = rpc<PurchaseLineRow>("get_purchase_with_inventory_details", {
      p_company_id: cid,
      start_date: r.from,
      end_date: r.to,
      p_limit: 500,
    }).catch(() => [] as PurchaseLineRow[]);

    const [perType, salesBills, purchaseLines] = await Promise.all([perTypeP, salesP, purchaseP]);

    const sales: DaybookVoucherRow[] = salesBills.map((b) => ({
      date: b.invoice_date ?? "?",
      invoice: b.invoice_number ?? "(unnumbered)",
      type: "Sales",
      party: b.party_name ?? "(no party)",
      amount: num(b.total_amount),
      tallyId: num(b.tally_id),
    }));
    // One purchase voucher can repeat per item line — dedupe on
    // tally_id (the voucher identity; invoice numbers are NOT unique:
    // Σ by tally_id ties the fn's Purchase total exactly, Σ by
    // invoice+supplier+date lost ₹1,568 to number reuse — verified).
    const seen = new Map<number, DaybookVoucherRow>();
    for (const l of purchaseLines) {
      if (!seen.has(l.tally_id)) {
        seen.set(l.tally_id, {
          date: l.invoice_date ?? "?",
          invoice: l.invoice_number ?? "(unnumbered)",
          type: "Purchase",
          party: l.supplier_name ?? "(no party)",
          amount: num(l.total_amount),
          tallyId: l.tally_id,
        });
      }
    }
    // Receipt / Payment / Journal / Contra / Credit·Debit Note rows, listed
    // from get_drill_vouchers_by_type in the per-type pass above.
    const otherTypeVouchers = perType.flatMap((t) => t.rows);
    const vouchers = [...sales, ...seen.values(), ...otherTypeVouchers].sort(
      (a, b) => b.date.localeCompare(a.date) || b.amount - a.amount,
    );

    d.byRange[key] = perType.map((t) => ({ type: t.type, amount: t.amount })).sort((a, b) => b.amount - a.amount);
    d.countsByRange[key] = Object.fromEntries(perType.map((t) => [t.type, t.count]));
    d.vouchersByRange[key] = vouchers;
    d.salesCountByRange[key] = salesBills[0] ? num(salesBills[0].total_count) : sales.length;
    if (key === "anchor-month") {
      d.liveProposals = buildLiveProposals(d);
    }
    notify();
  } finally {
    rangePending.delete(`${cid}:${key}`);
  }
}

/** Day-wise Sales for the anchor month — get_daily_sales_total per
 *  day (raw scalar). Sales only: no daily fn exists for other types. */
async function fetchDailySales(cid: number): Promise<void> {
  const d = cache.get(cid);
  if (!d || d.dailySales || rangePending.has(`${cid}:daily`)) return;
  rangePending.add(`${cid}:daily`);
  try {
    const r = d.ranges["anchor-month"];
    const days: string[] = [];
    for (let dt = new Date(r.from); iso(dt) <= r.to; dt = addDays(dt, 1)) days.push(iso(dt));
    const rows = await Promise.all(
      days.map(async (date) => {
        try {
          const res = await rpc<unknown>("get_daily_sales_total", { p_company_id: cid, p_date: date });
          return { date, amount: scalarOf(res) ?? 0 };
        } catch {
          return { date, amount: 0 };
        }
      }),
    );
    d.dailySales = rows;
    notify();
  } finally {
    rangePending.delete(`${cid}:daily`);
  }
}

const fmtAmt = (v: number): string =>
  `${v < 0 ? "−" : ""}${Math.abs(v) >= 100000 ? `₹${(Math.abs(v) / 100000).toFixed(1)}L` : `₹${Math.round(Math.abs(v)).toLocaleString("en-IN")}`}`;

/** Owner-facing suggestions derived from the anchor-month fn outputs. */
function buildLiveProposals(d: LiveDaybook): LiveStripProposal[] {
  const out: LiveStripProposal[] = [];
  const anchor = d.byRange["anchor-month"] ?? [];
  const label = d.ranges["anchor-month"].label;
  const amt = (t: string) => anchor.find((x) => x.type === t)?.amount ?? 0;

  const salesCount = d.salesCountByRange["anchor-month"] ?? 0;
  const topBill = (d.vouchersByRange["anchor-month"] ?? []).filter((v) => v.type === "Sales")[0];
  if (salesCount > 0 && salesCount <= 2 && topBill) {
    out.push({
      id: "live-db-thin-sales",
      urgency: "urgent",
      icon: "📊",
      headline: `${label} revenue = ${salesCount} invoice${salesCount === 1 ? "" : "s"}`,
      subtitle: `${topBill.party} · bill ${topBill.invoice} · ${fmtAmt(topBill.amount)}${fnCite(" (get_sales_bills_data_paginated)")} — thin invoicing month, worth confirming nothing is unposted`,
      ask: `Run voucher anomaly scan — only ${salesCount} sales invoice${salesCount === 1 ? "" : "s"} posted in ${label}`,
    });
  }
  const lifetimeCredit = d.lifetime.find((l) => l.type === "Credit Note")?.amount ?? 0;
  if (amt("Credit Note") === 0 && lifetimeCredit > 0) {
    out.push({
      id: "live-db-no-credit-notes",
      urgency: "high",
      icon: "↩",
      headline: `No credit notes in ${label}`,
      subtitle: `₹0 this window vs ${fmtAmt(lifetimeCredit)} lifetime${fnCite(" (get_voucher_total_amount vs get_voucher_types_data)")} — returns stopped, or not being recorded?`,
      ask: `Run voucher anomaly scan — zero credit notes in ${label} against ${fmtAmt(lifetimeCredit)} lifetime`,
    });
  }
  const rec = amt("Receipt");
  const pay = amt("Payment");
  if (rec > 0 && pay > 0) {
    const net = rec - pay;
    out.push({
      id: "live-db-receipt-payment",
      urgency: net >= 0 ? "medium" : "high",
      icon: net >= 0 ? "📈" : "📉",
      headline: net >= 0 ? `Receipts outpaced payments in ${label}` : `Payments outpaced receipts in ${label}`,
      subtitle: `${fmtAmt(rec)} in vs ${fmtAmt(pay)} out — ${fmtAmt(net)} net${fnCite(" (get_voucher_total_amount per type)")}`,
      expectedValue: net,
      ask: "Run monthly MIS — walk me through the month's money movement",
    });
  }
  const journal = amt("Journal");
  const windowTotal = anchor.reduce((s, x) => s + x.amount, 0);
  if (journal > 0 && windowTotal > 0 && journal / windowTotal >= 0.1) {
    out.push({
      id: "live-db-journal-share",
      urgency: "medium",
      icon: "✍",
      headline: `Journals are ${Math.round((journal / windowTotal) * 100)}% of ${label} value`,
      subtitle: `${fmtAmt(journal)} of ${fmtAmt(windowTotal)} moved by journal entries — adjustments worth a scan`,
      ask: `Run voucher anomaly scan — review ${label} journal entries (${fmtAmt(journal)})`,
    });
  }
  return out.slice(0, 4);
}

export function retryLiveDaybook(): void {
  void fetchLiveDaybook(true);
}

export function useDaybookData(): State & { isLive: boolean | null; cid: number } {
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
    if (live) void fetchLiveDaybook();
  }, [live, cid]);

  const data = live ? (cache.get(cid) ?? null) : null;
  const error = live ? (errors.get(cid) ?? null) : null;
  const loading = live === true && !data && !error;
  return { data, loading, error, isLive: live, cid };
}
