/* ═══════════════════════════════════════════════════════════════
   Banking & Credit demo data — ICICI run-of-show.

   Every figure is deterministic and internally consistent with the
   Bandra Soap tenant: ₹14.2L cash, ₹2.4Cr outstanding, Health 48,
   ~24-day runway, May MIS rev ₹59.08L / GM 73.5% / EBITDA −₹20.4L.

   Coherence rules a credit officer will check:
   - ₹2Cr CC/OD limit; current drawing power ₹1.82Cr; it WARNS down to
     ₹1.54Cr as ₹38L of book debt ages past 90 days (only <90-day book
     debt is eligible). Components below tie to those headline numbers.
   - Bandra Soap is loss-making (EBITDA −₹20.4L), so the bill-discounting
     facility is underwritten on the BUYER (Amazon, blue-chip), not on
     Bandra Soap's P&L. That is why a cash-tight seller still qualifies.
   - The credit pack is honest: weak DSCR / interest cover, cautious
     score. Coherence beats rosiness.
   - All credit figures are INDICATIVE, subject to ICICI review.
   ═══════════════════════════════════════════════════════════════ */

/** Compact INR formatter (₹X.XCr / ₹XXL / ₹XX,XXX). Self-contained so
 *  this module has no import coupling. */
export function fmtINR(n: number): string {
  if (Math.abs(n) >= 10000000) return `₹${(n / 10000000).toFixed(2)}Cr`;
  if (Math.abs(n) >= 100000) return `₹${(n / 100000).toFixed(2)}L`;
  return `₹${n.toLocaleString("en-IN")}`;
}

/* ── ICICI working-capital facility (CC/OD against stock + book debt) ── */
export const ICICI_FACILITY = {
  bank: "ICICI Bank",
  facility: "Cash Credit / OD — stock + book-debt",
  account: "ICICI CC A/c ····4021",
  limit: 20000000, // ₹2.00Cr sanctioned
  currentDP: 18200000, // ₹1.82Cr drawing power this month
  projectedDP: 15400000, // ₹1.54Cr after ₹38L book debt ages >90d
  agingBookDebt: 3800000, // ₹38L crossing 90 days next cycle
  marginStock: 0.25,
  marginDebtors: 0.25,
} as const;

/* ── CC/OD Stock & Book-Debt Statement (ICICI format) ──
   Components tie to DP ₹1.82Cr now → ₹1.54Cr projected.
   Stock drawing ₹55.0L + book-debt(<90d) drawing ₹127.0L = ₹182.0L.
   After ₹38L ages out: book-debt drawing ₹98.5L → DP ₹153.5L ≈ ₹1.54Cr. */
export const STOCK_STATEMENT = {
  asOf: "31 May 2026",
  submitFor: "June 2026",
  rows: [
    { particular: "Paid-for stock (finished goods + RM)", value: 7333000, margin: 0.25, drawing: 5500000 },
    { particular: "Book debts < 90 days (eligible)", value: 16933000, margin: 0.25, drawing: 12700000 },
  ],
  grossDP: 18200000, // ₹1.82Cr
  limit: 20000000, // ₹2.00Cr
  headroom: 1800000, // ₹18L unused
  // Forward look — what the Drawing Power Monitor warns about:
  agingBookDebt: 3800000, // ₹38L crossing 90 days
  projectedBookDebtDrawing: 9850000, // ₹98.5L after the ₹38L drops out
  projectedDP: 15400000, // ≈ ₹1.54Cr
  totalOutstanding: 24000000, // ₹2.40Cr total receivables (only <90d backs DP)
} as const;

/* ── The Amazon receivable that backs the bill-discounting offer ──
   Mirrors the real RECEIVABLES row added in data.ts (same numbers). */
export const AMAZON_INVOICE = {
  buyer: "Amazon Seller Services Pvt Ltd",
  buyerShort: "Amazon",
  buyerRating: "Blue-chip marketplace (AAA-equivalent)",
  buyerGstin: "29AAICA9692C1Z9",
  sellerGstin: "27AAFCB4521R1ZP", // Bandra Soap
  invoiceNo: "BSP/SV/26-27/0042",
  invoiceDate: "12 May 2026",
  dueDate: "11 Jul 2026",
  termsDays: 60,
  amount: 1800000, // ₹18L
} as const;

/* ── ICICI Bill / Invoice Discounting — indicative terms ── */
export const BILL_DISCOUNTING = {
  instrument: "ICICI Bill / Invoice Discounting",
  advanceRate: 0.85,
  advanceAmount: 1530000, // ₹15.3L (85% of ₹18L)
  rateAnnualPct: 10.5,
  tenorDays: 60,
  indicativeInterest: 26400, // ₹15.3L × 10.5% × 60/365 ≈ ₹26.4K
  /** The credit nuance: underwritten on the BUYER, not the seller's P&L. */
  eligibilityBasis: "Buyer's credit (Amazon), not Bandra Soap's P&L",
} as const;

/** Which Tally/GST/ledger fields get shared with ICICI on consent.
 *  Shown explicitly on the offer card + lead modal. */
export const DATA_SHARED_WITH_ICICI = [
  "Sales invoice + e-invoice IRN (Amazon, ₹18L)",
  "GSTR-1 line for this invoice + buyer GSTIN",
  "Party ledger: Amazon receipts & ageing (last 12 months)",
  "Bank statement: ICICI CC A/c ····4021 (last 3 months)",
  "PAN + GSTIN of Bandra Soap Pvt Ltd",
] as const;

/* ── ICICI Credit / Underwriting Pack (HONEST — loss-making borrower) ──
   EBITDA is negative, so DSCR < 1 and interest cover is negative. We say
   so plainly. Margin quality + compliance are the only genuine positives. */
export const CREDIT_PACK = {
  borrower: "Bandra Soap Pvt Ltd",
  asOf: "31 May 2026",
  basis: "FY 2024-25 audited + May 2026 MTD (management)",
  ratios: [
    { label: "Current ratio", value: "1.32x", note: "Adequate but tightening", tone: "amber" as const },
    { label: "DSCR", value: "0.0x", note: "Negative EBITDA — not serviceable from operations", tone: "bad" as const },
    { label: "Interest coverage", value: "−3.1x", note: "EBIT negative this period", tone: "bad" as const },
    { label: "TOL / TNW (leverage)", value: "2.8x", note: "Elevated; equity eroding on burn", tone: "amber" as const },
    { label: "Gross margin", value: "73.5%", note: "Strong unit economics", tone: "good" as const },
    { label: "EBITDA margin", value: "−34.5%", note: "Marketing-led burn (₹26.3L/mo)", tone: "bad" as const },
  ],
  recon: {
    gstVsBooks: "Turnover ties to GSTR-1 within ₹0.3L (tolerance). ITC ₹14.2L matches GSTR-2B.",
    bankVsBooks: "124 of 142 bank lines auto-matched; 18 unreconciled (₹3.4L) flagged for review.",
  },
  concentration: {
    rows: [
      { name: "Amazon", pct: 31 },
      { name: "Nykaa E-Retail", pct: 24 },
      { name: "Other D2C / distributors", pct: 45 },
    ],
    note: "Top-2 buyers = 55% of the book — concentration risk, though both are blue-chip.",
  },
  /** Deterministic, defensible risk score (higher = safer; /100).
   *  Weighted component model — the components sum to the headline. */
  score: {
    total: 39,
    grade: "B−  ·  Caution",
    components: [
      { factor: "Liquidity (current 1.32x)", raw: 60, weight: 0.2, contribution: 12.0 },
      { factor: "Debt service (DSCR 0.0x)", raw: 10, weight: 0.25, contribution: 2.5 },
      { factor: "Profitability (EBITDA −34.5%)", raw: 15, weight: 0.2, contribution: 3.0 },
      { factor: "Leverage (TOL/TNW 2.8x)", raw: 40, weight: 0.15, contribution: 6.0 },
      { factor: "Margin quality (GM 73.5%)", raw: 80, weight: 0.1, contribution: 8.0 },
      { factor: "Compliance / recon clean", raw: 75, weight: 0.1, contribution: 7.5 },
    ],
  },
  recommendation:
    "Unsecured working-capital or term exposure is NOT advised on current cash flows — EBITDA is negative and DSCR is below 1. The fit is buyer-backed bill discounting on blue-chip receivables (Amazon, Nykaa), which is underwritten on the buyer's credit rather than the borrower's P&L. Monitor drawing power as book debt ages past 90 days.",
} as const;

/* ── Portfolio Early-Warning board (RM-facing) ──
   3 of 5 accounts show early stress this month. */
export type EarlyWarningSeverity = "stress" | "watch" | "stable";
export interface EarlyWarningAccount {
  name: string;
  sector: string;
  exposure: string; // facility headline
  utilisation: number; // % of DP/limit used
  signal: string;
  severity: EarlyWarningSeverity;
  action: string;
}

export const PORTFOLIO_EARLY_WARNING: EarlyWarningAccount[] = [
  {
    name: "Bandra Soap Pvt Ltd",
    sector: "D2C skincare",
    exposure: "CC/OD ₹2Cr · DP ₹1.82Cr",
    utilisation: 91,
    signal: "Negative EBITDA (−₹20.4L); DP set to fall to ₹1.54Cr as ₹38L book debt ages >90d.",
    severity: "stress",
    action: "Limit DP to <90-day book debt; route to buyer-backed discounting.",
  },
  {
    name: "Vile Parle Electronics",
    sector: "Electronics distribution",
    exposure: "CC ₹1.5Cr · DP ₹1.31Cr",
    utilisation: 87,
    signal: "GST turnover down 18% QoQ; 2 cheque returns this month.",
    severity: "watch",
    action: "Call before next drawdown; request updated stock statement.",
  },
  {
    name: "Sable Creek Properties",
    sector: "Real estate services",
    exposure: "OD ₹80L · DP ₹74L",
    utilisation: 93,
    signal: "Receivables ageing — 41 parties >60d; cash buffer thinning.",
    severity: "watch",
    action: "Request June stock & book-debt statement early.",
  },
  {
    name: "Pinehill Construction Co.",
    sector: "Construction",
    exposure: "CC ₹2Cr · DP ₹0.96Cr",
    utilisation: 48,
    signal: "Strong order book; healthy servicing; ample headroom.",
    severity: "stable",
    action: "Eligible for limit enhancement (₹2Cr → ₹2.75Cr).",
  },
  {
    name: "Caraway Health Group",
    sector: "Healthcare",
    exposure: "CC ₹1.2Cr · DP ₹0.7Cr",
    utilisation: 58,
    signal: "On-time servicing; clean GST + bank recon.",
    severity: "stable",
    action: "No action.",
  },
];

/** Standard indicative-disclaimer line reused across banking surfaces. */
export const INDICATIVE_NOTE =
  "Indicative only, subject to ICICI review. Computed from your own Tally books, GST returns and bank ledger. Riko proposes — you approve. Data is shared with ICICI only on your consent.";
