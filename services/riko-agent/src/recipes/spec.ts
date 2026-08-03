/* ═══════════════════════════════════════════════════════════════
   Declarative recipe representation — the shape a recipe takes when it lives in
   agent.registry instead of in TypeScript.

   THE PROBLEM: a MetricRecipe carries two FUNCTIONS — `extract` per term and `reduce` — and
   you cannot put a closure in a database row. Storing code and eval()-ing it would hand an
   admin console remote code execution, which is not a trade worth making for a metric.

   THE OBSERVATION that makes this tractable: those closures are not arbitrary code. Across
   all 28 recipes there are exactly 9 extract helpers (5 of them parameterised) and 26
   `reduce`s that are simple arithmetic over term names. So both are a CLOSED VOCABULARY, and
   a closed vocabulary is just data with an interpreter.

   WHAT STAYS IN CODE: the arithmetic itself, and every extract helper. This file only maps a
   declarative description onto them. That preserves D1 — the model (and now the admin) SELECTS
   and COMPOSES; the numbers are still produced by reviewed TypeScript.

   MIGRATION: MetricRecipe accepts either form per field, so recipes convert one at a time and
   the golden snapshot (golden-synthetic.test.ts) proves each conversion is value-identical.
   ═══════════════════════════════════════════════════════════════ */

import type { PrimitiveRow } from "../tools/types";
import type { ReducePeriod } from "./types";
import {
  bsSideGroup,
  bsSideGroupAbs,
  bsSideGroupsSum,
  cashBankClosing,
  natureClosing,
  natureClosingNeg,
  stockClosing,
  sumClosing,
  sumClosingNeg,
  sumPeriodNet,
  sumPeriodNetNeg,
} from "./extract";

/* ── extract: which rows of a primitive result become the term's single number ──
   One variant per helper in extract.ts. Adding a helper means adding a variant here AND to
   resolveExtract — the exhaustive switch makes the compiler enforce that. */
export type ExtractSpec =
  | { kind: "sum_closing" }
  | { kind: "sum_closing_neg" }
  /* P&L flows: the movement INSIDE the window, not the running balance. A period metric
     that reads `closing` answers "since inception" — see extract.ts. */
  | { kind: "sum_period_net" }
  | { kind: "sum_period_net_neg" }
  | { kind: "nature_closing"; nature: string }
  | { kind: "nature_closing_neg"; nature: string }
  | { kind: "bs_side_group"; group: string }
  | { kind: "bs_side_group_abs"; group: string }
  | { kind: "bs_side_groups_sum"; groups: string[] }
  | { kind: "stock_closing" }
  | { kind: "cash_bank_closing" };

export type ExtractFn = (rows: PrimitiveRow[]) => number;

/** Declarative extract → the reviewed helper that implements it. */
export function resolveExtract(spec: ExtractSpec): ExtractFn {
  switch (spec.kind) {
    case "sum_closing": return sumClosing;
    case "sum_closing_neg": return sumClosingNeg;
    case "sum_period_net": return sumPeriodNet;
    case "sum_period_net_neg": return sumPeriodNetNeg;
    case "nature_closing": return natureClosing(spec.nature);
    case "nature_closing_neg": return natureClosingNeg(spec.nature);
    case "bs_side_group": return bsSideGroup(spec.group);
    case "bs_side_group_abs": return bsSideGroupAbs(spec.group);
    case "bs_side_groups_sum": return bsSideGroupsSum(spec.groups);
    case "stock_closing": return stockClosing;
    case "cash_bank_closing": return cashBankClosing;
  }
}

/* ── reduce: the arithmetic combining term values into the metric ──────────────
   `divide` is SAFE (÷0 → 0) to match safeDiv in the registry; a metric that must not report
   0 for an empty denominator declares notComputable instead — see types.ts. */
export type Expr =
  /** the resolved value of a term or ref, by name */
  | { term: string }
  /** a STRUCTURAL constant only — 100 for a percent, 30.4375 days/month, 12 months/year.
   *  Never a business figure: those come from terms, which come from tools. */
  | { const: number }
  /** elapsed time of the run's period, for rate metrics */
  | { period: "months" | "days" }
  | { op: "add" | "subtract" | "multiply" | "divide" | "negate"; args: Expr[] };

export type ReduceFn = (t: Record<string, number>, p?: ReducePeriod) => number;

export class SpecError extends Error {}

/** Evaluate a declarative reduce. Pure. Throws on a malformed spec — an admin typo must fail
 *  loudly at save/eval time, never silently produce a plausible number. */
export function evalExpr(e: Expr, t: Record<string, number>, p?: ReducePeriod): number {
  if ("term" in e) {
    const v = t[e.term];
    if (typeof v !== "number" || !Number.isFinite(v)) {
      throw new SpecError(`reduce references unknown or non-numeric term '${e.term}'`);
    }
    return v;
  }
  if ("const" in e) {
    if (!Number.isFinite(e.const)) throw new SpecError("const must be a finite number");
    return e.const;
  }
  if ("period" in e) {
    // 12 months / 365 days match the code defaults used before the period was threaded in.
    if (!p) return e.period === "months" ? 12 : 365;
    return e.period === "months" ? p.months : p.days;
  }

  const args = e.args?.map((a) => evalExpr(a, t, p));
  if (!args?.length) throw new SpecError(`op '${e.op}' needs at least one operand`);
  switch (e.op) {
    case "add": return args.reduce((a, b) => a + b, 0);
    case "subtract": return args.reduce((a, b) => a - b);
    case "multiply": return args.reduce((a, b) => a * b, 1);
    case "divide": {
      if (args.length !== 2) throw new SpecError("divide takes exactly 2 operands");
      return args[1] === 0 ? 0 : args[0] / args[1];   // safeDiv semantics
    }
    case "negate": {
      if (args.length !== 1) throw new SpecError("negate takes exactly 1 operand");
      return -args[0];
    }
    default: throw new SpecError(`unknown op '${(e as { op: string }).op}'`);
  }
}

/** Declarative reduce → a ReduceFn the evaluator can call. */
export function resolveReduce(expr: Expr): ReduceFn {
  return (t, p) => evalExpr(expr, t, p);
}

/** Type guards — MetricRecipe accepts either form during the migration. */
export const isExtractSpec = (x: ExtractFn | ExtractSpec): x is ExtractSpec =>
  typeof x === "object" && x !== null && "kind" in x;
export const isExpr = (x: ReduceFn | Expr): x is Expr =>
  typeof x === "object" && x !== null;

/** Every term name an expression references — used to validate a recipe before saving it. */
export function referencedTerms(e: Expr, out = new Set<string>()): Set<string> {
  if ("term" in e) out.add(e.term);
  else if ("args" in e) for (const a of e.args) referencedTerms(a, out);
  return out;
}

/** Resolve a recipe's reduce to a callable, whichever form it is in. Use this instead of
 *  calling `recipe.reduce(...)` directly — that only works for the TS form. */
export const reduceFnOf = (r: { reduce: ReduceFn | Expr }): ReduceFn =>
  isExpr(r.reduce) ? resolveReduce(r.reduce) : r.reduce;

/* ── notComputable: the last closure ──────────────────────────────────────────
   A metric must be able to say "undefined for this data" rather than return a number that
   means the opposite (see Canonical.notComputable). That guard was the final function on a
   recipe, and the reason it blocked recipes from living in the registry.

   Shape: an ordered rule list, FIRST MATCH WINS — mirroring the if/else-if chains it replaces.
   The reason is user-facing prose with {{name}} placeholders bound to named expressions, so a
   guard can quantify itself ("cash GREW by about ₹42,192 per month") without embedding code. */

/* A single comparison. Deliberately NO and/or: the rule list is ordered and first-match-wins,
   which is exactly what the if/else-if chains it replaces did, and none of the 7 real guards
   needs a conjunction. Add `all`/`any` when a guard actually requires one — not before. */
export type Predicate = { op: "eq" | "ne" | "lt" | "lte" | "gt" | "gte"; args: [Expr, Expr] };

export interface GuardRule {
  when: Predicate;
  /** user-facing; {{name}} is substituted from `values` */
  reason: string;
  /** named expressions available to the reason template, with a display format */
  values?: Record<string, { expr: Expr; format?: "inr" | "number" | "percent" }>;
}

export type NotComputableFn = (t: Record<string, number>) => string | null;

function evalPredicate(p: Predicate, t: Record<string, number>): boolean {
  const [a, b] = p.args.map((x) => evalExpr(x, t));
  switch (p.op) {
    case "eq": return a === b;
    case "ne": return a !== b;
    case "lt": return a < b;
    case "lte": return a <= b;
    case "gt": return a > b;
    case "gte": return a >= b;
    default: throw new SpecError(`unknown predicate op '${(p as { op: string }).op}'`);
  }
}

const fmt = (v: number, f?: string): string => {
  // Paisa preserved: these figures are interpolated into a guard's `notComputable` reason, which is
  // handed to the model and quoted back to the user — so it must agree with every other money string.
  if (f === "inr") return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (f === "percent") return `${v.toFixed(1)}%`;
  return String(Math.round(v * 100) / 100);
};

/** Declarative guard rules → the NotComputableFn the evaluator calls. */
export function resolveNotComputable(rules: GuardRule[]): NotComputableFn {
  return (t) => {
    for (const r of rules) {
      if (!evalPredicate(r.when, t)) continue;
      let reason = r.reason;
      for (const [name, v] of Object.entries(r.values ?? {})) {
        reason = reason.replaceAll(`{{${name}}}`, fmt(evalExpr(v.expr, t), v.format));
      }
      // An unsubstituted placeholder would reach the user as literal "{{x}}" — fail loudly.
      const leftover = reason.match(/\{\{\w+\}\}/);
      if (leftover) throw new SpecError(`guard reason has unbound placeholder ${leftover[0]}`);
      return reason;
    }
    return null;
  };
}

export const isGuardRules = (x: NotComputableFn | GuardRule[]): x is GuardRule[] => Array.isArray(x);

/** Resolve whichever form a recipe declares. */
export const notComputableFnOf = (
  g: NotComputableFn | GuardRule[] | undefined,
): NotComputableFn | undefined =>
  g === undefined ? undefined : isGuardRules(g) ? resolveNotComputable(g) : g;
