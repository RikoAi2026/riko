import { describe, it, expect } from "vitest";
import { METRIC_RECIPES, recipeByName, recipeNames } from "../registry";
import { CORE_TOOL_NAMES } from "../../tools/primitives";

describe("metric registry — structural invariants", () => {
  it("recipe names are unique and recipeNames() matches the catalog", () => {
    const names = METRIC_RECIPES.map((r) => r.name);
    expect(new Set(names).size).toBe(names.length);
    expect(recipeNames().sort()).toEqual([...names].sort());
  });

  it("recipeByName resolves every declared recipe", () => {
    for (const r of METRIC_RECIPES) expect(recipeByName(r.name)).toBe(r);
  });

  it("every term targets one of the 5 core primitives", () => {
    for (const r of METRIC_RECIPES)
      for (const term of Object.values(r.terms))
        expect(CORE_TOOL_NAMES).toContain(term.tool);
  });

  it("reduce reads ONLY declared term keys (no undeclared/typo'd term)", () => {
    for (const r of METRIC_RECIPES) {
      const declared = new Set(Object.keys(r.terms));
      const probe = new Proxy(
        Object.fromEntries([...declared].map((k) => [k, 1])),
        {
          get(target, prop: string) {
            if (!declared.has(prop))
              throw new Error(`${r.name}.reduce read undeclared term '${prop}'`);
            return (target as Record<string, number>)[prop];
          },
        },
      );
      expect(() => r.reduce(probe as Record<string, number>)).not.toThrow();
      expect(Number.isFinite(r.reduce(probe as Record<string, number>))).toBe(true);
    }
  });

  it("ratio/percent metrics are non-additive with defaultAgg 'none' (chart/binder safety)", () => {
    for (const r of METRIC_RECIPES) {
      if (r.output.unit === "ratio" || r.output.unit === "percent") {
        expect(r.output.additive).toBe(false);
        expect(r.output.defaultAgg).toBe("none");
      }
    }
  });

  it("reduce is pure — safeDiv guards zero denominators (no NaN/Infinity)", () => {
    // all terms zero → ratios must be finite (0), never NaN/Infinity
    for (const r of METRIC_RECIPES) {
      const zeros = Object.fromEntries(Object.keys(r.terms).map((k) => [k, 0]));
      expect(Number.isFinite(r.reduce(zeros))).toBe(true);
    }
  });
});
