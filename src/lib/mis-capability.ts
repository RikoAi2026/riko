"use client";

/* ═══════════════════════════════════════════════════════════════
   mis-capability — the curated capability map.

   One handler per METRIC. Each declares whether it's a flow (summed
   over a window) or a snapshot (balance as-of a date), which
   dimensions it can serve, and how to BUILD a SectionResult for a
   given section. The engine (mis-live.runMisSpec) is generic: it
   reads this map, and refuses honestly when a (metric,dimension) has
   no handler. By-month/by-quarter is produced generically by the
   engine via fan-out, so a handler only needs `fetchWindow` (one
   window's rows) + the scalar to pivot; richer breakdowns (by_party /
   by_ledger) are served by the handler directly.

   Adding a new cut = add a metric handler here (or extend one's
   `dims`). The engine never changes.
   ═══════════════════════════════════════════════════════════════ */

import { rpc, num, iso } from "./founder-briefing-live";
import { formatINR } from "./data";
import type { ReportPeriodRange } from "./period-utils";
import type { Dimension, Filter, Metric, SectionResult, Viz } from "./mis-spec";

type Rec = Record<string, unknown>;
const F = (v: number) => formatINR(v);
const FS = (v: number) => formatINR(v, { showSign: true });

export interface MetricHandler {
  kind: "flow" | "snapshot";
  /** Dimensions this metric can serve. total + by_month/by_quarter are implied
   *  for every metric via the engine's fan-out; list ONLY the extra entity dims
   *  the metric supports natively (by_party / by_product / by_ledger). */
  entityDims: Dimension[];
  comparison: boolean;
  defaultViz: Viz;
  /** Fetch normalized rows for ONE window. Flow: sum over [start,end].
   *  Snapshot: balance as-of win.end. */
  fetchWindow: (cid: number, win: ReportPeriodRange, filter?: Filter) => Promise<Rec[]>;
  /** Primary scalar for a window (used to build by_month/by_quarter pivots and
   *  comparison deltas). For top_customers this is the top customer's value. */
  scalar: (rows: Rec[]) => number;
  /** RANKING metrics (top_customers, top_products) expose their ranked entities
   *  here. When set, the engine renders by_month as a top-N-per-window table
   *  (months down, #1..#N across) — one code path for any ranking. */
  rank?: (rows: Rec[]) => { name: string; value: number }[];
  /** OPTIONAL dedicated by-month series in ONE call — preferred over fanning out
   *  fetchWindow per month (faster, and uses a known-good monthly RPC). Returns a
   *  "YYYY-MM" → value map; the engine fills each month window from it. */
  monthlyRpc?: (cid: number, win: ReportPeriodRange, filter?: Filter) => Promise<Map<string, number>>;
  /** Build the `total` (and entity-dim) display from one window's rows. */
  digestTotal: (rows: Rec[], win: ReportPeriodRange, dim: Dimension) => Pick<SectionResult, "kpis" | "columns" | "rows" | "flags">;
}

/* ---------- shared digests ---------- */

const concentration = (rows: { name: string; value: number }[]): string[] => {
  const total = rows.reduce((s, r) => s + r.value, 0);
  if (total <= 0 || !rows.length) return [];
  const top = rows[0];
  const share = (top.value / total) * 100;
  return [`Concentration — ${top.name} ${F(top.value)} (${share.toFixed(0)}% of the listed total).`];
};

// get_stock_item_ranking column names vary by overload — read defensively.
const productName = (r: Rec): string => String(r.stock_item_name ?? r.item_name ?? r.name ?? "—");
const productVal = (r: Rec): number => num(r.sales_value ?? r.amount ?? r.total_value ?? r.value);
/** Normalize a month cell ("2023-04-01" / "2023-4" / "April 2023") to "YYYY-MM". */
const ym = (v: unknown): string => {
  const s = String(v ?? "");
  const m = s.match(/(\d{4})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}`;
  const d = new Date(s);
  return isNaN(d.getTime()) ? s : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

/* ---------- the map ---------- */

export const CAPABILITIES: Partial<Record<Metric, MetricHandler>> = {
  revenue: {
    kind: "flow",
    entityDims: ["by_party"],
    comparison: true,
    defaultViz: "line",
    fetchWindow: (cid, w) =>
      rpc<Rec>("get_sales_total", { p_company_id: cid, p_start_date: iso(w.start), p_end_date: iso(w.end) }),
    scalar: (rows) => num(rows[0]?.total_sales),
    // by_month uses the dedicated monthly RPC (one call, known-good) rather than
    // fanning out get_sales_total per month.
    monthlyRpc: async (cid, w) => {
      const mrows = await rpc<Rec>("get_monthly_sales_breakdown", { p_company_id: cid, p_start_date: iso(w.start), p_end_date: iso(w.end) });
      const m = new Map<string, number>();
      for (const r of mrows) m.set(ym(r.month_start ?? r.month_year), num(r.total_sales));
      return m;
    },
    digestTotal: (rows, w) => {
      const r = rows[0] ?? {};
      const total = num(r.total_sales);
      const count = num(r.record_count);
      return {
        kpis: [
          { label: `Revenue · ${w.label}`, value: F(total) },
          { label: "Invoices", value: count.toLocaleString("en-IN") },
          { label: "Avg invoice", value: count > 0 ? F(total / count) : "—" },
        ],
        columns: [],
        rows: [],
        flags: [],
      };
    },
  },

  profit: {
    kind: "flow",
    entityDims: [],
    comparison: true,
    defaultViz: "waterfall",
    fetchWindow: (cid, w) =>
      rpc<Rec>("get_profit_and_loss_statement", { p_company_id: cid, start_date: iso(w.start), end_date: iso(w.end) }),
    scalar: (rows) => num(rows[0]?.net_profit),
    digestTotal: (rows, w) => {
      const p = rows[0] ?? {};
      const rev = num(p.total_revenue);
      const cogs = num(p.total_cogs);
      const gross = num(p.gross_profit);
      const ind = num(p.indirect_expenses);
      const net = num(p.net_profit);
      return {
        kpis: [
          { label: `Revenue · ${w.label}`, value: F(rev) },
          { label: "Gross margin", value: `${num(p.gross_margin_percent)}%` },
          { label: "Net profit", value: FS(net), tone: net >= 0 ? "good" : "bad" },
          { label: "Net margin", value: `${num(p.net_margin_percent)}%` },
        ],
        columns: ["Line", "Amount"],
        rows: [
          ["Revenue", F(rev)],
          ["COGS", F(cogs)],
          ["Gross profit", FS(gross)],
          ["Indirect expenses", F(ind)],
          ["Net profit", FS(net)],
        ],
        flags: [],
      };
    },
  },

  expenses: {
    kind: "flow",
    entityDims: ["by_ledger"],
    comparison: true,
    defaultViz: "donut",
    fetchWindow: (cid, w, filter) =>
      rpc<Rec>("get_expense_breakdown_by_ledger", {
        p_company_id: cid,
        start_date: iso(w.start),
        end_date: iso(w.end),
        ...(filter?.ledger ? { p_voucher_type: filter.ledger } : {}),
      }),
    scalar: (rows) => rows.reduce((s, r) => s + num(r.total_amount ?? r.amount ?? r.total), 0),
    digestTotal: (rows, w, dim) => {
      const items = rows
        .map((r) => ({
          name: String(r.ledger_name ?? r.ledger ?? r.expense_head ?? r.name ?? "—"),
          value: num(r.total_amount ?? r.amount ?? r.total),
        }))
        .filter((x) => x.value > 0)
        .sort((a, b) => b.value - a.value);
      const total = items.reduce((s, x) => s + x.value, 0);
      if (dim === "by_ledger") {
        return {
          kpis: [{ label: `Total expenses · ${w.label}`, value: F(total) }],
          columns: ["Ledger", "Amount", "% of spend"],
          rows: items.slice(0, 15).map((x) => [x.name, F(x.value), `${total > 0 ? ((x.value / total) * 100).toFixed(0) : 0}%`]),
          flags: concentration(items),
        };
      }
      return {
        kpis: [{ label: `Total expenses · ${w.label}`, value: F(total) }],
        columns: [],
        rows: [],
        flags: [],
      };
    },
  },

  top_customers: {
    kind: "flow",
    entityDims: ["by_party"],
    comparison: false,
    defaultViz: "bars",
    fetchWindow: (cid, w) =>
      rpc<Rec>("get_top_customers_by_sales", {
        p_company_id: cid,
        p_limit: 10,
        p_start_date: iso(w.start),
        p_end_date: iso(w.end),
      }),
    scalar: (rows) => num(rows[0]?.total_sales),
    rank: (rows) => rows.map((r) => ({ name: String(r.party_name ?? "—"), value: num(r.total_sales) })),
    digestTotal: (rows, w) => {
      const items = rows.map((r) => ({ name: String(r.party_name ?? "—"), value: num(r.total_sales) }));
      return {
        columns: ["Customer", "Sales", "Invoices"],
        rows: rows.map((r) => [String(r.party_name ?? "—"), F(num(r.total_sales)), num(r.invoice_count)]),
        flags: concentration(items),
        kpis: [{ label: `Top customer · ${w.label}`, value: items[0] ? `${items[0].name} ${F(items[0].value)}` : "—" }],
      };
    },
  },

  top_products: {
    kind: "flow",
    entityDims: ["by_product"],
    comparison: false,
    defaultViz: "bars",
    fetchWindow: (cid, w, filter) =>
      rpc<Rec>("get_stock_item_ranking", {
        p_company_id: cid,
        p_start_date: iso(w.start),
        p_end_date: iso(w.end),
        p_limit: 10,
        p_metric: "sales_value",
        p_direction: "desc",
        ...(filter?.stockGroup ? { p_stock_group: filter.stockGroup } : {}),
        ...(filter?.party ? { p_party_name: filter.party } : {}),
      }),
    scalar: (rows) => productVal(rows[0] ?? {}),
    rank: (rows) => rows.map((r) => ({ name: productName(r), value: productVal(r) })),
    digestTotal: (rows, w) => {
      const items = rows.map((r) => ({ name: productName(r), value: productVal(r) })).filter((x) => x.value > 0);
      return {
        kpis: [{ label: `Top product · ${w.label}`, value: items[0] ? `${items[0].name} ${F(items[0].value)}` : "—" }],
        columns: ["Product", "Sales value", "Qty sold"],
        rows: rows.map((r) => [productName(r), F(productVal(r)), num(r.quantity_sold ?? r.qty_sold ?? r.qty)]),
        flags: concentration(items),
      };
    },
  },

  tds: {
    kind: "flow",
    entityDims: ["by_ledger"],
    comparison: true,
    defaultViz: "table",
    fetchWindow: (cid, w) =>
      rpc<Rec>("get_tds_summary", { p_company_id: cid, p_start_date: iso(w.start), p_end_date: iso(w.end) }),
    // "TDS paid" = debits to the TDS ledgers over the window.
    scalar: (rows) => rows.reduce((s, r) => s + num(r.total_debit), 0),
    digestTotal: (rows, w) => {
      const paid = rows.reduce((s, r) => s + num(r.total_debit), 0);
      const deducted = rows.reduce((s, r) => s + num(r.total_credit), 0);
      return {
        kpis: [
          { label: `TDS paid (debits) · ${w.label}`, value: F(paid) },
          { label: "TDS deducted (credits)", value: F(deducted) },
        ],
        columns: ["TDS ledger", "Paid (Dr)", "Deducted (Cr)", "Closing"],
        rows: rows.map((r) => [
          String(r.ledger_name ?? "—"),
          F(num(r.total_debit)),
          F(num(r.total_credit)),
          F(num(r.closing_balance)),
        ]),
        flags: [],
      };
    },
  },

  cash: snapshotScalar("get_cash_bank_breakdown", (r) => num(r.total_cash_bank), "Cash & bank"),
  receivables: snapshotSum("get_receivables_from_ledger", "outstanding_amount", "Receivables"),
  payables: snapshotSum("get_payables_from_ledger", "outstanding_amount", "Payables"),

  working_capital: {
    kind: "snapshot",
    entityDims: [],
    comparison: false,
    defaultViz: "table",
    fetchWindow: async (cid, w) => {
      const [cashR, recvR, payR] = await Promise.all([
        rpc<Rec>("get_cash_bank_breakdown", { p_company_id: cid }).catch(() => []),
        rpc<Rec>("get_receivables_from_ledger", { p_company_id: cid }).catch(() => []),
        rpc<Rec>("get_payables_from_ledger", { p_company_id: cid }).catch(() => []),
      ]);
      const cash = num(cashR[0]?.total_cash_bank);
      const recv = recvR.reduce((s, r) => s + num(r.outstanding_amount), 0);
      const pay = payR.reduce((s, r) => s + num(r.outstanding_amount), 0);
      return [{ cash, recv, pay, wc: cash + recv - pay }];
    },
    scalar: (rows) => num(rows[0]?.wc),
    digestTotal: (rows) => {
      const r = rows[0] ?? {};
      const wc = num(r.wc);
      return {
        kpis: [{ label: "Net working capital", value: FS(wc), tone: wc >= 0 ? "good" : "bad" }],
        columns: ["Item", "Amount"],
        rows: [
          ["Cash & bank", F(num(r.cash))],
          ["Receivables", F(num(r.recv))],
          ["Payables", `(${F(num(r.pay))})`],
          ["Net working capital", FS(wc)],
        ],
        flags: [],
      };
    },
  },
};

/* ---------- snapshot helpers ---------- */

function snapshotScalar(fn: string, pick: (r: Rec) => number, label: string): MetricHandler {
  return {
    kind: "snapshot",
    entityDims: [],
    comparison: false,
    defaultViz: "kpi",
    fetchWindow: (cid) => rpc<Rec>(fn, { p_company_id: cid }),
    scalar: (rows) => pick(rows[0] ?? {}),
    digestTotal: (rows, w) => ({
      kpis: [{ label: `${label} · as of ${w.label}`, value: F(pick(rows[0] ?? {})) }],
      columns: [],
      rows: [],
      flags: [],
    }),
  };
}

function snapshotSum(fn: string, col: string, label: string): MetricHandler {
  return {
    kind: "snapshot",
    entityDims: ["by_party"],
    comparison: false,
    defaultViz: "bars",
    fetchWindow: (cid) => rpc<Rec>(fn, { p_company_id: cid }),
    scalar: (rows) => rows.reduce((s, r) => s + num(r[col]), 0),
    digestTotal: (rows, w, dim) => {
      const items = rows
        .map((r) => ({ name: String(r.party_name ?? "—"), value: num(r[col]) }))
        .filter((x) => x.value > 0)
        .sort((a, b) => b.value - a.value);
      const total = items.reduce((s, x) => s + x.value, 0);
      if (dim === "by_party") {
        return {
          kpis: [{ label: `${label} · as of ${w.label}`, value: F(total) }],
          columns: ["Party", "Outstanding"],
          rows: items.slice(0, 15).map((x) => [x.name, F(x.value)]),
          flags: concentration(items),
        };
      }
      return {
        kpis: [{ label: `${label} · as of ${w.label}`, value: F(total) }],
        columns: [],
        rows: [],
        flags: [],
      };
    },
  };
}

/** Which dimensions a metric can serve: total + by_month/by_quarter are always
 *  available (engine fan-out); plus the metric's entity dims. */
export function supportsDimension(metric: Metric, dim: Dimension): boolean {
  if (dim === "total" || dim === "by_month" || dim === "by_quarter") return Boolean(CAPABILITIES[metric]);
  return Boolean(CAPABILITIES[metric]?.entityDims.includes(dim));
}
