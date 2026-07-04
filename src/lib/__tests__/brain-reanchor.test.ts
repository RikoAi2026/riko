/* Empty-window re-anchor — the DIGEST-driven emptiness signal. Judging emptiness
   from each tool's own digest (not raw cells) is what lets a ranking tool that
   returns "the catalog at zero" (+ an incidental non-zero stock/rank column) still
   re-anchor like the scalar tools, instead of showing a bare ₹0. Pure — no network. */
import { describe, it, expect } from "vitest";
import { digestIsEmpty, type CanonicalValue } from "@/lib/riko-brain";

const c = (value: number, hidden = false): CanonicalValue => ({
  label: "l", source: "s", value, formatted: "x", kind: "currency", ...(hidden ? { hidden } : {}),
});
const count = (value: number): CanonicalValue => ({ label: "n", source: "s", value, formatted: "x", kind: "count" });

describe("digestIsEmpty — DIGEST-driven empty-window signal", () => {
  it("EMPTY: a lone zero canonical (stock_ranking's 'catalog at zero' → sum 0, rows:[])", () => {
    expect(digestIsEmpty({ canonicals: [c(0)], rows: [] })).toBe(true);
  });

  it("NOT empty: a non-zero total (real ranking result)", () => {
    expect(digestIsEmpty({ canonicals: [c(698000)], rows: [{ product: "A" }] })).toBe(false);
  });

  it("NOT empty when ANY shown canonical is non-zero (TDS: paid 0 but closing payable ≠ 0)", () => {
    expect(digestIsEmpty({ canonicals: [c(0), c(0), c(17701.84)] })).toBe(false);
  });

  it("EMPTY only when EVERY shown canonical is zero", () => {
    expect(digestIsEmpty({ canonicals: [c(0), c(0), c(0)] })).toBe(true);
  });

  it("ignores HIDDEN canonicals — a hidden non-zero doesn't mask an empty window", () => {
    // hidden values (e.g. an itemised reconciliation total) must not defeat emptiness
    expect(digestIsEmpty({ canonicals: [c(0), c(500000, true)], rows: [] })).toBe(true);
  });

  it("ignores COUNT canonicals — '5 products at ₹0' is still an empty window", () => {
    // a catalog-size count must not mask an all-zero VALUE window (the core bug)
    expect(digestIsEmpty({ canonicals: [c(0), count(5)], rows: [] })).toBe(true);
    // but a non-zero ₹ value alongside a count is NOT empty
    expect(digestIsEmpty({ canonicals: [c(698000), count(5)] })).toBe(false);
  });

  it("falls back to ROW emptiness when a tool emits no VALUE canonical (by-quantity ranking)", () => {
    expect(digestIsEmpty({ canonicals: [count(0)], rows: [] })).toBe(true); // empty qty ranking
    expect(digestIsEmpty({ canonicals: [count(3)], rows: [{ x: 1 }] })).toBe(false); // real qty ranking
    expect(digestIsEmpty({ canonicals: [], rows: [] })).toBe(true);
    expect(digestIsEmpty({ canonicals: [] })).toBe(true); // undefined rows → empty
  });
});
