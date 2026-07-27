import { describe, it, expect } from "vitest";
import { computeDerive, formatDerived, DeriveError, DERIVE_OPS } from "../derive";

describe("derive — deterministic last-mile arithmetic", () => {
  it("add / subtract / multiply (ordered, n-ary)", () => {
    expect(computeDerive("add", [10, 20, 5]).value).toBe(35);
    expect(computeDerive("subtract", [100, 30, 10]).value).toBe(60); // ordered a−b−c
    expect(computeDerive("multiply", [2, 3, 4]).value).toBe(24);
  });

  it("EBITDA → EBIT → PBT waterfall (chained subtracts)", () => {
    const gp = 5_000_000, opex = 3_061_000, dep = 400_000, interest = 250_000;
    const ebitda = computeDerive("subtract", [gp, opex]).value;
    const ebit = computeDerive("subtract", [ebitda, dep]).value;
    const pbt = computeDerive("subtract", [ebit, interest]).value;
    expect(ebitda).toBe(1_939_000);
    expect(ebit).toBe(1_539_000);
    expect(pbt).toBe(1_289_000);
  });

  it("divide → ratio unit; guards division by zero", () => {
    const r = computeDerive("divide", [305_000, 500_000], ["currency", "currency"]);
    expect(r.value).toBeCloseTo(0.61, 5);
    expect(r.unit).toBe("ratio");
    expect(() => computeDerive("divide", [1, 0])).toThrow(DeriveError);
  });

  it("percent_of → percent unit, ×100 baked in", () => {
    const r = computeDerive("percent_of", [650_000, 6_500_000]);
    expect(r.value).toBeCloseTo(10, 5);
    expect(r.unit).toBe("percent");
  });

  it("pct_change uses [old, new] → percent", () => {
    const up = computeDerive("pct_change", [100, 118]);
    expect(up.value).toBeCloseTo(18, 5);
    expect(up.unit).toBe("percent");
    const down = computeDerive("pct_change", [200, 150]);
    expect(down.value).toBeCloseTo(-25, 5);
    expect(() => computeDerive("pct_change", [0, 50])).toThrow(DeriveError); // old=0
  });

  it("average / min / max", () => {
    expect(computeDerive("average", [10, 20, 30]).value).toBe(20);
    expect(computeDerive("min", [9, 4, 7]).value).toBe(4);
    expect(computeDerive("max", [9, 4, 7]).value).toBe(9);
  });

  it("days_period → 365 ÷ turnover, days unit", () => {
    const r = computeDerive("days_period", [6]); // turnover 6× → ~61 days
    expect(r.value).toBeCloseTo(365 / 6, 5);
    expect(r.unit).toBe("days");
    expect(() => computeDerive("days_period", [0])).toThrow(DeriveError);
  });

  it("additive ops inherit the first operand's unit", () => {
    expect(computeDerive("subtract", [10, 3], ["currency", "currency"]).unit).toBe("currency");
    expect(computeDerive("add", [1, 2], ["days", "days"]).unit).toBe("days");
  });

  it("rejects bad arity and non-finite operands", () => {
    expect(() => computeDerive("divide", [1, 2, 3])).toThrow(DeriveError); // divide is exactly 2
    expect(() => computeDerive("subtract", [5])).toThrow(DeriveError);     // needs 2+
    expect(() => computeDerive("days_period", [1, 2])).toThrow(DeriveError); // exactly 1
    expect(() => computeDerive("add", [1, NaN])).toThrow(DeriveError);
  });

  it("formats by unit (rounding matches the guard's tolerance)", () => {
    expect(formatDerived(1_939_478.4, "currency")).toEqual({ value: 1_939_478, display: "₹19,39,478" });
    expect(formatDerived(0.6099, "ratio")).toEqual({ value: 0.61, display: "0.61" });
    expect(formatDerived(18.04, "percent")).toEqual({ value: 18, display: "18.0%" });
    expect(formatDerived(60.83, "days")).toEqual({ value: 61, display: "61 days" });
  });

  it("exposes exactly the ops the catalog advertises", () => {
    expect(DERIVE_OPS).toEqual([
      "add", "subtract", "multiply", "divide", "percent_of",
      "pct_change", "average", "min", "max", "days_period",
    ]);
  });
});
