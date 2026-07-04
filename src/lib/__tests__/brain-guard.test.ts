/* §5 S3 (ratio guard) + S4 (uncovered-aspect disclosure) unit tests.
   Pure functions off riko-brain — no network, no model. */
import { describe, it, expect } from "vitest";
import { validateFigures, uncoveredDisclosure, withDisclosure, type ProvenancePools } from "@/lib/riko-brain";

const pools = (over: Partial<ProvenancePools> = {}): ProvenancePools => ({
  cur: [],
  pct: [],
  cnt: [],
  rat: [],
  ...over,
});

describe("S3 — ratio guard (validateFigures, checkRatios)", () => {
  it("flags a fabricated financial ratio on a data answer (empty ratio pool)", () => {
    const u = validateFigures("Your current ratio is 1.5, which is healthy.", pools(), true);
    expect(u.some((x) => /1\.5/.test(x))).toBe(true);
  });

  it("passes a ratio that traces to a computed value in the pool", () => {
    expect(validateFigures("Your current ratio is 1.5.", pools({ rat: [1.5] }), true)).toHaveLength(0);
  });

  it("catches named liquidity/leverage ratios: quick ratio, x-multiple, colon", () => {
    expect(validateFigures("Quick ratio is 0.8.", pools(), true).length).toBeGreaterThan(0);
    expect(validateFigures("Current ratio 1.8x.", pools(), true).length).toBeGreaterThan(0);
    expect(validateFigures("The current ratio works out to 2:1.", pools(), true).length).toBeGreaterThan(0);
  });

  it("is OFF for conceptual/definitional prose — a benchmark ratio is not flagged", () => {
    expect(validateFigures("A healthy current ratio is 2:1.", pools(), false)).toHaveLength(0);
    expect(validateFigures("The current ratio is current assets over current liabilities.", pools(), false)).toHaveLength(0);
  });

  it("does NOT false-flag growth multiples, years, or bare counts", () => {
    const u = validateFigures("Sales grew 5x and we onboarded 12 customers in 2024.", pools({ cnt: [12] }), true);
    expect(u).toHaveLength(0);
  });

  it("does NOT false-flag ₹ amounts / % when ratio-checking is on", () => {
    expect(validateFigures("Revenue was ₹1.2 Cr, up 15%.", pools({ cur: [1.2e7], pct: [15] }), true)).toHaveLength(0);
  });

  it("does NOT flag a percentage split like 60:40 (not a small N:1/N:2 ratio)", () => {
    expect(validateFigures("The mix was 60:40 across regions.", pools(), true)).toHaveLength(0);
  });

  it("default (no flag arg) keeps legacy ₹/%/count-only behaviour", () => {
    expect(validateFigures("Your current ratio is 1.5.", pools())).toHaveLength(0);
  });
});

describe("S4 — uncovered-aspect disclosure", () => {
  it("returns empty when nothing is uncovered (full-coverage fast path untouched)", () => {
    expect(uncoveredDisclosure({ uncovered: [] })).toBe("");
    expect(uncoveredDisclosure({ uncovered: undefined })).toBe("");
  });

  it("lists each uncovered aspect under a 'Not yet quantifiable' heading", () => {
    const s = uncoveredDisclosure({ uncovered: ["quality", "employee morale"] });
    expect(s).toContain("Not yet quantifiable");
    expect(s).toContain("quality");
    expect(s).toContain("employee morale");
  });

  it("dedups aspects case-insensitively and drops blanks", () => {
    const s = uncoveredDisclosure({ uncovered: ["Quality", "quality", "  "] });
    expect(s.match(/quality/gi)?.length).toBe(1);
  });

  it("carries no ₹/%/count/ratio figures → cannot trip the provenance guard", () => {
    const s = uncoveredDisclosure({ uncovered: ["current ratio", "quality"] });
    expect(validateFigures(s, pools(), true)).toHaveLength(0);
  });

  it("withDisclosure appends only on a DATA answer — suppressed on conceptual/KB answers", () => {
    const plan = { uncovered: ["employee morale"] };
    // hasData=true → partial-coverage data answer gets the disclosure
    expect(withDisclosure("Profit was ₹1L.", plan, true)).toContain("Not yet quantifiable");
    // hasData=false → a pure conceptual/KB answer keeps its text, no bogus gap note
    // (the nova-pro definitional-ratio over-disclosure regression)
    expect(withDisclosure("A current ratio measures liquidity.", plan, false)).toBe("A current ratio measures liquidity.");
  });
});
