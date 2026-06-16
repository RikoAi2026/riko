"use client";

import { getValidIdToken } from "./auth-context";

/* ═══════════════════════════════════════════════════════════════
   founder-briefing-live — the Daily Founder Briefing's REAL data
   layer. When live mode is configured (the EC2 box), running the
   briefing fetches actual figures from the migrated AWS backend
   (API Gateway → Lambda rpc-api → RDS) through the same /api/riko
   proxy the Live panels use. On Vercel (no env) every call resolves
   null and the briefing falls back to the simulated document.

   Design notes, verified against the live dataset (11 Jun 2026):
   - Windows are anchored to the LAST MONTH WITH SALES, not today —
     the RDS copy is a migration snapshot (e.g. Bandra Soap's books
     run through April 2025), so "this month" would read zero.
     get_monthly_sales_data provides the anchor.
   - get_unmatched_receipts is broken at the SOURCE (same error on
     Supabase — "structure of query does not match function result
     type"), so the yes/no queue uses payables decisions instead.
   - get_prioritized_payables returns no rows for some companies;
     get_payables_from_ledger is the fallback.
   - Receivable/payable functions return a per-party
     outstanding_amount plus the grand total repeated on every row
     as total_outstanding — sum the per-party column.
   ═══════════════════════════════════════════════════════════════ */

import { checkLiveMode, getLiveCompany, setLiveCompany } from "./live-data";
import { formatINR } from "./data";
import { clientSafe } from "./feature-flags";

/* ---------- row shapes (subset of rpc-catalog OUT columns we read) ---------- */

interface CompanyRow {
  id: number;
  name: string;
}
interface MonthlyRow {
  month_label: string;
  total_sales: number;
}
interface CashRow {
  total_cash_bank: number;
  cash_in_hand: number;
  bank_accounts: number;
}
interface FlowRow {
  total_payments: number;
  total_receipts: number;
  net_cash_flow: number;
  transaction_count: number;
}
interface RevRow {
  total_revenue: number;
  record_count: number;
}
interface ExpRow {
  total_expenses: number;
  direct_expenses: number;
  indirect_expenses: number;
  total_count: number;
}
export interface BriefPartyRow {
  party_name: string;
  outstanding_amount: number;
  total_outstanding?: number | null;
  contact_number?: string | null;
}
export interface BriefPrioritizedRow {
  vendor_name: string;
  total_payable: number;
  overdue_amount: number;
  days_overdue: number;
  urgency_score: number;
  recommended_payment?: number | null;
  payment_strategy: string;
  can_pay_full?: boolean | null;
}

/* ---------- the assembled briefing ---------- */

export interface LiveBriefing {
  companyId: number;
  companyName: string;
  /** Wall-clock time the figures were read, e.g. "07:42 pm". */
  generatedAt: string;
  /** Latest month with sales on the books, e.g. "April 2025". */
  anchorLabel: string | null;
  /** True when the books end well before today (frozen sync). */
  dataIsHistorical: boolean;
  cash: { total: number; inHand: number; bank: number } | null;
  flow: {
    label: string;
    receipts: number;
    payments: number;
    net: number;
    txns: number;
    windowDays: number;
  } | null;
  monthRevenue: {
    label: string;
    total: number;
    prevLabel: string | null;
    prevTotal: number | null;
    momPct: number | null;
  } | null;
  revenue12: { total: number; count: number } | null;
  expensesMonth: {
    label: string;
    total: number;
    direct: number;
    indirect: number;
    count: number;
  } | null;
  receivables: { total: number; parties: number; top: BriefPartyRow[] } | null;
  payables: { total: number; parties: number; top: BriefPartyRow[] } | null;
  prioritized: BriefPrioritizedRow[];
  /** Cash ÷ trailing outflow rate, in weeks. Directional only. */
  runwayWeeks: number | null;
  /** Source calls that failed (briefing still renders, tiles dash). */
  errors: string[];
}

/* ---------- per-job registry (job id → live briefing) ----------
   The doc renderer reads this; keeps the Job type untouched.       */

const REGISTRY = new Map<string, LiveBriefing>();

export function registerLiveBriefing(jobId: string, b: LiveBriefing): void {
  REGISTRY.set(jobId, b);
}

export function getLiveBriefing(jobId: string): LiveBriefing | undefined {
  return REGISTRY.get(jobId);
}

/* ---------- small helpers (shared with mis-live.ts) ---------- */

export const num = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0;

/** First value of an rpc result that may be a RAW SCALAR set or a
 *  single-OUT row object. The gateway returns single-OUT fns (e.g.
 *  get_credit_note_total, get_voucher_total_amount) as raw values —
 *  `data: [265189.01]` — and multi-OUT fns as row objects. Object.values
 *  on a raw number is [] (a silent-zero bug class), so scalar fns must
 *  go through this helper. Returns null when the fn gave nothing, so
 *  callers can show NA instead of a fake 0. */
export const scalarOf = (rows: unknown[]): number | null => {
  if (!rows.length || rows[0] === null || rows[0] === undefined) return null;
  const v = rows[0];
  if (typeof v === "object") {
    const first = Object.values(v as Record<string, unknown>)[0];
    return first === null || first === undefined ? null : num(first);
  }
  return num(v);
};

export const iso = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const addDays = (d: Date, n: number): Date => {
  const c = new Date(d);
  c.setDate(c.getDate() + n);
  return c;
};

export async function rpc<T>(
  fn: string,
  args: Record<string, unknown>,
  timeoutMs = 15000,
): Promise<T[]> {
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const token = await getValidIdToken();
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (token) headers["x-riko-token"] = token;
    const res = await fetch(`/api/riko/rpc/${fn}`, {
      method: "POST",
      headers,
      body: JSON.stringify(args),
      signal: ctrl.signal,
    });
    const j = (await res.json()) as {
      success?: boolean;
      data?: unknown;
      error?: { message?: string } | string;
    };
    if (!res.ok || j.success === false) {
      const msg =
        typeof j.error === "string" ? j.error : (j.error?.message ?? `HTTP ${res.status}`);
      throw new Error(msg);
    }
    return (j.data as T[]) ?? [];
  } finally {
    window.clearTimeout(t);
  }
}

/* Tally renders month labels like "November  24" (padded). */
const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

export function parseMonthLabel(label: string): { end: Date; start: Date; pretty: string } | null {
  const parts = label.trim().split(/\s+/);
  if (parts.length < 2) return null;
  const mi = MONTHS.findIndex((m) => m.startsWith(parts[0].toLowerCase().slice(0, 3)));
  if (mi < 0) return null;
  let year = Number(parts[parts.length - 1]);
  if (!Number.isFinite(year)) return null;
  if (year < 100) year += 2000;
  const start = new Date(year, mi, 1);
  const end = new Date(year, mi + 1, 0); // last day of the month
  const pretty = `${start.toLocaleString("en-IN", { month: "long" })} ${year}`;
  return { end, start, pretty };
}

function sumOutstanding(rows: BriefPartyRow[]): number {
  const s = rows.reduce((acc, r) => acc + num(r.outstanding_amount), 0);
  return s !== 0 ? s : num(rows[0]?.total_outstanding);
}

function topParties(rows: BriefPartyRow[], n = 3): BriefPartyRow[] {
  return rows
    .filter((r) => num(r.outstanding_amount) > 0)
    .sort((a, b) => num(b.outstanding_amount) - num(a.outstanding_amount))
    .slice(0, n);
}

/* ---------- company resolution (shared with mis-live.ts) ---------- */

/** Stored panel selection → name-match "bandra" → first membership.
 *  Returns null when live mode is off or there are no memberships. */
export async function resolveLiveCompany(): Promise<{ id: number; name: string } | null> {
  if (!(await checkLiveMode())) return null;
  const companies = await rpc<CompanyRow>("get_user_companies", {});
  if (!companies.length) return null;
  const stored = getLiveCompany();
  const company =
    companies.find((c) => c.id === stored) ??
    companies.find((c) => /bandra/i.test(c.name)) ??
    companies[0];
  setLiveCompany(company.id);
  return company;
}

/* ---------- the fetch ---------- */

/** Resolves null when live mode is off (Vercel) or nothing could be
 *  read — callers fall back to the simulated document. Never throws. */
export async function fetchLiveBriefing(): Promise<LiveBriefing | null> {
  try {
    const company = await resolveLiveCompany();
    if (!company) return null;
    const cid = company.id;

    const errors: string[] = [];
    const safe = async <T,>(label: string, p: Promise<T[]>): Promise<T[] | null> => {
      try {
        return await p;
      } catch (e) {
        errors.push(`${label}: ${e instanceof Error ? e.message : "failed"}`);
        return null;
      }
    };

    const [cashRows, monthly, recvRows, payRows, prioritizedRows] = await Promise.all([
      safe("cash & bank", rpc<CashRow>("get_cash_bank_breakdown", { p_company_id: cid })),
      safe("monthly sales", rpc<MonthlyRow>("get_monthly_sales_data", { p_company_id: cid })),
      safe("receivables", rpc<BriefPartyRow>("get_receivables_from_ledger", { p_company_id: cid })),
      safe("payables", rpc<BriefPartyRow>("get_payables_from_ledger", { p_company_id: cid })),
      safe("prioritized payables", rpc<BriefPrioritizedRow>("get_prioritized_payables", { p_company_id: cid })),
    ]);

    /* Anchor every window to the latest month that actually has sales. */
    let anchor: { end: Date; start: Date; pretty: string } | null = null;
    let prevMonth: { pretty: string; total: number } | null = null;
    let anchorTotal = 0;
    if (monthly?.length) {
      const parsed = monthly
        .map((m) => ({ p: parseMonthLabel(m.month_label), total: num(m.total_sales) }))
        .filter((x): x is { p: NonNullable<ReturnType<typeof parseMonthLabel>>; total: number } => x.p !== null)
        .sort((a, b) => a.p.end.getTime() - b.p.end.getTime());
      const withSales = parsed.filter((x) => x.total > 0);
      const latest = withSales[withSales.length - 1] ?? parsed[parsed.length - 1];
      if (latest) {
        anchor = latest.p;
        anchorTotal = latest.total;
        const before = parsed.filter((x) => x.p.end.getTime() < latest.p.end.getTime());
        const prev = before[before.length - 1];
        if (prev) prevMonth = { pretty: prev.p.pretty, total: prev.total };
      }
    }

    const end = anchor?.end ?? new Date();
    const windowLabel = anchor ? `to ${anchor.pretty}` : "to date";
    const [flow90Rows, flow365Rows, rev12Rows, expRows] = await Promise.all([
      safe("cash flow (90d)", rpc<FlowRow>("get_cash_flow_summary", {
        p_company_id: cid, p_start_date: iso(addDays(end, -89)), p_end_date: iso(end),
      })),
      safe("cash flow (12m)", rpc<FlowRow>("get_cash_flow_summary", {
        p_company_id: cid, p_start_date: iso(addDays(end, -364)), p_end_date: iso(end),
      })),
      safe("revenue (12m)", rpc<RevRow>("get_revenue_by_date_range", {
        p_company_id: cid, start_date: iso(addDays(end, -364)), end_date: iso(end),
      })),
      anchor
        ? safe("expenses", rpc<ExpRow>("get_expenses_by_date_range", {
            p_company_id: cid, start_date: iso(anchor.start), end_date: iso(anchor.end),
          }))
        : Promise.resolve(null),
    ]);

    const cashRow = cashRows?.[0];
    const cash = cashRow
      ? {
          total: num(cashRow.total_cash_bank),
          inHand: num(cashRow.cash_in_hand),
          bank: num(cashRow.bank_accounts),
        }
      : null;

    const f90 = flow90Rows?.[0];
    const f365 = flow365Rows?.[0];
    const pick =
      f90 && num(f90.transaction_count) > 0
        ? { row: f90, label: `90 days ${windowLabel}`, days: 90 }
        : f365 && num(f365.transaction_count) > 0
          ? { row: f365, label: `12 months ${windowLabel}`, days: 365 }
          : null;
    const flow = pick
      ? {
          label: pick.label,
          receipts: num(pick.row.total_receipts),
          payments: num(pick.row.total_payments),
          net: num(pick.row.net_cash_flow),
          txns: num(pick.row.transaction_count),
          windowDays: pick.days,
        }
      : null;

    const monthRevenue = anchor
      ? {
          label: anchor.pretty,
          total: anchorTotal,
          prevLabel: prevMonth?.pretty ?? null,
          prevTotal: prevMonth?.total ?? null,
          momPct:
            prevMonth && prevMonth.total > 0
              ? Math.round(((anchorTotal - prevMonth.total) / prevMonth.total) * 100)
              : null,
        }
      : null;

    const r12 = rev12Rows?.[0];
    const revenue12 = r12
      ? { total: num(r12.total_revenue), count: num(r12.record_count) }
      : null;

    const ex = expRows?.[0];
    const expensesMonth =
      ex && anchor
        ? {
            label: anchor.pretty,
            total: num(ex.total_expenses),
            direct: num(ex.direct_expenses),
            indirect: num(ex.indirect_expenses),
            count: num(ex.total_count),
          }
        : null;

    const receivables = recvRows
      ? { total: sumOutstanding(recvRows), parties: recvRows.length, top: topParties(recvRows) }
      : null;
    const payables = payRows
      ? { total: sumOutstanding(payRows), parties: payRows.length, top: topParties(payRows) }
      : null;
    const prioritized = (prioritizedRows ?? [])
      .slice()
      .sort((a, b) => num(b.urgency_score) - num(a.urgency_score))
      .slice(0, 3);

    let runwayWeeks: number | null = null;
    if (cash && cash.total > 0 && flow && flow.payments > 0) {
      const burnPerDay = flow.payments / flow.windowDays;
      const weeks = Math.round(cash.total / burnPerDay / 7);
      if (weeks >= 1 && weeks <= 104) runwayWeeks = weeks;
    }

    if (!cash && !receivables && !monthRevenue) return null;

    return {
      companyId: cid,
      companyName: company.name,
      generatedAt: new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
      anchorLabel: anchor?.pretty ?? null,
      dataIsHistorical: anchor ? Date.now() - anchor.end.getTime() > 45 * 86400_000 : false,
      cash,
      flow,
      monthRevenue,
      revenue12,
      expensesMonth,
      receivables,
      payables,
      prioritized,
      runwayWeeks,
      errors,
    };
  } catch {
    return null;
  }
}

/* ---------- derived strings for the finished Job ---------- */

export function liveBriefingKeyResults(b: LiveBriefing): { label: string; value: string }[] {
  return [
    { label: "Cash & bank", value: b.cash ? formatINR(b.cash.total) : "—" },
    { label: "Receivables", value: b.receivables ? formatINR(b.receivables.total) : "—" },
    { label: "Payables", value: b.payables ? formatINR(b.payables.total) : "—" },
    {
      label: b.monthRevenue ? `Revenue · ${b.monthRevenue.label}` : "Revenue",
      value: b.monthRevenue ? formatINR(b.monthRevenue.total) : "—",
    },
  ];
}

export function liveBriefingAssumptions(b: LiveBriefing): string[] {
  const out = [
    clientSafe(`Live numbers: every figure was read at ${b.generatedAt} from the AWS migration copy (RDS, read-only) of ${b.companyName}'s Tally books — nothing in this brief is simulated.`, `Live numbers: every figure was read at ${b.generatedAt} from ${b.companyName}'s Tally books (read-only) — nothing in this brief is simulated.`),
    b.anchorLabel
      ? `The synced books run through ${b.anchorLabel}, so I anchored every window there instead of today's date${b.dataIsHistorical ? " — reconnect the Tally sync to bring this current" : ""}.`
      : "No monthly sales history was found, so windows end today.",
    "Top 3 actions are derived deterministically — largest outstanding receivable, the biggest payable decision, the sharpest revenue move. No model, no guesswork.",
  ];
  if (b.runwayWeeks !== null) {
    out.push("Runway is cash ÷ the trailing outflow rate — directional, not a forecast.");
  }
  if (b.errors.length) {
    out.push(`Partial read: ${b.errors.length} source call${b.errors.length > 1 ? "s" : ""} failed (${b.errors[0]}); affected tiles show a dash.`);
  }
  return out;
}

export function liveBriefingSummary(b: LiveBriefing): string {
  const bits: string[] = [];
  if (b.cash) bits.push(`Cash & bank ${formatINR(b.cash.total)}`);
  if (b.receivables) bits.push(`${formatINR(b.receivables.total)} to collect across ${b.receivables.parties} parties`);
  if (b.payables) bits.push(`${formatINR(b.payables.total)} owed to ${b.payables.parties} creditors`);
  if (b.monthRevenue) {
    const mom =
      b.monthRevenue.momPct !== null
        ? ` (${b.monthRevenue.momPct >= 0 ? "+" : ""}${b.monthRevenue.momPct}% vs ${b.monthRevenue.prevLabel})`
        : "";
    bits.push(`revenue ${formatINR(b.monthRevenue.total)} in ${b.monthRevenue.label}${mom}`);
  }
  return `${bits.join(" · ")}. Read live from the AWS copy of the Tally books at ${b.generatedAt}.`;
}
