/* S1 — deterministic charts from table cells. chartsFromTable is pure: rows in,
   a BrainVisual (or nothing) out, values straight from the cells. No network/model. */
import { describe, it, expect } from "vitest";
import { chartsFromTable } from "@/lib/riko-brain";

const scope = (label: string) => ({ period: { label, explicit: true } }) as any;

describe("S1 — chartsFromTable (conservative: line + top-N bars)", () => {
  it("temporal + measure → LINE, chronological, values from cells", () => {
    const v = chartsFromTable(
      [
        { month: "2025-02", sales_value: 200 },
        { month: "2025-01", sales_value: 100 },
        { month: "2025-03", sales_value: 300 },
      ],
      "fn",
    );
    expect(v).toHaveLength(1);
    expect(v[0].kind).toBe("line");
    expect(v[0].currency).toBe(true);
    expect(v[0].series?.map((s) => s.label)).toEqual(["2025-01", "2025-02", "2025-03"]); // sorted
    expect(v[0].series?.map((s) => s.value)).toEqual([100, 200, 300]);
    expect(v[0].title).toMatch(/by Month/i);
    expect(v[0].title).not.toMatch(/\d/); // title from column names, never a number
  });

  it("categorical + measure → top-N BARS, AGGREGATED per dimension, ranked by magnitude", () => {
    const v = chartsFromTable(
      [
        { product: "A", sales_value: 100 },
        { product: "B", sales_value: 300 },
        { product: "A", sales_value: 50 }, // A merges to 150
      ],
      "fn",
    );
    expect(v).toHaveLength(1);
    expect(v[0].kind).toBe("bars");
    expect(v[0].series).toEqual([
      { label: "B", value: 300 },
      { label: "A", value: 150 },
    ]);
    expect(v[0].title).toMatch(/Sales Value by Product/i);
  });

  it("a lone scalar (single row) → NO chart (it's a stat)", () => {
    expect(chartsFromTable([{ product: "A", sales_value: 100 }], "fn")).toEqual([]);
  });

  it("no summable measure (percent / ids only) → NO chart", () => {
    expect(
      chartsFromTable([{ product: "A", margin_percent: 12 }, { product: "B", margin_percent: 15 }], "fn"),
    ).toEqual([]);
  });

  it("count measure when there's no currency → bars, currency:false", () => {
    const v = chartsFromTable([{ product: "A", quantity_sold: 10 }, { product: "B", quantity_sold: 20 }], "fn");
    expect(v[0].kind).toBe("bars");
    expect(v[0].currency).toBe(false);
    expect(v[0].series?.[0]).toEqual({ label: "B", value: 20 });
  });

  it("caps bars at the top 8 by magnitude", () => {
    const rows = Array.from({ length: 15 }, (_, i) => ({ ledger: `L${i}`, amount: i + 1 }));
    const v = chartsFromTable(rows, "fn");
    expect(v[0].series).toHaveLength(8);
    expect(v[0].series?.[0]).toEqual({ label: "L14", value: 15 }); // biggest first
  });

  it("picks the DOMINANT currency column when several exist", () => {
    // outstanding is larger in magnitude than bill_amount → chart outstanding
    const v = chartsFromTable(
      [
        { party: "X", bill_amount: 10, outstanding_amount: 1000 },
        { party: "Y", bill_amount: 20, outstanding_amount: 2000 },
      ],
      "fn",
    );
    expect(v[0].title).toMatch(/Outstanding Amount by Party/i);
    expect(v[0].series?.[0]).toEqual({ label: "Y", value: 2000 });
  });

  it("appends an explicit period scope to the title", () => {
    const v = chartsFromTable(
      [{ product: "A", sales_value: 100 }, { product: "B", sales_value: 200 }],
      "fn",
      scope("FY 2023-24"),
    );
    expect(v[0].title).toBe("Sales Value by Product (FY 2023-24)");
  });
});
