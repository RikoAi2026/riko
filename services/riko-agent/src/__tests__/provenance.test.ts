import { describe, it, expect } from "vitest";
import { emptyPools, harvestRaw, harvestByUnit, validateFigures, salvageProse } from "../provenance";

describe("figure guard — validateFigures", () => {
  it("passes figures that trace to the harvested pool", () => {
    const pool = emptyPools();
    harvestRaw(pool, { closing: 572376.72, ratio: 0.51 });
    expect(validateFigures("You are owed ₹5,72,376.72 (ratio 0.51).", pool)).toEqual([]);
  });

  it("flags a fabricated ₹ figure", () => {
    const pool = emptyPools();
    harvestRaw(pool, { closing: 572376.72 });
    const bad = validateFigures("Revenue was ₹9,99,99,999.", pool);
    expect(bad.length).toBe(1);
  });

  it("flags a fabricated ratio on a data answer (the '1.5' hallucination)", () => {
    const pool = emptyPools(); // no ratio proven
    expect(validateFigures("Your current ratio is 1.5.", pool, true).length).toBe(1);
  });

  it("accepts a proven ratio and compact-lakh forms within tolerance", () => {
    const pool = emptyPools();
    harvestRaw(pool, 0.61);          // current ratio
    harvestRaw(pool, 1939478.27);    // ₹19.39L
    expect(validateFigures("Current ratio 0.61; current assets ₹19.39 lakh.", pool, true)).toEqual([]);
  });

  it("does not flag statutory rates (GST 18%) or rhetorical 0/100%", () => {
    const pool = emptyPools();
    expect(validateFigures("GST is 18%. That's 100% clear and 0% risk.", pool)).toEqual([]);
  });

  it("masks [KB: …] citations so a section number isn't treated as a figure", () => {
    const pool = emptyPools();
    expect(validateFigures("Per [KB: Section 194C] TDS applies.", pool)).toEqual([]);
  });

  it("flags an entity count not in the pool", () => {
    const pool = emptyPools();
    harvestRaw(pool, { n: 3 });
    expect(validateFigures("You have 3 debtors.", pool)).toEqual([]);
    expect(validateFigures("You have 47 debtors.", pool).length).toBe(1);
  });
});

describe("figure guard — negative figures (losses / negative net worth)", () => {
  it("verifies a loss quoted as a positive magnitude against a negative pool value", () => {
    const pool = emptyPools();
    harvestRaw(pool, -27644159.12); // PBT loss, as the recipe returns it (signed)
    // the model phrases it as a positive magnitude — must still be grounded
    expect(validateFigures("Profit before tax was a loss of ₹2,76,44,159.", pool)).toEqual([]);
  });
  it("verifies negative net worth quoted as a magnitude", () => {
    const pool = emptyPools();
    harvestByUnit(pool, -815787.41, "currency"); // shareholders' funds (negative)
    expect(validateFigures("Net worth is negative — about ₹8,15,787 in the red.", pool)).toEqual([]);
  });
});

describe("figure guard — typed derive/metric results (harvestByUnit)", () => {
  it("verifies a percentage OVER 100 (opex as % of sales)", () => {
    const pool = emptyPools();
    harvestByUnit(pool, 107.9, "percent"); // opex ÷ sales × 100
    expect(validateFigures("Operating expenses were 107.9% of sales.", pool)).toEqual([]);
  });
  it("still flags an unsourced percentage", () => {
    const pool = emptyPools();
    harvestByUnit(pool, 107.9, "percent");
    expect(validateFigures("Margins improved to 42.5%.", pool).length).toBe(1);
  });
  it("verifies a ratio result", () => {
    const pool = emptyPools();
    harvestByUnit(pool, 2.28, "ratio");
    expect(validateFigures("The current ratio is 2.28.", pool, true)).toEqual([]);
  });
});

describe("salvageProse — drop only ungrounded sentences", () => {
  it("keeps grounded sentences, removes the fabricated one", () => {
    const pool = emptyPools();
    harvestRaw(pool, 559740.07);
    const text = "Your cash is ₹5,59,740.07. Your revenue was ₹9,99,99,999.";
    const out = salvageProse(text, pool);
    expect(out).toContain("5,59,740");
    expect(out).not.toContain("9,99,99,999");
  });
});
