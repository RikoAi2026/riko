/* GOLDEN RECIPE SNAPSHOT — drift detection for all 28 recipes, over SYNTHETIC books.
 *
 * WHAT THIS TEST IS FOR: recipe bugs are silent. A wrong `reduce` or a mis-wired `extract` returns
 * a plausible number, not an error — nothing crashes, and the figure guard passes it because the
 * value did come from a tool. This pins every recipe's output so an unintended change fails here.
 *
 * WHAT IT IS EXPLICITLY *NOT* FOR: proving a recipe is financially correct. The expected values
 * below were produced by this engine, so they are evidence of CONSISTENCY, not of correctness —
 * a snapshot can only ever say "this is what it did last time". Correctness comes from:
 *   • ../invariants.ts — relationships that must hold for any company (checked here too)
 *   • Admin → Agent → Recipes → Validate — an admin comparing a real company against Tally,
 *     recorded per company/period so it is auditable rather than remembered
 *
 * This replaced a recording of real company 77 on 2026-07-28. See synthetic-company.ts for why:
 * in short, company ids are per-environment (77 on dev, 3 on prod), a regression snapshot has no
 * use for real data, and the recording put a customer's aggregate financials in git permanently.
 *
 * WHEN THIS FAILS: find out which recipe changed and why. Do NOT re-record the numbers to make it
 * pass — re-recording is how a genuine behaviour change gets waved through. Update a value only
 * when you have decided the new arithmetic is right, and say so in the commit.
 */

import { describe, it, expect } from "vitest";
import { evaluateRecipe } from "../evaluate";
import { METRIC_RECIPES, recipeByName } from "../registry";
import { checkInvariants, type Computed } from "../invariants";
import { SYNTH_PERIOD, SYNTH_EXPECT, syntheticRunTool } from "./synthetic-company";

/** Every recipe's value on the synthetic books. Hand-checkable against synthetic-company.ts. */
const EXPECTED: Record<string, number | "not-computable"> = {
  // ── P&L (period) ──
  net_sales: 8_000_000,
  total_income: 10_000_000,
  total_expenses: 7_000_000,
  net_profit: 3_000_000,                 // 10,000,000 − 7,000,000
  net_margin_pct: 37.5,                  // 3,000,000 ÷ 8,000,000
  cogs: 4_300_000,                       // purchases 4,500,000 + opening stock 600,000 − closing 800,000
  gross_profit: 3_700_000,               // 8,000,000 − 4,300,000
  gross_margin_pct: 46.25,               // 3,700,000 ÷ 8,000,000
  tax_expense: 150_000,
  operating_expenses: 3_000_000,
  pat: 3_000_000,
  pbt: 3_150_000,                        // 3,000,000 + 150,000 tax added back

  // ── working capital (point-in-time) ──
  current_assets: 4_000_000,
  current_liabilities: 2_000_000,
  current_ratio: 2,                      // 4,000,000 ÷ 2,000,000
  quick_ratio: 1.6,                      // (4,000,000 − 800,000) ÷ 2,000,000
  working_capital: 2_000_000,
  receivables_total: 2_000_000,
  payables_total: 1_200_000,
  closing_stock: 800_000,
  cash_position: 1_200_000,

  // ── cash rate metrics: cash falls 1,800,000 → 1,200,000 over the FY ──
  monthly_net_burn: 50_034.246575,       // 600,000 ÷ (365 ÷ 30.44) months
  cash_runway: 730,                      // 1,200,000 ÷ monthly burn, in days

  // ── balance sheet / capital structure ──
  balance_sheet_size: 9_000_000,         // 5,000,000 fixed + 4,000,000 current
  shareholders_funds: 4_000_000,
  total_debt: 3_000_000,
  net_fixed_assets: 5_000_000,
  debt_to_equity: 0.75,                  // 3,000,000 ÷ 4,000,000
};

const resolve = (n: string) => recipeByName(n);

describe("golden recipe snapshot (synthetic books)", () => {
  it("covers every recipe in the registry — a new recipe must be added here", () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(METRIC_RECIPES.map((r) => r.name).sort());
  });

  for (const [name, want] of Object.entries(EXPECTED)) {
    it(`${name} still computes the same value`, async () => {
      const recipe = recipeByName(name);
      expect(recipe, `${name} missing from the registry`).toBeTruthy();
      const got = await evaluateRecipe(recipe!, SYNTH_PERIOD, syntheticRunTool(), resolve);

      if (want === "not-computable") {
        // Must STAY undefined — silently returning a number here means a guard regressed.
        expect(got.notComputable, `${name} should be not-computable`).toBeTruthy();
      } else {
        expect(got.notComputable, `${name} unexpectedly became not-computable`).toBeUndefined();
        expect(Number(got.value.toFixed(6)), name).toBe(want);
      }
    });
  }

  it("the headline figures match the ones documented in the fixture", async () => {
    const v = async (n: string) => (await evaluateRecipe(recipeByName(n)!, SYNTH_PERIOD, syntheticRunTool(), resolve)).value;
    expect(await v("current_ratio")).toBe(SYNTH_EXPECT.currentRatio);
    expect(await v("quick_ratio")).toBe(SYNTH_EXPECT.quickRatio);
    expect(await v("working_capital")).toBe(SYNTH_EXPECT.workingCapital);
    expect(await v("balance_sheet_size")).toBe(SYNTH_EXPECT.balanceSheetSize);
    expect(await v("net_profit")).toBe(SYNTH_EXPECT.netProfit);
    expect(await v("cash_position")).toBe(SYNTH_EXPECT.cashPosition);
  });

  it("every invariant holds on the fixture — synthetic data must be COHERENT, not just fixed", async () => {
    // A fixture that violates an invariant is a broken fixture: it would pin wrong arithmetic and
    // make the golden test defend the bug forever after.
    const computed: Computed = {};
    for (const r of METRIC_RECIPES) {
      const k = await evaluateRecipe(r, SYNTH_PERIOD, syntheticRunTool(), resolve);
      computed[r.name] = k.notComputable
        ? { notComputable: k.notComputable, unit: k.unit }
        : { value: k.value, unit: k.unit };
    }
    const rep = checkInvariants(computed);
    expect(rep.violations, rep.violations.map((x) => `${x.invariant}: ${x.detail}`).join("; ")).toEqual([]);
    // Nothing should skip: the fixture is designed to make every rule applicable.
    expect(rep.skipped, `unexpectedly skipped: ${rep.skipped.join(", ")}`).toEqual([]);
    expect(rep.checked).toBeGreaterThanOrEqual(19);
  });

  it("uses only the data the fixture models — an unmodelled call throws rather than returning 0", async () => {
    const seen = new Set<string>();
    const rt = syntheticRunTool(seen);
    for (const r of METRIC_RECIPES) await evaluateRecipe(r, SYNTH_PERIOD, rt, resolve);
    // Pinned so a recipe that starts reading a DIFFERENT primitive/grain fails loudly here.
    expect([...seen].sort()).toEqual([
      // Revenue reads the Sales Accounts GROUP (get_group), not a Nature — see registry.ts T.netSales.
      "get_group|summary|sales accounts|closing",
      "get_nature|bs_side|assets|closing",
      "get_nature|bs_side|liabilities|closing",
      "get_nature|nature|expenses|closing",
      "get_nature|nature|income|closing",
      "get_nature|nature|purchase accounts|closing",
      "get_nature|primary_group|assets|closing",
      "get_nature|primary_group|assets|opening",
      "get_nature|primary_group|current tax|closing",
      "get_nature|primary_group|indirect expenses|closing",
      "get_nature|primary_group|sundry creditors|closing",
      "get_nature|primary_group|sundry debtors|closing",
      "get_stock|||closing",
      "get_stock|||opening",
    ]);
  });
});
