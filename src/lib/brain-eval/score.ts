/* ═══════════════════════════════════════════════════════════════════════════
   Scorers — pure, deterministic, no network. Given a GoldenCase and the
   PlanView the brain produced, return a per-dimension verdict.

   Two verdict classes matter:
   • plan-level dims (tools, args, conceptual, …) are scored NOW — they are the
     parity floor today's planner must hold and P1 must not regress.
   • P1 + synthesis target dims (standalone, aspects, uncovered, kbQuery, charts,
     citations, disclosure, guard) are pinned in the dataset but score "na"
     (not-yet-evaluable) until those phases ship, at which point the scorer starts
     reading them off the richer PlanView / BrainAnswer. "na" never fails a case;
     it is counted separately so the scorecard shows how much target behaviour is
     still pending.

   `PlanViewLike` mirrors riko-brain's exported PlanView shape WITHOUT importing it
   (keeps this module a pure leaf that vitest can exercise with hand-built plans).
   ═══════════════════════════════════════════════════════════════════════════ */
import type { GoldenCase, CaseScore, Scorecard, DimVerdict, RoutingPath } from "./types";

/** Structural mirror of riko-brain's PlanView — the only shape the scorer reads. */
export interface PlanViewLike {
  tools: string[];
  args: Record<string, unknown>;
  conceptual: boolean;
  planner: "pattern" | "llm" | "none";
  planCacheHit: boolean;
  actionSlug: string | null;
  compare: boolean;
  forEach: boolean;
  repairs: string[];
  /* ── §5 P1 decompositional fields ── */
  standaloneQuestion: string;
  aspects: string[];
  uncovered: string[];
  kbQuery: string | null;
  parseError: boolean;
}

/** All needles present in the haystack (case-insensitive). */
const includesAll = (hay: string, needles: string[]) =>
  needles.every((n) => hay.toLowerCase().includes(n.toLowerCase()));

/** Normalize a label for fuzzy compare: lowercase, and treat _/-/whitespace as one
 *  space (so "current_ratio" matches "current ratio"). */
const normLabel = (s: string) => s.toLowerCase().replace(/[_\-\s]+/g, " ").trim();

/** Lenient label match — model-generated aspect/uncovered labels rarely match a
 *  fixed string verbatim, so accept a separator-insensitive substring overlap in
 *  either direction. */
const fuzzyHas = (list: string[], label: string) =>
  list.some((x) => {
    const a = normLabel(x);
    const b = normLabel(label);
    return a.includes(b) || b.includes(a);
  });

/** Loose equality for arg values: numbers/strings compared as strings, so 10 and
 *  "10" match (RPC params arrive stringly-typed). */
function argEq(a: unknown, b: unknown): boolean {
  if (a == null || b == null) return a === b;
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

/** Score one case against the plan the brain produced. Synthesis/answer-level dims
 *  that need a full BrainAnswer are left `na` here (scored by a later answer-aware
 *  pass once S1–S4 land). */
export function scorePlan(c: GoldenCase, plan: PlanViewLike): CaseScore {
  const dims: Record<string, DimVerdict> = {};
  const failures: string[] = [];
  const planned = new Set(plan.tools);

  const fail = (dim: string, msg: string) => {
    dims[dim] = "fail";
    failures.push(`${dim}: ${msg}`);
  };

  // expectTools — subset assertion (each required name must appear).
  if (c.expectTools !== undefined) {
    if (c.expectTools.length === 0) {
      // tool-less expectation: the plan must carry no data tools.
      if (plan.tools.length === 0) dims.expectTools = "pass";
      else fail("expectTools", `expected no tools, got [${plan.tools.join(", ")}]`);
    } else {
      const missing = c.expectTools.filter((t) => !planned.has(t));
      if (missing.length === 0) dims.expectTools = "pass";
      else fail("expectTools", `missing [${missing.join(", ")}] (got [${plan.tools.join(", ")}])`);
    }
  }

  // forbidTools — none of these may appear.
  if (c.forbidTools?.length) {
    const present = c.forbidTools.filter((t) => planned.has(t));
    if (present.length === 0) dims.forbidTools = "pass";
    else fail("forbidTools", `must not plan [${present.join(", ")}]`);
  }

  // expectArgs — subset match on the primary tool's resolved args.
  if (c.expectArgs) {
    const bad = Object.entries(c.expectArgs).filter(([k, v]) => !argEq(plan.args[k], v));
    if (bad.length === 0) dims.expectArgs = "pass";
    else fail("expectArgs", bad.map(([k, v]) => `${k}: want ${JSON.stringify(v)}, got ${JSON.stringify(plan.args[k])}`).join("; "));
  }

  if (c.expectConceptual !== undefined) {
    if (plan.conceptual === c.expectConceptual) dims.expectConceptual = "pass";
    else fail("expectConceptual", `want ${c.expectConceptual}, got ${plan.conceptual}`);
  }

  if (c.expectAction !== undefined) {
    if (plan.actionSlug === c.expectAction) dims.expectAction = "pass";
    else fail("expectAction", `want ${c.expectAction}, got ${plan.actionSlug ?? "none"}`);
  }

  if (c.expectCompare !== undefined) {
    if (plan.compare === c.expectCompare) dims.expectCompare = "pass";
    else fail("expectCompare", `want ${c.expectCompare}, got ${plan.compare}`);
  }

  if (c.expectForEach !== undefined) {
    if (plan.forEach === c.expectForEach) dims.expectForEach = "pass";
    else fail("expectForEach", `want ${c.expectForEach}, got ${plan.forEach}`);
  }

  if (c.expectRepairs?.length) {
    const missing = c.expectRepairs.filter((r) => !plan.repairs.some((pr) => pr.includes(r)));
    if (missing.length === 0) dims.expectRepairs = "pass";
    else fail("expectRepairs", `missing [${missing.join(", ")}] (got [${plan.repairs.join(", ")}])`);
  }

  // ── §5 P1 decompositional dims (scored now that the structured planner emits them) ──
  if (c.expectStandaloneIncludes?.length) {
    const miss = c.expectStandaloneIncludes.filter((n) => !plan.standaloneQuestion.toLowerCase().includes(n.toLowerCase()));
    if (includesAll(plan.standaloneQuestion, c.expectStandaloneIncludes)) dims.standalone = "pass";
    else fail("standalone", `"${plan.standaloneQuestion}" missing [${miss.join(", ")}]`);
  }

  if (c.expectAspects?.length) {
    const missing = c.expectAspects.filter((a) => !fuzzyHas(plan.aspects, a));
    if (missing.length === 0) dims.aspects = "pass";
    else fail("aspects", `missing [${missing.join(", ")}] (got [${plan.aspects.join(", ")}])`);
  }

  if (c.expectUncovered?.length) {
    const missing = c.expectUncovered.filter((u) => !fuzzyHas(plan.uncovered, u));
    if (missing.length === 0) dims.uncovered = "pass";
    else fail("uncovered", `missing [${missing.join(", ")}] (got [${plan.uncovered.join(", ")}])`);
  }

  if (c.expectKbQuery !== undefined) {
    const fired = plan.kbQuery != null;
    if (fired === c.expectKbQuery) dims.kbQuery = "pass";
    else fail("kbQuery", `want kbQuery ${c.expectKbQuery ? "set" : "null"}, got ${plan.kbQuery == null ? "null" : JSON.stringify(plan.kbQuery)}`);
  }

  // ── E/S target dims: pinned but not yet evaluable from a PlanView (later phases). ──
  for (const [field, dim] of NOT_YET_EVALUABLE) {
    if (c[field] !== undefined) dims[dim] = "na";
  }

  const pass = Object.values(dims).every((v) => v !== "fail");
  return { id: c.id, path: c.path, dims, pass, failures };
}

/** Dataset fields whose satisfying feature is not built yet → score `na`. When a
 *  phase lands, move its field out of this table and into a real check above. */
const NOT_YET_EVALUABLE: ReadonlyArray<[keyof GoldenCase, string]> = [
  // standalone / aspects / uncovered / kbQuery now score for real (P1 shipped).
  ["expectDag", "dag"], // E
  ["expectReplan", "replan"], // E2
  ["expectCharts", "charts"], // S1
  ["expectCitations", "citations"], // S2
  ["expectDisclosure", "disclosure"], // S4
  ["expectGuard", "guard"], // S3
];

/** A case that errored while obtaining its plan (network / planner crash). */
export function erroredCase(c: GoldenCase, error: string): CaseScore {
  return { id: c.id, path: c.path, dims: {}, pass: false, failures: [`error: ${error}`], error };
}

/** Roll individual case scores into the aggregate scorecard. */
export function aggregate(cases: CaseScore[]): Scorecard {
  const byPath: Record<string, { pass: number; total: number }> = {};
  let passed = 0;
  let failed = 0;
  let errored = 0;
  let notYetEvaluable = 0;

  for (const cs of cases) {
    const bucket = (byPath[cs.path] ??= { pass: 0, total: 0 });
    bucket.total += 1;
    if (cs.error) errored += 1;
    else if (cs.pass) {
      passed += 1;
      bucket.pass += 1;
    } else failed += 1;
    notYetEvaluable += Object.values(cs.dims).filter((v) => v === "na").length;
  }

  return { total: cases.length, passed, failed, errored, notYetEvaluable, cases, byPath };
}

/** One-line-per-case text scorecard for terminal / console output. */
export function formatScorecard(card: Scorecard): string {
  const lines: string[] = [];
  lines.push(`Golden harness — ${card.passed}/${card.total} passed, ${card.failed} failed, ${card.errored} errored, ${card.notYetEvaluable} dims not-yet-evaluable`);
  lines.push("");
  for (const cs of card.cases) {
    const mark = cs.error ? "‼" : cs.pass ? "✓" : "✗";
    const detail = cs.failures.length ? `  — ${cs.failures.join(" | ")}` : "";
    lines.push(`${mark} [${cs.path}] ${cs.id}${detail}`);
  }
  lines.push("");
  lines.push("By path:");
  for (const [path, b] of Object.entries(card.byPath).sort()) {
    lines.push(`  ${path}: ${b.pass}/${b.total}`);
  }
  return lines.join("\n");
}

export type { RoutingPath };
