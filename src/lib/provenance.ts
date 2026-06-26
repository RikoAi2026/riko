/* ═══════════════════════════════════════════════════════════════
   provenance — click-through trace from a workpaper number back to
   the vouchers / ledger lines that produced it.

   This is Riko's moat made visible: deterministic finance, every
   figure tied to its source. A traceable cell (DSCR, drawing power,
   the ₹38L ageing bucket) opens a panel showing the derivation, the
   source rows, and a tie-out check (sum of sources = the cell).

   Honesty: illustrative trace on the demo's sample Tally data. The
   numbers tie out to banking-demo.ts so the chain is internally
   consistent (ICICI format, indicative figures).

   SCOPE (post Phase 1): these hardcoded TRACES are now DEMO-ONLY — they
   back the banking-demo workpapers/deliverables. The CHAT path no longer
   uses them: it generates LIVE derivation traces from real tool output
   (src/lib/ai/derivation-trace.ts → BrainTrace.derivations), rendered
   through this same panel. The DSCR / drawing-power demo traces below
   stay hardcoded until Phase 6 (loan-data spike) can compute them live.
   ═══════════════════════════════════════════════════════════════ */

export interface ProvenanceSource {
  /** Voucher / document reference, when the source is a voucher. */
  ref?: string;
  date?: string;
  party?: string;
  /** Ledger / report the figure was read from (when not a single voucher). */
  ledger?: string;
  /** Display amount (formatted to match the workpaper). */
  amount: string;
  /** Short caveat or derivation note for this line. */
  note?: string;
}

export interface ProvenanceTrace {
  /** What the number is. */
  label: string;
  /** The number as it appears in the workpaper. */
  value: string;
  /** Plain-English derivation. */
  formula: string;
  /** The lines that roll up to the value. */
  sources: ProvenanceSource[];
  /** What the sources should resolve to (= value when it ties out). */
  tiesTo: string;
  /** True when the result is a ratio / computed, not a literal sum. */
  ratio?: boolean;
  /** Where the inputs came from. */
  origin: "tally" | "gst" | "computed";
  /** Honesty / methodology caveat shown under the tie-out. */
  note?: string;
}

const TRACES: Record<string, ProvenanceTrace> = {
  /* Drawing power ₹1.82Cr = stock leg ₹55.00L + book-debt leg ₹1.27Cr. */
  "gross-dp": {
    label: "Drawing power",
    value: "₹1.82Cr",
    formula:
      "Drawing value of eligible paid-for stock + eligible (<90-day) book debt, each after ICICI's 25% margin.",
    sources: [
      {
        ledger: "Paid-for stock (FG + RM) — drawing value",
        amount: "₹55.00L",
        note: "₹73.33L closing stock × 75%",
      },
      {
        ledger: "Book debts <90 days — drawing value",
        amount: "₹1.27Cr",
        note: "₹1.69Cr eligible debtors × 75%",
      },
    ],
    tiesTo: "₹1.82Cr",
    origin: "computed",
    note: "Both legs carry the 25% ICICI margin. Indicative, subject to ICICI review.",
  },

  /* Stock leg ₹55.00L ← closing stock ₹73.33L × 75%. */
  "dp-stock-leg": {
    label: "Stock drawing value",
    value: "₹55.00L",
    formula: "Paid-for closing stock × (1 − 25% margin).",
    sources: [
      {
        ledger: "Closing Stock · Tally Stock Summary (FG + RM)",
        amount: "₹73.33L",
        note: "paid-for only; consignment & in-transit excluded",
      },
    ],
    tiesTo: "₹55.00L",
    origin: "tally",
    note: "₹73.33L × 75% = ₹55.00L. Indicative, subject to ICICI review.",
  },

  /* Book-debt leg ₹1.27Cr ← eligible <90d debtors ₹1.69Cr × 75%. */
  "dp-bookdebt-leg": {
    label: "Book-debt drawing value",
    value: "₹1.27Cr",
    formula: "Eligible (<90-day) book debts × (1 − 25% margin).",
    sources: [
      {
        ledger: "Sundry Debtors <90 days · Bills Outstanding (Tally)",
        amount: "₹1.69Cr",
        note: "0–90d only; 90+ / disputed / aggregated web ledger excluded",
      },
    ],
    tiesTo: "₹1.27Cr",
    origin: "tally",
    note: "₹1.69Cr × 75% = ₹1.27Cr. Indicative, subject to ICICI review.",
  },

  /* Projected DP ₹1.54Cr = ₹1.82Cr − (₹38L crossing 90d × 75%). */
  "dp-projected": {
    label: "Projected drawing power (next cycle)",
    value: "₹1.54Cr",
    formula: "Current drawing power − (book debt crossing 90 days × 75% margin).",
    sources: [
      { ledger: "Current drawing power", amount: "₹1.82Cr" },
      {
        ledger: "Less: ₹38L crossing 90 days × 75%",
        amount: "−₹28.50L",
        note: "leaves DP-eligible book debt once it ages out",
      },
    ],
    tiesTo: "₹1.54Cr",
    origin: "computed",
    note: "₹1.82Cr − ₹28.50L = ₹1.535Cr ≈ ₹1.54Cr. Indicative, subject to ICICI review.",
  },

  /* ₹38.00L ageing bucket ← four 61–90 day sales invoices. */
  "bookdebt-aging": {
    label: "Book debt crossing 90 days",
    value: "₹38.00L",
    formula: "Open sales invoices in the 61–90 day bucket, aged by due date.",
    sources: [
      { ref: "BSP/SV/26-27/0031", date: "06 Mar 26", party: "Sable Creek Properties", amount: "₹14.00L" },
      { ref: "BSP/SV/26-27/0028", date: "02 Mar 26", party: "Maharashtra-Pune Premium", amount: "₹12.00L" },
      { ref: "BSP/SV/26-27/0025", date: "27 Feb 26", party: "Smytten Retail", amount: "₹8.84L" },
      { ref: "BSP/SV/26-27/0019", date: "23 Feb 26", party: "Assorted distributors (4)", amount: "₹3.16L" },
    ],
    tiesTo: "₹38.00L",
    origin: "tally",
    note: "These cross 90 days next cycle and drop out of DP-eligible book debt.",
  },

  /* DSCR 0.0x = EBITDA −₹20.40L ÷ debt service ₹14.60L (negative → floored). */
  dscr: {
    label: "DSCR",
    value: "0.0x",
    formula: "Debt-service coverage = EBITDA ÷ annual debt service.",
    sources: [
      {
        ledger: "EBITDA · P&L (Revenue − COGS − OpEx)",
        amount: "−₹20.40L",
        note: "loss-making this month",
      },
      {
        ledger: "Debt service · CC/OD interest + scheduled repayments",
        amount: "₹14.60L",
        note: "from the loan-ledger vouchers",
      },
    ],
    tiesTo: "0.0x",
    ratio: true,
    origin: "computed",
    note: "EBITDA is negative, so operations don't service debt — DSCR floored at 0.0x. Indicative, subject to ICICI review.",
  },

  /* EBITDA −₹20.40L = net revenue ₹59.08L − COGS ₹15.66L − OpEx ₹63.82L. */
  ebitda: {
    label: "EBITDA",
    value: "−₹20.40L",
    formula: "EBITDA = Net revenue − COGS − operating expenses.",
    sources: [
      { ledger: "Net revenue · Sales ledgers (P&L)", amount: "₹59.08L" },
      { ledger: "Less: COGS · Direct Expenses", amount: "−₹15.66L", note: "gross margin 73.5%" },
      {
        ledger: "Less: Operating expenses · marketing, payroll, rent…",
        amount: "−₹63.82L",
        note: "marketing outran contribution this month",
      },
    ],
    tiesTo: "−₹20.40L",
    origin: "tally",
    note: "₹59.08L − ₹15.66L − ₹63.82L = −₹20.40L. The month went EBITDA-negative.",
  },

  /* Overdue >90d ₹38.6L ← the three oldest open invoices past 90 days. */
  "overdue-90": {
    label: "Overdue over 90 days",
    value: "₹38.6L",
    formula: "Open sales invoices more than 90 days past their due date.",
    sources: [
      { ref: "BSP/SV/25-26/0307", date: "08 Jan 26", party: "Maharashtra-Pune Premium", amount: "₹15.60L" },
      { ref: "BSP/SV/25-26/0291", date: "21 Dec 25", party: "Sable Creek Properties", amount: "₹13.00L" },
      { ref: "BSP/SV/25-26/0284", date: "14 Dec 25", party: "Assorted distributors (6)", amount: "₹10.00L" },
    ],
    tiesTo: "₹38.6L",
    origin: "tally",
    note: "The >90-day tail — these need a call or a write-off decision and don't back drawing power.",
  },
};

/** Trace for a workpaper cell id, or undefined if it isn't traceable. */
export function getProvenance(id: string): ProvenanceTrace | undefined {
  return TRACES[id];
}
