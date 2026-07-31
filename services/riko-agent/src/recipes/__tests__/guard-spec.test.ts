/* Declarative notComputable guards — the last closure removed from a recipe (2026-07-28).
   These pin the two things that make the form safe: first-match-wins ordering, and that an
   unbound {{placeholder}} fails loudly instead of reaching a CFO as literal "{{gain}}". */

import { describe, it, expect } from "vitest";
import { resolveNotComputable, SpecError, type GuardRule } from "../spec";
import { METRIC_RECIPES } from "../registry";

describe("guard rules", () => {
  it("returns null when no rule matches", () => {
    const f = resolveNotComputable([{ when: { op: "eq", args: [{ term: "x" }, { const: 0 }] }, reason: "zero" }]);
    expect(f({ x: 5 })).toBeNull();
  });

  it("first match wins — later rules are not evaluated", () => {
    const rules: GuardRule[] = [
      { when: { op: "lt", args: [{ term: "b" }, { const: 0 }] }, reason: "grew" },
      { when: { op: "eq", args: [{ term: "b" }, { const: 0 }] }, reason: "unchanged" },
    ];
    const f = resolveNotComputable(rules);
    expect(f({ b: -1 })).toBe("grew");
    expect(f({ b: 0 })).toBe("unchanged");
    expect(f({ b: 1 })).toBeNull();
  });

  it("interpolates a quantified reason", () => {
    const f = resolveNotComputable([{
      when: { op: "lt", args: [{ term: "burn" }, { const: 0 }] },
      reason: "cash GREW by about {{gain}} per month",
      values: { gain: { expr: { op: "negate", args: [{ term: "burn" }] }, format: "inr" } },
    }]);
    expect(f({ burn: -42192 })).toBe("cash GREW by about ₹42,192.00 per month");
  });

  it("keeps the paisa in an interpolated money figure", () => {
    /* This reason is handed to the model and quoted back to the user, so it has to agree with every
       other money string. It used to Math.round, which is how a ₹42,192.67 movement was reported as
       ₹42,193 in the one sentence explaining why a metric did not apply. */
    const f = resolveNotComputable([{
      when: { op: "lt", args: [{ term: "burn" }, { const: 0 }] },
      reason: "cash GREW by about {{gain}} per month",
      values: { gain: { expr: { op: "negate", args: [{ term: "burn" }] }, format: "inr" } },
    }]);
    expect(f({ burn: -42192.67 })).toBe("cash GREW by about ₹42,192.67 per month");
  });

  it("THROWS on an unbound placeholder rather than showing it to the user", () => {
    const f = resolveNotComputable([{
      when: { op: "eq", args: [{ term: "x" }, { const: 0 }] },
      reason: "missing {{oops}}",
    }]);
    expect(() => f({ x: 0 })).toThrow(SpecError);
  });

  it("all comparison ops behave", () => {
    const mk = (op: GuardRule["when"]["op"]) =>
      resolveNotComputable([{ when: { op, args: [{ term: "a" }, { const: 5 }] }, reason: "hit" }]);
    expect(mk("eq")({ a: 5 })).toBe("hit");
    expect(mk("ne")({ a: 4 })).toBe("hit");
    expect(mk("lt")({ a: 4 })).toBe("hit");
    expect(mk("lte")({ a: 5 })).toBe("hit");
    expect(mk("gt")({ a: 6 })).toBe("hit");
    expect(mk("gte")({ a: 5 })).toBe("hit");
  });

  it("every real guard in the registry is now declarative data", () => {
    // The 5 divide-based ratios + cash_runway. Asserting the exact SET, so adding a
    // divide-based metric without a guard fails here rather than silently returning 0.
    const guarded = METRIC_RECIPES.filter((r) => r.notComputable);
    expect(guarded.map((r) => r.name).sort()).toEqual([
      "cash_runway", "current_ratio", "debt_to_equity",
      "gross_margin_pct", "net_margin_pct", "quick_ratio",
    ]);
    for (const r of guarded) {
      expect(Array.isArray(r.notComputable), `${r.name} guard should be rules`).toBe(true);
    }
  });

  it("cash_runway's three branches produce three DISTINCT messages", () => {
    const r = METRIC_RECIPES.find((x) => x.name === "cash_runway")!;
    const f = resolveNotComputable(r.notComputable as GuardRule[]);
    const grew = f({ burn: -42192, cash: 559740 })!;
    const flat = f({ burn: 0, cash: 559740 })!;
    const broke = f({ burn: 100, cash: 0 })!;
    expect(grew).toMatch(/GREW.*₹42,192/);
    expect(flat).toMatch(/exactly unchanged/);
    expect(broke).toMatch(/no cash balance left/);
    expect(new Set([grew, flat, broke]).size).toBe(3);
  });
});
