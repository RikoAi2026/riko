/* The `derive` tool — deterministic "last-mile arithmetic" (D1 preserved).

   The model NEVER writes a figure's digits. It names an OPERATION over cell ids it has
   already fetched (compute_metric results, prior derive results); the service does the
   arithmetic here and registers the result as a new cell — so it lands in the guard pool
   (passes) and is traceable in "Why this answer". Structural constants (×100 for a %, 365
   for a day-count, ÷count for an average) are BAKED INTO the ops, so there is no free
   numeric input the model could smuggle a fabricated value through: operands are cells.

   This module is PURE and unit-tested — no I/O. The executor resolves cell ids → values
   and units, then calls computeDerive(); it owns cell registration + provenance. */

import type { Unit } from "./tools/types";

export type DeriveOp =
  | "add"          // a + b + …            (2+)
  | "subtract"     // a − b − …  (ordered) (2+)
  | "multiply"     // a × b × …            (2+)
  | "divide"       // a ÷ b                (2)   ÷0 → not computable
  | "percent_of"   // 100 × (a ÷ b) → %    (2)   "a as % of b"
  | "pct_change"   // 100 × (new−old)/old  (2)   operands = [old, new]
  | "average"      // mean of operands     (2+)
  | "min"          // smallest             (2+)
  | "max"          // largest              (2+)
  | "days_period"; // 365 ÷ turnover → days(1)   collection/payment period

export interface DeriveResult { value: number; unit: Unit }

/** [minOperands, maxOperands] per op. */
const ARITY: Record<DeriveOp, [number, number]> = {
  add: [2, Infinity], subtract: [2, Infinity], multiply: [2, Infinity],
  divide: [2, 2], percent_of: [2, 2], pct_change: [2, 2],
  average: [2, Infinity], min: [2, Infinity], max: [2, Infinity],
  days_period: [1, 1],
};

export const DERIVE_OPS = Object.keys(ARITY) as DeriveOp[];

export class DeriveError extends Error {}

const div = (n: number, d: number): number => {
  if (d === 0) throw new DeriveError("division by zero — not computable");
  return n / d;
};

/** Result unit by op: %/ratio/days are intrinsic to the operation; additive ops inherit
 *  the first operand's unit (₹ − ₹ = ₹). */
function resultUnit(op: DeriveOp, units: Unit[]): Unit {
  switch (op) {
    case "percent_of":
    case "pct_change": return "percent";
    case "divide": return "ratio";
    case "days_period": return "days";
    default: return units[0] ?? "currency";
  }
}

/** Apply an op to already-resolved numeric operands. Throws DeriveError on bad arity or
 *  division by zero — the executor turns that into a model-visible tool error. */
export function computeDerive(op: DeriveOp, operands: number[], units: Unit[] = []): DeriveResult {
  const arity = ARITY[op];
  if (!arity) throw new DeriveError(`unknown op '${op}'`);
  const [lo, hi] = arity;
  if (operands.length < lo || operands.length > hi) {
    const need = lo === hi ? `${lo}` : hi === Infinity ? `${lo}+` : `${lo}–${hi}`;
    throw new DeriveError(`op '${op}' needs ${need} operand(s), got ${operands.length}`);
  }
  if (operands.some((n) => !Number.isFinite(n))) throw new DeriveError("operands must be finite numbers");

  let value: number;
  switch (op) {
    case "add": value = operands.reduce((a, b) => a + b, 0); break;
    case "subtract": value = operands.reduce((a, b) => a - b); break;
    case "multiply": value = operands.reduce((a, b) => a * b, 1); break;
    case "divide": value = div(operands[0], operands[1]); break;
    case "percent_of": value = 100 * div(operands[0], operands[1]); break;
    case "pct_change": value = 100 * div(operands[1] - operands[0], operands[0]); break;
    case "average": value = operands.reduce((a, b) => a + b, 0) / operands.length; break;
    case "min": value = Math.min(...operands); break;
    case "max": value = Math.max(...operands); break;
    case "days_period": value = div(365, operands[0]); break;
    default: throw new DeriveError(`unknown op '${op}'`);
  }
  return { value, unit: resultUnit(op, units) };
}

/** Round + format a derived value by unit (mirrors digest.roundByUnit so the guard's
 *  tolerance accepts the quoted form against the raw pool value). */
export function formatDerived(value: number, unit: Unit): { value: number; display: string } {
  if (unit === "ratio") { const v = Math.round(value * 100) / 100; return { value: v, display: v.toFixed(2) }; }
  if (unit === "percent") { const v = Math.round(value * 10) / 10; return { value: v, display: `${v.toFixed(1)}%` }; }
  if (unit === "currency") { const v = Math.round(value); return { value: v, display: `₹${v.toLocaleString("en-IN")}` }; }
  if (unit === "days") { const v = Math.round(value); return { value: v, display: `${v.toLocaleString("en-IN")} days` }; }
  return { value, display: String(value) };
}
