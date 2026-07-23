/* The figure guard — ported from riko-brain.ts `validateFigures` (the proven
   provenance guard). Every ₹/%/count/ratio in the final narrative must trace to a
   number the model actually saw in a tool result (the harvested pool). A figure that
   doesn't is UNPROVEN → the verifier strips it (salvageProse) or fails the answer.

   D1 invariant: the LLM may only quote a tool-derived number; it never computes one.
   Guard is ON on every path. Pure — unit-tested with no network. */

export interface ProvenancePools {
  cur: number[]; // rupee amounts
  pct: number[]; // percentage values (31 for "31%")
  cnt: number[]; // integer entity counts
  rat: number[]; // computed financial ratios / multiples
}

const FIG_RE = /₹\s*([\d,]+(?:\.\d+)?)\s*(cr|crore|l|lakh|k)?/gi;
const PCT_RE = /(\d+(?:\.\d+)?)\s*%/g;
const COUNT_RE =
  /(?<!top\s)(?<!last\s)(?<!next\s)(?<!first\s)(?<!past\s)(\d[\d,]*)\s+(?:parties|party|vendors?|customers?|clients?|buyers?|suppliers?|debtors?|creditors?|orders?|invoices?|bills?|skus?|items?|godowns?|ledgers?|deductees?|transactions?|vouchers?)/gi;

// Statutory rates a KB rule-citation may legitimately mention — never flagged as a
// fabricated client figure.
const STATUTORY_PCT = [0, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 5, 6, 7.5, 9, 10, 12, 15, 18, 20, 28, 30];

const RATIO_NAMES =
  "current|quick|acid[-\\s]?test|working[-\\s]?capital|debt[-\\s]?to[-\\s]?equity|debt[-\\s]?equity|d\\/e|debt[-\\s]?service(?:[-\\s]?coverage)?|interest[-\\s]?coverage|coverage|gearing|solvency|leverage|liquidity";
const RATIO_RE = new RegExp(
  `(?:(?:${RATIO_NAMES})[-\\s]?ratio|ratio)\\s*(?:of|is|at|=|:|stands?\\s+at|works?\\s+out\\s+to|comes?\\s+to|equals?)?\\s*(\\d+(?:\\.\\d+)?)\\s*(?:x\\b|:\\s*\\d+(?:\\.\\d+)?)?`,
  "gi",
);
const COLON_RATIO_RE = /\b(\d{1,2}(?:\.\d+)?)\s*:\s*[12]\b/g;

export function emptyPools(): ProvenancePools {
  return { cur: [], pct: [...STATUTORY_PCT], cnt: [], rat: [] };
}

export function normalizeFigure(numStr: string, suffix?: string): number {
  const base = Number(numStr.replace(/,/g, ""));
  switch ((suffix ?? "").toLowerCase()) {
    case "cr": case "crore": return base * 1e7;
    case "l": case "lakh": return base * 1e5;
    case "k": return base * 1e3;
    default: return base;
  }
}

/** Harvest every typed numeric token out of trusted text (what the model saw — tool
 *  digests, canonicals) into the pools. Permissive: these are all real tool-derived
 *  numbers, so over-collecting is safe; strictness lives in the matchers. */
export function harvestInto(pools: ProvenancePools, text: string): void {
  for (const m of text.matchAll(FIG_RE)) pools.cur.push(normalizeFigure(m[1], m[2]));
  for (const m of text.matchAll(PCT_RE)) pools.pct.push(Number(m[1]));
  for (const m of text.matchAll(COUNT_RE)) pools.cnt.push(Number(m[1].replace(/,/g, "")));
  for (const m of text.matchAll(RATIO_RE)) pools.rat.push(Number(m[1]));
  for (const m of text.matchAll(COLON_RATIO_RE)) pools.rat.push(Number(m[1]));
}

/** Harvest raw numbers (from JSON tool payloads) into cur + rat directly — a tool digest
 *  is JSON like {"closing":572376.72}, whose numbers aren't ₹-prefixed. We seed cur (any
 *  magnitude) and rat (small values ≤ 100, so ratios/margins the model quotes match). */
export function harvestRaw(pools: ProvenancePools, value: unknown): void {
  const walk = (v: unknown): void => {
    if (typeof v === "number" && Number.isFinite(v)) {
      const abs = Math.abs(v);
      // Push BOTH the signed value and its magnitude: the model quotes a loss / negative
      // net worth as a positive magnitude ("a loss of ₹2.76Cr"), and FIG_RE only ever
      // captures the magnitude — so the pool must carry it to verify the figure.
      pools.cur.push(v);
      if (v < 0) pools.cur.push(abs);
      if (abs <= 100) { pools.rat.push(v); pools.pct.push(v); if (v < 0) { pools.rat.push(abs); pools.pct.push(abs); } }
      if (Number.isInteger(v)) pools.cnt.push(v); // entity counts (e.g. "3 debtors")
    } else if (typeof v === "string") {
      const n = Number(v.replace(/,/g, ""));
      if (v.trim() && Number.isFinite(n)) walk(n);
    } else if (Array.isArray(v)) {
      for (const x of v) walk(x);
    } else if (v && typeof v === "object") {
      for (const x of Object.values(v as Record<string, unknown>)) walk(x);
    }
  };
  walk(value);
}

/** Harvest a metric/derive RESULT into the pool that matches its declared unit — so a
 *  percentage over 100 (opex 108% of sales), a ratio, or a day-count is verifiable, not
 *  just currency. `harvestRaw` is magnitude-blind (only seeds rat/pct when |v| ≤ 100); a
 *  typed result knows better. Pushes the magnitude too (losses quoted as positive). */
export function harvestByUnit(pools: ProvenancePools, value: number, unit: string): void {
  if (!Number.isFinite(value)) return;
  const abs = Math.abs(value);
  switch (unit) {
    case "percent": pools.pct.push(value, abs); break;
    case "ratio": pools.rat.push(value, abs); break;
    case "days": case "count": pools.cnt.push(value, abs); pools.cur.push(value, abs); break;
    case "currency": default: pools.cur.push(value, abs); break;
  }
}

function provenCur(value: number, pool: number[], suffixed: boolean): boolean {
  for (const p of pool) {
    if (suffixed) {
      if (Math.abs(p) < 1 && Math.abs(value) < 1) return true;
      if (Math.abs(value - p) <= Math.abs(p) * 0.0075 + 0.01) return true;
    } else if (Math.abs(value - p) <= 1.01) {
      return true;
    }
  }
  return false;
}

function provenNear(value: number, pool: number[], absTol: number): boolean {
  for (const p of pool) if (Math.abs(value - p) <= absTol) return true;
  return false;
}

/** Every ₹/%/count/ratio token in `answer` that cannot be traced to the pool. Empty =
 *  fully grounded. Citations are masked first (a section number is not a client figure). */
export function validateFigures(answer: string, pools: ProvenancePools, checkRatios = true): string[] {
  answer = answer.replace(/\[KB:[^\]]*\]\([^)]*\)/gi, "").replace(/\[KB:[^\]]*\]/gi, "");
  const unproven: string[] = [];
  for (const m of answer.matchAll(FIG_RE)) {
    const v = normalizeFigure(m[1], m[2]);
    if (v === 0) continue;
    if (!provenCur(v, pools.cur, Boolean(m[2]))) unproven.push(m[0]);
  }
  for (const m of answer.matchAll(PCT_RE)) {
    const v = Number(m[1]);
    if (v === 0 || v === 100) continue;
    if (!provenNear(v, pools.pct, 0.6)) unproven.push(m[0]);
  }
  for (const m of answer.matchAll(COUNT_RE)) {
    const v = Number(m[1].replace(/,/g, ""));
    if (v === 0) continue;
    if (!provenNear(v, pools.cnt, 0)) unproven.push(m[0]);
  }
  if (checkRatios) {
    for (const m of answer.matchAll(RATIO_RE)) {
      const v = Number(m[1]);
      if (!Number.isFinite(v) || v === 0) continue;
      if (!provenNear(v, pools.rat, 0.011)) unproven.push(m[0].trim());
    }
    for (const m of answer.matchAll(COLON_RATIO_RE)) {
      const v = Number(m[1]);
      if (!Number.isFinite(v) || v === 0) continue;
      if (!provenNear(v, pools.rat, 0.011)) unproven.push(m[0].trim());
    }
  }
  return unproven;
}

/** Keep only the sentences whose figures all trace to the pool — so a rich read is
 *  never wholesale-binned over one derived number; returns "" if nothing survives. */
export function salvageProse(text: string, pools: ProvenancePools, checkRatios = true): string {
  if (typeof text !== "string" || !text.trim()) return "";
  const cleanSentences = (line: string): string =>
    line
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && validateFigures(s, pools, checkRatios).length === 0)
      .join(" ");
  return text
    .split(/\n+/)
    .map((line) => (validateFigures(line, pools, checkRatios).length === 0 ? line.trim() : cleanSentences(line)))
    .filter((line) => line.length > 0)
    .join("\n\n")
    .trim();
}
