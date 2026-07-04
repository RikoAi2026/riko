/* ═══════════════════════════════════════════════════════════════════════════
   Golden-case schema — the typed contract for the §5 (P0) regression net.

   One `GoldenCase` is a question + its expected outcome across the three
   segments (Planning / Executing / Synthesis). The dataset is forward-complete:
   it records the TARGET behaviour, including fields the planner does not emit
   yet (aspects / uncovered / standaloneQuestion / kbQuery — the P1 schema, and
   chart / citation / disclosure — S1/S2/S4). Each such field is OPTIONAL, so a
   case only asserts what its author chose to pin. The scorer reports every
   pinned expectation as pass / fail / not-yet-evaluable (see score.ts), which is
   how "parity-or-better" is measured: today's planner must hold every expectation
   it CAN satisfy; P1 flips the not-yet-evaluable ones into must-pass.

   No imports from riko-brain here — keep this a leaf the harness, the cases, and
   the scorer all depend on, never a cycle. Tool *names* are plain strings matched
   against PlanView.tools.
   ═══════════════════════════════════════════════════════════════════════════ */

/** The routing paths the planner must cover (mirrors the §5 P0 spec). */
export type RoutingPath =
  | "scalar" // narrow single-metric ask
  | "broad" // open-ended assessment ("how am I doing")
  | "comparison" // period-over-period / growth
  | "nested" // per-entity forEach ("top products for top customers")
  | "party" // one named customer/vendor
  | "churn" // dormant / at-risk / recency
  | "tds"
  | "gst"
  | "conceptual" // pure rules/process/compliance, no tools
  | "known-gap" // a capability gap → honest decline
  | "action" // run a procedure/report
  | "follow-up" // elliptical multi-turn
  | "compositional"; // multi-aspect → partial coverage

/** The overall shape of the answer the case expects. */
export type Outcome =
  | "full-answer" // every aspect covered
  | "partial-coverage" // some aspects answered, some disclosed as uncovered
  | "honest-decline" // no aspect covered (or a whole-question KNOWN_GAP)
  | "clarify"; // a required entity is missing → ask

/** Chart shapes the synthesis may render (mirrors BrainVisualKind). */
export type ChartShape = "bars" | "donut" | "line" | "waterfall" | "stacked" | "grouped-bars" | "horizontal-bar" | "stat";

/** The provenance guard's verdict on the synthesized prose. */
export type GuardVerdict = "pass" | "salvage" | "withhold";

export interface GoldenCase {
  /** Stable kebab id — the scorecard key; never reuse across distinct cases. */
  id: string;
  /** The user's message this turn. */
  question: string;
  /** Prior turns (oldest → newest) for multi-turn / follow-up cases. */
  priorQuestions?: string[];
  /** The routing path this case exercises (for grouping the scorecard). */
  path: RoutingPath;
  /** What kind of answer is expected overall. */
  outcome: Outcome;
  /** Human note: why this case exists / what regression it guards. */
  note?: string;

  /* ── Segment 1 · Planning (scorable against today's planner) ── */
  /** Tool names that MUST appear in the plan (⊆ PlanView.tools). Empty = a
   *  tool-less plan is expected (conceptual / decline / clarify). */
  expectTools?: string[];
  /** Tool names that must NOT appear (guards against known mis-picks, e.g. a
   *  churn question must never plan top_customers). */
  forbidTools?: string[];
  /** Key/value args expected on the primary tool (subset match against
   *  PlanView.args; period args are brittle, so pin sparingly). */
  expectArgs?: Record<string, unknown>;
  /** Expected `conceptual` flag (omit when irrelevant). */
  expectConceptual?: boolean;
  /** Expected procedure slug for an ACTION route. */
  expectAction?: string;
  /** Expect a period-over-period comparison. */
  expectCompare?: boolean;
  /** Expect a per-entity fan-out (nested plan). */
  expectForEach?: boolean;
  /** Repairs repairPlan is expected to apply (e.g. "churn→ltv"); subset match. */
  expectRepairs?: string[];

  /* ── Segment 1 · Planning (P1 target schema — not emitted yet) ── */
  /** Keywords the standalone rewrite of a follow-up must contain (all required). */
  expectStandaloneIncludes?: string[];
  /** Aspect labels the planner should decompose the question into. */
  expectAspects?: string[];
  /** Aspect labels no tool covers — must surface in `uncovered[]`. */
  expectUncovered?: string[];
  /** Whether retrieval should fire: true = kbQuery set, false = null, omit = N/A. */
  expectKbQuery?: boolean;

  /* ── Segment 2 · Executing (target — not emitted yet) ── */
  /** Expected execution-graph shape. */
  expectDag?: { waves?: number; forEach?: boolean };
  /** Whether the bounded re-plan hop (E2) should fire. */
  expectReplan?: boolean;

  /* ── Segment 3 · Synthesis (target — S1/S2/S4 not built yet) ── */
  /** Chart shapes the answer should render (provenance-by-construction). */
  expectCharts?: ChartShape[];
  /** Every figure/claim should carry an inline citation. */
  expectCitations?: boolean;
  /** A "not yet quantifiable" disclosure section should list the uncovered aspects. */
  expectDisclosure?: boolean;
  /** The provenance guard's expected verdict. */
  expectGuard?: GuardVerdict;
}

/** Verdict for one pinned expectation. */
export type DimVerdict = "pass" | "fail" | "na";

/** Per-dimension result for one case. `na` = the field is pinned but the feature
 *  that satisfies it does not exist yet (a P1/synthesis target). */
export interface CaseScore {
  id: string;
  path: RoutingPath;
  /** dimension name → verdict (only pinned dimensions appear). */
  dims: Record<string, DimVerdict>;
  /** Pass only if every NON-na dimension passed. */
  pass: boolean;
  /** Human-readable failures, e.g. "expectTools: missing [receivables]". */
  failures: string[];
  /** Error thrown while obtaining the plan (network / planner crash), if any. */
  error?: string;
}

/** Aggregate scorecard across the dataset. */
export interface Scorecard {
  total: number;
  passed: number;
  failed: number;
  errored: number;
  /** Count of dimensions deferred to a later phase (na). */
  notYetEvaluable: number;
  cases: CaseScore[];
  /** Per-path pass/total rollup. */
  byPath: Record<string, { pass: number; total: number }>;
}
