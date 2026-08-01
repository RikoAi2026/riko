/* Tier-1 derived-metric recipes (docs/architecture/tool-substrate.md, D2).

   A recipe composes the 5 Tier-0 primitives deterministically:
     - each `term` resolves to ONE pre-aggregated value (a Cell) via a single
       core call + a pure `extract` over its returned rows;
     - `reduce` is a PURE function combining the term values into the metric.

   The LLM never runs any of this — it selects a recipe by name; the executor
   resolves periods/entity into the term args, runs the core calls, and applies
   `extract` then `reduce`. All arithmetic is deterministic TS (D1). */

import type { CoreToolName, PrimitiveRow, Unit } from "../tools/types";
import type { ExtractSpec, Expr, GuardRule } from "./spec";

export type MetricFamily =
  | "revenue"
  | "profitability"
  | "liquidity"
  | "working-capital"
  | "receivables"
  | "capital-structure";

/** When a term's figure is a point-in-time balance (BS / ratio) vs a period flow.
 *  point_in_time → executor uses from='1900-01-01', to=as_of (docs/architecture/tally-data-model.md A11).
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
   *  Encodes all picking + sign logic (e.g. bs_side side-row pick, Income −closing).
   *  Either a TS helper (original form) or a DECLARATIVE ExtractSpec (registry form) — both
   *  resolve to the same reviewed helper, so a recipe can migrate without changing values. */
  extract: ((rows: PrimitiveRow[]) => number) | ExtractSpec;
}

/** A resolved term value with provenance — flows into the cell pool + chart substrate.
 *  `tool` is omitted for values produced by composing OTHER recipes (a ref), which have
 *  no single primitive behind them. */
export interface Cell {
  value: number;
  unit: Unit;
  source: { tool?: CoreToolName; args: Record<string, unknown>; note: string };
}

/** The resolved period, handed to `reduce` for rate metrics that divide by elapsed time.
 *  `days` is inclusive of both endpoints; `months` is days ÷ 30.4375 (365.25/12) so a
 *  part-month window yields a fractional month rather than being rounded to 1 — a 15-day
 *  window must not report half the true monthly burn. */
export interface ReducePeriod {
  from: string;
  to: string;
  days: number;
  months: number;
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
  /**
   * Set when the metric is UNDEFINED for this data, with the plain-English reason.
   * `value` is then meaningless and MUST NOT be shown, cited, or charted.
   *
   * Why this exists: `safeDiv` returns 0 for a zero denominator, and for several metrics 0
   * is not "no answer" — it is a confident WRONG answer with the opposite meaning. A company
   * with no current liabilities would report `current_ratio = 0` (severe distress) when the
   * truth is ideal liquidity; a company accumulating cash would report `cash_runway = 0`
   * months, i.e. broke today. Returning a number was never safe for these.
   */
  notComputable?: string;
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
  /** PURE deterministic combine over the resolved term + ref values (keyed by name).
   *  The optional 2nd arg carries the resolved PERIOD — needed only by rate metrics that must
   *  normalise a period total (e.g. a monthly burn = Δcash ÷ months). Existing recipes ignore
   *  it, so `(t) => …` stays valid. */
  reduce: ((t: Record<string, number>, period?: ReducePeriod) => number) | Expr;
  /**
   * OPTIONAL guard, evaluated BEFORE `reduce`: return a plain-English reason when the metric
   * is undefined for these inputs, else null. Any recipe whose `reduce` divides should have
   * one — otherwise a zero denominator silently yields 0, which for a ratio or a runway reads
   * as the OPPOSITE of the truth (see Canonical.notComputable).
   *
   * The reason is written for the end user, not the developer: it is surfaced verbatim.
   */
  notComputable?: ((t: Record<string, number>) => string | null) | GuardRule[];
  /** declared column semantics — read by the figure binder AND the chart engine
   *  (a ratio/percent is never summed or charted as currency). */
  output: { unit: Unit; additive: boolean; defaultAgg: "sum" | "max" | "none" };
  /**
   * RATE metrics only: the shortest window over which this metric is meaningful, in days.
   * If the caller resolves a shorter one the executor WIDENS it to a full year before
   * evaluating, and the widened window is reported back.
   *
   * Why: a burn rate is Δbalance ÷ elapsed time, so it is nonsense over a degenerate window.
   * The model naturally calls a balance-flavoured metric with only `as_of`, which
   * resolvePeriod turns into from === to — a ONE-DAY window. That produced "monthly net cash
   * burn = ₹0" for a tenant whose cash actually grew ten-fold, and the model then reported
   * the cash as "essentially unchanged". Point-in-time metrics leave this unset.
   */
  minWindowDays?: number;
}
