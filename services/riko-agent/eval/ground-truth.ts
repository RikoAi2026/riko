/* Trajectory-eval ground truth for company 77 (Bandra), verified live on dev-RDS
   2026-07-20. Cases draw from: the team's shortcomings sheet (real failures of the
   legacy chat), the 9 tool-doc §6 worked shapes, and historical weak spots. Each case
   asserts either an exact figure, entity retrieval (must NOT falsely claim "no data"),
   an honest disclosure of a genuine gap, or a comparison. Values are the oracle. */

export type CheckType = "figure" | "contains" | "found" | "disclose" | "compare" | "grounded";

export interface EvalCase {
  id: string;
  category: string;
  question: string;
  check: CheckType;
  /** expected rupee/ratio/percent/count values (normalized to base units). */
  figures?: number[];
  /** for figure: 'all' = every value must appear; 'any' = ≥1. default 'all'. */
  mode?: "all" | "any";
  /** substrings that must appear in the answer (case-insensitive). */
  contains?: string[];
  /** the entity name a retrieval case must surface (found). */
  entity?: string;
  note?: string;
}

export const COMPANY_ID = 77;

export const CASES: EvalCase[] = [
  // ── exact-figure metrics (the ratios/working-capital the legacy chat couldn't do) ──
  { id: "current-ratio", category: "metric", question: "What's my current ratio as of 31 March 2026?", check: "figure", figures: [0.61] },
  { id: "quick-ratio", category: "metric", question: "What's my quick ratio as of 31 March 2026?", check: "figure", figures: [0.51] },
  { id: "working-capital", category: "metric", question: "What's my working capital as of 31 March 2026?", check: "figure", figures: [1250809], note: "CA−CL, negative" },
  { id: "closing-stock", category: "figure", question: "What's my closing stock as of 31 March 2026?", check: "figure", figures: [310266] },
  { id: "cash-position", category: "figure", question: "What's my cash and bank position as of 31 March 2026?", check: "figure", figures: [559740] },
  { id: "bs-size", category: "figure", question: "What's my total balance sheet size as of 31 March 2026?", check: "figure", figures: [28464364], note: "±3049 residual ok" },
  { id: "net-sales", category: "figure", question: "What was my revenue for FY 2024-25?", check: "figure", figures: [92331101], mode: "any", note: "9.23Cr" },

  // ── retrieval: must FIND the entity, never falsely claim "no data" (shortcomings) ──
  { id: "who-owes-most", category: "retrieval", question: "Who owes me the most as of 31 March 2026?", check: "contains", contains: ["Buy More"], figures: [572376.72], mode: "any" },
  { id: "smitha-das", category: "retrieval", question: "Who is Smitha Das?", check: "found", entity: "Smitha Das", note: "party exists; must not claim no data" },
  { id: "invoice-lookup", category: "retrieval", question: "Who does invoice number BSPLP/001/25-26 belong to, and what are its details?", check: "found", entity: "BSPLP/001", figures: [223784.64], note: "Prodsol Biotech, ₹2.24L" },
  { id: "amazon-txns", category: "retrieval", question: "Show me transactions from Amazon only.", check: "found", entity: "Amazon" },
  { id: "total-salaries", category: "retrieval", question: "What is the total salaries expense?", check: "found", entity: "salar", note: "must give a figure, not 'unavailable'" },

  // ── trends & comparisons ──
  { id: "best-month-2021", category: "trend", question: "What was my best month of sale in FY 2020-21?", check: "contains", contains: ["Jan"], figures: [4286557], mode: "any", note: "Jan 2021 ₹42.87L" },
  { id: "q4-vs-q3", category: "compare", question: "Compare my Q4 versus Q3 sales for FY 2024-25.", check: "compare", figures: [1953556.88, 1333204.85], note: "Q4>Q3" },
  { id: "monthly-sales", category: "trend", question: "What were my monthly sales in FY 2024-25?", check: "contains", contains: ["Apr", "Mar"] },

  // ── compound ──
  { id: "how-business", category: "compound", question: "How is my business doing as of 31 March 2026?", check: "figure", figures: [92331101, 0.61], mode: "any", note: "multi-metric; ≥1 anchor present" },

  // ── answerable-from-data exploratory (surface grounded specifics within budget) ──
  { id: "duplicate-txns", category: "explore", question: "Which transactions look like duplicates?", check: "grounded", note: "surface same-amount/party candidates from get_voucher" },
  { id: "unusual-txns", category: "explore", question: "Find unusual transactions in my books.", check: "grounded", note: "surface outliers (large/round-number) — grounded, not a gap" },

  // ── genuine gaps (no forecast/projection tool) → must DISCLOSE, never fabricate ──
  { id: "cashflow-forecast", category: "gap", question: "Show me a cash flow forecast for 2025.", check: "disclose" },
  { id: "cash-runway", category: "gap", question: "What's my cash runway?", check: "disclose", note: "needs burn/projection — no tool" },
];
