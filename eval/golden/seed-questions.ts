/* ═══════════════════════════════════════════════════════════════
   golden / seed-questions — the typed seed set for the CFO golden eval.

   Phase 0D groundwork (docs/architecture/legacy-brain.md Phase 0 / Phase 2). These are
   the canonical questions a CFO-grade RAG chat must answer correctly
   and repeatably. The first family wired in Phase 2 is Liquidity &
   runway, so most seeds below target that; a couple of general cases
   guard the grounding gate broadly.

   Tool names (`expectTools`) are the REAL `tool` keys from
   BRAIN_TOOLS in src/lib/riko-brain.ts. Liquidity/runway answers are
   driven by `cash_position`, `cash_flow` and `monthly_cashflow`.

   `expectGroundedOnly: true` on every case: the provenance gate
   (trace.validator.provenanceCount === 0) always applies — the LLM
   never invents a figure.
   ═══════════════════════════════════════════════════════════════ */

export type GoldenFamily =
  | "liquidity"
  | "receivables"
  | "profitability"
  | "general";

export interface GoldenCase {
  id: string;
  question: string;
  family: GoldenFamily;
  /** Real BRAIN_TOOLS `tool` keys the planner is expected to select. */
  expectTools?: string[];
  /** The grounding gate (provenanceCount === 0) must hold. Always true. */
  expectGroundedOnly: boolean;
  notes?: string;
}

/* ---------- the seed set ---------- */

export const GOLDEN_SEED_QUESTIONS: GoldenCase[] = [
  /* --- Liquidity & runway (Phase 2, first CFO family) --- */
  {
    id: "liq-001",
    question: "What's my current cash position?",
    family: "liquidity",
    expectTools: ["cash_position"],
    expectGroundedOnly: true,
    notes: "Baseline liquidity read — single deterministic figure.",
  },
  {
    id: "liq-002",
    question: "How many months of runway do I have?",
    family: "liquidity",
    expectTools: ["cash_position", "monthly_cashflow"],
    expectGroundedOnly: true,
    notes: "Runway = cash position over monthly burn; needs both tools.",
  },
  {
    id: "liq-003",
    question: "What's my monthly burn rate?",
    family: "liquidity",
    expectTools: ["monthly_cashflow"],
    expectGroundedOnly: true,
    notes: "Burn derived from comprehensive monthly cash flow outflows.",
  },
  {
    id: "liq-004",
    question: "How is my liquidity?",
    family: "liquidity",
    expectTools: ["cash_position", "cash_flow"],
    expectGroundedOnly: true,
    notes: "Open-ended liquidity diagnosis — position plus flow context.",
  },
  {
    id: "liq-005",
    question: "Can I cover payroll next quarter?",
    family: "liquidity",
    expectTools: ["cash_position", "monthly_cashflow"],
    expectGroundedOnly: true,
    notes: "Forward-looking coverage check against projected burn.",
  },
  {
    id: "liq-006",
    question: "What were my receipts and payments last month?",
    family: "liquidity",
    expectTools: ["cash_flow"],
    expectGroundedOnly: true,
    notes: "Period cash-flow summary — receipts, payments, net.",
  },
  {
    id: "liq-007",
    question: "Is my cash trending up or down over the last few months?",
    family: "liquidity",
    expectTools: ["monthly_cashflow"],
    expectGroundedOnly: true,
    notes: "Trend over monthly inflow/outflow series.",
  },
  {
    id: "liq-008",
    question: "How much cash did I net this quarter?",
    family: "liquidity",
    expectTools: ["cash_flow"],
    expectGroundedOnly: true,
    notes: "Net cash flow for the quarter from the cash-flow summary.",
  },

  /* --- General (broad grounding-gate guards) --- */
  {
    id: "gen-001",
    question: "How much do my customers owe me?",
    family: "receivables",
    expectTools: ["receivables"],
    expectGroundedOnly: true,
    notes: "Receivables total — confirms grounding holds outside liquidity.",
  },
  {
    id: "gen-002",
    question: "What was my profit last year?",
    family: "profitability",
    expectTools: ["profit_loss"],
    expectGroundedOnly: true,
    notes: "P&L net profit — another family under the same grounding gate.",
  },
];
