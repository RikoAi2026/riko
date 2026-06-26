/* ═══════════════════════════════════════════════════════════════
   metric-registry — the typed SEMANTIC LAYER for CFO metrics.

   The deterministic numbers live in Postgres RPC functions (the
   `ai_tool_definitions` table is the de-facto metric layer; its
   manual-written subset is mirrored into chat-tools.generated.ts).
   This registry sits ON TOP of those: it names each CFO METRIC, the
   deterministic fn that COMPUTES it, its human-readable FORMULA, and
   the INPUT canonicals that formula consumes.

   Why it exists (Decision: derivation-level provenance, plan §4):
     • Phase 1 will let the planner select from METRICS (not raw fns)
       and render each figure's derivation (formula + live inputs) in
       the provenance panel — replacing the hardcoded provenance.ts
       demo traces. This catalog is that foundation.
     • It also makes the metric-gap analysis (plan §5) executable: each
       metric carries `available` (SQL fn exists) and `tool` (reachable
       by chat today), so "exists in SQL but not yet wired to chat" is a
       queryable fact, not tribal knowledge.

   The LLM never computes any of these — it quotes the deterministic
   output. This registry only describes WHERE each number comes from.
   ═══════════════════════════════════════════════════════════════ */

import { MANUAL_CHAT_TOOLS } from "../chat-tools.generated";

export type MetricFamily =
  | "liquidity"
  | "receivables"
  | "profitability"
  | "working-capital"
  | "debt"
  | "planning"
  | "compliance";

export type MetricUnit =
  | "currency"
  | "ratio"
  | "percent"
  | "days"
  | "months"
  | "count";

/** One input a metric's formula consumes — a canonical the COMPUTE layer must
 *  produce, identified by the deterministic fn that yields it. Used to render
 *  derivation traces: each input shows its own value + source. */
export interface MetricInput {
  /** stable id referenced by the formula template, e.g. "current_assets". */
  key: string;
  /** human label shown in the trace, e.g. "Current Assets". */
  label: string;
  /** rpc fn whose result supplies this input (its deterministic source). */
  sourceFn: string;
}

export interface MetricDef {
  /** stable metric id, e.g. "current_ratio". */
  id: string;
  /** human label, e.g. "Current Ratio". */
  label: string;
  family: MetricFamily;
  unit: MetricUnit;
  /** the rpc fn that COMPUTES this metric deterministically (SQL = source of
   *  truth). For a metric derived in SQL, this fn returns the final value. */
  computeFn: string;
  /** human-readable derivation rendered alongside live inputs in the provenance
   *  panel, e.g. "Current Assets ÷ Current Liabilities". */
  formula?: string;
  /** the input canonicals the formula consumes (for derivation-level traces).
   *  Omitted when computeFn returns the metric directly with no exposed inputs. */
  inputs?: MetricInput[];
  /** the brain ToolDef.tool name when chat can already fetch this metric. When
   *  undefined, the computeFn exists in SQL but is NOT yet wired to chat (the
   *  phase that owns this metric must add the tool). */
  tool?: string;
  /** true = the computeFn exists in the DB today; false = planned new SQL. */
  available: boolean;
  /** routing/intent hint shown to the planner (Phase 1). */
  description: string;
  /** Canonical column suffix that identifies this metric when several share one
   *  computeFn (e.g. calculate_financial_kpis emits current/quick ratio + WC).
   *  Defaults to the metric id when matching a "fn.column" canonical source. */
  sourceKey?: string;
}

/* ── The catalog ──────────────────────────────────────────────────
   Grown phase-by-phase. Liquidity & runway (Phase 2, the first CFO
   family) is fully specified; later families are seeded from the plan
   §5 gap analysis so reachability + gaps are queryable now. Keep
   `available`/`tool` honest — they drive what each phase must wire. */
export const METRICS: MetricDef[] = [
  // ── Liquidity & runway (Phase 2) ──────────────────────────────
  // NOTE (2026-06-25): the liquidity RATIOS below are NOT wired to chat. The
  // obvious source, calculate_financial_kpis, is a STALE Supabase-era fn — it
  // returns 0 for current assets/liabilities/cash on real post-migration tenants
  // (verified on Bandra Soap id 77, where get_cash_bank_breakdown finds ₹2.23L
  // cash but financial_kpis reports ₹0). The reliable source is the Tally
  // balance-sheet snapshot (get_financial_snapshot_lines), from which current
  // assets/liabilities must be classified by group — a derivation not yet built.
  // Marked available:false until that lands; do not re-source from financial_kpis.
  {
    id: "current_ratio",
    label: "Current Ratio",
    family: "liquidity",
    unit: "ratio",
    computeFn: "get_financial_snapshot_lines", // derive CA/CL from the snapshot hierarchy (TODO)
    formula: "Current Assets ÷ Current Liabilities",
    available: false,
    description: "Short-term solvency: can current assets cover current liabilities.",
  },
  {
    id: "quick_ratio",
    label: "Quick Ratio (Acid Test)",
    family: "liquidity",
    unit: "ratio",
    computeFn: "get_financial_snapshot_lines",
    formula: "(Current Assets − Inventory) ÷ Current Liabilities",
    available: false,
    description: "Solvency excluding inventory — stricter than the current ratio.",
  },
  {
    id: "working_capital",
    label: "Working Capital",
    family: "liquidity",
    unit: "currency",
    computeFn: "get_financial_snapshot_lines",
    formula: "Current Assets − Current Liabilities",
    available: false,
    description: "Absolute short-term liquidity cushion in rupees.",
  },
  {
    id: "cash_position",
    label: "Cash & Bank Position",
    family: "liquidity",
    unit: "currency",
    computeFn: "get_cash_bank_breakdown",
    formula: "Σ cash ledgers + Σ bank ledger closing balances",
    tool: "cash_position",
    available: true,
    description: "Total liquid cash across all cash and bank ledgers.",
  },
  {
    id: "bank_breakdown",
    label: "Bank Balance Breakdown",
    family: "liquidity",
    unit: "currency",
    computeFn: "get_bank_balance_summary",
    formula: "per bank ledger: opening + debits − credits",
    tool: "get_bank_balance_summary",
    available: true,
    description: "Per-bank closing balances with a total row.",
  },
  {
    id: "burn_runway",
    label: "Burn Rate & Runway",
    family: "liquidity",
    unit: "months",
    computeFn: "calculate_burn_rate",
    formula: "Runway = Cash ÷ Net Monthly Burn  ·  Burn = avg(monthly cash outflow − inflow)",
    inputs: [
      { key: "cash", label: "Cash & Bank Position", sourceFn: "get_cash_bank_breakdown" },
      { key: "net_burn", label: "Net Monthly Burn", sourceFn: "calculate_burn_rate" },
    ],
    available: true,
    description: "Monthly net cash burn, months of runway, and projected depletion date.",
  },
  {
    id: "cash_flow_net",
    label: "Net Cash Flow",
    family: "liquidity",
    unit: "currency",
    computeFn: "get_cash_flow_summary",
    formula: "Σ inflows − Σ outflows over the period",
    tool: "cash_flow",
    available: true,
    description: "Net cash movement (operating/total) over a period.",
  },
  {
    id: "cash_forecast",
    label: "Cash Flow Forecast",
    family: "liquidity",
    unit: "currency",
    computeFn: "get_cash_planner_summary",
    formula: "projected inflows − outflows from scheduled receivables/payables",
    available: true,
    description: "Forward cash position from known receivables and payables.",
  },

  // ── Receivables / payables (Phase 3) ──────────────────────────
  {
    id: "receivables_summary",
    label: "Receivables Summary",
    family: "receivables",
    unit: "currency",
    computeFn: "get_receivables_from_ledger",
    tool: "receivables",
    available: true,
    description: "Total outstanding owed to us by customers.",
  },
  {
    id: "payables_summary",
    label: "Payables Summary",
    family: "receivables",
    unit: "currency",
    computeFn: "get_payables_from_ledger",
    tool: "payables",
    available: true,
    description: "Total outstanding we owe to vendors.",
  },
  {
    id: "dso",
    label: "Days Sales Outstanding",
    family: "receivables",
    unit: "days",
    computeFn: "calculate_dso_generalized", // GENERALIZE the FY-hardcoded fn — Phase 3
    formula: "(Average Receivables ÷ Credit Sales) × Days in Period",
    available: false,
    description: "Average days to collect receivables (period-generalized).",
  },
  {
    id: "dpo",
    label: "Days Payable Outstanding",
    family: "receivables",
    unit: "days",
    computeFn: "calculate_dpo_generalized", // NEW SQL — Phase 3
    formula: "(Average Payables ÷ Credit Purchases) × Days in Period",
    available: false,
    description: "Average days we take to pay vendors.",
  },
  {
    id: "customer_concentration",
    label: "Customer Concentration",
    family: "receivables",
    unit: "percent",
    computeFn: "calculate_customer_concentration", // NEW SQL — Phase 3
    formula: "Top-N customer revenue ÷ Total revenue",
    available: false,
    description: "Revenue share of the top customers (concentration risk).",
  },

  // ── Profitability & variance (Phase 4) ────────────────────────
  {
    id: "profit_and_loss",
    label: "Profit & Loss",
    family: "profitability",
    unit: "currency",
    computeFn: "get_profit_and_loss_statement",
    tool: "profit_loss",
    available: true,
    description: "Gross/net profit and margins for the period.",
  },
  {
    id: "ebitda",
    label: "EBITDA",
    family: "profitability",
    unit: "currency",
    computeFn: "calculate_ebitda_for_fy",
    formula: "Operating Profit + Depreciation + Amortisation",
    available: true,
    description: "Earnings before interest, tax, depreciation and amortisation.",
  },
  {
    id: "period_variance",
    label: "Period Variance + Drivers",
    family: "profitability",
    unit: "percent",
    computeFn: "calculate_period_variance", // NEW SQL period-compare — Phase 4
    formula: "(Current − Prior) ÷ Prior, decomposed by driver",
    available: false,
    description: "MoM/YoY change with driver decomposition ('why did margin move').",
  },

  // ── Working-capital efficiency (Phase 5) ──────────────────────
  {
    id: "cash_conversion_cycle",
    label: "Cash Conversion Cycle",
    family: "working-capital",
    unit: "days",
    computeFn: "calculate_cash_conversion_cycle",
    formula: "DIO + DSO − DPO",
    available: true,
    description: "Days to convert working capital back into cash.",
  },
  {
    id: "inventory_turnover",
    label: "Inventory Turnover / DIO",
    family: "working-capital",
    unit: "ratio",
    computeFn: "calculate_inventory_turnover_ratio",
    formula: "COGS ÷ Average Inventory  (DIO = 365 ÷ turnover)",
    available: true,
    description: "How many times inventory is sold and replaced in a period.",
  },

  // ── Debt & banking (Phase 6, gated on loan-data spike) ────────
  {
    id: "debt_to_equity",
    label: "Debt-to-Equity",
    family: "debt",
    unit: "ratio",
    computeFn: "calculate_debt_to_equity_ratio",
    formula: "Total Debt ÷ Total Equity",
    available: true,
    description: "Leverage: borrowed funds relative to owners' equity.",
  },
  {
    id: "dscr",
    label: "Debt Service Coverage Ratio",
    family: "debt",
    unit: "ratio",
    computeFn: "calculate_dscr", // NEW SQL — Phase 6 (needs loan schedule + EBITDA)
    formula: "EBITDA ÷ (Principal + Interest due)",
    inputs: [
      { key: "ebitda", label: "EBITDA", sourceFn: "calculate_ebitda_for_fy" },
      { key: "debt_service", label: "Debt Service (P+I)", sourceFn: "calculate_debt_service" },
    ],
    available: false,
    description: "Banking readiness: can earnings cover debt repayments.",
  },
  {
    id: "drawing_power",
    label: "Drawing Power",
    family: "debt",
    unit: "currency",
    computeFn: "calculate_drawing_power", // NEW SQL + margin config — Phase 6
    formula: "(Stock − margin%) + (Receivables − margin%) − Creditors",
    available: false,
    description: "Sanctioned-limit headroom from working-capital collateral.",
  },

  // ── Planning / what-if (Phase 5) ──────────────────────────────
  {
    id: "break_even",
    label: "Break-Even",
    family: "planning",
    unit: "currency",
    computeFn: "calculate_break_even",
    formula: "Fixed Costs ÷ Contribution Margin Ratio",
    available: true,
    description: "Revenue at which profit is zero.",
  },

  // ── Compliance (adjacent) ─────────────────────────────────────
  {
    id: "gst_liability",
    label: "GST Liability",
    family: "compliance",
    unit: "currency",
    computeFn: "get_gst_liability_breakdown",
    available: true,
    description: "Net GST payable bifurcated by head.",
  },
  {
    id: "tds_summary",
    label: "TDS Summary",
    family: "compliance",
    unit: "currency",
    computeFn: "get_tds_summary",
    tool: "tds_summary",
    available: true,
    description: "TDS deducted/payable summary.",
  },
];

/* ── Lookups ──────────────────────────────────────────────────── */

const BY_ID = new Map(METRICS.map((m) => [m.id, m]));

export function metricById(id: string): MetricDef | undefined {
  return BY_ID.get(id);
}

export function metricsByFamily(family: MetricFamily): MetricDef[] {
  return METRICS.filter((m) => m.family === family);
}

/** Metrics whose deterministic SQL fn exists today. */
export function availableMetrics(): MetricDef[] {
  return METRICS.filter((m) => m.available);
}

/** Metrics chat can fetch right now (a brain tool is wired). */
export function chatReachableMetrics(): MetricDef[] {
  return METRICS.filter((m) => m.tool != null);
}

/** Available-in-SQL but NOT yet wired to chat — the concrete wiring backlog
 *  each phase works through (e.g. Phase 2 wires the liquidity ratios). */
export function unwiredAvailableMetrics(): MetricDef[] {
  return METRICS.filter((m) => m.available && m.tool == null);
}

/** Reverse map: which metric(s) a given rpc fn computes. */
export function metricsForFn(fn: string): MetricDef[] {
  return METRICS.filter((m) => m.computeFn === fn);
}

/** The metric a canonical (source = "fn.column") represents. When several
 *  metrics share one computeFn (e.g. calculate_financial_kpis → current ratio,
 *  quick ratio, working capital), disambiguate by column = metric id / sourceKey;
 *  return undefined when the column is a raw input rather than a headline metric. */
export function metricForCanonicalSource(source: string): MetricDef | undefined {
  const dot = source.indexOf(".");
  const fn = dot >= 0 ? source.slice(0, dot) : source;
  const col = dot >= 0 ? source.slice(dot + 1) : "";
  const candidates = METRICS.filter((m) => m.computeFn === fn);
  if (candidates.length <= 1) return candidates[0];
  return candidates.find((m) => (m.sourceKey ?? m.id) === col);
}

/* ── ai_tool_definitions cross-check ──────────────────────────────
   Grounds the registry to the generated catalog (the ai_tool_definitions
   bridge). Returns the computeFns of chat-reachable metrics that are NOT
   present in the generated manual-tool set — a drift signal (a metric
   claims a `tool` but its fn isn't in the catalog the planner sees). */
export function reachableComputeFnsMissingFromCatalog(): string[] {
  const known = new Set(MANUAL_CHAT_TOOLS.map((t) => t.fn));
  // Curated brain tools (e.g. get_cash_bank_breakdown) live in riko-brain.ts,
  // not the generated set, so absence here is informational, not an error.
  return chatReachableMetrics()
    .map((m) => m.computeFn)
    .filter((fn) => !known.has(fn));
}
