import { describe, it, expect } from "vitest";
import { computeDerive, formatDerived, deriveFormula, labelContradictsOp, DeriveError, DERIVE_OPS } from "../derive";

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
    // Currency keeps the paisa and always shows two decimals — Tally holds real paisa, and an
    // answer quoting a derived figure must be able to say 572376.72, not 572377.
    expect(formatDerived(1_939_478.42, "currency")).toEqual({ value: 1_939_478.42, display: "₹19,39,478.42" });
    expect(formatDerived(1_939_478, "currency")).toEqual({ value: 1_939_478, display: "₹19,39,478.00" });
    // float noise is still snapped away, which is all the old integer round was for
    expect(formatDerived(0.1 + 0.2, "currency").value).toBe(0.3);
    expect(formatDerived(0.6099, "ratio")).toEqual({ value: 0.61, display: "0.61" });
    expect(formatDerived(18.04, "percent")).toEqual({ value: 18, display: "18.0%" });
    expect(formatDerived(60.83, "days")).toEqual({ value: 61, display: "61 days" });
  });

  it("exposes exactly the ops the catalog advertises", () => {
    expect(DERIVE_OPS).toEqual([
      "add", "subtract", "multiply", "divide", "percent_of",
      "pct_change", "average", "min", "max", "days_period",
      // per_month added 2026-07-27 — the model had no legal way to express "annual ÷ 12"
      // and burned its iteration budget retrying an impossible single-operand divide.
      "per_month",
    ]);
  });
});

/* ── label integrity (regression: the live "cash runway" wrong answer, 2026-07-27) ──
   A real run on dev produced two confidently-wrong figures purely through mislabelling.
   The figure guard could not catch them: the numbers came from a tool result, so they were
   "grounded" — only the names lied. These pin both defences. */
describe("derive label integrity", () => {
  it("describes what was actually computed", () => {
    expect(deriveFormula("add", ["Operating Expenses", "Net Sales"]))
      .toBe("Operating Expenses + Net Sales");
    expect(deriveFormula("divide", ["Operating Expenses", "Cash & Bank Position"]))
      .toBe("Operating Expenses ÷ Cash & Bank Position");
    expect(deriveFormula("subtract", ["Total Income", "Total Expenses"]))
      .toBe("Total Income − Total Expenses");
    expect(deriveFormula("average", ["Opening Debtors", "Closing Debtors"]))
      .toBe("average of Opening Debtors, Closing Debtors");
    expect(deriveFormula("days_period", ["Debtor Turnover"])).toBe("365 ÷ Debtor Turnover");
  });

  it("REJECTS the exact mislabel seen live: 'net of sales' computed with add", () => {
    const msg = labelContradictsOp("add", "Annual cash burn (expenses net of sales)");
    expect(msg).toBeTruthy();
    expect(msg).toMatch(/subtract/);
  });

  it("rejects other subtractive wording on an additive op", () => {
    for (const l of ["Revenue less discounts", "Profit excluding tax", "Sales minus returns",
                     "Income after deducting expenses"]) {
      expect(labelContradictsOp("add", l), l).toBeTruthy();
    }
  });

  it("rejects additive wording on subtract", () => {
    expect(labelContradictsOp("subtract", "Total operating cost")).toBeTruthy();
    expect(labelContradictsOp("subtract", "Combined expenses")).toBeTruthy();
  });

  it("does NOT fire on consistent labels — a false rejection costs an iteration", () => {
    expect(labelContradictsOp("subtract", "EBITDA (gross profit less operating expenses)")).toBeNull();
    expect(labelContradictsOp("add", "Total current assets")).toBeNull();
    expect(labelContradictsOp("divide", "Current ratio")).toBeNull();
    expect(labelContradictsOp("divide", "Monthly burn rate")).toBeNull(); // lexically fine; the
    // formula string is what exposes this one — "Operating Expenses ÷ Cash & Bank Position"
    expect(labelContradictsOp("percent_of", "Gross margin %")).toBeNull();
    expect(labelContradictsOp("add", undefined)).toBeNull();
    expect(labelContradictsOp("add", "   ")).toBeNull();
  });
});

describe("per_month op", () => {
  it("divides an annual figure by 12 and keeps the unit", () => {
    const r = computeDerive("per_month", [1_200_000], ["currency"]);
    expect(r.value).toBe(100_000);
    expect(r.unit).toBe("currency");   // ₹/yr → ₹/mo, still rupees
  });
  it("takes exactly one operand", () => {
    expect(() => computeDerive("per_month", [1, 2], ["currency"])).toThrow(DeriveError);
    expect(() => computeDerive("per_month", [], [])).toThrow(DeriveError);
  });
  it("reproduces the burn rate the failed run could not compute", () => {
    // expenses 9,98,22,194.91 − sales 9,25,20,750.64 = 73,01,444.27 annual net burn
    const net = computeDerive("subtract", [99822194.91, 92520750.64], ["currency", "currency"]);
    const monthly = computeDerive("per_month", [net.value], [net.unit]);
    expect(Math.round(monthly.value)).toBe(608454);          // ₹6.08 L / month
    // runway = cash ÷ monthly burn
    const runway = computeDerive("divide", [559740.07, monthly.value], ["currency", "currency"]);
    expect(runway.value).toBeCloseTo(0.92, 2);                // ~0.9 months
  });
});
