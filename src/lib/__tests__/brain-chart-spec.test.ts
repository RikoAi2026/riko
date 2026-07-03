/* S1.1 (C0) — the chart-spec contract + deterministic binder. Pure: a spec + rows
   in, a BrainVisual (or the tri-state []/null) out, values straight from the cells.
   No network/model. Mirrors the invariants the caller's fallback ladder depends on. */
import { describe, it, expect } from "vitest";
import {
  extractChartSpecs,
  bindChartSpec,
  earnsSupportingChart,
  CHART_SPEC_KINDS,
  type ChartSpec,
} from "@/lib/brain-chart-spec";
import type { BrainVisual } from "@/lib/riko-brain";

const spec = (over: Partial<ChartSpec>): ChartSpec => ({
  table: "query_x",
  role: "primary",
  kind: "bars",
  dimension: "party",
  measure: "sales_value",
  title: "Sales by party",
  ...over,
});

describe("extractChartSpecs — tolerant contract parse", () => {
  it("parses a fenced {charts:[…]} reply, keeps only known tables", () => {
    const raw = '```json\n{"charts":[{"table":"query_x","role":"primary","kind":"bars","dimension":"party","measure":"sales_value","title":"Top parties"},{"table":"UNKNOWN","kind":"line","dimension":"m","measure":"v","title":"x"}]}\n```';
    const r = extractChartSpecs(raw, ["query_x"]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toHaveLength(1);
    expect(r.value[0]).toMatchObject({ table: "query_x", kind: "bars", role: "primary" });
  });

  it("defaults role to primary, drops an entry with a disallowed kind", () => {
    const raw = '{"charts":[{"table":"query_x","kind":"scatter","dimension":"a","measure":"b","title":"t"},{"table":"query_x","kind":"donut","dimension":"a","measure":"b","title":"t"}]}';
    const r = extractChartSpecs(raw, ["query_x"]);
    expect(r.ok && r.value).toHaveLength(1);
    expect(r.ok && r.value[0].role).toBe("primary");
    expect(r.ok && r.value[0].kind).toBe("donut");
  });

  it("drops a non-none spec missing a column name", () => {
    const raw = '{"charts":[{"table":"query_x","kind":"bars","dimension":"party","title":"no measure"}]}';
    const r = extractChartSpecs(raw, ["query_x"]);
    expect(r.ok && r.value).toHaveLength(0);
  });

  it("keeps a kind:none suppression (no columns needed)", () => {
    const raw = '{"charts":[{"table":"query_x","kind":"none"}]}';
    const r = extractChartSpecs(raw, ["query_x"]);
    expect(r.ok && r.value).toHaveLength(1);
    expect(r.ok && r.value[0].kind).toBe("none");
  });

  it("fails cleanly on a reply with no JSON object", () => {
    const r = extractChartSpecs("I could not produce a chart.", ["query_x"]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("no-json");
  });

  it("every allowed kind round-trips", () => {
    for (const kind of CHART_SPEC_KINDS) {
      const raw = JSON.stringify({ charts: [{ table: "query_x", kind, dimension: "a", measure: "b", title: "t" }] });
      const r = extractChartSpecs(raw, ["query_x"]);
      expect(r.ok && r.value).toHaveLength(1);
    }
  });
});

describe("bindChartSpec — values from cells, tri-state return", () => {
  const barRows = [
    { party: "A", sales_value: 100 },
    { party: "B", sales_value: 300 },
    { party: "A", sales_value: 50 }, // A merges to 150
  ];

  it("bars: aggregates per dimension, ranks by magnitude, values from cells", () => {
    const v = bindChartSpec(spec({ kind: "bars" }), barRows);
    expect(v).not.toBeNull();
    expect(v![0].kind).toBe("bars");
    expect(v![0].currency).toBe(true);
    expect(v![0].series).toEqual([
      { label: "B", value: 300 },
      { label: "A", value: 150 },
    ]);
  });

  it("line: sorts the dimension chronologically", () => {
    const v = bindChartSpec(
      spec({ kind: "line", dimension: "month", measure: "sales_value" }),
      [
        { month: "2025-02", sales_value: 200 },
        { month: "2025-01", sales_value: 100 },
        { month: "2025-03", sales_value: 300 },
      ],
    );
    expect(v![0].kind).toBe("line");
    expect(v![0].series?.map((s) => s.label)).toEqual(["2025-01", "2025-02", "2025-03"]);
    expect(v![0].series?.map((s) => s.value)).toEqual([100, 200, 300]);
  });

  it("donut: positive parts only, ranked (composition)", () => {
    const v = bindChartSpec(
      spec({ kind: "donut", dimension: "head", measure: "amount" }),
      [
        { head: "Rent", amount: 400 },
        { head: "Salary", amount: 600 },
        { head: "Refund", amount: -50 }, // negative dropped from a composition
      ],
    );
    expect(v![0].kind).toBe("donut");
    expect(v![0].series).toEqual([
      { label: "Salary", value: 600 },
      { label: "Rent", value: 400 },
    ]);
  });

  it("kind:none → [] (suppression respected, NOT a fallback signal)", () => {
    expect(bindChartSpec(spec({ kind: "none" }), barRows)).toEqual([]);
  });

  it("hallucinated column → null (caller falls back to the deriver)", () => {
    expect(bindChartSpec(spec({ measure: "not_a_column" }), barRows)).toBeNull();
    expect(bindChartSpec(spec({ dimension: "ghost" }), barRows)).toBeNull();
  });

  it("single row → null (a stat, not a chart)", () => {
    expect(bindChartSpec(spec({}), [{ party: "A", sales_value: 100 }])).toBeNull();
  });

  it("single-category dimension → null", () => {
    expect(
      bindChartSpec(spec({}), [
        { party: "A", sales_value: 100 },
        { party: "A", sales_value: 200 },
      ]),
    ).toBeNull();
  });

  it("all-zero measure → null", () => {
    expect(
      bindChartSpec(spec({}), [
        { party: "A", sales_value: 0 },
        { party: "B", sales_value: 0 },
      ]),
    ).toBeNull();
  });

  it("non-numeric measure → null", () => {
    expect(
      bindChartSpec(spec({ measure: "note" }), [
        { party: "A", note: "hi" },
        { party: "B", note: "yo" },
      ]),
    ).toBeNull();
  });

  it("caps bars at the top 8 by magnitude", () => {
    const rows = Array.from({ length: 15 }, (_, i) => ({ party: `L${i}`, sales_value: i + 1 }));
    const v = bindChartSpec(spec({ kind: "bars" }), rows);
    expect(v![0].series).toHaveLength(8);
    expect(v![0].series?.[0]).toEqual({ label: "L14", value: 15 });
  });

  it("a percent measure the LLM chose renders currency:false (the margin-question win)", () => {
    const v = bindChartSpec(
      spec({ kind: "bars", dimension: "product", measure: "gross_margin_percent" }),
      [
        { product: "A", gross_margin_percent: 12 },
        { product: "B", gross_margin_percent: 30 },
      ],
    );
    expect(v![0].currency).toBe(false);
    expect(v![0].series?.[0]).toEqual({ label: "B", value: 30 });
  });

  it("figure-bearing title is stripped; a period scope survives", () => {
    const v = bindChartSpec(spec({ title: "Top parties: ₹1,23,456 (up 71%)" }), barRows);
    expect(v![0].title).not.toMatch(/₹|%|\d[\d,]{3,}/);
    const scoped = bindChartSpec(spec({ title: "FY 2023-24 sales" }), barRows, { scope: "FY 2023-24" });
    expect(scoped![0].title).toContain("2023-24"); // a year is a label, not a figure
  });

  it("empty model title falls back to a derived, scoped title", () => {
    const v = bindChartSpec(spec({ title: "" }), barRows, { scope: "FY 2023-24" });
    expect(v![0].title).toBe("Sales Value by Party (FY 2023-24)");
  });

  it("binding is idempotent (same spec+rows → same visual)", () => {
    const a = bindChartSpec(spec({}), barRows);
    const b = bindChartSpec(spec({}), barRows);
    expect(a).toEqual(b);
  });
});

describe("earnsSupportingChart — the C1.5 insight gate (LLM proposes, data earns)", () => {
  const vis = (kind: BrainVisual["kind"], values: number[]): BrainVisual => ({
    kind,
    title: "t",
    series: values.map((v, i) => ({ label: `L${i}`, value: v })),
  });

  it("bars: concentration fires when a few dominate the total", () => {
    const v = earnsSupportingChart(vis("bars", [800, 100, 50, 50]));
    expect(v.earned).toBe(true);
    expect(v.caption).toMatch(/Top \d+ make up \d+% of the total/);
  });

  it("bars: even spread does NOT fire (no finding)", () => {
    expect(earnsSupportingChart(vis("bars", [100, 100, 100, 100, 100])).earned).toBe(false);
  });

  it("bars: a standout outlier fires when concentration doesn't", () => {
    // one big value among many small ones: top-3 share stays under the concentration
    // floor (~58%), so the outlier branch is what earns it.
    const v = earnsSupportingChart(vis("bars", [300, 40, 40, 40, 40, 40, 40, 40, 40, 40]));
    expect(v.earned).toBe(true);
    expect(v.caption).toMatch(/stands out/);
  });

  it("line: a real trend fires with a direction", () => {
    const up = earnsSupportingChart(vis("line", [100, 200, 300, 500]));
    expect(up.earned).toBe(true);
    expect(up.caption).toMatch(/upward trend/);
    const down = earnsSupportingChart(vis("line", [500, 300, 200, 100]));
    expect(down.caption).toMatch(/downward trend/);
  });

  it("line: a flat series does NOT fire", () => {
    expect(earnsSupportingChart(vis("line", [100, 101, 100, 102])).earned).toBe(false);
  });

  it("donut: concentration fires on a lopsided composition", () => {
    expect(earnsSupportingChart(vis("donut", [700, 200, 60, 40])).earned).toBe(true);
  });

  it("too few points (<3) never fires", () => {
    expect(earnsSupportingChart(vis("bars", [900, 1])).earned).toBe(false);
  });

  it("all-zero series never fires", () => {
    expect(earnsSupportingChart(vis("bars", [0, 0, 0, 0])).earned).toBe(false);
  });

  it("stronger concentration ranks above weaker (strength for the top-2 cap)", () => {
    const strong = earnsSupportingChart(vis("donut", [950, 20, 20, 10])).strength ?? 0;
    const weak = earnsSupportingChart(vis("donut", [650, 200, 100, 50])).strength ?? 0;
    expect(strong).toBeGreaterThan(weak);
  });
});
