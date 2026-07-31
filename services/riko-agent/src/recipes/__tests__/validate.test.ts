/* The validator is what makes an editable Recipes tab defensible: golden-synthetic pins the CODE
   recipes and cannot protect a database row. Each case below is a mistake that would otherwise
   ship a silently-wrong financial figure. */

import { describe, it, expect } from "vitest";
import { validateRecipe } from "../validate";
import { METRIC_RECIPES } from "../registry";

const NAMES = new Set(METRIC_RECIPES.map((r) => r.name));

/** A minimal valid recipe to mutate per case. */
const base = () => ({
  name: "test_metric",
  label: "Test Metric",
  family: "liquidity",
  description: "A description long enough to guide the model properly.",
  terms: {
    ca: { tool: "get_nature", fixedArgs: { nature: "Assets", grain: "bs_side" }, window: "point_in_time",
          extract: { kind: "bs_side_group", group: "Current Assets" } },
  },
  reduce: { term: "ca" },
  output: { unit: "currency", additive: true, defaultAgg: "sum" },
} as Record<string, unknown>);

const errs = (mut: (r: Record<string, unknown>) => void) => {
  const r = base(); mut(r); return validateRecipe(r, NAMES);
};

describe("validateRecipe", () => {
  it("accepts a well-formed recipe", () => {
    expect(validateRecipe(base(), NAMES)).toEqual([]);
  });

  it("every recipe shipped in code passes its own validator", () => {
    for (const r of METRIC_RECIPES) expect(validateRecipe(r, NAMES), r.name).toEqual([]);
  });

  it("catches a typo'd term — the mistake that silently yields 0", () => {
    const e = errs((r) => { r.reduce = { term: "caa" }; });
    expect(e.join(" ")).toMatch(/'caa'.*not a declared term/);
  });

  it("REQUIRES a guard when dividing by data (the inverted-zero trap)", () => {
    const e = errs((r) => {
      (r.terms as Record<string, unknown>).cl = (r.terms as Record<string, unknown>).ca;
      r.reduce = { op: "divide", args: [{ term: "ca" }, { term: "cl" }] };
      r.output = { unit: "ratio", additive: false, defaultAgg: "none" };
    });
    expect(e.join(" ")).toMatch(/notComputable: required/);
  });

  it("does NOT demand a guard when dividing by a period or a constant", () => {
    // monthly_net_burn is this shape; day counts clamp to >= 1 so the divisor cannot be 0.
    expect(errs((r) => { r.reduce = { op: "divide", args: [{ term: "ca" }, { period: "months" }] }; r.minWindowDays = 28; }))
      .toEqual([]);
    expect(errs((r) => { r.reduce = { op: "divide", args: [{ term: "ca" }, { const: 12 }] }; })).toEqual([]);
  });

  it("REQUIRES minWindowDays on a rate metric", () => {
    const e = errs((r) => { r.reduce = { op: "divide", args: [{ term: "ca" }, { period: "months" }] }; });
    expect(e.join(" ")).toMatch(/minWindowDays: required/);
  });

  it("catches operand-count mistakes", () => {
    expect(errs((r) => { r.reduce = { op: "divide", args: [{ term: "ca" }] }; }).join(" ")).toMatch(/takes 2 operand/);
    expect(errs((r) => { r.reduce = { op: "negate", args: [{ term: "ca" }, { term: "ca" }] }; }).join(" ")).toMatch(/takes 1 operand/);
  });

  it("rejects unknown ops, extract kinds, windows, units and tools", () => {
    expect(errs((r) => { r.reduce = { op: "power", args: [{ term: "ca" }, { const: 2 }] }; }).join(" ")).toMatch(/unknown op 'power'/);
    expect(errs((r) => { (r.terms as never as Record<string, Record<string, unknown>>).ca.extract = { kind: "made_up" }; }).join(" ")).toMatch(/extract.kind/);
    expect(errs((r) => { (r.terms as never as Record<string, Record<string, unknown>>).ca.window = "whenever"; }).join(" ")).toMatch(/window/);
    expect(errs((r) => { r.output = { unit: "bananas" }; }).join(" ")).toMatch(/output.unit/);
    expect(errs((r) => { (r.terms as never as Record<string, Record<string, unknown>>).ca.tool = "get_everything"; }).join(" ")).toMatch(/not one of the primitives/);
  });

  it("refuses a company id in fixedArgs — it is injected per run, never authored", () => {
    const e = errs((r) => {
      (r.terms as never as Record<string, Record<string, unknown>>).ca.fixedArgs = { p_company_id: 77 };
    });
    expect(e.join(" ")).toMatch(/must not set a company id/);
  });

  it("rejects a self-reference and an unknown ref", () => {
    expect(errs((r) => { r.refs = { x: "test_metric" }; }).join(" ")).toMatch(/cannot reference itself/);
    expect(errs((r) => { r.refs = { x: "no_such_recipe" }; }).join(" ")).toMatch(/unknown recipe/);
  });

  it("catches guard mistakes that would reach the user", () => {
    const withGuard = (g: unknown) => errs((r) => {
      (r.terms as Record<string, unknown>).cl = (r.terms as Record<string, unknown>).ca;
      r.reduce = { op: "divide", args: [{ term: "ca" }, { term: "cl" }] };
      r.output = { unit: "ratio", additive: false, defaultAgg: "none" };
      r.notComputable = g;
    });
    // unbound placeholder would render literally as "{{gain}}"
    expect(withGuard([{ when: { op: "eq", args: [{ term: "cl" }, { const: 0 }] }, reason: "no {{gain}}" }]).join(" "))
      .toMatch(/\{\{gain\}\} has no matching entry/);
    expect(withGuard([{ when: { op: "eq", args: [{ term: "cl" }, { const: 0 }] } }]).join(" ")).toMatch(/reason: required/);
    expect(withGuard([{ reason: "x is zero" }]).join(" ")).toMatch(/when: required/);
    expect(withGuard([]).join(" ")).toMatch(/empty rule list/);
  });

  it("requires a usable name, label and description", () => {
    expect(errs((r) => { r.name = "Test Metric"; }).join(" ")).toMatch(/lower_snake_case/);
    expect(errs((r) => { r.label = ""; }).join(" ")).toMatch(/label: required/);
    expect(errs((r) => { r.description = "too short"; }).join(" ")).toMatch(/description/);
  });

  it("rejects a recipe with no terms at all", () => {
    expect(errs((r) => { r.terms = {}; }).join(" ")).toMatch(/at least one term or ref/);
  });
});
