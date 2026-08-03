/* ═══════════════════════════════════════════════════════════════
   Recipe validation — the substitute for the golden snapshot.

   WHY THIS IS THE CRUX: golden-synthetic.test.ts pins the recipes defined in CODE. The moment an
   admin can edit a recipe in the database, that test protects nothing — no CI runs on a DB row.
   And recipe bugs are silent: a wrong `reduce` returns a plausible number, not an error.

   So editability is only defensible with two replacements, and this file is the first:
     1. STRUCTURAL validation — run before every save AND on every load, so a malformed row
        can never reach a run. A row that fails is rejected, not silently skipped.
     2. A computed PREVIEW against real data at save time (see /internal/recipes/preview) so
        the admin sees 0.61 → 1.64 before committing, which is the only way to catch a change
        that is structurally fine but financially wrong.

   Everything here is pure and unit-tested — no DB, no network.
   ═══════════════════════════════════════════════════════════════ */

import type { MetricRecipe } from "./types";
import type { Expr, ExtractSpec, GuardRule } from "./spec";
import { CORE_TOOL_NAMES } from "../tools/primitives";

const EXTRACT_KINDS = new Set<ExtractSpec["kind"]>([
  "sum_closing", "sum_closing_neg", "sum_period_net", "sum_period_net_neg",
  "nature_closing", "nature_closing_neg",
  "bs_side_group", "bs_side_group_abs", "bs_side_groups_sum", "stock_closing", "cash_bank_closing",
]);
const KINDS_NEEDING_GROUP = new Set(["bs_side_group", "bs_side_group_abs"]);
const KINDS_NEEDING_NATURE = new Set(["nature_closing", "nature_closing_neg"]);
const WINDOWS = new Set(["point_in_time", "period", "period_open"]);
const UNITS = new Set(["currency", "ratio", "percent", "count", "days"]);
const OP_ARITY: Record<string, [number, number]> = {
  add: [2, Infinity], subtract: [2, Infinity], multiply: [2, Infinity],
  divide: [2, 2], negate: [1, 1],
};

/** Walk an expression, collecting errors. `path` makes a message point at the offending node. */
function checkExpr(e: unknown, names: Set<string>, errs: string[], path = "reduce"): void {
  if (e === null || typeof e !== "object") { errs.push(`${path}: must be an object`); return; }
  const o = e as Record<string, unknown>;

  if ("term" in o) {
    if (typeof o.term !== "string" || !o.term) { errs.push(`${path}: term must be a non-empty string`); return; }
    // The most common real mistake: a renamed or typo'd term. Silent 0 without this.
    if (!names.has(o.term)) errs.push(`${path}: references '${o.term}', which is not a declared term or ref`);
    return;
  }
  if ("const" in o) {
    if (typeof o.const !== "number" || !Number.isFinite(o.const)) errs.push(`${path}: const must be a finite number`);
    return;
  }
  if ("period" in o) {
    if (o.period !== "months" && o.period !== "days") errs.push(`${path}: period must be "months" or "days"`);
    return;
  }
  if ("op" in o) {
    const arity = OP_ARITY[String(o.op)];
    if (!arity) { errs.push(`${path}: unknown op '${String(o.op)}' (expected ${Object.keys(OP_ARITY).join(", ")})`); return; }
    if (!Array.isArray(o.args)) { errs.push(`${path}: op '${String(o.op)}' needs an args array`); return; }
    const [lo, hi] = arity;
    if (o.args.length < lo || o.args.length > hi) {
      const want = lo === hi ? `${lo}` : hi === Infinity ? `${lo}+` : `${lo}-${hi}`;
      errs.push(`${path}: op '${String(o.op)}' takes ${want} operand(s), got ${o.args.length}`);
    }
    o.args.forEach((a, i) => checkExpr(a, names, errs, `${path}.${String(o.op)}[${i}]`));
    return;
  }
  errs.push(`${path}: unrecognised node — expected term, const, period or op`);
}

/** Does this expression's value depend on a term (i.e. on the tenant's data)? */
function dependsOnTerm(e: unknown): boolean {
  if (e === null || typeof e !== "object") return false;
  const o = e as Record<string, unknown>;
  if ("term" in o) return true;
  return Array.isArray(o.args) && o.args.some(dependsOnTerm);
}

/**
 * Does the expression divide by something that could legitimately be ZERO?
 *
 * Only a DATA-dependent divisor can — a tenant may have no current liabilities, no sales, no
 * equity. Dividing by {period:"months"} or a non-zero constant cannot: day counts clamp to >= 1
 * and constants are structural. monthly_net_burn is exactly this case (Δcash ÷ months), and
 * demanding a guard there would be noise — which is how this rule got refined: the validator
 * was first written to flag ANY divide and immediately failed a correct recipe.
 */
function dividesByData(e: unknown): boolean {
  if (e === null || typeof e !== "object") return false;
  const o = e as Record<string, unknown>;
  if (o.op === "divide" && Array.isArray(o.args) && o.args.length === 2 && dependsOnTerm(o.args[1])) return true;
  return Array.isArray(o.args) && o.args.some(dividesByData);
}

function checkGuards(rules: unknown, names: Set<string>, errs: string[]): void {
  if (!Array.isArray(rules)) { errs.push("notComputable: must be an array of rules"); return; }
  if (rules.length === 0) errs.push("notComputable: empty rule list has no effect — remove it or add a rule");
  rules.forEach((r, i) => {
    const p = `notComputable[${i}]`;
    const rule = r as Partial<GuardRule>;
    if (!rule || typeof rule !== "object") { errs.push(`${p}: must be an object`); return; }
    if (typeof rule.reason !== "string" || !rule.reason.trim()) {
      errs.push(`${p}.reason: required — it is shown to the user verbatim`);
    }
    const w = rule.when as Record<string, unknown> | undefined;
    if (!w || typeof w !== "object") errs.push(`${p}.when: required`);
    else {
      const ops = ["eq", "ne", "lt", "lte", "gt", "gte"];
      if (!ops.includes(String(w.op))) errs.push(`${p}.when.op: must be one of ${ops.join(", ")}`);
      if (!Array.isArray(w.args) || w.args.length !== 2) errs.push(`${p}.when.args: needs exactly 2 operands`);
      else w.args.forEach((a, j) => checkExpr(a, names, errs, `${p}.when[${j}]`));
    }
    // A placeholder with no binding would reach the user as literal "{{gain}}".
    const used = [...String(rule.reason ?? "").matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
    const bound = new Set(Object.keys(rule.values ?? {}));
    for (const u of used) if (!bound.has(u)) errs.push(`${p}.reason: {{${u}}} has no matching entry in values`);
    for (const [k, v] of Object.entries(rule.values ?? {})) {
      if (!used.includes(k)) errs.push(`${p}.values.${k}: defined but never used in the reason`);
      checkExpr((v as { expr: Expr }).expr, names, errs, `${p}.values.${k}.expr`);
    }
  });
}

/**
 * Validate one recipe. Returns [] when it is safe to store and evaluate.
 *
 * `knownRecipes` is every recipe name that exists (for `refs`); pass the full set so a ref to a
 * recipe that is itself being added in the same batch still validates.
 */
export function validateRecipe(recipe: unknown, knownRecipes: Set<string> = new Set()): string[] {
  const errs: string[] = [];
  if (!recipe || typeof recipe !== "object") return ["recipe must be an object"];
  const r = recipe as Partial<MetricRecipe> & Record<string, unknown>;

  if (typeof r.name !== "string" || !/^[a-z][a-z0-9_]*$/.test(r.name)) {
    errs.push("name: must be lower_snake_case (it is the key the model selects by)");
  }
  if (typeof r.label !== "string" || !r.label.trim()) errs.push("label: required (shown to the user)");
  if (typeof r.description !== "string" || r.description.trim().length < 15) {
    errs.push("description: required, and long enough to tell the model when to use it");
  }

  const out = r.output as { unit?: string } | undefined;
  if (!out || !UNITS.has(String(out.unit))) errs.push(`output.unit: must be one of ${[...UNITS].join(", ")}`);

  // ── terms ──
  const terms = (r.terms ?? {}) as unknown as Record<string, Record<string, unknown>>;
  const refs = (r.refs ?? {}) as Record<string, string>;
  const names = new Set([...Object.keys(terms), ...Object.keys(refs)]);
  if (names.size === 0) errs.push("terms/refs: a recipe needs at least one term or ref");

  for (const [k, t] of Object.entries(terms)) {
    const p = `terms.${k}`;
    if (!CORE_TOOL_NAMES.includes(String(t.tool) as never)) {
      errs.push(`${p}.tool: '${String(t.tool)}' is not one of the primitives (${CORE_TOOL_NAMES.join(", ")})`);
    }
    if (!WINDOWS.has(String(t.window))) errs.push(`${p}.window: must be ${[...WINDOWS].join(" | ")}`);
    if (t.fixedArgs !== undefined && (typeof t.fixedArgs !== "object" || t.fixedArgs === null)) {
      errs.push(`${p}.fixedArgs: must be an object`);
    }
    const x = t.extract as Record<string, unknown> | undefined;
    if (!x || !EXTRACT_KINDS.has(String(x.kind) as ExtractSpec["kind"])) {
      errs.push(`${p}.extract.kind: must be one of ${[...EXTRACT_KINDS].join(", ")}`);
    } else {
      if (KINDS_NEEDING_GROUP.has(String(x.kind)) && typeof x.group !== "string") errs.push(`${p}.extract.group: required for ${String(x.kind)}`);
      if (KINDS_NEEDING_NATURE.has(String(x.kind)) && typeof x.nature !== "string") errs.push(`${p}.extract.nature: required for ${String(x.kind)}`);
      if (x.kind === "bs_side_groups_sum" && !Array.isArray(x.groups)) errs.push(`${p}.extract.groups: required array for bs_side_groups_sum`);
    }
    // p_company_id is injected server-side and must never be authored here.
    if (Object.keys((t.fixedArgs ?? {}) as object).some((a) => /company/i.test(a))) {
      errs.push(`${p}.fixedArgs: must not set a company id — it is injected per run and can never be authored`);
    }
  }

  for (const [k, target] of Object.entries(refs)) {
    if (typeof target !== "string") { errs.push(`refs.${k}: must name a recipe`); continue; }
    if (target === r.name) errs.push(`refs.${k}: a recipe cannot reference itself`);
    else if (knownRecipes.size && !knownRecipes.has(target)) errs.push(`refs.${k}: unknown recipe '${target}'`);
  }

  // ── reduce ──
  if (r.reduce === undefined) errs.push("reduce: required");
  else checkExpr(r.reduce, names, errs);

  // ── the guard requirement: THE rule that prevents an inverted answer ──
  if (r.reduce !== undefined && dividesByData(r.reduce) && r.notComputable === undefined) {
    errs.push(
      "notComputable: required because reduce divides by a value from the data, which can be zero. " +
      "A zero denominator otherwise returns 0, " +
        "which for a ratio reads as the WORST possible answer rather than 'no answer'.",
    );
  }
  if (r.notComputable !== undefined) checkGuards(r.notComputable, names, errs);

  // ── rate metrics ──
  const usesPeriod = JSON.stringify(r.reduce ?? null).includes('"period"');
  if (usesPeriod && !r.minWindowDays) {
    errs.push(
      "minWindowDays: required because reduce divides by elapsed time. Without it a call with " +
        "only as_of resolves to a ONE-DAY window and the rate computes as ~0.",
    );
  }

  return errs;
}
