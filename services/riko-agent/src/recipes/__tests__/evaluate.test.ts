import { describe, it, expect } from "vitest";
import { dayBefore, windowArgs, evaluateRecipe, type RunTool } from "../evaluate";
import type { MetricRecipe } from "../types";

describe("dayBefore — pure date rollback (no Date.now)", () => {
  it("rolls back within a month", () => expect(dayBefore("2025-03-31")).toBe("2025-03-30"));
  it("crosses a month boundary", () => expect(dayBefore("2025-04-01")).toBe("2025-03-31"));
  it("crosses a year boundary", () => expect(dayBefore("2025-01-01")).toBe("2024-12-31"));
  it("handles leap day", () => expect(dayBefore("2024-03-01")).toBe("2024-02-29"));
});

describe("recipe references — composites over other recipes", () => {
  const period = { from: "2024-04-01", to: "2025-03-31" };
  // two leaf recipes, each one primitive term; the runTool stub returns a fixed closing.
  const leaf = (name: string, closing: number): MetricRecipe => ({
    name, label: name, family: "profitability", description: "",
    terms: { v: { tool: "get_nature", fixedArgs: {}, window: "period", extract: (rows) => Number(rows[0]?.closing ?? 0) } },
    reduce: (t) => t.v,
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  });
  const grossProfit = leaf("gross_profit", 5_000_000);
  const operatingExpenses = leaf("operating_expenses", 3_061_000);
  // composite: ebitda = gross_profit − operating_expenses, purely via refs (no own terms).
  const ebitda: MetricRecipe = {
    name: "ebitda", label: "EBITDA", family: "profitability", description: "",
    terms: {},
    refs: { gp: "gross_profit", opex: "operating_expenses" },
    reduce: (t) => t.gp - t.opex,
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  };
  const registry: Record<string, MetricRecipe> = { gross_profit: grossProfit, operating_expenses: operatingExpenses, ebitda };
  const resolve = (n: string) => registry[n];
  const runTool: RunTool = async (_tool, args) => {
    // return the closing for whichever leaf is being evaluated (encoded in fixedArgs via note is n/a here);
    // both leaves use empty fixedArgs, so disambiguate by a marker we set below.
    return [{ closing: (args.__closing as number) ?? 0 }];
  };
  // inject the per-leaf closing through fixedArgs so the shared stub can serve both.
  grossProfit.terms.v.fixedArgs = { __closing: 5_000_000 };
  operatingExpenses.terms.v.fixedArgs = { __closing: 3_061_000 };

  it("resolves refs against the same period and reduces over their values", async () => {
    const out = await evaluateRecipe(ebitda, period, runTool, resolve);
    expect(out.value).toBe(1_939_000);
    expect(out.metric).toBe("ebitda");
    // both referenced metrics appear as cells for the derivation trace
    expect(out.terms.gp.value).toBe(5_000_000);
    expect(out.terms.opex.value).toBe(3_061_000);
    expect(out.terms.gp.source.tool).toBeUndefined(); // a ref has no single primitive
  });

  it("rejects reference cycles", async () => {
    const a: MetricRecipe = { name: "a", label: "a", family: "profitability", description: "", terms: {}, refs: { x: "b" }, reduce: (t) => t.x, output: { unit: "currency", additive: true, defaultAgg: "sum" } };
    const b: MetricRecipe = { name: "b", label: "b", family: "profitability", description: "", terms: {}, refs: { y: "a" }, reduce: (t) => t.y, output: { unit: "currency", additive: true, defaultAgg: "sum" } };
    const reg = (n: string) => ({ a, b } as Record<string, MetricRecipe>)[n];
    await expect(evaluateRecipe(a, period, runTool, reg)).rejects.toThrow(/cycle/i);
  });
});

describe("windowArgs — period resolution per window", () => {
  const period = { from: "2024-04-01", to: "2025-03-31" };
  it("point_in_time → from 1900, to/as_of = period.to", () => {
    expect(windowArgs("point_in_time", period)).toEqual({
      from_date: "1900-01-01", to_date: "2025-03-31", as_of: "2025-03-31",
    });
  });
  it("period → the question window", () => {
    expect(windowArgs("period", period)).toEqual({
      from_date: "2024-04-01", to_date: "2025-03-31", as_of: "2025-03-31",
    });
  });
  it("period_open → opening stock as of the day before period.from", () => {
    expect(windowArgs("period_open", period)).toEqual({
      from_date: "1900-01-01", to_date: "2024-03-31", as_of: "2024-03-31",
    });
  });
});

describe("evaluateRecipe — provenance + term wiring", () => {
  const recipe: MetricRecipe = {
    name: "t", label: "T", family: "liquidity", description: "",
    terms: {
      a: { tool: "get_nature", fixedArgs: { grain: "nature", nature: "X" }, window: "period", extract: (r) => Number(r[0]?.closing ?? 0) },
      b: { tool: "get_stock", fixedArgs: { mode: "value" }, window: "point_in_time", extract: (r) => Number(r[0]?.closing_stock ?? 0) },
    },
    reduce: (t) => t.a - t.b,
    output: { unit: "currency", additive: true, defaultAgg: "sum" },
  };
  const runTool: RunTool = async (tool) =>
    tool === "get_stock" ? [{ closing_stock: 10 }] : [{ closing: 100 }];

  it("resolves terms concurrently, reduces, and records provenance per term", async () => {
    const out = await evaluateRecipe(recipe, { from: "2024-04-01", to: "2025-03-31" }, runTool);
    expect(out.value).toBe(90);
    expect(out.metric).toBe("t");
    expect(out.unit).toBe("currency");
    expect(Object.keys(out.terms)).toEqual(["a", "b"]);
    // provenance: each term cell carries the tool + resolved args + note
    expect(out.terms.a.source.tool).toBe("get_nature");
    expect(out.terms.a.source.args.from_date).toBe("2024-04-01"); // period window
    expect(out.terms.b.source.args.from_date).toBe("1900-01-01"); // point_in_time window
    expect(out.terms.b.source.note).toBe("t.b");
  });
});
