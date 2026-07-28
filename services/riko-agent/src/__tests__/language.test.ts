/* English-only guard. The two properties that matter: it catches the Chinese prose we
   actually saw, and it does NOT fire on the legitimate non-ASCII this product is full of
   (₹, typographic punctuation, and Indic-script party/ledger names from real Tally books). */

import { describe, it, expect } from "vitest";
import { containsCJK, findCJK, stripCJK, isEnglishSafe } from "../language";

describe("CJK detection", () => {
  it("catches Chinese prose", () => {
    expect(containsCJK("您的流动比率是 0.61")).toBe(true);
    expect(containsCJK("根据您的账簿")).toBe(true);
  });

  it("catches a single stray character mixed into English", () => {
    expect(containsCJK("Your current ratio is 0.61 好")).toBe(true);
  });

  it("catches Japanese and Korean too (same failure mode)", () => {
    expect(containsCJK("これは日本語です")).toBe(true);
    expect(containsCJK("한국어입니다")).toBe(true);
  });

  it("catches CJK punctuation and fullwidth forms", () => {
    expect(containsCJK("Sales、Purchases")).toBe(true);
    expect(containsCJK("Total：１２３")).toBe(true);
  });
});

describe("no false positives on legitimate content", () => {
  it("passes a normal grounded answer", () => {
    expect(containsCJK("Your current ratio is 0.61 — Current Assets ₹19.4L ÷ Current Liabilities ₹31.9L.")).toBe(false);
  });

  it("passes the rupee sign and typographic punctuation", () => {
    expect(containsCJK("₹2,84,64,364.34 — that's the balance-sheet total (as of 31 Mar 2026).")).toBe(false);
  });

  it("PASSES Indic-script names — real Tally books contain these", () => {
    // A guard that rejected these would corrupt correct answers quoting a real ledger.
    expect(containsCJK("Ledger: राजेश ट्रेडर्स")).toBe(false);   // Devanagari
    expect(containsCJK("Party: அன்பு ஸ்டோர்ஸ்")).toBe(false);    // Tamil
    expect(containsCJK("Party: રાજેશ")).toBe(false);             // Gujarati
    expect(containsCJK("Party: রাজেশ")).toBe(false);             // Bengali
  });

  it("passes accented Latin and other symbols", () => {
    expect(containsCJK("Café Ltd — Société Générale, ±0.5%, 30° north")).toBe(false);
  });

  it("treats empty/blank as safe", () => {
    expect(isEnglishSafe("")).toBe(true);
    expect(isEnglishSafe(undefined)).toBe(true);
    expect(isEnglishSafe(null)).toBe(true);
  });
});

describe("findCJK", () => {
  it("returns [] for clean text", () => {
    expect(findCJK("Current ratio 0.61")).toEqual([]);
  });

  it("de-duplicates and caps the report", () => {
    const out = findCJK("好好好好好 你");
    expect(out).toEqual(["好", "你"]);
    expect(findCJK("一二三四五六七八九十百千万億", 5)).toHaveLength(5);
  });
});

describe("regression: stripCJK is NOT a CJK detector", () => {
  /* Found live in CloudWatch 2026-07-27. loop.ts gated its non_english_output telemetry on
     `stripCJK(raw) !== raw`, but stripCJK also collapses whitespace — so every step_intent
     containing a double space (which the models emit constantly) logged a phantom language
     violation with an empty character list. The gate must test CJK presence. */
  const doubleSpaced = "Checking your net sales.  I will fetch that now.";

  it("changes a CJK-free string that merely has double spaces", () => {
    expect(stripCJK(doubleSpaced)).not.toBe(doubleSpaced);
  });

  it("...but that string contains no CJK, so the telemetry gate must not fire", () => {
    expect(containsCJK(doubleSpaced)).toBe(false);
    expect(findCJK(doubleSpaced)).toEqual([]);
  });

  it("containsCJK and a non-empty findCJK agree on real Chinese", () => {
    const s = "Checking 检查 the ledger";
    expect(containsCJK(s)).toBe(true);
    expect(findCJK(s).length).toBeGreaterThan(0);
  });
});

describe("stripCJK (live trail only)", () => {
  it("removes CJK and tidies the gap it leaves", () => {
    expect(stripCJK("Checking 检查 the ledger")).toBe("Checking the ledger");
  });

  it("leaves clean text byte-identical", () => {
    const s = "Fetching Current Assets for FY 2025-26";
    expect(stripCJK(s)).toBe(s);
  });

  it("can empty a fully-Chinese line, so callers must handle blank", () => {
    expect(stripCJK("正在检查")).toBe("");
  });
});
