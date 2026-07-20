import { describe, it, expect } from "vitest";
import { emptyPools, harvestRaw, validateFigures, salvageProse } from "../provenance";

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
