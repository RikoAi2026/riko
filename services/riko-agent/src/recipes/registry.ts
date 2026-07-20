/* The Tier-1 metric catalog (CHAT-TOOL-ARCHITECTURE §7), corrected against the live
   RPC semantics (docs/backend/rpc-semantics-2026-07-20.md):
     • bs_side terms call get_nature(grain='bs_side', nature=SIDE) then pick the group
       row — the doc's `get_nature(bs_side,'Current Assets')` was wrong (returns empty);
     • Income/Sales/creditor closings are Cr (negative) → negated to read positive;
     • composites expand to single Tier-0 terms so every term is one core call (D2).

   Each recipe is self-contained and deterministic; identical core calls across recipes
   are deduped by the executor (P2), not here. */

import {
  bsSideGroup,
  bsSideGroupAbs,
  cashBankClosing,
  natureClosing,
  stockClosing,
  sumClosing,
  sumClosingNeg,
} from "./extract";
import type { MetricRecipe, TermSpec } from "./types";

/** 0 when the denominator is undefined (no sales/liabilities) — the executor/verifier
 *  layer decides how to disclose "not computable"; the reducer stays total + pure. */
const safeDiv = (n: number, d: number): number => (d === 0 ? 0 : n / d);

/* ── reusable term specs ─────────────────────────────────────────── */
const T = {
  income: {
    tool: "get_nature", fixedArgs: { nature: "Income", grain: "nature" },
    window: "period", extract: sumClosingNeg,
  } satisfies TermSpec,
  netSales: {
    tool: "get_nature", fixedArgs: { nature: "Sales Accounts", grain: "nature" },
    window: "period", extract: sumClosingNeg,
  } satisfies TermSpec,
  expenses: {
    tool: "get_nature", fixedArgs: { nature: "Expenses", grain: "nature" },
    window: "period", extract: sumClosing,
  } satisfies TermSpec,
  purchases: {
    tool: "get_nature", fixedArgs: { nature: "Purchase Accounts", grain: "nature" },
    window: "period", extract: sumClosing,
  } satisfies TermSpec,
  openStock: {
    tool: "get_stock", fixedArgs: { mode: "value" },
    window: "period_open", extract: stockClosing,
  } satisfies TermSpec,
  closeStock: {
    tool: "get_stock", fixedArgs: { mode: "value" },
    window: "period", extract: stockClosing,
  } satisfies TermSpec,
  stockAsOf: {
    tool: "get_stock", fixedArgs: { mode: "value" },
    window: "point_in_time", extract: stockClosing,
  } satisfies TermSpec,
  ca: {
    tool: "get_nature", fixedArgs: { nature: "Assets", grain: "bs_side" },
    window: "point_in_time", extract: bsSideGroup("Current Assets"),
  } satisfies TermSpec,
  cl: {
    tool: "get_nature", fixedArgs: { nature: "Liabilities", grain: "bs_side" },
    window: "point_in_time", extract: bsSideGroupAbs("Current Liabilities"),
  } satisfies TermSpec,
};

export const METRIC_RECIPES: MetricRecipe[] = [
  // ── Revenue ──────────────────────────────────────────────────────
  {
    name: "net_sales", label: "Net Sales", family: "revenue",
    description:
      "Total sales revenue for the period from the P&L (Sales Accounts). Use for 'sales'/'revenue'/'turnover'. NOT get_voucher('Sales') — that is the ~10× smaller transaction/register value.",
    terms: { sales: T.netSales },
    reduce: (t) => t.sales,
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "total_income", label: "Total Income", family: "revenue",
    description: "All income for the period (Sales + other income) from the P&L Income nature.",
    terms: { income: T.income },
    reduce: (t) => t.income,
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "total_expenses", label: "Total Expenses", family: "profitability",
    description: "All expenses for the period from the P&L Expenses nature (includes purchases + direct/indirect expenses).",
    terms: { expenses: T.expenses },
    reduce: (t) => t.expenses,
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },

  // ── Profitability ────────────────────────────────────────────────
  {
    name: "net_profit", label: "Net Profit", family: "profitability",
    description: "Bottom-line profit for the period: total income − total expenses. Negative = net loss.",
    terms: { income: T.income, expenses: T.expenses },
    reduce: (t) => t.income - t.expenses,
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "net_margin_pct", label: "Net Margin %", family: "profitability",
    description: "Net profit as a percentage of net sales. A rate — never summed or charted as currency.",
    terms: { income: T.income, expenses: T.expenses, sales: T.netSales },
    reduce: (t) => 100 * safeDiv(t.income - t.expenses, t.sales),
    output: { unit: "percent", additive: false, defaultAgg: "none" },
  },
  {
    name: "cogs", label: "Cost of Goods Sold", family: "profitability",
    description: "Cost of goods sold for the period: purchases + opening stock − closing stock.",
    terms: { purchases: T.purchases, openStock: T.openStock, closeStock: T.closeStock },
    reduce: (t) => t.purchases + t.openStock - t.closeStock,
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "gross_profit", label: "Gross Profit", family: "profitability",
    description: "Net sales − cost of goods sold for the period.",
    terms: {
      sales: T.netSales, purchases: T.purchases, openStock: T.openStock, closeStock: T.closeStock,
    },
    reduce: (t) => t.sales - (t.purchases + t.openStock - t.closeStock),
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "gross_margin_pct", label: "Gross Margin %", family: "profitability",
    description: "Gross profit as a percentage of net sales. A rate — never summed or charted as currency.",
    terms: {
      sales: T.netSales, purchases: T.purchases, openStock: T.openStock, closeStock: T.closeStock,
    },
    reduce: (t) => 100 * safeDiv(t.sales - (t.purchases + t.openStock - t.closeStock), t.sales),
    output: { unit: "percent", additive: false, defaultAgg: "none" },
  },

  // ── Liquidity (point-in-time, from bs_side) ──────────────────────
  {
    name: "current_assets", label: "Current Assets", family: "liquidity",
    description: "Total current assets as of a date (the Current Assets line of the Tally balance sheet).",
    terms: { ca: T.ca },
    reduce: (t) => t.ca,
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "current_liabilities", label: "Current Liabilities", family: "liquidity",
    description: "Total current liabilities as of a date (the Current Liabilities line of the Tally balance sheet).",
    terms: { cl: T.cl },
    reduce: (t) => t.cl,
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "current_ratio", label: "Current Ratio", family: "liquidity",
    description: "Short-term solvency: current assets ÷ current liabilities, as of a date. A ratio — never summed.",
    terms: { ca: T.ca, cl: T.cl },
    reduce: (t) => safeDiv(t.ca, t.cl),
    output: { unit: "ratio", additive: false, defaultAgg: "none" },
  },
  {
    name: "quick_ratio", label: "Quick Ratio (Acid Test)", family: "liquidity",
    description: "Stricter solvency excluding inventory: (current assets − closing stock) ÷ current liabilities. A ratio — never summed.",
    terms: { ca: T.ca, cl: T.cl, stock: T.stockAsOf },
    reduce: (t) => safeDiv(t.ca - t.stock, t.cl),
    output: { unit: "ratio", additive: false, defaultAgg: "none" },
  },
  {
    name: "working_capital", label: "Working Capital", family: "working-capital",
    description: "Short-term liquidity cushion in rupees: current assets − current liabilities, as of a date.",
    terms: { ca: T.ca, cl: T.cl },
    reduce: (t) => t.ca - t.cl,
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },

  // ── Receivables / payables / stock / BS size (point-in-time) ─────
  {
    name: "receivables_total", label: "Total Receivables", family: "receivables",
    description: "Total outstanding owed to us by customers (Sundry Debtors) as of a date. For a party-level list use get_group('Sundry Debtors').",
    terms: {
      r: {
        tool: "get_nature", fixedArgs: { nature: "Sundry Debtors", grain: "primary_group" },
        window: "point_in_time", extract: sumClosing,
      },
    },
    reduce: (t) => t.r,
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "payables_total", label: "Total Payables", family: "receivables",
    description: "Total outstanding we owe to vendors (Sundry Creditors) as of a date. For a party-level list use get_group('Sundry Creditors').",
    terms: {
      p: {
        tool: "get_nature", fixedArgs: { nature: "Sundry Creditors", grain: "primary_group" },
        window: "point_in_time", extract: sumClosingNeg,
      },
    },
    reduce: (t) => t.p,
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "closing_stock", label: "Closing Stock", family: "working-capital",
    description: "Valued closing stock as of a date (the value Tally's BS/P&L use, not the stale Stock-in-Hand ledger).",
    terms: { stock: T.stockAsOf },
    reduce: (t) => t.stock,
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "cash_position", label: "Cash & Bank Position", family: "liquidity",
    description: "Total liquid cash across all cash and bank ledgers as of a date (excludes bank overdraft liabilities).",
    terms: {
      cash: {
        tool: "get_nature", fixedArgs: { nature: "Assets", grain: "primary_group" },
        window: "point_in_time", extract: cashBankClosing,
      },
    },
    reduce: (t) => t.cash,
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "balance_sheet_size", label: "Balance Sheet Size", family: "liquidity",
    description: "Total balance-sheet size = deterministic Σ of the Assets-side bs_side rows, as of a date.",
    terms: {
      assets: {
        tool: "get_nature", fixedArgs: { nature: "Assets", grain: "bs_side" },
        window: "point_in_time", extract: sumClosing,
      },
    },
    reduce: (t) => t.assets,
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
];

const BY_NAME = new Map(METRIC_RECIPES.map((r) => [r.name, r]));

export function recipeByName(name: string): MetricRecipe | undefined {
  return BY_NAME.get(name);
}

/** Names the planner selects over (the `compute_metric` enum). */
export function recipeNames(): string[] {
  return METRIC_RECIPES.map((r) => r.name);
}
