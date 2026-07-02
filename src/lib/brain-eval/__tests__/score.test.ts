import { describe, it, expect } from "vitest";
import { scorePlan, formatScorecard, type PlanViewLike } from "@/lib/brain-eval/score";
import { runEval } from "@/lib/brain-eval/run";
import { GOLDEN_CASES } from "@/lib/brain-eval/cases";
import type { GoldenCase } from "@/lib/brain-eval/types";

/** Minimal PlanView builder for hand-built plans. */
function plan(over: Partial<PlanViewLike> = {}): PlanViewLike {
  return {
    tools: [],
    args: {},
    conceptual: false,
    planner: "llm",
    planCacheHit: false,
    actionSlug: null,
    compare: false,
    forEach: false,
    repairs: [],
    standaloneQuestion: "",
    aspects: [],
    uncovered: [],
    kbQuery: null,
    parseError: false,
    ...over,
  };
}

describe("scorePlan — plan-level dims", () => {
  it("passes when required tools are present (subset, extra companions allowed)", () => {
    const c: GoldenCase = { id: "t", question: "q", path: "scalar", outcome: "full-answer", expectTools: ["receivables"] };
    const s = scorePlan(c, plan({ tools: ["receivables", "monthly_sales"] }));
    expect(s.dims.expectTools).toBe("pass");
    expect(s.pass).toBe(true);
  });

  it("fails (and names the gap) when a required tool is missing", () => {
    const c: GoldenCase = { id: "t", question: "q", path: "scalar", outcome: "full-answer", expectTools: ["receivables"] };
    const s = scorePlan(c, plan({ tools: ["payables"] }));
    expect(s.dims.expectTools).toBe("fail");
    expect(s.pass).toBe(false);
    expect(s.failures[0]).toContain("receivables");
  });

  it("treats expectTools:[] as a tool-less invariant", () => {
    const c: GoldenCase = { id: "t", question: "q", path: "conceptual", outcome: "full-answer", expectTools: [] };
    expect(scorePlan(c, plan({ tools: [] })).dims.expectTools).toBe("pass");
    expect(scorePlan(c, plan({ tools: ["sales_total"] })).dims.expectTools).toBe("fail");
  });

  it("enforces forbidTools (directionality / mis-pick guard)", () => {
    const c: GoldenCase = { id: "t", question: "q", path: "churn", outcome: "full-answer", expectTools: ["customer_ltv"], forbidTools: ["top_customers"] };
    expect(scorePlan(c, plan({ tools: ["customer_ltv"] })).pass).toBe(true);
    const bad = scorePlan(c, plan({ tools: ["customer_ltv", "top_customers"] }));
    expect(bad.dims.forbidTools).toBe("fail");
    expect(bad.pass).toBe(false);
  });

  it("matches expectArgs as a loose-typed subset (10 === '10')", () => {
    const c: GoldenCase = {
      id: "t", question: "q", path: "scalar", outcome: "full-answer",
      expectTools: ["stock_ranking"], expectArgs: { direction: "desc", limit: 10 },
    };
    const s = scorePlan(c, plan({ tools: ["stock_ranking"], args: { direction: "desc", limit: "10", metric: "quantity_sold" } }));
    expect(s.dims.expectArgs).toBe("pass");
  });

  it("fails expectArgs and reports the offending key", () => {
    const c: GoldenCase = { id: "t", question: "q", path: "scalar", outcome: "full-answer", expectArgs: { limit: 10 } };
    const s = scorePlan(c, plan({ args: { limit: 5 } }));
    expect(s.dims.expectArgs).toBe("fail");
    expect(s.failures.join()).toContain("limit");
  });

  it("scores conceptual / compare / forEach booleans", () => {
    const c: GoldenCase = {
      id: "t", question: "q", path: "comparison", outcome: "full-answer",
      expectConceptual: false, expectCompare: true, expectForEach: false,
    };
    const s = scorePlan(c, plan({ compare: true }));
    expect(s.dims.expectCompare).toBe("pass");
    expect(s.dims.expectConceptual).toBe("pass");
    expect(s.dims.expectForEach).toBe("pass");
  });
});

describe("scorePlan — §5 P1 decompositional dims (now scored for real)", () => {
  it("scores standalone / aspects / uncovered / kbQuery against the PlanView", () => {
    const c: GoldenCase = {
      id: "t", question: "q", path: "compositional", outcome: "partial-coverage",
      expectTools: ["money_flow"],
      expectAspects: ["cost composition", "quality"],
      expectUncovered: ["quality balance"],
      expectKbQuery: false,
    };
    const s = scorePlan(c, plan({
      tools: ["money_flow"],
      aspects: ["cost composition", "profit optimization", "quality balance"],
      uncovered: ["profit optimization", "quality balance"],
      kbQuery: null,
    }));
    expect(s.dims.aspects).toBe("pass"); // fuzzy: "quality" ⊂ "quality balance"
    expect(s.dims.uncovered).toBe("pass");
    expect(s.dims.kbQuery).toBe("pass"); // null === expect false
    expect(s.pass).toBe(true);
  });

  it("matches the standalone rewrite by keyword and fails on a missing one", () => {
    const c: GoldenCase = {
      id: "t", question: "q", path: "follow-up", outcome: "full-answer",
      expectStandaloneIncludes: ["revenue", "2022"],
    };
    expect(scorePlan(c, plan({ standaloneQuestion: "what was revenue in FY 2022-23?" })).dims.standalone).toBe("pass");
    const miss = scorePlan(c, plan({ standaloneQuestion: "what was revenue last year?" }));
    expect(miss.dims.standalone).toBe("fail");
    expect(miss.failures.join()).toContain("2022");
  });

  it("fails kbQuery when retrieval fires but the case expected pure-data", () => {
    const c: GoldenCase = { id: "t", question: "q", path: "scalar", outcome: "full-answer", expectKbQuery: false };
    const s = scorePlan(c, plan({ kbQuery: "what is a current ratio" }));
    expect(s.dims.kbQuery).toBe("fail");
  });

  it("E/S target dims still score na and never fail the case", () => {
    const c: GoldenCase = {
      id: "t", question: "q", path: "scalar", outcome: "full-answer",
      expectTools: ["money_flow"], expectCharts: ["bars"], expectDisclosure: true, expectGuard: "pass",
    };
    const s = scorePlan(c, plan({ tools: ["money_flow"] }));
    expect(s.dims.charts).toBe("na");
    expect(s.dims.disclosure).toBe("na");
    expect(s.dims.guard).toBe("na");
    expect(s.pass).toBe(true);
  });
});

describe("aggregate + runEval", () => {
  it("rolls up pass/fail/na and per-path buckets", async () => {
    const cases: GoldenCase[] = [
      { id: "a", question: "q", path: "scalar", outcome: "full-answer", expectTools: ["cash_position"] },
      { id: "b", question: "q", path: "scalar", outcome: "full-answer", expectTools: ["receivables"] },
      { id: "c", question: "q", path: "churn", outcome: "full-answer", expectCharts: ["bars"] }, // only an na dim → passes
    ];
    const plans: Record<string, PlanViewLike> = {
      a: plan({ tools: ["cash_position"] }), // pass
      b: plan({ tools: ["payables"] }), // fail
      c: plan({ tools: ["customer_ltv"] }), // pass (na-only)
    };
    const card = await runEval({ cases, getPlan: async (k) => plans[k.id] });
    expect(card.total).toBe(3);
    expect(card.passed).toBe(2);
    expect(card.failed).toBe(1);
    expect(card.notYetEvaluable).toBe(1);
    expect(card.byPath.scalar).toEqual({ pass: 1, total: 2 });
    expect(card.byPath.churn).toEqual({ pass: 1, total: 1 });
  });

  it("turns a thrown getPlan into an errored case, not a halt", async () => {
    const cases: GoldenCase[] = [
      { id: "ok", question: "q", path: "scalar", outcome: "full-answer", expectTools: ["cash_position"] },
      { id: "boom", question: "q", path: "scalar", outcome: "full-answer", expectTools: ["receivables"] },
    ];
    const card = await runEval({
      cases,
      getPlan: async (c) => {
        if (c.id === "boom") throw new Error("network down");
        return plan({ tools: ["cash_position"] });
      },
    });
    expect(card.errored).toBe(1);
    expect(card.passed).toBe(1);
    expect(card.cases.find((x) => x.id === "boom")?.error).toBe("network down");
  });

  it("formatScorecard renders a header and one line per case", async () => {
    const card = await runEval({
      cases: [{ id: "a", question: "q", path: "scalar", outcome: "full-answer", expectTools: ["cash_position"] }],
      getPlan: async () => plan({ tools: ["cash_position"] }),
    });
    const text = formatScorecard(card);
    expect(text).toContain("1/1 passed");
    expect(text).toContain("✓ [scalar] a");
  });
});

describe("GOLDEN_CASES dataset integrity", () => {
  it("has unique ids", () => {
    const ids = GOLDEN_CASES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("every case pins at least one expectation (plan-level or target)", () => {
    const EXPECT_KEYS: (keyof GoldenCase)[] = [
      "expectTools", "forbidTools", "expectArgs", "expectConceptual", "expectAction",
      "expectCompare", "expectForEach", "expectRepairs", "expectStandaloneIncludes",
      "expectAspects", "expectUncovered", "expectKbQuery", "expectDag", "expectReplan",
      "expectCharts", "expectCitations", "expectDisclosure", "expectGuard",
    ];
    // clarify / action cases may pin no plan-level dim yet — they assert via outcome.
    const SOFT = new Set(["party-missing-clarify", "action-mis"]);
    for (const c of GOLDEN_CASES) {
      if (SOFT.has(c.id)) continue;
      expect(EXPECT_KEYS.some((k) => c[k] !== undefined), `${c.id} pins nothing`).toBe(true);
    }
  });

  it("covers every routing path", () => {
    const paths = new Set(GOLDEN_CASES.map((c) => c.path));
    for (const p of ["scalar", "broad", "comparison", "nested", "party", "churn", "tds", "gst", "conceptual", "known-gap", "action", "follow-up", "compositional"]) {
      expect(paths.has(p as GoldenCase["path"]), `no case for path ${p}`).toBe(true);
    }
  });
});
