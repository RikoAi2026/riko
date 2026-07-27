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
import { CO77, GROUND_TRUTH } from "./fixtures";

describe("extract — pure row→value pickers (co-77 ground truth)", () => {
  it("sumClosing Σ's every row's closing (balance_sheet_size = Σ bs_side Assets)", () => {
    expect(sumClosing(CO77.bsAssets)).toBeCloseTo(GROUND_TRUTH.balanceSheetSize, 2);
  });

  it("sumClosingNeg negates a Cr total (net sales reads positive)", () => {
    expect(sumClosingNeg(CO77.salesAccounts)).toBeCloseTo(GROUND_TRUTH.netSales, 2);
  });

  it("bsSideGroup picks a bs_side row by primary_group, signed as returned", () => {
    expect(bsSideGroup("Current Assets")(CO77.bsAssets)).toBeCloseTo(GROUND_TRUTH.currentAssets, 2);
    // Liabilities side comes back negative (Cr)
    expect(bsSideGroup("Current Liabilities")(CO77.bsLiabilities)).toBeCloseTo(-3190287.35, 2);
  });

  it("bsSideGroupAbs returns the positive magnitude (Current Liabilities)", () => {
    expect(bsSideGroupAbs("Current Liabilities")(CO77.bsLiabilities)).toBeCloseTo(
      GROUND_TRUTH.currentLiabilities, 2,
    );
  });

  it("bsSideGroup returns 0 for a group not on the requested side (empty pick, not throw)", () => {
    expect(bsSideGroup("Current Assets")(CO77.bsLiabilities)).toBe(0);
  });

  it("natureClosing / natureClosingNeg filter by nature_of_group", () => {
    expect(natureClosing("Expenses")(CO77.expenses)).toBeCloseTo(GROUND_TRUTH.totalExpenses, 2);
    expect(natureClosingNeg("Income")(CO77.income)).toBeCloseTo(GROUND_TRUTH.totalIncome, 2);
  });

  it("stockClosing reads closing_stock (≥ 0) from the first row", () => {
    expect(stockClosing(CO77.stock)).toBeCloseTo(GROUND_TRUTH.closingStock, 2);
    expect(stockClosing([])).toBe(0);
  });

  it("cashBankClosing sums cash/bank Asset rows only (excludes non-cash)", () => {
    expect(cashBankClosing(CO77.assetsPrimaryGroups)).toBeCloseTo(GROUND_TRUTH.cashPosition, 2);
    // a Bank-OD liability would never appear in an Assets-nature query, but confirm the
    // name filter also ignores non-cash Asset groups
    expect(cashBankClosing([{ primary_group: "Fixed Assets", closing: 99999 }])).toBe(0);
  });
});
