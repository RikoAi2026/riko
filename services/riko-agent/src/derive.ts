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
  | "days_period"   // 365 ÷ turnover → days(1)   collection/payment period
  /* per_month — an annual/full-year figure ÷ 12 (1 operand).
     ADDED 2026-07-27 to close a real dead end: asked for cash runway, the model needed
     "annual expenses ÷ 12" and had no legal way to express it — operands must be cells, so
     it cannot divide by a constant. It tried op='divide' with a single operand TWICE, got an
     arity error both times, and exhausted its iteration budget. Baking 12 in is the same
     pattern as days_period baking in 365: a structural constant, not a model-supplied
     number, so the anti-fabrication rule is intact. */
  | "per_month";   // annual ÷ 12         (1)

export interface DeriveResult { value: number; unit: Unit }

/** [minOperands, maxOperands] per op. */
const ARITY: Record<DeriveOp, [number, number]> = {
  add: [2, Infinity], subtract: [2, Infinity], multiply: [2, Infinity],
  divide: [2, 2], percent_of: [2, 2], pct_change: [2, 2],
  average: [2, Infinity], min: [2, Infinity], max: [2, Infinity],
  days_period: [1, 1], per_month: [1, 1],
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
    // ÷12: an annual figure expressed per month. Unit is unchanged (₹/yr → ₹/mo).
    case "per_month": value = operands[0] / 12; break;
    default: throw new DeriveError(`unknown op '${op}'`);
  }
  return { value, unit: resultUnit(op, units) };
}

/* ── label integrity (added 2026-07-27 after a live wrong answer) ──────────────
   The model supplies a prose `label` for every derive, and it used to be trusted verbatim —
   it became the cell name, the figures-strip entry and the derivation trace. Nothing
   reconciled it with the OPERATION, so a real "cash runway" run produced:

     derive(op=add,    operands=[Operating Expenses, Net Sales])
       labelled "Annual cash burn (expenses NET OF sales)"  → ₹19.2 Cr
       (the honest net is ₹73.0 L — 26× smaller, and the op was addition, not subtraction)

     derive(op=divide, operands=[Operating Expenses, Cash & Bank])
       labelled "Monthly burn rate"                         → 178.34
       (a dimensionless ratio presented as a rupee-per-month burn)

   The figure guard could not catch either: the numbers DID come from a tool result, so they
   were "grounded". Only the naming was false — which is the part a CFO reads. Two defences:
     1. deriveFormula() — a mechanical description of what was actually computed, ALWAYS
        attached to the cell, so a mislabel is visible in the answer and the trace.
     2. labelContradictsOp() — rejects the clearest lexical contradictions outright, so the
        model must restate its intent instead of shipping a plausible-sounding wrong figure.
   Deliberately conservative: it only fires on unambiguous wording, because a false rejection
   burns an iteration. `deriveFormula` is the safety net for everything subtler.
   ───────────────────────────────────────────────────────────────────────────── */

const OP_JOIN: Record<DeriveOp, string> = {
  add: " + ", subtract: " − ", multiply: " × ", divide: " ÷ ",
  percent_of: " as % of ", pct_change: " → % change vs ",
  average: ", ", min: ", ", max: ", ", days_period: "", per_month: "",
};

/** A mechanical description of the arithmetic performed, from the operand labels. */
export function deriveFormula(op: DeriveOp, operandLabels: string[]): string {
  const parts = operandLabels.map((l) => l.trim()).filter(Boolean);
  if (!parts.length) return op;
  switch (op) {
    case "average": return `average of ${parts.join(", ")}`;
    case "min": return `minimum of ${parts.join(", ")}`;
    case "max": return `maximum of ${parts.join(", ")}`;
    case "days_period": return `365 ÷ ${parts[0]}`;
    case "per_month": return `${parts[0]} ÷ 12 (per month)`;
    default: return parts.join(OP_JOIN[op]);
  }
}

/** Wording that asserts a DIFFERENCE — incompatible with add/multiply. */
const SUBTRACTIVE = /\b(net of|net off|netted|less|minus|excluding|ex-|after deducting|deducted|reduced by|surplus over|shortfall)\b/i;
/** Wording that asserts a TOTAL — incompatible with subtract. */
const ADDITIVE = /\b(total|sum|combined|aggregate|altogether|plus|including)\b/i;

/**
 * Does the model's prose label contradict the operation? Returns a corrective message for
 * the model, or null when consistent. Only unambiguous cases fire.
 */
export function labelContradictsOp(op: DeriveOp, label: string | undefined): string | null {
  if (!label) return null;
  const l = label.trim();
  if (!l) return null;
  if ((op === "add" || op === "multiply") && SUBTRACTIVE.test(l)) {
    return `label "${l}" describes a subtraction ("net of"/"less"/"excluding"), but op is '${op}'. ` +
      `Use op='subtract' with the operands in the order [larger, amount_to_deduct], or relabel to match what you are actually computing.`;
  }
  if (op === "subtract" && ADDITIVE.test(l) && !SUBTRACTIVE.test(l)) {
    return `label "${l}" describes a total ("total"/"sum"/"combined"), but op is 'subtract'. ` +
      `Use op='add' to total the operands, or relabel to describe the difference you are computing.`;
  }
  return null;
}

/** Round + format a derived value by unit (mirrors digest.roundByUnit so the guard's
 *  tolerance accepts the quoted form against the raw pool value). */
export function formatDerived(value: number, unit: Unit): { value: number; display: string } {
  if (unit === "ratio") { const v = Math.round(value * 100) / 100; return { value: v, display: v.toFixed(2) }; }
  if (unit === "percent") { const v = Math.round(value * 10) / 10; return { value: v, display: `${v.toFixed(1)}%` }; }
  // Paisa preserved, and always shown — a derived figure is quoted straight into the answer, and
  // rounding it here is what made "₹5,72,377" the best the model could say about 572376.72.
  if (unit === "currency") {
    const v = Math.round(value * 100) / 100;
    return { value: v, display: `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` };
  }
  if (unit === "days") { const v = Math.round(value); return { value: v, display: `${v.toLocaleString("en-IN")} days` }; }
  return { value, display: String(value) };
}
