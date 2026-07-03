import { describe, it, expect } from "vitest";
import { extractJsonObject, normalizePlannerOutput, extractPlannerOutput } from "@/lib/brain-planner";

describe("extractJsonObject", () => {
  it("pulls a bare object", () => {
    const r = extractJsonObject('{"tools":[]}');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toEqual({ tools: [] });
  });

  it("unwraps a ```json fence", () => {
    const r = extractJsonObject('here you go:\n```json\n{"conceptual":true}\n```\nhope that helps');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toEqual({ conceptual: true });
  });

  it("ignores leading prose and trailing commentary", () => {
    const r = extractJsonObject('Sure! {"tools":[{"name":"cash_position"}]} — let me know.');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toMatchObject({ tools: [{ name: "cash_position" }] });
  });

  it("brace-matches through nested objects and braces inside strings", () => {
    const raw = '{"a":{"b":1},"note":"has a } brace"}';
    const r = extractJsonObject(raw);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toEqual({ a: { b: 1 }, note: "has a } brace" });
  });

  it("reports no-json when there is no object", () => {
    expect(extractJsonObject("I cannot help with that.")).toEqual({ ok: false, reason: "no-json" });
    expect(extractJsonObject("")).toEqual({ ok: false, reason: "no-json" });
  });

  it("reports invalid-json on a malformed object", () => {
    const r = extractJsonObject('{"tools": [oops]}');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("invalid-json");
  });
});

describe("normalizePlannerOutput", () => {
  it("normalizes a minimal {tools:[{name}]} with sensible defaults", () => {
    const r = normalizePlannerOutput({ tools: [{ name: "cash_position" }] }, "what's my cash?");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.tools).toEqual([{ name: "cash_position" }]);
    expect(r.value.standaloneQuestion).toBe("what's my cash?"); // falls back to question
    expect(r.value.aspects).toEqual([]);
    expect(r.value.uncovered).toEqual([]);
    expect(r.value.kbQuery).toBeNull(); // pure data
    expect(r.value.conceptual).toBe(false);
  });

  it("rejects a non-object → triggers the retry", () => {
    expect(normalizePlannerOutput([1, 2, 3], "q")).toEqual({ ok: false, reason: "not-object" });
    expect(normalizePlannerOutput("nope", "q")).toEqual({ ok: false, reason: "not-object" });
    expect(normalizePlannerOutput(null, "q")).toEqual({ ok: false, reason: "not-object" });
  });

  it("treats a genuine {tools:[]} as VALID (honest empty plan), not a retry", () => {
    const r = normalizePlannerOutput({ tools: [], conceptual: false }, "what is my current ratio?");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.tools).toEqual([]);
  });

  it("drops tool entries with no name", () => {
    const r = normalizePlannerOutput({ tools: [{ name: "sales_total" }, { input: {} }, { name: "" }] }, "q");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.tools.map((t) => t.name)).toEqual(["sales_total"]);
  });

  it("derives uncovered from none/empty aspects and unions explicit uncovered", () => {
    const r = normalizePlannerOutput({
      tools: [{ name: "money_flow" }],
      aspects: [
        { aspect: "cost composition", tools: ["money_flow"], coverage: "full" },
        { aspect: "profit optimization", tools: [], coverage: "none" },
        { aspect: "quality", tools: [] }, // coverage omitted → inferred none
      ],
      uncovered: ["quality"],
    }, "best cost structure?");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.uncovered.sort()).toEqual(["profit optimization", "quality"]);
    expect(r.value.aspects.find((a) => a.aspect === "quality")?.coverage).toBe("none");
  });

  it("defaults kbQuery to the standalone question when conceptual and omitted", () => {
    const r = normalizePlannerOutput({ tools: [], conceptual: true, standaloneQuestion: "what is a current ratio?" }, "raw");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.kbQuery).toBe("what is a current ratio?");
  });

  it("honours an explicit kbQuery string and an explicit null", () => {
    const set = normalizePlannerOutput({ tools: [], conceptual: true, kbQuery: "gst rate on soap" }, "q");
    if (set.ok) expect(set.value.kbQuery).toBe("gst rate on soap");
    const nulled = normalizePlannerOutput({ tools: [{ name: "sales_total" }], kbQuery: null }, "q");
    if (nulled.ok) expect(nulled.value.kbQuery).toBeNull();
  });

  it("passes through for_each and compare", () => {
    const r = normalizePlannerOutput({
      tools: [{ name: "stock_ranking", for_each: { from: "top_customers", take: 5 } }],
      compare: { base: "FY 2024-25", vs: "FY 2023-24" },
    }, "q");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.tools[0].for_each).toEqual({ from: "top_customers", take: 5 });
    expect(r.value.compare).toEqual({ base: "FY 2024-25", vs: "FY 2023-24" });
  });
});

describe("extractPlannerOutput — extract + normalize, the llmPlan entry", () => {
  it("returns ok for a fenced, prose-wrapped reply", () => {
    const raw = 'Plan:\n```json\n{"standaloneQuestion":"total sales FY23-24","tools":[{"name":"sales_total","input":{"start_date":"2023-04-01","end_date":"2024-03-31"}}],"conceptual":false}\n```';
    const r = extractPlannerOutput(raw, "total sales last year");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.tools[0].name).toBe("sales_total");
      expect(r.value.standaloneQuestion).toBe("total sales FY23-24");
    }
  });

  it("returns ok:false (→ retry) when the reply carries no JSON", () => {
    const r = extractPlannerOutput("I'm not able to plan that.", "q");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("no-json");
  });
});
