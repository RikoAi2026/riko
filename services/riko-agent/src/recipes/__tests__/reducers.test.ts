import { describe, it, expect } from "vitest";
import { evaluateRecipe, type PeriodContext, type RunTool } from "../evaluate";
import { recipeByName } from "../registry";
import type { PrimitiveRow, CoreToolName } from "../../tools/types";
import { GROUND_TRUTH, co77RunTool } from "./fixtures";

// The stub serves fixtures by (tool, nature, grain) and ignores dates, so a single
// PeriodContext exercises every recipe; the RPC's own date handling is verified live,
// not here. This test proves the recipe WIRING + reduce tie to Tally ground truth.
const PERIOD: PeriodContext = { from: "2024-04-01", to: "2026-03-31" };

async function evalValue(name: string, runTool: RunTool = co77RunTool()): Promise<number> {
  const recipe = recipeByName(name);
  if (!recipe) throw new Error(`no recipe ${name}`);
  return (await evaluateRecipe(recipe, PERIOD, runTool)).value;
}

describe("recipe reducers — tie to co-77 Tally ground truth", () => {
  it("net_sales = −closing of Sales Accounts (₹9.23Cr)", async () => {
    expect(await evalValue("net_sales")).toBeCloseTo(GROUND_TRUTH.netSales, 2);
  });
  it("total_income (₹9.42Cr)", async () => {
    expect(await evalValue("total_income")).toBeCloseTo(GROUND_TRUTH.totalIncome, 2);
  });
  it("total_expenses (₹12.26Cr, Dr+)", async () => {
    expect(await evalValue("total_expenses")).toBeCloseTo(GROUND_TRUTH.totalExpenses, 2);
  });
  it("net_profit = income − expenses (net LOSS ₹2.84Cr)", async () => {
    expect(await evalValue("net_profit")).toBeCloseTo(GROUND_TRUTH.netProfit, 2);
    expect(await evalValue("net_profit")).toBeLessThan(0);
  });
  it("net_margin_pct (≈ −30.8%)", async () => {
    expect(await evalValue("net_margin_pct")).toBeCloseTo(
      100 * (GROUND_TRUTH.netProfit / GROUND_TRUTH.netSales), 2,
    );
  });
  it("current_assets (₹19.39L)", async () => {
    expect(await evalValue("current_assets")).toBeCloseTo(GROUND_TRUTH.currentAssets, 2);
  });
  it("current_liabilities (₹31.90L, abs of Cr)", async () => {
    expect(await evalValue("current_liabilities")).toBeCloseTo(GROUND_TRUTH.currentLiabilities, 2);
  });
  it("current_ratio = CA/CL ≈ 0.61", async () => {
    expect(await evalValue("current_ratio")).toBeCloseTo(0.61, 2);
  });
  it("quick_ratio = (CA−stock)/CL ≈ 0.51", async () => {
    expect(await evalValue("quick_ratio")).toBeCloseTo(GROUND_TRUTH.quickRatio, 3);
  });
  it("working_capital = CA − CL (negative)", async () => {
    expect(await evalValue("working_capital")).toBeCloseTo(GROUND_TRUTH.workingCapital, 2);
  });
  it("receivables_total (Sundry Debtors ₹8.67L)", async () => {
    expect(await evalValue("receivables_total")).toBeCloseTo(GROUND_TRUTH.receivables, 2);
  });
  it("payables_total (Sundry Creditors ₹34.27L, abs of Cr)", async () => {
    expect(await evalValue("payables_total")).toBeCloseTo(GROUND_TRUTH.payables, 2);
  });
  it("closing_stock (₹3.10L, exact)", async () => {
    expect(await evalValue("closing_stock")).toBeCloseTo(GROUND_TRUTH.closingStock, 2);
  });
  it("balance_sheet_size = det. Σ of bs_side Assets rows (₹2.85Cr)", async () => {
    expect(await evalValue("balance_sheet_size")).toBeCloseTo(GROUND_TRUTH.balanceSheetSize, 2);
  });
  it("cash_position = Σ Asset cash/bank groups, excludes OD (₹5.60L)", async () => {
    expect(await evalValue("cash_position")).toBeCloseTo(GROUND_TRUTH.cashPosition, 2);
  });
});

describe("cogs / gross_profit — Δstock arithmetic (focused stub, open ≠ close)", () => {
  // purchases 100, opening stock 40, closing stock 10 → cogs = 100 + 40 − 10 = 130
  const stub: RunTool = async (tool: CoreToolName, args): Promise<PrimitiveRow[]> => {
    if (tool === "get_nature" && String(args.nature).toLowerCase() === "purchase accounts")
      return [{ closing: 100 }];
    if (tool === "get_nature" && String(args.nature).toLowerCase() === "sales accounts")
      return [{ closing: -500 }]; // net sales 500
    if (tool === "get_stock") {
      // period_open → to_date is the day before PERIOD.from; period → PERIOD.to
      return String(args.to_date) < PERIOD.from ? [{ closing_stock: 40 }] : [{ closing_stock: 10 }];
    }
    return [];
  };
  it("cogs = purchases + opening − closing", async () => {
    expect(await evalValue("cogs", stub)).toBeCloseTo(130, 6);
  });
  it("gross_profit = net_sales − cogs", async () => {
    expect(await evalValue("gross_profit", stub)).toBeCloseTo(500 - 130, 6);
  });
  it("gross_margin_pct = 100 · gp / sales", async () => {
    expect(await evalValue("gross_margin_pct", stub)).toBeCloseTo(100 * (370 / 500), 6);
  });
});
