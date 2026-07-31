/* notComputable — the guard that stops a metric returning a number that means the OPPOSITE
   of the truth. Motivated by a live wrong answer: safeDiv returns 0 for a zero denominator,
   so a cash-positive company would be told "cash runway: 0" (broke today) and a
   liability-free company "current ratio: 0" (severe distress). */

import { describe, it, expect } from "vitest";
import { evaluateRecipe, daysInclusive, reducePeriod, widenForRate, DAYS_PER_MONTH } from "../evaluate";
import { recipeByName } from "../registry";
import type { PrimitiveRow } from "../../tools/types";
import { reduceFnOf, notComputableFnOf } from "../spec";

const FY = { from: "2025-04-01", to: "2026-03-31" };

/** Stub runTool: returns rows keyed by the as_of date so open vs close cash can differ. */
function cashStub(byAsOf: Record<string, number>) {
  return async (_tool: string, args: Record<string, unknown>): Promise<PrimitiveRow[]> => {
    const asOf = String(args.as_of ?? args.to_date ?? "");
    const v = byAsOf[asOf];
    if (v === undefined) throw new Error(`stub has no cash for as_of=${asOf}`);
    // cashBankClosing filters on PRIMARY_GROUP matching /cash|bank/ and sums `closing`.
    return [{ primary_group: "Cash and Bank", closing: v } as unknown as PrimitiveRow];
  };
}

describe("period maths handed to reduce", () => {
  it("counts days inclusively", () => {
    expect(daysInclusive("2025-04-01", "2026-03-31")).toBe(365);
    expect(daysInclusive("2026-04-01", "2026-04-30")).toBe(30);
    expect(daysInclusive("2026-04-01", "2026-04-01")).toBe(1);
  });
  it("gives a FRACTIONAL month for a part-month window", () => {
    // a 15-day window must not be treated as a whole month, or the burn rate halves
    const p = reducePeriod({ from: "2026-04-01", to: "2026-04-15" });
    expect(p.days).toBe(15);
    expect(p.months).toBeCloseTo(15 / DAYS_PER_MONTH, 6);
    expect(p.months).toBeLessThan(0.6);
  });
  it("a full FY is ~12 months", () => {
    expect(reducePeriod(FY).months).toBeCloseTo(11.99, 1);
  });
});

describe("monthly_net_burn (cash-based)", () => {
  it("burns when cash falls: Δcash ÷ months", async () => {
    // opening (31 Mar 2025) 20,00,000 → closing (31 Mar 2026) 5,59,740 ⇒ burn 14,40,260/yr
    const c = await evaluateRecipe(recipeByName("monthly_net_burn")!, FY,
      cashStub({ "2025-03-31": 2_000_000, "2026-03-31": 559_740 }));
    expect(c.unit).toBe("currency");
    expect(c.notComputable).toBeUndefined();
    expect(c.value).toBeCloseTo((2_000_000 - 559_740) / reducePeriod(FY).months, 2);
    expect(Math.round(c.value)).toBe(120_104);   // 14,40,260 ÷ 11.9918 months
  });

  it("is NEGATIVE when cash grew — a meaningful answer, not an error", async () => {
    const c = await evaluateRecipe(recipeByName("monthly_net_burn")!, FY,
      cashStub({ "2025-03-31": 500_000, "2026-03-31": 900_000 }));
    expect(c.value).toBeLessThan(0);
    expect(c.notComputable).toBeUndefined();
  });
});

describe("cash_runway", () => {
  it("computes days of runway when genuinely burning", async () => {
    const c = await evaluateRecipe(recipeByName("cash_runway")!, FY,
      cashStub({ "2025-03-31": 2_000_000, "2026-03-31": 559_740 }));
    expect(c.notComputable).toBeUndefined();
    expect(c.unit).toBe("days");
    // 5,59,740 cash ÷ 1,20,104/mo ≈ 4.66 months ≈ 142 days
    expect(Math.round(c.value)).toBe(142);
  });

  it("REFUSES to answer when cash grew — the inversion this guard exists for", async () => {
    const c = await evaluateRecipe(recipeByName("cash_runway")!, FY,
      cashStub({ "2025-03-31": 500_000, "2026-03-31": 900_000 }));
    expect(c.notComputable).toBeTruthy();
    // must name the DIRECTION and the MAGNITUDE — the first version said only "cash did not
    // fall", and the model paraphrased a 10x increase as "remained stable".
    expect(c.notComputable).toMatch(/GREW/);
    expect(c.notComputable).toMatch(/₹[\d,]+\.\d{2} per month/); // money keeps its paisa
    expect(c.notComputable).not.toMatch(/stable|unchanged|flat/);
    // safeDiv would otherwise have produced a number here; it must not be shown
  });

  it("distinguishes 'exactly unchanged' from 'grew' — they must not share wording", async () => {
    const c = await evaluateRecipe(recipeByName("cash_runway")!, FY,
      cashStub({ "2025-03-31": 600_000, "2026-03-31": 600_000 }));
    expect(c.notComputable).toMatch(/exactly unchanged/);
    expect(c.notComputable).not.toMatch(/GREW/);
  });

  it("refuses when there is no cash left", async () => {
    const c = await evaluateRecipe(recipeByName("cash_runway")!, FY,
      cashStub({ "2025-03-31": 100_000, "2026-03-31": 0 }));
    expect(c.notComputable).toMatch(/no cash balance left/);
  });
});

describe("the five pre-existing divide recipes now guard their denominators", () => {
  const cases: Array<[string, Record<string, number>, RegExp]> = [
    ["current_ratio", { ca: 1_939_478, cl: 0 }, /no current liabilities/],
    ["quick_ratio", { ca: 1_939_478, cl: 0, stock: 310_266 }, /no current liabilities/],
    ["net_margin_pct", { income: 100, expenses: 50, sales: 0 }, /no sales in this period/],
    ["gross_margin_pct", { sales: 0, purchases: 10, openStock: 1, closeStock: 2 }, /no sales in this period/],
    ["debt_to_equity", { debt: 500_000, eq: 0 }, /shareholders/],
  ];
  for (const [name, values, expected] of cases) {
    it(`${name}: zero denominator → not computable, not 0`, () => {
      const r = recipeByName(name)!;
      expect(r.notComputable, `${name} must declare a guard`).toBeTruthy();
      expect(notComputableFnOf(r.notComputable)!(values)).toMatch(expected);
      // and prove the hazard was real: reduce alone would have returned 0
      expect(reduceFnOf(r)(values)).toBe(0);
    });
    it(`${name}: normal denominator → computable`, () => {
      const ok = { ...values };
      for (const k of ["cl", "sales", "eq"]) if (k in ok) ok[k] = 1_000_000;
      expect(notComputableFnOf(recipeByName(name)!.notComputable)!(ok)).toBeNull();
    });
  }
});

describe("rate metrics widen a degenerate window", () => {
  /* The live bug: the model called cash_runway with only as_of, resolvePeriod set from === to,
     and monthly_net_burn measured cash on 30 Mar vs 31 Mar → "burn ₹0" for a tenant whose cash
     grew ten-fold. The model then reported the cash as "essentially unchanged". */
  it("declares a minimum window on both rate recipes, and not on point-in-time ones", () => {
    expect(recipeByName("monthly_net_burn")!.minWindowDays).toBe(28);
    expect(recipeByName("cash_runway")!.minWindowDays).toBe(28);
    expect(recipeByName("cash_position")!.minWindowDays).toBeUndefined();
    expect(recipeByName("current_ratio")!.minWindowDays).toBeUndefined();
  });

  it("widens a one-day window to a trailing year", () => {
    const r = widenForRate({ from: "2026-03-31", to: "2026-03-31" }, 28);
    expect(r.widened).toBe(true);
    expect(r.period).toEqual({ from: "2025-04-01", to: "2026-03-31" });
    expect(daysInclusive(r.period.from, r.period.to)).toBe(365);
  });

  it("leaves an adequate window alone", () => {
    const fy = { from: "2025-04-01", to: "2026-03-31" };
    expect(widenForRate(fy, 28)).toEqual({ period: fy, widened: false });
  });

  it("does nothing for a metric with no minimum (point-in-time)", () => {
    const p = { from: "2026-03-31", to: "2026-03-31" };
    expect(widenForRate(p, undefined)).toEqual({ period: p, widened: false });
  });
});
