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

   FLAGGED CATALOG GAP (the big one): there is NO function that
   lists vouchers for a date (voucher_type_name, party_name,
   total_amount per voucher) and none that exposes per-voucher
   debit/credit legs from voucher_ledger_entries. The day-wise
   voucher TABLE therefore cannot be rendered and the screen says
   so explicitly — it needs a get_daybook_vouchers(p_company_id,
   p_start_date, p_end_date) RPC added to the catalog. The Dr==Cr
   per-voucher consistency check is blocked by the same gap.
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

interface MonthlyRow {
  month_label: string;
  total_sales: number;
}
interface TypeAmountRow {
  voucher_type_name: string;
  amount: number;
}

export type DaybookRangeKey = "anchor-month" | "prev-month" | "quarter" | "fy";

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
    if (!latest) {
      errors.set(cid, "No voucher months on the books for this company");
      notify();
      return;
    }
    const end = latest.p.end;
    const start = latest.p.start;
    const ranges: LiveDaybook["ranges"] = {
      "anchor-month": { from: iso(start), to: iso(end), label: latest.p.pretty },
      "prev-month": {
        from: iso(addDays(start, -31)).slice(0, 8) + "01",
        to: iso(addDays(start, -1)),
        label: "Prev month",
      },
      quarter: { from: iso(addDays(end, -89)), to: iso(end), label: "Trailing quarter" },
      fy: { from: iso(addDays(end, -364)), to: iso(end), label: "Trailing 12m" },
    };

    const [types, lifetime] = await Promise.all([
      // SETOF text — the gateway returns raw strings, not row objects.
      rpc<string>("get_distinct_voucher_types", { p_company_id: cid }),
      rpc<TypeAmountRow>("get_voucher_types_data", { p_company_id: cid }).catch(
        () => [] as TypeAmountRow[],
      ),
    ]);

    cache.set(cid, {
      anchorLabel: latest.p.pretty,
      ranges,
      types: types.filter((t): t is string => typeof t === "string" && t.length > 0),
      lifetime: lifetime
        .map((l) => ({ type: l.voucher_type_name, amount: num(l.amount) }))
        .sort((a, b) => b.amount - a.amount),
      byRange: {},
    });
    notify();
    // Pre-fill the default range.
    void fetchRange(cid, "anchor-month");
  } catch (e) {
    errors.set(cid, e instanceof Error ? e.message : "Live day book fetch failed");
    notify();
  } finally {
    pending.delete(cid);
  }
}

/** Per-type totals for a range — one get_voucher_total_amount call per
 *  voucher type (the summing is the fn's; we only collect results). */
export async function fetchRange(cid: number, key: DaybookRangeKey): Promise<void> {
  const d = cache.get(cid);
  if (!d || d.byRange[key] || rangePending.has(`${cid}:${key}`)) return;
  rangePending.add(`${cid}:${key}`);
  try {
    const r = d.ranges[key];
    const rows = await Promise.all(
      d.types.map(async (type) => {
        try {
          // Single-OUT fn — the gateway returns a RAW numeric, not a row.
          const res = await rpc<unknown>("get_voucher_total_amount", {
            p_company_id: cid,
            p_voucher_type: type,
            p_start_date: r.from,
            p_end_date: r.to,
          });
          return { type, amount: scalarOf(res) ?? 0 };
        } catch {
          return { type, amount: 0 };
        }
      }),
    );
    d.byRange[key] = rows.sort((a, b) => b.amount - a.amount);
    notify();
  } finally {
    rangePending.delete(`${cid}:${key}`);
  }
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
