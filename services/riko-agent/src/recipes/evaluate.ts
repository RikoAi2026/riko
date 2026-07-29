/* The recipe evaluator: resolve each term's period → run its core call → extract its
   value → reduce to the metric. Pure w.r.t. the injected `runTool` (the executor
   provides a pg-backed one; tests provide a stub) — so the whole thing is testable
   with zero network. */

import type { CoreToolName, PrimitiveRow } from "../tools/types";
import type { Canonical, Cell, MetricRecipe, ReducePeriod, TermWindow } from "./types";
import { recipeByName } from "./registry";
import { resolveExtract, resolveReduce, isExtractSpec, isExpr, notComputableFnOf } from "./spec";

/** Resolve a recipe name → recipe. Injectable so tests can stub without the full registry. */
export type RecipeResolver = (name: string) => MetricRecipe | undefined;

export interface PeriodContext {
  /** period window start (P&L flows), 'YYYY-MM-DD'. */
  from: string;
  /** period window end, and the as-of for point-in-time balances. */
  to: string;
}

export type RunTool = (
  tool: CoreToolName,
  args: Record<string, unknown>,
) => Promise<PrimitiveRow[]>;

const POINT_START = "1900-01-01";

/** 'YYYY-MM-DD' minus one day, pure (no Date.now / locale). */
export function dayBefore(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  // days-since-epoch style rollback via UTC math on a fixed instant (no "now").
  const t = Date.UTC(y, m - 1, d) - 86_400_000;
  const dt = new Date(t);
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${dt.getUTCFullYear()}-${mm}-${dd}`;
}

const MS_PER_DAY = 86_400_000;
/** Average days per month (365.25 ÷ 12) — a structural constant, like 365 in days_period. */
export const DAYS_PER_MONTH = 30.4375;

/** Inclusive day count between two 'YYYY-MM-DD' dates. Pure (fixed instants, no "now"). */
export function daysInclusive(from: string, to: string): number {
  const [y1, m1, d1] = from.split("-").map(Number);
  const [y2, m2, d2] = to.split("-").map(Number);
  const diff = (Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / MS_PER_DAY;
  return Math.max(1, Math.round(diff) + 1); // inclusive; never 0 (would divide by zero)
}

/** 'YYYY-MM-DD' minus n days. Pure. */
export function daysBefore(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d) - n * MS_PER_DAY);
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${dt.getUTCFullYear()}-${mm}-${dd}`;
}

/** A rate metric over too short a window is meaningless (a one-day "monthly burn" is ₹0).
 *  Widen to a trailing full year — the standard basis for a burn/runway figure — and let the
 *  caller report the window it actually used. Returns the period unchanged when it is fine. */
export function widenForRate(
  period: PeriodContext,
  minWindowDays: number | undefined,
): { period: PeriodContext; widened: boolean } {
  if (!minWindowDays) return { period, widened: false };
  if (daysInclusive(period.from, period.to) >= minWindowDays) return { period, widened: false };
  return { period: { from: daysBefore(period.to, 364), to: period.to }, widened: true };
}

/** The period handed to `reduce` for rate metrics. */
export function reducePeriod(period: PeriodContext): ReducePeriod {
  const days = daysInclusive(period.from, period.to);
  return { from: period.from, to: period.to, days, months: days / DAYS_PER_MONTH };
}

/** Resolve a term's period params from its window + the question's period. */
export function windowArgs(window: TermWindow, period: PeriodContext): Record<string, string> {
  switch (window) {
    case "point_in_time":
      return { from_date: POINT_START, to_date: period.to, as_of: period.to };
    case "period":
      return { from_date: period.from, to_date: period.to, as_of: period.to };
    case "period_open": {
      const to = dayBefore(period.from);
      return { from_date: POINT_START, to_date: to, as_of: to };
    }
  }
}

/** Evaluate one recipe against a period. Terms (primitive calls) and refs (other recipes)
 *  resolve concurrently; refs recurse against the SAME period. `resolve` maps a ref name →
 *  recipe (defaults to the live registry; injectable for tests). `seen` guards cycles. */
export async function evaluateRecipe(
  recipe: MetricRecipe,
  period: PeriodContext,
  runTool: RunTool,
  resolve: RecipeResolver = recipeByName,
  seen: readonly string[] = [],
): Promise<Canonical> {
  if (seen.includes(recipe.name)) {
    throw new Error(`recipe cycle detected: ${[...seen, recipe.name].join(" → ")}`);
  }
  const chain = [...seen, recipe.name];

  const termNames = Object.keys(recipe.terms);
  const refNames = Object.keys(recipe.refs ?? {});

  const [termResolved, refResolved] = await Promise.all([
    Promise.all(
      termNames.map(async (name) => {
        const term = recipe.terms[name];
        const args = { ...term.fixedArgs, ...windowArgs(term.window, period) };
        const rows = await runTool(term.tool, args);
        // Declarative or TS — both end at the same reviewed helper.
        const extract = isExtractSpec(term.extract) ? resolveExtract(term.extract) : term.extract;
        const value = extract(rows);
        const cell: Cell = {
          value,
          unit: "currency", // term-level values are currency inputs; recipe.output carries the metric unit
          source: { tool: term.tool, args, note: `${recipe.name}.${name}` },
        };
        return [name, value, cell] as const;
      }),
    ),
    Promise.all(
      refNames.map(async (name) => {
        const targetName = recipe.refs![name];
        const target = resolve(targetName);
        if (!target) throw new Error(`recipe '${recipe.name}' references unknown recipe '${targetName}'`);
        const canonical = await evaluateRecipe(target, period, runTool, resolve, chain);
        // one cell per ref = the referenced metric's value (no single primitive behind it).
        const cell: Cell = {
          value: canonical.value,
          unit: canonical.unit,
          source: { args: {}, note: `${recipe.name}.${name}=${canonical.metric}` },
        };
        return [name, canonical.value, cell] as const;
      }),
    ),
  ]);

  const values: Record<string, number> = {};
  const cells: Record<string, Cell> = {};
  for (const [name, value, cell] of [...termResolved, ...refResolved]) {
    values[name] = value;
    cells[name] = cell;
  }

  // Guard BEFORE reduce: for a divide-based metric a zero denominator makes `reduce` return
  // 0, which is not "no answer" but an inverted one. When the guard fires we still return the
  // reduced value (so the trace is complete) but flag it — callers must not display it.
  const rp = reducePeriod(period);
  const reduce = isExpr(recipe.reduce) ? resolveReduce(recipe.reduce) : recipe.reduce;
  const reason = notComputableFnOf(recipe.notComputable)?.(values) ?? null;

  return {
    metric: recipe.name,
    value: reduce(values, rp),
    unit: recipe.output.unit,
    terms: cells,
    additive: recipe.output.additive,
    defaultAgg: recipe.output.defaultAgg,
    ...(reason ? { notComputable: reason } : {}),
  };
}
