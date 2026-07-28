/* Text hygiene. Every case below is taken from a REAL narrative or step_intent captured on
   dev-RDS 2026-07-27, not invented. */

import { describe, it, expect } from "vitest";
import { stripRefs, stepHeadline } from "../text";

describe("stripRefs — internal ids must not reach the user", () => {
  it("removes cell refs (10 real runs had these)", () => {
    expect(stripRefs("Net sales: ₹4,97,21,671 (c1) - Gross profit: ₹3,36,93,515 (c3)"))
      .toBe("Net sales: ₹4,97,21,671 - Gross profit: ₹3,36,93,515");
  });

  it("removes the 'table tN' form the user reported", () => {
    expect(stripRefs("Other Marketing & Advertisement — ₹2,13,82,251 (table t11)"))
      .toBe("Other Marketing & Advertisement — ₹2,13,82,251");
    expect(stripRefs("- Voucher #1 (table t21) - Voucher #5 (table t19)"))
      .toBe("- Voucher #1 - Voucher #5");
  });

  it("removes bare table refs and a literal (table)", () => {
    expect(stripRefs("Total Expenses (P&L): ₹12,27,33,087.89 (t1)")).toBe("Total Expenses (P&L): ₹12,27,33,087.89");
    expect(stripRefs("see the breakdown (table)")).toBe("see the breakdown");
  });

  it("removes multi-id and 'cell' forms", () => {
    expect(stripRefs("Working capital (c1, c2) is negative")).toBe("Working capital is negative");
    expect(stripRefs("Cash ₹5,59,740 (cell c4) as of March")).toBe("Cash ₹5,59,740 as of March");
  });

  it("tidies the punctuation a stripped ref leaves behind", () => {
    expect(stripRefs("Net profit was ₹-1,10,59,487 (c5) .")).toBe("Net profit was ₹-1,10,59,487.");
    expect(stripRefs("Sales ₹1,00,000 (c1) , down from last year")).toBe("Sales ₹1,00,000, down from last year");
  });

  it("NEVER touches the figures — the guard depends on them surviving verbatim", () => {
    const s = "Current ratio 0.61 (c2) from ₹19,39,478 (c3) ÷ ₹31,90,287 (c4)";
    const out = stripRefs(s);
    for (const fig of ["0.61", "₹19,39,478", "₹31,90,287"]) expect(out).toContain(fig);
  });

  it("leaves clean prose byte-identical, and is idempotent", () => {
    const clean = "Your best month was January 2021, with ₹42,86,557 in sales.";
    expect(stripRefs(clean)).toBe(clean);
    expect(stripRefs(stripRefs("Sales ₹5 (c1)"))).toBe(stripRefs("Sales ₹5 (c1)"));
  });

  it("does not eat legitimate parentheses", () => {
    for (const s of [
      "Total Expenses (P&L) rose",
      "FY 2021-22 (Apr 2021 – Mar 2022)",
      "Quick Ratio (Acid Test) is 0.51",
      "(excludes bank overdraft)",
    ]) expect(stripRefs(s)).toBe(s);
  });
});

describe("stepHeadline — the trail must read as short step descriptions", () => {
  it("drops a markdown table and takes the prose above it", () => {
    const raw = "Let me total the income and expenses.\n\n| Metric | Value |\n|---|---|\n| **Total Income** | ₹8,78,45,502 |";
    expect(stepHeadline(raw)).toBe("Let me total the income and expenses.");
  });

  it("skips a leading heading rather than showing it", () => {
    expect(stepHeadline("## Business Health Snapshot\n\nChecking your profitability first."))
      .toBe("Checking your profitability first.");
  });

  it("takes only the FIRST sentence of a long ramble (real 3002-char case)", () => {
    const raw = "You're absolutely right — I need to strictly use only the figures returned by the tools. " +
      "Let me fetch the exact displays from the tool results and rebuild the narrative with only grounded numbers. " +
      "## Business Health Assessment";
    const h = stepHeadline(raw);
    expect(h).toBe("You're absolutely right — I need to strictly use only the figures returned by the tools.");
    expect(h.length).toBeLessThanOrEqual(150);
  });

  it("caps an over-long single sentence on a word boundary", () => {
    const raw = "I am now going to check every single one of the twenty five salary related ledger entries " +
      "in order to confirm that the totals reconcile against both of the previous tool calls exactly";
    const h = stepHeadline(raw);
    expect(h.length).toBeLessThanOrEqual(151);
    expect(h.endsWith("…")).toBe(true);
    expect(h).not.toMatch(/\s…$/);          // no space before the ellipsis
    expect(raw).toContain(h.slice(0, -1));  // a clean prefix, not mid-word
  });

  it("strips emphasis and internal ids from the headline", () => {
    expect(stepHeadline("Checking **net sales** for the year (c1)")).toBe("Checking net sales for the year");
  });

  it("returns empty when there is nothing but a table — caller emits no headline", () => {
    expect(stepHeadline("| a | b |\n|---|---|\n| 1 | 2 |")).toBe("");
    expect(stepHeadline("")).toBe("");
    expect(stepHeadline("   \n  \n")).toBe("");
  });

  it("does not split a sentence on a decimal point", () => {
    expect(stepHeadline("The ratio came to 0.61 which is low.")).toBe("The ratio came to 0.61 which is low.");
  });

  it("leaves a short, already-good headline exactly as-is", () => {
    const good = "I'll compute your cash position and monthly expenses to estimate your runway.";
    expect(stepHeadline(good)).toBe(good);
  });
});
