/* The Tier-1 metric catalog (docs/architecture/tool-substrate.md), corrected against the live
   RPC semantics (docs/architecture/rpc-semantics.md):
     • bs_side terms call get_nature(grain='bs_side', nature=SIDE) then pick the group
       row — the doc's `get_nature(bs_side,'Current Assets')` was wrong (returns empty);
     • Income/Sales/creditor closings are Cr (negative) → negated to read positive;
     • composites expand to single Tier-0 terms so every term is one core call (D2).

   Each recipe is self-contained and deterministic; identical core calls across recipes
   are deduped by the executor (P2), not here. */

import type { MetricRecipe, TermSpec } from "./types";

/** Tally's reserved equity group names, wherever they land on the balance sheet.
 *  "Reserves & Surplus" is included defensively (some tenants keep it as its own
 *  top-level group; others nest it under Capital Account — bs_side won't double-count
 *  either way). "Profit & Loss A/c" is retained earnings (± the accumulated result). */
const EQUITY_GROUPS = ["Capital Account", "Reserves & Surplus", "Profit & Loss A/c"];

/* The declarative `divide` op (spec.ts) returns 0 for a zero denominator — the old safeDiv
   semantics, kept so this migration changed no values. For a RATIO 0 is not "no answer" — it reads
   as the worst possible answer. A tenant with no current liabilities would be told their
   current ratio is 0 (severe distress) when it is actually unconstrained. So every
   divide-based recipe declares notComputable; this builds the user-facing reason. */


/* ── reusable term specs ─────────────────────────────────────────────────────
   Every `window: "period"` term below reads the period FLOW (sum_period_net*), not
   `closing`. `closing` is a running balance — ledger opening plus every posting up to
   to_date — so a P&L term built on it answers "since the books began" no matter what
   window was asked for. On dev co-77 (six FYs in one company file) that reported FY24-25
   net sales as ₹9.23Cr, the 2020→2025 total, against ₹62.5L actually posted that year.
   The two agree whenever the window spans the whole book, so single-FY tenants are
   unaffected. Point-in-time terms (balance sheet, ratios) still read `closing`, which is
   correct for them. See extract.ts and docs/architecture/rpc-semantics.md. */
const T = {
  income: {
    tool: "get_nature", fixedArgs: { nature: "Income", grain: "nature" },
    window: "period", extract: { kind: "sum_period_net_neg" },
  } satisfies TermSpec,
  /* Revenue comes from get_group, not get_nature (changed 2026-08-03).
     "Sales Accounts" is a GROUP, not a Nature, and the two primitives select the ledgers
     under it by different rules. get_nature matches on group-name TEXT only
     (`primary_group`/`ledger_group` ilike, plus a parent_NAME recursion); get_group also
     matches `ledger_group_id in (recursive parent_ID tree)`. So a tenant whose ledger rows
     carry a stale or empty `ledger_group` string but a correct `ledger_group_id` is invisible
     to get_nature and reported as zero revenue — silently. get_group's predicate is a strict
     superset, so this can only ever find MORE of the subtree, never less.
     Verified value-identical on every dev company holding sales data (74/76/77/87/91/92),
     over both a single-FY and a whole-book window, 2026-08-03. */
  netSales: {
    tool: "get_group", fixedArgs: { group_name: "Sales Accounts", mode: "summary" },
    window: "period", extract: { kind: "sum_period_net_neg" },
  } satisfies TermSpec,
  expenses: {
    tool: "get_nature", fixedArgs: { nature: "Expenses", grain: "nature" },
    window: "period", extract: { kind: "sum_period_net" },
  } satisfies TermSpec,
  purchases: {
    tool: "get_nature", fixedArgs: { nature: "Purchase Accounts", grain: "nature" },
    window: "period", extract: { kind: "sum_period_net" },
  } satisfies TermSpec,
  openStock: {
    tool: "get_stock", fixedArgs: { mode: "value" },
    window: "period_open", extract: { kind: "stock_closing" },
  } satisfies TermSpec,
  closeStock: {
    tool: "get_stock", fixedArgs: { mode: "value" },
    window: "period", extract: { kind: "stock_closing" },
  } satisfies TermSpec,
  stockAsOf: {
    tool: "get_stock", fixedArgs: { mode: "value" },
    window: "point_in_time", extract: { kind: "stock_closing" },
  } satisfies TermSpec,
  ca: {
    tool: "get_nature", fixedArgs: { nature: "Assets", grain: "bs_side" },
    window: "point_in_time", extract: { kind: "bs_side_group", group: "Current Assets" },
  } satisfies TermSpec,
  cl: {
    tool: "get_nature", fixedArgs: { nature: "Liabilities", grain: "bs_side" },
    window: "point_in_time", extract: { kind: "bs_side_group_abs", group: "Current Liabilities" },
  } satisfies TermSpec,

  // ── P&L peel-back + capital structure (grounded to co-77's clean primary groups,
  //    dev-RDS 2026-07-23; Cr groups negated to read positive) ──────────────
  taxExp: {
    tool: "get_nature", fixedArgs: { nature: "Current Tax", grain: "primary_group" },
    window: "period", extract: { kind: "sum_period_net" }, // Dr → positive
  } satisfies TermSpec,
  indirectExp: {
    tool: "get_nature", fixedArgs: { nature: "Indirect Expenses", grain: "primary_group" },
    window: "period", extract: { kind: "sum_period_net" },
  } satisfies TermSpec,
  // Equity spans both balance-sheet sides (retained earnings flips side by profit/loss),
  // so we read the equity groups off EACH side and the recipe negates the total once.
  equityLiab: {
    tool: "get_nature", fixedArgs: { nature: "Liabilities", grain: "bs_side" },
    window: "point_in_time", extract: { kind: "bs_side_groups_sum", groups: EQUITY_GROUPS },
  } satisfies TermSpec,
  equityAsset: {
    tool: "get_nature", fixedArgs: { nature: "Assets", grain: "bs_side" },
    window: "point_in_time", extract: { kind: "bs_side_groups_sum", groups: EQUITY_GROUPS },
  } satisfies TermSpec,
  // Debt = the reserved "Loans (Liability)" top-level group (bs_side rolls Secured /
  // Unsecured / Bank-OD children into it) — generic across tenants.
  debt: {
    tool: "get_nature", fixedArgs: { nature: "Liabilities", grain: "bs_side" },
    window: "point_in_time", extract: { kind: "bs_side_group_abs", group: "Loans (Liability)" },
  } satisfies TermSpec,
  fixedAssets: {
    tool: "get_nature", fixedArgs: { nature: "Assets", grain: "bs_side" },
    window: "point_in_time", extract: { kind: "bs_side_group", group: "Fixed Assets" }, // Assets side +Dr
  } satisfies TermSpec,
};

export const METRIC_RECIPES: MetricRecipe[] = [
  // ── Revenue ──────────────────────────────────────────────────────
  {
    name: "net_sales", label: "Net Sales", family: "revenue",
    description:
      "Total sales revenue for the period from the P&L (Sales Accounts). Use for 'sales'/'revenue'/'turnover'. NOT get_voucher('Sales') — that is the ~10× smaller transaction/register value.",
    terms: { sales: T.netSales },
    reduce: { term: "sales" },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "total_income", label: "Total Income", family: "revenue",
    description: "All income for the period (Sales + other income) from the P&L Income nature.",
    terms: { income: T.income },
    reduce: { term: "income" },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "total_expenses", label: "Total Expenses", family: "profitability",
    description: "All expenses for the period from the P&L Expenses nature (includes purchases + direct/indirect expenses).",
    terms: { expenses: T.expenses },
    reduce: { term: "expenses" },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },

  // ── Profitability ────────────────────────────────────────────────
  {
    name: "net_profit", label: "Net Profit", family: "profitability",
    description: "Bottom-line profit for the period: total income − total expenses. Negative = net loss.",
    terms: { income: T.income, expenses: T.expenses },
    reduce: { op: "subtract", args: [{ term: "income" }, { term: "expenses" }] },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "net_margin_pct", label: "Net Margin %", family: "profitability",
    description: "Net profit as a percentage of net sales. A rate — never summed or charted as currency.",
    terms: { income: T.income, expenses: T.expenses, sales: T.netSales },
    reduce: { op: "multiply", args: [{ const: 100 }, { op: "divide", args: [{ op: "subtract", args: [{ term: "income" }, { term: "expenses" }] }, { term: "sales" }] }] },
    notComputable: [{ when: { op: "eq", args: [{ term: "sales" }, { const: 0 }] }, reason: "not applicable — there are no sales in this period to divide by, so this ratio is undefined (not zero)" }],
    output: { unit: "percent", additive: false, defaultAgg: "none" },
  },
  {
    name: "cogs", label: "Cost of Goods Sold", family: "profitability",
    description: "Cost of goods sold for the period: purchases + opening stock − closing stock.",
    terms: { purchases: T.purchases, openStock: T.openStock, closeStock: T.closeStock },
    reduce: { op: "subtract", args: [{ op: "add", args: [{ term: "purchases" }, { term: "openStock" }] }, { term: "closeStock" }] },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "gross_profit", label: "Gross Profit", family: "profitability",
    description: "Net sales − cost of goods sold for the period.",
    terms: {
      sales: T.netSales, purchases: T.purchases, openStock: T.openStock, closeStock: T.closeStock,
    },
    reduce: { op: "subtract", args: [{ term: "sales" }, { op: "subtract", args: [{ op: "add", args: [{ term: "purchases" }, { term: "openStock" }] }, { term: "closeStock" }] }] },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "gross_margin_pct", label: "Gross Margin %", family: "profitability",
    description: "Gross profit as a percentage of net sales. A rate — never summed or charted as currency.",
    terms: {
      sales: T.netSales, purchases: T.purchases, openStock: T.openStock, closeStock: T.closeStock,
    },
    reduce: { op: "multiply", args: [{ const: 100 }, { op: "divide", args: [{ op: "subtract", args: [{ term: "sales" }, { op: "subtract", args: [{ op: "add", args: [{ term: "purchases" }, { term: "openStock" }] }, { term: "closeStock" }] }] }, { term: "sales" }] }] },
    notComputable: [{ when: { op: "eq", args: [{ term: "sales" }, { const: 0 }] }, reason: "not applicable — there are no sales in this period to divide by, so this ratio is undefined (not zero)" }],
    output: { unit: "percent", additive: false, defaultAgg: "none" },
  },

  // ── Liquidity (point-in-time, from bs_side) ──────────────────────
  {
    name: "current_assets", label: "Current Assets", family: "liquidity",
    description: "Total current assets as of a date (the Current Assets line of the Tally balance sheet).",
    terms: { ca: T.ca },
    reduce: { term: "ca" },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "current_liabilities", label: "Current Liabilities", family: "liquidity",
    description: "Total current liabilities as of a date (the Current Liabilities line of the Tally balance sheet).",
    terms: { cl: T.cl },
    reduce: { term: "cl" },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "current_ratio", label: "Current Ratio", family: "liquidity",
    description: "Short-term solvency: current assets ÷ current liabilities, as of a date. A ratio — never summed.",
    terms: { ca: T.ca, cl: T.cl },
    reduce: { op: "divide", args: [{ term: "ca" }, { term: "cl" }] },
    notComputable: [{ when: { op: "eq", args: [{ term: "cl" }, { const: 0 }] }, reason: "not applicable — there are no current liabilities to divide by, so this ratio is undefined (not zero)" }],
    output: { unit: "ratio", additive: false, defaultAgg: "none" },
  },
  {
    name: "quick_ratio", label: "Quick Ratio (Acid Test)", family: "liquidity",
    description: "Stricter solvency excluding inventory: (current assets − closing stock) ÷ current liabilities. A ratio — never summed.",
    terms: { ca: T.ca, cl: T.cl, stock: T.stockAsOf },
    reduce: { op: "divide", args: [{ op: "subtract", args: [{ term: "ca" }, { term: "stock" }] }, { term: "cl" }] },
    notComputable: [{ when: { op: "eq", args: [{ term: "cl" }, { const: 0 }] }, reason: "not applicable — there are no current liabilities to divide by, so this ratio is undefined (not zero)" }],
    output: { unit: "ratio", additive: false, defaultAgg: "none" },
  },
  {
    name: "working_capital", label: "Working Capital", family: "working-capital",
    description: "Short-term liquidity cushion in rupees: current assets − current liabilities, as of a date.",
    terms: { ca: T.ca, cl: T.cl },
    reduce: { op: "subtract", args: [{ term: "ca" }, { term: "cl" }] },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },

  // ── Receivables / payables / stock / BS size (point-in-time) ─────
  {
    name: "receivables_total", label: "Total Receivables", family: "receivables",
    description: "Total outstanding owed to us by customers (Sundry Debtors) as of a date. For a party-level list use get_group('Sundry Debtors').",
    terms: {
      r: {
        tool: "get_nature", fixedArgs: { nature: "Sundry Debtors", grain: "primary_group" },
        window: "point_in_time", extract: { kind: "sum_closing" },
      },
    },
    reduce: { term: "r" },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "payables_total", label: "Total Payables", family: "receivables",
    description: "Total outstanding we owe to vendors (Sundry Creditors) as of a date. For a party-level list use get_group('Sundry Creditors').",
    terms: {
      p: {
        tool: "get_nature", fixedArgs: { nature: "Sundry Creditors", grain: "primary_group" },
        window: "point_in_time", extract: { kind: "sum_closing_neg" },
      },
    },
    reduce: { term: "p" },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "closing_stock", label: "Closing Stock", family: "working-capital",
    description: "Valued closing stock as of a date (the value Tally's BS/P&L use, not the stale Stock-in-Hand ledger).",
    terms: { stock: T.stockAsOf },
    reduce: { term: "stock" },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    /* Cash-based burn — NOT accrual (expenses − income).
       Runway is a cash question: how long until the bank account is empty. Measuring the
       actual movement in cash is (a) what the founder can verify against a bank statement,
       (b) immune to the accrual traps that make an expense-based "burn" misleading — non-cash
       depreciation, unbilled revenue, working-capital swings — and (c) decisive here, because
       depreciation cannot be isolated in this chart of accounts, so any expense-based burn is
       contaminated with non-cash costs and overstates the rate.
       HONESTY NOTE (carried in the description, so the model discloses it): Δcash includes
       FINANCING inflows — a loan or capital infusion flatters this. Hence "net cash burn",
       never "operating burn". Negative value = cash GREW over the period. */
    name: "monthly_net_burn", label: "Monthly Net Cash Burn", family: "liquidity",
    description:
      "Average monthly NET CASH burn over the period: (cash at period start − cash at period end) ÷ months elapsed. " +
      "Positive = burning cash; NEGATIVE = cash grew, i.e. not burning. Measures ALL cash movement, so it includes " +
      "loans/capital raised — describe it as net cash burn, not operating burn. Over a short window one large " +
      "collection or payment can dominate; prefer a full financial year.",
    terms: {
      openCash: {
        tool: "get_nature", fixedArgs: { nature: "Assets", grain: "primary_group" },
        window: "period_open", extract: { kind: "cash_bank_closing" },
      },
      closeCash: {
        tool: "get_nature", fixedArgs: { nature: "Assets", grain: "primary_group" },
        window: "point_in_time", extract: { kind: "cash_bank_closing" },
      },
    },
    // months comes from the resolved period (fractional for a part-month window).
    reduce: { op: "divide", args: [{ op: "subtract", args: [{ term: "openCash" }, { term: "closeCash" }] }, { period: "months" }] },
    // A burn rate needs a real window; called with only as_of it would measure ONE DAY.
    minWindowDays: 28,
    output: { unit: "currency", additive: false, defaultAgg: "none" },
  },
  {
    /* Runway in DAYS, not months: there is no "months" unit, and for a short runway days is
       the more actionable framing ("28 days" beats "0.9 months").
       The notComputable guard is the whole point of this recipe. Without it, divide returns 0
       when burn <= 0 — telling a company that is ACCUMULATING cash that it has zero days of
       runway, i.e. exactly the opposite of the truth. */
    name: "cash_runway", label: "Cash Runway", family: "liquidity",
    description:
      "How long current cash lasts at the recent net cash burn rate, in DAYS (cash ÷ monthly net burn × 30.44). " +
      "Undefined when the business is not burning cash — in that case state that plainly instead of quoting a number.",
    terms: {},
    refs: { cash: "cash_position", burn: "monthly_net_burn" },
    reduce: { op: "multiply", args: [{ op: "divide", args: [{ term: "cash" }, { term: "burn" }] }, { const: 30.4375 }] },
    /* "grew" and "unchanged" get DIFFERENT wording, and the growth case carries its
       magnitude. The first version said only "cash did not fall over this period", which
       covered both — and the model duly paraphrased a ten-fold cash increase as "opening and
       closing cash were equal… remained stable". The reason is surfaced verbatim and is what
       the model paraphrases from, so it has to state the direction and the size itself. */
    notComputable: [
      // FIRST MATCH WINS, mirroring the if/else-if this replaces. "grew" and "exactly
      // unchanged" must NOT share wording: the earlier single message ("cash did not fall")
      // let the model paraphrase a ten-fold increase as "remained stable".
      {
        when: { op: "lt", args: [{ term: "burn" }, { const: 0 }] },
        reason: "not applicable — cash did not fall over this period, it GREW by about {{gain}} per month, so there is no burn rate to run out of",
        values: { gain: { expr: { op: "negate", args: [{ term: "burn" }] }, format: "inr" } },
      },
      {
        when: { op: "eq", args: [{ term: "burn" }, { const: 0 }] },
        reason: "not applicable — cash was exactly unchanged over this period, so there is no burn rate to run out of",
      },
      {
        when: { op: "lte", args: [{ term: "cash" }, { const: 0 }] },
        reason: "not applicable — there is no cash balance left to run down",
      },
    ],
    // Refs are evaluated against the SAME period, so the widening must happen here too —
    // otherwise cash_runway(as_of=…) would hand monthly_net_burn a one-day window.
    minWindowDays: 28,
    output: { unit: "days", additive: false, defaultAgg: "none" },
  },
  {
    name: "cash_position", label: "Cash & Bank Position", family: "liquidity",
    description: "Total liquid cash across all cash and bank ledgers as of a date (excludes bank overdraft liabilities).",
    terms: {
      cash: {
        tool: "get_nature", fixedArgs: { nature: "Assets", grain: "primary_group" },
        window: "point_in_time", extract: { kind: "cash_bank_closing" },
      },
    },
    reduce: { term: "cash" },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "balance_sheet_size", label: "Balance Sheet Size", family: "liquidity",
    description: "Total balance-sheet size = deterministic Σ of the Assets-side bs_side rows, as of a date.",
    terms: {
      assets: {
        tool: "get_nature", fixedArgs: { nature: "Assets", grain: "bs_side" },
        window: "point_in_time", extract: { kind: "sum_closing" },
      },
    },
    reduce: { term: "assets" },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },

  // ── P&L peel-back (period). EBITDA/EBIT are intentionally ABSENT: real SMB books
  //    (co-77) often don't book depreciation and scatter interest inside Indirect
  //    Expenses, so they cannot be isolated reliably — the agent discloses that rather
  //    than fabricate. PBT/PAT/Tax ARE clean and here. ──────────────────────
  {
    name: "tax_expense", label: "Tax Expense", family: "profitability",
    description: "Income-tax expense for the period (the P&L 'Current Tax' group).",
    terms: { tax: T.taxExp },
    reduce: { term: "tax" },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "operating_expenses", label: "Operating & Indirect Expenses", family: "profitability",
    description: "Total operating/indirect expenses for the period (Indirect Expenses group — admin, selling, marketing, salaries). NOTE: on many Tally books this bucket also contains interest/finance ledgers, so it is not a pure ex-interest operating figure.",
    terms: { opex: T.indirectExp },
    reduce: { term: "opex" },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "pat", label: "Profit After Tax (PAT)", family: "profitability",
    description: "Bottom-line profit after ALL expenses including tax, for the period (same as net profit). Negative = net loss.",
    terms: {},
    refs: { np: "net_profit" },
    reduce: { term: "np" },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "pbt", label: "Profit Before Tax (PBT)", family: "profitability",
    description: "Profit before income tax for the period: profit after tax + tax expense. Negative = loss before tax.",
    terms: {},
    refs: { np: "net_profit", tax: "tax_expense" },
    reduce: { op: "add", args: [{ term: "np" }, { term: "tax" }] },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },

  // ── Capital structure (point-in-time) ────────────────────────────────────
  {
    name: "shareholders_funds", label: "Shareholders' Funds", family: "capital-structure",
    description: "Owners' equity (net worth) as of a date: share capital + reserves & surplus + retained earnings (the accumulated Profit & Loss A/c). Read from the balance sheet, so it correctly nets accumulated losses — can be NEGATIVE when losses exceed capital + reserves.",
    terms: { liab: T.equityLiab, asset: T.equityAsset },
    reduce: { op: "negate", args: [{ op: "add", args: [{ term: "liab" }, { term: "asset" }] }] }, // Cr equity is negative; negate the signed sum to read net worth
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "total_debt", label: "Total Debt", family: "capital-structure",
    description: "Total borrowings as of a date — the balance sheet's Loans (Liability), which rolls up secured + unsecured loans + bank overdraft / cash credit.",
    terms: { debt: T.debt },
    reduce: { term: "debt" },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "net_fixed_assets", label: "Net Fixed Assets", family: "capital-structure",
    description: "Net book value of fixed assets as of a date (the balance sheet's Fixed Assets line).",
    terms: { fa: T.fixedAssets },
    reduce: { term: "fa" },
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  },
  {
    name: "debt_to_equity", label: "Debt-to-Equity", family: "capital-structure",
    description: "Leverage: total debt ÷ shareholders' funds, as of a date. A ratio — never summed.",
    terms: {},
    refs: { debt: "total_debt", eq: "shareholders_funds" },
    reduce: { op: "divide", args: [{ term: "debt" }, { term: "eq" }] },
    notComputable: [{ when: { op: "eq", args: [{ term: "eq" }, { const: 0 }] }, reason: "not applicable — there are no shareholders’ funds to divide by, so this ratio is undefined (not zero)" }],
    output: { unit: "ratio", additive: false, defaultAgg: "none" },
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
