import { describe, it, expect } from "vitest";
import { dayBefore, windowArgs, evaluateRecipe, type RunTool } from "../evaluate";
import type { MetricRecipe } from "../types";

describe("dayBefore — pure date rollback (no Date.now)", () => {
  it("rolls back within a month", () => expect(dayBefore("2025-03-31")).toBe("2025-03-30"));
  it("crosses a month boundary", () => expect(dayBefore("2025-04-01")).toBe("2025-03-31"));
  it("crosses a year boundary", () => expect(dayBefore("2025-01-01")).toBe("2024-12-31"));
  it("handles leap day", () => expect(dayBefore("2024-03-01")).toBe("2024-02-29"));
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
