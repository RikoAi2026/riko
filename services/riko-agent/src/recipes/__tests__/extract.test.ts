/* extract.ts — the pure row→value pickers.
 *
 * Runs over the SYNTHETIC books (synthetic-company.ts) rather than a real company's recorded
 * rows. What these functions do is pick and sign-correct rows; nothing about that needs real
 * data, and the synthetic figures are round enough that a wrong pick is obvious on sight.
 */

import { describe, it, expect } from "vitest";
import {
  bsSideGroup,
  bsSideGroupAbs,
  cashBankClosing,
  natureClosing,
  natureClosingNeg,
  stockClosing,
  sumClosing,
  sumClosingNeg,
} from "../extract";
import { SYNTH, SYNTH_EXPECT } from "./synthetic-company";

describe("extract — pure row→value pickers", () => {
  it("sumClosing Σ's every row's closing (balance_sheet_size = Σ bs_side Assets)", () => {
    // 5,000,000 fixed + 4,000,000 current
    expect(sumClosing(SYNTH.bsAssets)).toBeCloseTo(SYNTH_EXPECT.balanceSheetSize, 2);
  });

  it("sumClosingNeg negates a Cr total (net sales reads positive)", () => {
    expect(sumClosingNeg(SYNTH.salesAccounts)).toBeCloseTo(8_000_000, 2);
  });

  it("bsSideGroup picks a bs_side row by primary_group, signed as returned", () => {
    expect(bsSideGroup("Current Assets")(SYNTH.bsAssets)).toBeCloseTo(SYNTH_EXPECT.currentAssets, 2);
    // Liabilities side comes back negative (Cr) — the sign is NOT corrected here, which is why
    // recipes reading a liability must use bsSideGroupAbs or negate explicitly.
    expect(bsSideGroup("Current Liabilities")(SYNTH.bsLiabilities)).toBeCloseTo(-2_000_000, 2);
  });

  it("bsSideGroupAbs returns the positive magnitude (Current Liabilities)", () => {
    expect(bsSideGroupAbs("Current Liabilities")(SYNTH.bsLiabilities)).toBeCloseTo(
      SYNTH_EXPECT.currentLiabilities, 2,
    );
  });

  it("bsSideGroup returns 0 for a group not on the requested side (empty pick, not throw)", () => {
    expect(bsSideGroup("Current Assets")(SYNTH.bsLiabilities)).toBe(0);
  });

  it("natureClosing / natureClosingNeg filter by nature_of_group", () => {
    expect(natureClosing("Expenses")(SYNTH.expenses)).toBeCloseTo(7_000_000, 2);
    expect(natureClosingNeg("Income")(SYNTH.income)).toBeCloseTo(10_000_000, 2);
  });

  it("stockClosing reads closing_stock (≥ 0) from the first row", () => {
    expect(stockClosing(SYNTH.stockClosing)).toBeCloseTo(800_000, 2);
    expect(stockClosing([])).toBe(0);
  });

  it("cashBankClosing sums cash/bank Asset rows only (excludes non-cash)", () => {
    expect(cashBankClosing(SYNTH.assetsByGroupClosing)).toBeCloseTo(SYNTH_EXPECT.cashPosition, 2);
    // Confirm the name filter ignores non-cash Asset groups rather than summing everything.
    expect(cashBankClosing([{ primary_group: "Fixed Assets", closing: 99999 }])).toBe(0);
  });
});
