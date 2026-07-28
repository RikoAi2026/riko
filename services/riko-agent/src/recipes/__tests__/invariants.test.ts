/* Tests for the invariant checker itself.
 *
 * The invariants are the one check that can run against ANY company in ANY environment, so the
 * checker has to behave correctly on the awkward inputs: a metric that is absent, one that is
 * not-computable, a rule that throws. Getting `skipped` wrong is the dangerous failure — either
 * it reports legitimate thin books as violations (and people stop reading the output), or it
 * silently treats a missing metric as passing (and the check is theatre).
 *
 * Validated against real data before shipping: all 19 rules held across 12 real companies on
 * dev and three fiscal years of company 77, with zero violations and zero false positives.
 */

import { describe, it, expect } from "vitest";
import { INVARIANTS, checkInvariants, type Computed } from "../invariants";

/** A coherent baseline that satisfies every rule; individual tests break one thing at a time. */
const OK: Computed = {
  net_sales: { value: 8_000_000, unit: "currency" },
  total_income: { value: 10_000_000, unit: "currency" },
  total_expenses: { value: 7_000_000, unit: "currency" },
  net_profit: { value: 3_000_000, unit: "currency" },
  net_margin_pct: { value: 37.5, unit: "percent" },
  cogs: { value: 4_300_000, unit: "currency" },
  gross_profit: { value: 3_700_000, unit: "currency" },
  gross_margin_pct: { value: 46.25, unit: "percent" },
  tax_expense: { value: 150_000, unit: "currency" },
  operating_expenses: { value: 3_000_000, unit: "currency" },
  pat: { value: 3_000_000, unit: "currency" },
  pbt: { value: 3_150_000, unit: "currency" },
  current_assets: { value: 4_000_000, unit: "currency" },
  current_liabilities: { value: 2_000_000, unit: "currency" },
  current_ratio: { value: 2, unit: "ratio" },
  quick_ratio: { value: 1.6, unit: "ratio" },
  working_capital: { value: 2_000_000, unit: "currency" },
  receivables_total: { value: 2_000_000, unit: "currency" },
  payables_total: { value: 1_200_000, unit: "currency" },
  closing_stock: { value: 800_000, unit: "currency" },
  cash_position: { value: 1_200_000, unit: "currency" },
  balance_sheet_size: { value: 9_000_000, unit: "currency" },
  shareholders_funds: { value: 4_000_000, unit: "currency" },
  total_debt: { value: 3_000_000, unit: "currency" },
  debt_to_equity: { value: 0.75, unit: "ratio" },
};

const violated = (c: Computed): string[] => checkInvariants(c).violations.map((x) => x.invariant);

describe("checkInvariants — the baseline", () => {
  it("passes a coherent set with nothing skipped", () => {
    const rep = checkInvariants(OK);
    expect(rep.violations).toEqual([]);
    expect(rep.skipped).toEqual([]);
    expect(rep.checked).toBe(INVARIANTS.length);
  });

  it("every invariant has a `why` that explains the bug class, not just the rule", () => {
    for (const inv of INVARIANTS) {
      expect(inv.why.length, inv.name).toBeGreaterThan(40);
      expect(inv.needs.length, inv.name).toBeGreaterThan(0);
    }
  });
});

describe("checkInvariants — catches the real bug classes", () => {
  it("catches a swapped divide (the current_ratio 0.61 → 1.64 case)", () => {
    // Swapping CA and CL inverts the ratio. Both values look like plausible ratios; what gives it
    // away is that quick_ratio no longer sits below current_ratio, and the parts no longer agree.
    const bad = { ...OK, current_ratio: { value: 0.5, unit: "ratio" } };
    const v = violated(bad);
    expect(v).toContain("current_ratio = current_assets ÷ current_liabilities");
    expect(v).toContain("quick_ratio ≤ current_ratio");
  });

  it("catches a missed negation that flips a profit into a loss", () => {
    const bad = { ...OK, net_profit: { value: -3_000_000, unit: "currency" } };
    expect(violated(bad)).toContain("net_profit = total_income − total_expenses");
  });

  it("catches PBT below PAT when the tax charge is positive", () => {
    // NOTE the limit of this rule, which is easy to get wrong: it is guarded on a POSITIVE tax
    // charge, because a real tax credit legitimately inverts the ordering. So it does NOT catch a
    // tax group read with the wrong sign (tax −150,000, pbt 2,850,000) — that combination
    // satisfies both this rule and the pbt identity. The synthetic fixture's Current Tax sign
    // error was found by hand, not by this checker; the identity rule is the closest guard.
    const bad = { ...OK, pbt: { value: 2_850_000, unit: "currency" } };
    const v = violated(bad);
    expect(v).toContain("pbt ≥ pat when tax_expense > 0");
    expect(v).toContain("pbt = pat + tax_expense");

    // The genuinely-inverted-sign case, documented as NOT caught:
    const signFlip = { ...OK, tax_expense: { value: -150_000, unit: "currency" }, pbt: { value: 2_850_000, unit: "currency" } };
    expect(violated(signFlip)).toEqual([]);
  });

  it("catches negative stock (a credit-balance ledger summed without negation)", () => {
    const bad = { ...OK, closing_stock: { value: -800_000, unit: "currency" } };
    expect(violated(bad)).toContain("closing_stock ≥ 0");
  });

  it("catches a part exceeding its whole", () => {
    const bad = { ...OK, operating_expenses: { value: 9_000_000, unit: "currency" } };
    expect(violated(bad)).toContain("operating_expenses ≤ total_expenses");
  });

  it("catches a margin above 100% (negative COGS)", () => {
    const bad = { ...OK, gross_margin_pct: { value: 130, unit: "percent" } };
    expect(violated(bad)).toContain("gross_margin_pct ≤ 100");
  });

  it("catches a percent recipe disagreeing with its own rupee recipes", () => {
    const bad = { ...OK, net_margin_pct: { value: 12, unit: "percent" } };
    expect(violated(bad)).toContain("net_margin_pct = net_profit ÷ net_sales × 100");
  });
});

describe("checkInvariants — skipping is a first-class outcome", () => {
  it("SKIPS rather than fails when a metric is not-computable", () => {
    // A company with no current liabilities: the ratio is genuinely undefined, not wrong.
    const thin: Computed = { ...OK, current_ratio: { notComputable: "no current liabilities", unit: "ratio" } };
    const rep = checkInvariants(thin);
    expect(rep.violations).toEqual([]);
    expect(rep.skipped.join(" ")).toContain("quick_ratio ≤ current_ratio");
  });

  it("SKIPS rather than fails when a metric is absent entirely", () => {
    const partial: Computed = { closing_stock: { value: 500, unit: "currency" } };
    const rep = checkInvariants(partial);
    expect(rep.violations).toEqual([]);
    expect(rep.checked).toBe(1); // only closing_stock ≥ 0 is applicable
  });

  it("treats a non-finite value as unusable rather than comparing against NaN", () => {
    const nan: Computed = { ...OK, current_ratio: { value: Number.NaN, unit: "ratio" } };
    const rep = checkInvariants(nan);
    expect(rep.violations.map((x) => x.invariant)).not.toContain("quick_ratio ≤ current_ratio");
    expect(rep.skipped.join(" ")).toContain("current_ratio");
  });

  it("an empty input violates nothing and checks nothing", () => {
    const rep = checkInvariants({});
    expect(rep).toMatchObject({ checked: 0, violations: [] });
    expect(rep.skipped.length).toBe(INVARIANTS.length);
  });
});

describe("checkInvariants — tolerances", () => {
  it("tolerates floating-point drift, so summing many rows does not read as a defect", () => {
    const drift = { ...OK, working_capital: { value: 2_000_000.000001, unit: "currency" } };
    expect(checkInvariants(drift).violations).toEqual([]);
  });

  it("does NOT tolerate a difference big enough to matter to a CFO", () => {
    const real = { ...OK, working_capital: { value: 2_100_000, unit: "currency" } };
    expect(violated(real)).toContain("working_capital = current_assets − current_liabilities");
  });
});
