/* Tier-1 derived-metric recipes (CHAT-TOOL-ARCHITECTURE §3.1, D2).

   A recipe composes the 5 Tier-0 primitives deterministically:
     - each `term` resolves to ONE pre-aggregated value (a Cell) via a single
       core call + a pure `extract` over its returned rows;
     - `reduce` is a PURE function combining the term values into the metric.

   The LLM never runs any of this — it selects a recipe by name; the executor
   resolves periods/entity into the term args, runs the core calls, and applies
   `extract` then `reduce`. All arithmetic is deterministic TS (D1). */

import type { CoreToolName, PrimitiveRow, Unit } from "../tools/types";

export type MetricFamily =
  | "revenue"
  | "profitability"
  | "liquidity"
  | "working-capital"
  | "receivables"
  | "capital-structure";

/** When a term's figure is a point-in-time balance (BS / ratio) vs a period flow.
 *  point_in_time → executor uses from='1900-01-01', to=as_of (tally-architecture A11).
 *  period        → executor uses the question's from/to window.
 *  period_open   → the OPENING stock for a period (as-of the day before from). */
export type TermWindow = "point_in_time" | "period" | "period_open";

/** One term of a recipe: a single Tier-0 call reduced to one number. */
export interface TermSpec {
  /** which primitive this term calls. */
  tool: CoreToolName;
  /** args the recipe fixes (grain, p_nature, p_group_name, p_mode, …). Period
   *  params (p_from_date/p_to_date/p_as_of) and p_company_id are injected by the
   *  executor per `window`; never hard-coded here. */
  fixedArgs: Record<string, unknown>;
  /** which period the executor must bind for this term. */
  window: TermWindow;
  /** PURE: the primitive's returned rows → the single value this term contributes.
   *  Encodes all picking + sign logic (e.g. bs_side side-row pick, Income −closing). */
  extract: (rows: PrimitiveRow[]) => number;
}

/** A resolved term value with provenance — flows into the cell pool + chart substrate.
 *  `tool` is omitted for values produced by composing OTHER recipes (a ref), which have
 *  no single primitive behind them. */
export interface Cell {
  value: number;
  unit: Unit;
  source: { tool?: CoreToolName; args: Record<string, unknown>; note: string };
}

/** The computed output of a recipe. */
export interface Canonical {
  metric: string;
  value: number;
  unit: Unit;
  /** the term cells that produced it (derivation trace). */
  terms: Record<string, Cell>;
  additive: boolean;
  defaultAgg: "sum" | "max" | "none";
}

export interface MetricRecipe {
  /** stable name the planner selects, e.g. "current_ratio". */
  name: string;
  /** human label for traces/UI. */
  label: string;
  family: MetricFamily;
  /** when-to-use, for the planner catalog. */
  description: string;
  /** each term = one Tier-0 cell. */
  terms: Record<string, TermSpec>;
  /** OPTIONAL: other recipes this one composes, keyed by the name used in `reduce`
   *  (value = the referenced recipe's `name`). Evaluated against the SAME period, their
   *  resolved values flow into `reduce` alongside the terms. Lets composites like
   *  ebitda = gross_profit − operating_expenses stay declarative one-liners instead of
   *  re-expanding to primitives. Cycles are rejected at eval time. */
  refs?: Record<string, string>;
  /** PURE deterministic combine over the resolved term + ref values (keyed by name). */
  reduce: (t: Record<string, number>) => number;
  /** declared column semantics — read by the figure binder AND the chart engine
   *  (a ratio/percent is never summed or charted as currency). */
  output: { unit: Unit; additive: boolean; defaultAgg: "sum" | "max" | "none" };
}
