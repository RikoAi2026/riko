/* The recipe evaluator: resolve each term's period → run its core call → extract its
   value → reduce to the metric. Pure w.r.t. the injected `runTool` (the executor
   provides a pg-backed one; tests provide a stub) — so the whole thing is testable
   with zero network. */

import type { CoreToolName, PrimitiveRow } from "../tools/types";
import type { Canonical, Cell, MetricRecipe, TermWindow } from "./types";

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

/** Evaluate one recipe against a period. Runs terms concurrently. */
export async function evaluateRecipe(
  recipe: MetricRecipe,
  period: PeriodContext,
  runTool: RunTool,
): Promise<Canonical> {
  const termNames = Object.keys(recipe.terms);

  const resolved = await Promise.all(
    termNames.map(async (name) => {
      const term = recipe.terms[name];
      const args = { ...term.fixedArgs, ...windowArgs(term.window, period) };
      const rows = await runTool(term.tool, args);
      const value = term.extract(rows);
      const cell: Cell = {
        value,
        unit: "currency", // term-level values are currency inputs; recipe.output carries the metric unit
        source: { tool: term.tool, args, note: `${recipe.name}.${name}` },
      };
      return [name, value, cell] as const;
    }),
  );

  const values: Record<string, number> = {};
  const cells: Record<string, Cell> = {};
  for (const [name, value, cell] of resolved) {
    values[name] = value;
    cells[name] = cell;
  }

  return {
    metric: recipe.name,
    value: recipe.reduce(values),
    unit: recipe.output.unit,
    terms: cells,
    additive: recipe.output.additive,
    defaultAgg: recipe.output.defaultAgg,
  };
}
