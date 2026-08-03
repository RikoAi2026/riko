import { describe, it, expect } from "vitest";
import { METRIC_RECIPES, recipeByName, recipeNames } from "../registry";
import { CORE_TOOL_NAMES } from "../../tools/primitives";
import { evaluateRecipe, type RunTool } from "../evaluate";
import { reduceFnOf } from "../spec";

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

  it("every ref points to an existing recipe (no dangling composite)", () => {
    for (const r of METRIC_RECIPES)
      for (const target of Object.values(r.refs ?? {}))
        expect(recipeByName(target), `${r.name} → ${target}`).toBeDefined();
  });

  it("reduce reads ONLY declared term/ref keys (no undeclared/typo'd input)", () => {
    for (const r of METRIC_RECIPES) {
      const declared = new Set([...Object.keys(r.terms), ...Object.keys(r.refs ?? {})]);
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
      expect(() => reduceFnOf(r)(probe as Record<string, number>)).not.toThrow();
      expect(Number.isFinite(reduceFnOf(r)(probe as Record<string, number>))).toBe(true);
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

  // Golden values captured live from co-77 (dev-RDS 2026-07-23). Stubbed here so the
  // sign/rollup/ref-composition logic is regression-locked without a DB.
  describe("P&L peel-back + capital structure — co-77 golden values", () => {
    const period = { from: "2025-04-01", to: "2026-03-31" };
    // Balance-sheet-truth rows (bs_side), as returned live for co-77. Note P&L A/c (the
    // accumulated LOSS) lands on the ASSETS side and must reduce equity.
    const BS: Record<string, { primary_group: string; closing: number }[]> = {
      Liabilities: [
        { primary_group: "Capital Account", closing: -19319644.06 }, // rolls up reserves
        { primary_group: "Current Liabilities", closing: -3190287.35 },
        { primary_group: "Investments", closing: -135028.09 },
        { primary_group: "Loans (Liability)", closing: -5816355.66 },
      ],
      Assets: [
        { primary_group: "Branch / Divisions", closing: 6369618.23 },
        { primary_group: "Current Assets", closing: 1939478.27 },
        { primary_group: "Fixed Assets", closing: 19836.37 },
        { primary_group: "Suspense A/c", closing: 0 },
        { primary_group: "Profit & Loss A/c", closing: 20135431.47 }, // accumulated loss
      ],
    };
    /* P&L / group-grain single values, Dr-positive (Cr negative as Tally stores). Served as the
       PERIOD MOVEMENT, which is what every P&L term reads — `closing` is a running balance and
       means something else (see extract.ts). The `closing` below is a deliberate decoy at double
       the flow: a term that regresses to the running balance fails here instead of silently
       changing every P&L answer. */
    const PL: Record<string, number[]> = {
      "Current Tax": [746830.34],
      "Indirect Expenses": [99822194.91],
      Income: [-94342098.43],
      Expenses: [122733087.89],
    };
    const runTool: RunTool = async (_tool, args) => {
      if (args.grain === "bs_side") return BS[String(args.nature)] ?? [];
      return (PL[String(args.nature ?? "")] ?? []).map((period_net) => ({ period_net, closing: period_net * 2 }));
    };
    const val = async (name: string) => (await evaluateRecipe(recipeByName(name)!, period, runTool)).value;

    it("tax / opex / fixed assets read straight (Dr → positive)", async () => {
      expect(await val("tax_expense")).toBeCloseTo(746830.34, 2);
      expect(await val("operating_expenses")).toBeCloseTo(99822194.91, 2);
      expect(await val("net_fixed_assets")).toBeCloseTo(19836.37, 2); // bs_side Fixed Assets
    });
    it("equity nets retained earnings across BOTH sides → negative net worth for co-77", async () => {
      // −(Capital −19,319,644.06 [liab] + P&L A/c +20,135,431.47 [asset]) = −815,787.41
      expect(await val("shareholders_funds")).toBeCloseTo(-815787.41, 2);
    });
    it("debt = Loans (Liability) rollup (bs_side), positive magnitude", async () => {
      expect(await val("total_debt")).toBeCloseTo(5816355.66, 2);
    });
    it("PAT = income − expenses; PBT = PAT + tax (ref composition)", async () => {
      expect(await val("pat")).toBeCloseTo(-28390989.46, 2);
      expect(await val("pbt")).toBeCloseTo(-27644159.12, 2);
    });
    it("debt_to_equity composes two recipes → ratio (negative on negative equity)", async () => {
      expect(await val("debt_to_equity")).toBeCloseTo(5816355.66 / -815787.41, 2);
    });
  });

  it("reduce is pure — safeDiv guards zero denominators (no NaN/Infinity)", () => {
    // all terms + refs zero → ratios must be finite (0), never NaN/Infinity
    for (const r of METRIC_RECIPES) {
      const keys = [...Object.keys(r.terms), ...Object.keys(r.refs ?? {})];
      const zeros = Object.fromEntries(keys.map((k) => [k, 0]));
      expect(Number.isFinite(reduceFnOf(r)(zeros))).toBe(true);
    }
  });
});
