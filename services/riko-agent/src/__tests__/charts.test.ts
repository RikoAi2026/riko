import { describe, it, expect } from "vitest";
import { bindChartSpec, bindCharts } from "../charts";
import { TableRegistry } from "../tables";

function tablesWith(tool: string, rows: Record<string, unknown>[]): { reg: TableRegistry; id: string } {
  const reg = new TableRegistry();
  const t = reg.add(tool, rows);
  return { reg, id: t.id };
}

describe("chart binder — values only from cells (never model-supplied)", () => {
  it("binds a line chart from monthly rows, chronologically", () => {
    const { reg, id } = tablesWith("get_voucher", [
      { grp: "2024-05", total_value: 1299457.88 },
      { grp: "2024-04", total_value: 1677132.83 },
      { grp: "2024-06", total_value: 1107495.8 },
    ]);
    const out = bindChartSpec({ table: id, kind: "line", dimension: "grp", measure: "total_value" }, reg);
    expect(out).not.toBeNull();
    expect(out![0].kind).toBe("line");
    expect(out![0].series.map((s) => s.label)).toEqual(["2024-04", "2024-05", "2024-06"]); // sorted
    expect(out![0].series[0].value).toBeCloseTo(1677132.83, 2); // straight from the cell
    expect(out![0].currency).toBe(true);
  });

  it("binds top-N bars ranked by magnitude", () => {
    const { reg, id } = tablesWith("get_group", [
      { party_name: "Buy More", closing: 572376.72 },
      { party_name: "Scale Global", closing: 376963.26 },
      { party_name: "Klub Works", closing: 342054.81 },
    ]);
    const out = bindChartSpec({ table: id, kind: "bars", dimension: "party_name", measure: "closing" }, reg);
    expect(out![0].series[0].label).toBe("Buy More");
  });

  it("returns null for a hallucinated column (caller drops the chart)", () => {
    const { reg, id } = tablesWith("get_group", [{ party_name: "A", closing: 1 }, { party_name: "B", closing: 2 }]);
    expect(bindChartSpec({ table: id, kind: "bars", dimension: "party_name", measure: "nonexistent" }, reg)).toBeNull();
  });

  it("returns null for an unknown table id", () => {
    const reg = new TableRegistry();
    expect(bindChartSpec({ table: "t99", kind: "bars", dimension: "x", measure: "y" }, reg)).toBeNull();
  });

  it("kind 'none' suppresses (empty, not null)", () => {
    const { reg, id } = tablesWith("get_group", [{ a: 1 }, { a: 2 }]);
    expect(bindChartSpec({ table: id, kind: "none", dimension: "", measure: "" }, reg)).toEqual([]);
  });

  it("percent measure renders non-currency", () => {
    const { reg, id } = tablesWith("get_x", [
      { name: "A", margin_percent: 12 }, { name: "B", margin_percent: 30 },
    ]);
    const out = bindChartSpec({ table: id, kind: "bars", dimension: "name", measure: "margin_percent" }, reg);
    expect(out![0].currency).toBe(false);
  });

  it("orders temporal bars chronologically (not by magnitude) — the monthly-trend fix", () => {
    const { reg, id } = tablesWith("get_voucher", [
      { grp: "2024-06", total_value: 1107495 },
      { grp: "2024-04", total_value: 1677133 },
      { grp: "2025-01", total_value: 1175899 },
      { grp: "2024-05", total_value: 1299457 },
    ]);
    const out = bindChartSpec({ table: id, kind: "bars", dimension: "grp", measure: "total_value" }, reg);
    expect(out![0].series.map((s) => s.label)).toEqual(["2024-04", "2024-05", "2024-06", "2025-01"]); // chronological
    expect(out![0].title).toBe("Total Value by month"); // not "by Grp"
  });

  it("drops a generic dimension name from the fallback title (Grp)", () => {
    const { reg, id } = tablesWith("get_x", [{ grp: "A", total_value: 10 }, { grp: "B", total_value: 20 }]);
    const out = bindChartSpec({ table: id, kind: "bars", dimension: "grp", measure: "total_value" }, reg);
    expect(out![0].title).toBe("Total Value"); // "by Grp" dropped
  });

  it("bindCharts drops invalid specs and keeps valid ones", () => {
    const { reg, id } = tablesWith("get_voucher", [
      { grp: "2024-04", total_value: 100 }, { grp: "2024-05", total_value: 200 },
    ]);
    const out = bindCharts(
      [
        { table: id, kind: "line", dimension: "grp", measure: "total_value" },
        { table: "t99", kind: "bars", dimension: "x", measure: "y" }, // invalid → dropped
      ],
      reg,
    );
    expect(out.length).toBe(1);
  });
});
