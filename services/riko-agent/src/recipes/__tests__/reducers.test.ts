/* Recipe reducers over the SHAPES the main synthetic fixture deliberately does not have.
 *
 * golden-synthetic.test.ts pins every recipe against one coherent, healthy, PROFITABLE company.
 * That leaves the awkward shapes untested, and they are the ones where sign conventions actually
 * bite: a company making a LOSS, with NEGATIVE working capital, and with NEGATIVE net worth
 * because accumulated losses have flipped the P&L balance onto the assets side of the sheet.
 *
 * This file used to cover those shapes by asserting against a recording of real company 77. That
 * recording is gone (see synthetic-company.ts for why — per-environment company ids, customer
 * data in git, and a test company that does not represent real users). The SHAPES are what mattered
 * about it, so they are reproduced here with small inline stubs instead.
 */

import { describe, it, expect } from "vitest";
import { evaluateRecipe, type PeriodContext, type RunTool } from "../evaluate";
import { recipeByName } from "../registry";
import type { PrimitiveRow, CoreToolName } from "../../tools/types";

// The stubs below ignore dates except where a test needs opening vs closing, so a single
// PeriodContext exercises every recipe. The RPCs' own date handling is verified live, not here.
const PERIOD: PeriodContext = { from: "2024-04-01", to: "2026-03-31" };

async function evalValue(name: string, runTool: RunTool): Promise<number> {
  const recipe = recipeByName(name);
  if (!recipe) throw new Error(`no recipe ${name}`);
  return (await evaluateRecipe(recipe, PERIOD, runTool, recipeByName)).value;
}

/* ── a distressed company ─────────────────────────────────────────────────────
   Loss-making, illiquid, and insolvent on paper:

     income      600,000  (Cr −600,000)      expenses  900,000  → net LOSS 300,000
     current assets 200,000                  current liabilities 500,000
       → current ratio 0.4, working capital −300,000
     Capital Account −200,000 (Cr) but P&L A/c +500,000 on the ASSETS side (accumulated loss)
       → net worth −300,000

   That last shape is the subtle one: equity spans BOTH balance-sheet sides, because retained
   earnings flip sides once losses exceed capital. shareholders_funds reads the equity groups off
   each side and negates the total once, so a company can correctly report negative net worth. */
const distressed: RunTool = async (tool: CoreToolName, args): Promise<PrimitiveRow[]> => {
  const nature = String(args.nature ?? "").toLowerCase();
  const grain = String(args.grain ?? "");
  if (tool === "get_stock") return [{ closing_stock: 50_000 }];
  // Revenue is a GROUP total (get_group summary → one synthesized TOTAL row), not a Nature, and
  // it is a period FLOW — get_group has no period_net, so it comes off the debit/credit pair.
  // `closing` is a decoy: it carries prior years too, and reading it here would report 900,000.
  if (tool === "get_group" && String(args.group_name ?? "").toLowerCase() === "sales accounts")
    return [{
      party_name: "TOTAL — Sales Accounts (3 ledgers)",
      period_debit: 0, period_credit: 500_000, closing: -900_000,
    }] as unknown as PrimitiveRow[];
  if (tool === "get_nature" && grain === "bs_side") {
    if (nature === "assets") return [
      { primary_group: "Current Assets", closing: 200_000, balance_type: "Dr" },
      { primary_group: "Fixed Assets", closing: 100_000, balance_type: "Dr" },
      { primary_group: "Profit & Loss A/c", closing: 500_000, balance_type: "Dr" }, // accumulated loss
    ] as unknown as PrimitiveRow[];
    if (nature === "liabilities") return [
      { primary_group: "Current Liabilities", closing: -500_000, balance_type: "Cr" },
      { primary_group: "Loans (Liability)", closing: -100_000, balance_type: "Cr" },
      { primary_group: "Capital Account", closing: -200_000, balance_type: "Cr" },
    ] as unknown as PrimitiveRow[];
  }
  // P&L natures are period FLOWS (period_net); `closing` is the running balance and is set
  // higher here on purpose, so a term reading the wrong field fails rather than drifts.
  if (tool === "get_nature" && grain === "nature") {
    if (nature === "income") return [{ nature_of_group: "Income", period_net: -600_000, closing: -1_000_000 }] as unknown as PrimitiveRow[];
    if (nature === "expenses") return [{ nature_of_group: "Expenses", period_net: 900_000, closing: 1_400_000 }] as unknown as PrimitiveRow[];
    if (nature === "purchase accounts") return [{ nature_of_group: "Purchase Accounts", period_net: 300_000, closing: 500_000 }] as unknown as PrimitiveRow[];
  }
  if (tool === "get_nature" && grain === "primary_group") {
    if (nature === "sundry debtors") return [{ primary_group: "Sundry Debtors", closing: 120_000 }] as unknown as PrimitiveRow[];
    if (nature === "sundry creditors") return [{ primary_group: "Sundry Creditors", closing: -400_000 }] as unknown as PrimitiveRow[];
    if (nature === "assets") return [{ primary_group: "Cash and Bank", closing: 30_000 }] as unknown as PrimitiveRow[];
  }
  return [];
};

describe("recipe reducers — a loss-making, illiquid, insolvent company", () => {
  it("net_profit is a LOSS when expenses exceed income", async () => {
    // The negation on Income is what makes this work: a missed negation reports a profit here.
    expect(await evalValue("net_profit", distressed)).toBeCloseTo(-300_000, 2);
  });

  it("net_margin_pct goes negative rather than clamping at zero", async () => {
    expect(await evalValue("net_margin_pct", distressed)).toBeCloseTo(100 * (-300_000 / 500_000), 2);
  });

  it("current_ratio below 1 and working_capital negative", async () => {
    expect(await evalValue("current_ratio", distressed)).toBeCloseTo(0.4, 6);
    expect(await evalValue("working_capital", distressed)).toBeCloseTo(-300_000, 2);
  });

  it("quick_ratio stays at or below current_ratio once stock is removed", async () => {
    const quick = await evalValue("quick_ratio", distressed);
    expect(quick).toBeCloseTo((200_000 - 50_000) / 500_000, 6);
    expect(quick).toBeLessThanOrEqual(await evalValue("current_ratio", distressed));
  });

  it("payables_total reads as a POSITIVE amount owed despite the Cr balance", async () => {
    expect(await evalValue("payables_total", distressed)).toBeCloseTo(400_000, 2);
  });

  it("shareholders_funds is NEGATIVE when accumulated losses exceed capital", async () => {
    // −(Capital −200,000 + P&L A/c on assets +500,000) = −300,000
    expect(await evalValue("shareholders_funds", distressed)).toBeCloseTo(-300_000, 2);
  });

  it("balance_sheet_size sums the whole assets side, accumulated loss included", async () => {
    expect(await evalValue("balance_sheet_size", distressed)).toBeCloseTo(800_000, 2);
  });
});

describe("cogs / gross_profit — Δstock arithmetic (focused stub, open ≠ close)", () => {
  // purchases 100, opening stock 40, closing stock 10 → cogs = 100 + 40 − 10 = 130
  const stub: RunTool = async (tool: CoreToolName, args): Promise<PrimitiveRow[]> => {
    if (tool === "get_nature" && String(args.nature).toLowerCase() === "purchase accounts")
      return [{ period_net: 100, closing: 175 }];
    if (tool === "get_group" && String(args.group_name).toLowerCase() === "sales accounts")
      return [{ period_debit: 0, period_credit: 500, closing: -880 }]; // net sales 500 this period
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
