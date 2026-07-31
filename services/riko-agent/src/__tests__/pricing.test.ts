import { describe, it, expect } from "vitest";
import { costFor, rateFor, PRICING } from "../pricing";

describe("per-model pricing (I11) — ap-south-1 (Mumbai) rates", () => {
  it("prices GLM-5 at the Mumbai $1.20/$3.84 per 1M", () => {
    expect(costFor("zai.glm-5", 1e6, 1e6)).toBeCloseTo(1.2 + 3.84, 6);
  });
  it("prices Kimi K2.5 at the Mumbai $0.72/$3.60 per 1M", () => {
    expect(costFor("moonshotai.kimi-k2.5", 1e6, 1e6)).toBeCloseTo(0.72 + 3.6, 6);
  });
  it("a realistic GLM-5 run (21,156 in / 518 out) ≈ $0.0273 at Mumbai rates", () => {
    expect(costFor("zai.glm-5", 21156, 518)).toBeCloseTo(21156 / 1e6 * 1.2 + 518 / 1e6 * 3.84, 6);
    expect(costFor("zai.glm-5", 21156, 518)).toBeGreaterThan(0.025);
  });
  it("GLM-5 costs MORE than Kimi for the same tokens (the under-count bug this fixes)", () => {
    expect(costFor("zai.glm-5", 50000, 2000)).toBeGreaterThan(costFor("moonshotai.kimi-k2.5", 50000, 2000));
  });
  it("unknown model falls back to GLM-5's rate (never under-count)", () => {
    expect(rateFor("some.new-model")).toEqual(PRICING["zai.glm-5"]);
  });
  it("zero tokens = zero cost", () => {
    expect(costFor("zai.glm-5", 0, 0)).toBe(0);
  });
});

/* Every model the loop can actually reach must have a rate. The admin's own Pricing blurb warns
   that "a stale rate makes the cost line silently wrong" — an UNPRICED model is that failure in
   its worst form, because rateFor falls back and the dashboard reports a confident wrong number
   with nothing to indicate it. chainFor() can return any of the three roles' models. */
describe("pricing covers the shipped model chain", () => {
  it("prices every model in the default registry chain", async () => {
    const { loadRegistry, chainFor } = await import("../registry");
    const cfg = loadRegistry({} as NodeJS.ProcessEnv);
    const reachable = [...new Set([
      ...chainFor("orchestrator", cfg), ...chainFor("fallback", cfg), ...chainFor("cheap", cfg),
    ])];
    expect(reachable.length).toBeGreaterThan(0);
    expect(reachable.filter((m) => !PRICING[m])).toEqual([]);
  });
});
