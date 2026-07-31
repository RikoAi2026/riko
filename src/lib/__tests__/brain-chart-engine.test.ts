/* S1.1 (C1) — the chart-engine PURE helpers that feed the LLM call (no network):
   column-role typing, the ChartTableInput builder, and the cache key. The call
   itself (chartPlan) + the runBrain wiring are validated live in the browser stress
   (C2); the binder/extractor are covered by brain-chart-spec.test.ts (C0). */
import { describe, it, expect } from "vitest";
import {
  chartColumnRole,
  chartTableInput,
  chartCacheKey,
  type ChartTableInput,
  type ToolRun,
} from "@/lib/riko-brain";

const run = (over: Partial<ToolRun>): ToolRun =>
  ({ tool: "t", fn: "query_x", args: {}, ms: 1, ok: true, rowCount: 0, title: "T", canonicals: [], ...over }) as ToolRun;

describe("chartColumnRole — types a column for the prompt", () => {
  it("classifies temporal / dimension / measure / other", () => {
    expect(chartColumnRole("month")).toBe("temporal");
    expect(chartColumnRole("cost_centre")).toBe("other"); // not in the name regex — the §7.10 blind spot the LLM fixes
    expect(chartColumnRole("party")).toBe("dimension");
    expect(chartColumnRole("total_sales_amount")).toBe("measure (₹)");
    expect(chartColumnRole("gross_margin_percent")).toBe("measure (%)");
    expect(chartColumnRole("invoice_count")).toBe("measure (count)");
    expect(chartColumnRole("some_id")).toBe("other");
  });
});

describe("chartTableInput — builds the per-table prompt input", () => {
  it("returns null for a lone row (a stat, not a chart)", () => {
    expect(chartTableInput(run({ rows: [{ party: "A", sales_value: 1 }] }))).toBeNull();
  });

  it("returns null when the run has no rows", () => {
    expect(chartTableInput(run({ rows: [] }))).toBeNull();
    expect(chartTableInput(run({ rows: undefined }))).toBeNull();
  });

  it("types the columns and caps sample rows at 3", () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ cost_centre: `C${i}`, abs_amount: i * 10 }));
    const t = chartTableInput(run({ fn: "query_cost_centre_summary", rows }));
    expect(t).not.toBeNull();
    expect(t!.fn).toBe("query_cost_centre_summary");
    expect(t!.sampleRows).toHaveLength(3);
    expect(t!.columns).toEqual([
      { name: "cost_centre", role: "other" },
      { name: "abs_amount", role: "measure (₹)" },
    ]);
  });

  it("unions keys across heterogeneous rows", () => {
    const t = chartTableInput(run({ rows: [{ amount: 1 }, { amount: 2, party: "x" }] }));
    expect(t!.columns.map((c) => c.name).sort()).toEqual(["amount", "party"]);
  });

  it("returns null when NO column is a measure (nothing to chart — C3 gate)", () => {
    // two dimension-only columns, no numeric measure → don't offer this table.
    expect(chartTableInput(run({ rows: [{ party: "A", note: "x" }, { party: "B", note: "y" }] }))).toBeNull();
  });

  it("curated run with an existing digest visual carries an existingChart hint", () => {
    const t = chartTableInput(
      run({
        fn: "get_top_customers_by_sales", // a curated fn (not in GENERIC_FNS)
        rows: [{ party: "A", sales_value: 10 }, { party: "B", sales_value: 20 }],
        visuals: [{ kind: "bars", title: "Top customers by sales" }],
      }),
    );
    expect(t?.existingChart).toBe("bars: Top customers by sales");
  });

  it("generic run does NOT carry an existingChart hint (engine owns its primary)", () => {
    const t = chartTableInput(
      run({
        // Must be a fn that lands in GENERIC_FNS: present in the committed
        // catalog baseline AND not shadowed by a curated ToolDef. Was
        // get_cost_centre_summary, which fell out of the baseline when it was
        // recurated to the chat-surfaced set (123 -> 79, "match live gateway"),
        // leaving this test red on master.
        fn: "get_expenses_by_date_range", // generic fn (schema-driven tier)
        rows: [{ cost_centre: "A", abs_amount: 10 }, { cost_centre: "B", abs_amount: 20 }],
        visuals: [{ kind: "bars", title: "deriver chart" }],
      }),
    );
    expect(t?.existingChart).toBeUndefined();
  });
});

describe("chartCacheKey — stable + sensitive", () => {
  const cols = (names: string[]) => names.map((name) => ({ name, role: "x" }));
  const table = (fn: string, names: string[]): ChartTableInput => ({ fn, purpose: "", columns: cols(names), sampleRows: [] });

  it("is stable across question whitespace/case and column order", () => {
    const a = chartCacheKey("Top parties", [table("query_x", ["party", "sales"])]);
    const b = chartCacheKey("  top   PARTIES ", [table("query_x", ["sales", "party"])]);
    expect(a).toBe(b);
  });

  it("differs when the question changes", () => {
    expect(chartCacheKey("q1", [table("query_x", ["a"])])).not.toBe(chartCacheKey("q2", [table("query_x", ["a"])]));
  });

  it("differs when the table columns change", () => {
    expect(chartCacheKey("q", [table("query_x", ["a"])])).not.toBe(chartCacheKey("q", [table("query_x", ["a", "b"])]));
  });
});
