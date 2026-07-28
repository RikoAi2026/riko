/* §5 E2 — bounded re-plan decision logic. Pure functions off riko-brain — no
   network, no model. Covers the OBSERVABLE triggers (tool miss / planner punt) and,
   critically, the non-triggers that must decline FAST without a second router call. */
import { describe, it, expect } from "vitest";
import { decideMissReplan, isPlannerPunt, type ToolRun, type CanonicalValue } from "@/lib/riko-brain";

const canon = (value: number): CanonicalValue => ({
  label: "l", source: "s", value, formatted: "x", kind: "currency",
});

const run = (over: Partial<ToolRun> = {}): ToolRun => ({
  tool: "t", fn: "fn", args: {}, ms: 1, ok: true, rowCount: 0, canonicals: [], title: "T", ...over,
});

const withData = (over: Partial<ToolRun> = {}) => run({ canonicals: [canon(100)], rowCount: 1, ...over });
const empty = (over: Partial<ToolRun> = {}) => run({ canonicals: [canon(0)], ...over }); // no rows, all-zero

// isPlannerPunt takes a structurally-minimal plan (it only reads tools.length +
// flags), so we cast a tiny fake — no real ToolDef needed.
const plan = (over: { tools?: unknown[]; conceptual?: boolean; action?: unknown } = {}) =>
  ({ tools: over.tools ?? [], conceptual: over.conceptual ?? false, action: over.action } as any);

describe("E2 — decideMissReplan (tool-miss trigger)", () => {
  it("re-plans when a PRIMARY tool errored", () => {
    const d = decideMissReplan([run({ tool: "sales_total", ok: false })]);
    expect(d).toMatchObject({ replan: true, reason: "error", failedTools: ["sales_total"] });
  });

  it("re-plans an EMPTY primary when ANOTHER tool has data for the window", () => {
    const d = decideMissReplan([
      empty({ tool: "party_sales" }),
      withData({ tool: "sales_total" }),
    ]);
    expect(d).toMatchObject({ replan: true, reason: "empty", failedTools: ["party_sales"] });
  });

  it("re-plans an empty primary when a COMPANION (not primary) carries the window's data", () => {
    const d = decideMissReplan([
      empty({ tool: "profit_loss" }),
      withData({ tool: "expense_heads", isCompanion: true }),
    ]);
    expect(d.replan).toBe(true);
    expect(d.reason).toBe("empty");
  });

  it("does NOT re-plan when the WHOLE plan is empty (genuine no-data → decline fast)", () => {
    const d = decideMissReplan([empty({ tool: "sales_total" }), empty({ tool: "monthly_sales" })]);
    expect(d.replan).toBe(false);
  });

  it("does NOT re-plan when every primary returned data (happy path)", () => {
    const d = decideMissReplan([withData({ tool: "sales_total" })]);
    expect(d.replan).toBe(false);
  });

  it("does NOT re-plan when there are no primaries at all (conceptual / tool-less)", () => {
    expect(decideMissReplan([]).replan).toBe(false);
    // a lone comparison/companion run is not a primary
    expect(decideMissReplan([empty({ isComparison: true })]).replan).toBe(false);
  });

  it("ignores an empty COMPARISON clone — a real primary with data still passes", () => {
    const d = decideMissReplan([
      withData({ tool: "sales_total" }),
      empty({ tool: "sales_total", isComparison: true }),
    ]);
    expect(d.replan).toBe(false);
  });

  it("treats rows-only data as data (rowCount>0 even with zero canonicals)", () => {
    const d = decideMissReplan([
      empty({ tool: "party_sales" }),
      run({ tool: "top_customers", rows: [{ x: 1 }], rowCount: 1 }),
    ]);
    expect(d.replan).toBe(true); // the window HAS data (rows) → the empty primary is a miss
  });
});

describe("E2 — isPlannerPunt (planner-punt trigger)", () => {
  it("is a punt: empty plan on a genuine business-data ask", () => {
    expect(isPlannerPunt(plan({ tools: [] }), "show me my sales for last quarter")).toBe(true);
  });

  it("is NOT a punt when the plan already has tools", () => {
    expect(isPlannerPunt(plan({ tools: [{ def: {} }] }), "show me my sales")).toBe(false);
  });

  it("is NOT a punt on a conceptual ask (KB answers it, don't escalate)", () => {
    expect(isPlannerPunt(plan({ tools: [], conceptual: true }), "how do I register for GST?")).toBe(false);
  });

  it("is NOT a punt on a liquidity-ratio ask (no matching tool noun; don't escalate)", () => {
    // "current ratio" carries none of BUSINESS_DATA_RE's financial nouns, so it
    // reads as non-business here and never triggers a nova-pro re-plan. (The old
    // KNOWN_GAPS short-circuit that used to force this has been removed.)
    expect(isPlannerPunt(plan({ tools: [] }), "what is my current ratio?")).toBe(false);
  });

  it("is NOT a punt on a non-business ask (greeting / chit-chat)", () => {
    expect(isPlannerPunt(plan({ tools: [] }), "hey there")).toBe(false);
  });

  it("is NOT a punt when an action was recognised", () => {
    expect(isPlannerPunt(plan({ tools: [], action: { kind: "mis" } }), "create a monthly MIS pack")).toBe(false);
  });
});
