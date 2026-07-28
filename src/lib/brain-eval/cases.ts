/* ═══════════════════════════════════════════════════════════════════════════
   Golden dataset — the §5 (P0) regression net.

   Each case pins the DESIRED planner outcome for one question. Plan-level fields
   (expectTools / forbidTools / expectArgs / expectConceptual / expectCompare /
   expectForEach / expectRepairs) are scorable against today's planner — they are
   the parity floor P1 must hold. The P1 + synthesis target fields (aspects /
   uncovered / standalone / kbQuery / charts / citations / disclosure / guard) are
   recorded where natural but score as "not-yet-evaluable" until those phases land.

   `expectTools` is a SUBSET assertion (these names must appear; enrichPlan may add
   companions). Pin args only where the planner's rules make them deterministic
   (absolute FY windows, ranking params) — relative periods are intentionally left
   unpinned. Validation tenant: Bandra Soap Pvt Ltd (id 77).
   ═══════════════════════════════════════════════════════════════════════════ */
import type { GoldenCase } from "./types";

/** FY helper for readable, deterministic absolute windows (Indian FY = 1 Apr→31 Mar). */
const fy = (startYear: number) => ({
  start_date: `${startYear}-04-01`,
  end_date: `${startYear + 1}-03-31`,
});

export const GOLDEN_CASES: GoldenCase[] = [
  /* ── Narrow scalar asks (the patternPlan / single-tool fast path) ── */
  {
    id: "scalar-cash",
    question: "what's my cash position right now?",
    path: "scalar",
    outcome: "full-answer",
    expectTools: ["cash_position"],
    note: "Trivial scalar — should hit patternPlan (0 LLM calls).",
  },
  {
    id: "scalar-receivables",
    question: "how much do my customers owe me?",
    path: "scalar",
    outcome: "full-answer",
    expectTools: ["receivables"],
    forbidTools: ["payables"],
    note: "Directionality guard: receivables = customers who owe US, never payables.",
  },
  {
    id: "scalar-payables",
    question: "how much do we owe our vendors?",
    path: "scalar",
    outcome: "full-answer",
    expectTools: ["payables"],
    forbidTools: ["receivables"],
    note: "Directionality guard (mirror of scalar-receivables).",
  },
  {
    id: "scalar-sales-fy",
    question: "what were my total sales in FY 2023-24?",
    path: "scalar",
    outcome: "full-answer",
    expectTools: ["sales_total"],
    expectArgs: fy(2023),
    note: "Absolute FY window must resolve to 2023-04-01 → 2024-03-31.",
  },
  {
    id: "scalar-overdue-aging",
    question: "show me my overdue invoices by aging",
    path: "scalar",
    outcome: "full-answer",
    expectTools: ["overdue_bills"],
  },

  /* ── Ranking (deterministic arg mapping from the prompt rules) ── */
  {
    id: "rank-products-qty",
    question: "what are my top 10 products by quantity?",
    path: "scalar",
    outcome: "full-answer",
    expectTools: ["stock_ranking"],
    expectArgs: { direction: "desc", metric: "quantity_sold", limit: 10 },
    expectCharts: ["horizontal-bar"],
    note: "Prompt rule: 'top'→desc, 'by quantity'→quantity_sold, '10'→limit. Args are scorable.",
  },
  {
    id: "rank-suppliers",
    question: "who are my biggest suppliers?",
    path: "scalar",
    outcome: "full-answer",
    expectTools: ["supplier_purchases"],
    forbidTools: ["top_customers"],
    note: "Purchase/payable side — must never answer with the customer ranking.",
  },
  {
    id: "rank-expense-heads",
    question: "what are my top expense heads this year?",
    path: "scalar",
    outcome: "full-answer",
    expectTools: ["expense_heads"],
    expectCharts: ["bars"],
  },

  /* ── Broad assessment (the core distinct-metric set) ── */
  {
    id: "broad-health",
    question: "how is my business doing?",
    path: "broad",
    outcome: "full-answer",
    expectTools: ["profit_loss", "cash_position", "receivables"],
    expectConceptual: false,
    note: "Broad ask → core set (profitability + cash + receivables, ± sales/trend/concentration). Subset assertion.",
  },

  /* ── Comparison / growth (compare flag, not a dedicated growth tool) ── */
  {
    id: "compare-revenue-yoy",
    question: "did my revenue grow versus last year?",
    path: "comparison",
    outcome: "full-answer",
    expectTools: ["sales_total"],
    expectCompare: true,
    note: "Subject metric tool + compare:{base,vs}; the system computes the delta.",
  },
  {
    id: "compare-profit-why",
    question: "why did my profit drop this year?",
    path: "comparison",
    outcome: "full-answer",
    expectTools: ["profit_loss"],
    expectCompare: true,
    note: "'why did X change' → subject tool + compare (+ a breakdown companion).",
  },

  /* ── Nested / per-entity fan-out ── */
  {
    id: "nested-products-per-customer",
    question: "what are the top 3 products sold to my top 5 customers?",
    path: "nested",
    outcome: "full-answer",
    expectTools: ["top_customers"],
    expectForEach: true,
    note: "Nested fan-out: the planner must emit for_each (rank customers → per-customer products), OR pick party_sold_stock (one cross-party call). KNOWN LIMIT post-regex-removal: nova-2-lite does not reliably emit for_each, so this fails more often than not — the deterministic detectNestedPlan that used to guarantee it was removed (it over-fired). Candidate for the nova-pro escalation valve.",
  },

  /* ── One named party ── */
  {
    id: "party-revenue",
    question: "how much did Acme Corp buy from us last year?",
    path: "party",
    outcome: "full-answer",
    expectTools: ["party_sales"],
    expectArgs: { party_name: "Acme Corp" },
    note: "Ledger revenue for one party → party_sales; party_name carried, no clarify.",
  },
  {
    id: "party-items",
    question: "what products did Acme Corp buy from us?",
    path: "party",
    outcome: "full-answer",
    expectTools: ["stock_ranking"],
    forbidTools: ["party_items"],
    expectArgs: { party_name: "Acme Corp" },
    note: "Products-by-customer → stock_ranking with party (party_items is deprecated: undercounts).",
  },
  {
    id: "party-missing-clarify",
    question: "how much does my biggest customer owe me?",
    path: "party",
    outcome: "clarify",
    note: "'biggest customer' is a derived reference — should rank first or clarify, never guess a party_name.",
  },

  /* ── Churn / recency (must lead with LTV recency, not revenue) ── */
  {
    id: "churn-at-risk",
    question: "which of my customers are about to churn?",
    path: "churn",
    outcome: "full-answer",
    expectTools: ["customer_ltv"],
    forbidTools: ["top_customers"],
    note: "Churn/at-risk → customer_ltv (recency). Never top_customers (would point at the biggest accounts).",
  },

  /* ── TDS / GST routing ── */
  {
    id: "tds-paid",
    question: "how much TDS did we pay this year?",
    path: "tds",
    outcome: "full-answer",
    expectTools: ["tds_summary"],
    forbidTools: ["sales_total"],
  },
  {
    id: "gst-bifurcation",
    question: "give me the GST bifurcation for FY 2023-24",
    path: "gst",
    outcome: "full-answer",
    expectTools: ["gst_bifurcation"],
    expectArgs: fy(2023),
  },

  /* ── Pure conceptual / tool-less invariants ── */
  {
    id: "conceptual-definition",
    question: "what is a current ratio?",
    path: "conceptual",
    outcome: "full-answer",
    expectTools: [],
    expectConceptual: true,
    expectKbQuery: true,
    note: "Definitional → no tools, conceptual, answered from KB. Tool-less invariant.",
  },
  {
    id: "conceptual-greeting",
    question: "hey there",
    path: "conceptual",
    outcome: "full-answer",
    expectTools: [],
    note: "Greeting plans no tools — the tool-less invariant must not fabricate a data pull.",
  },

  /* ── Capability-gap decline (compute, not definition) ── */
  {
    id: "known-gap-current-ratio",
    question: "what is my current ratio?",
    path: "known-gap",
    outcome: "honest-decline",
    expectTools: [],
    expectUncovered: ["current ratio"],
    note: "Liquidity ratios have no chat tool (needs a balance-sheet CA/CL split), so the planner returns tools:[] — must be an honest decline, never a close-enough tool or a fabricated ratio. Distinct from the definitional case.",
  },

  /* ── Action / procedure (hand-off disabled f822fd6 → answer with data) ── */
  {
    id: "action-mis",
    question: "create a monthly MIS pack for me",
    path: "action",
    outcome: "full-answer",
    note: "Skill hand-off is hard-disabled in chat (f822fd6): the brain answers with data, never launches a 'Starting…' card. Plan-level expectation left soft pending the P1 decision on report-style asks.",
  },

  /* ── Multi-turn follow-ups (elliptical resolution) ── */
  {
    id: "followup-period",
    question: "and the year before that?",
    priorQuestions: ["what was my revenue in FY 2023-24?"],
    path: "follow-up",
    outcome: "full-answer",
    expectTools: ["sales_total"],
    expectStandaloneIncludes: ["revenue", "2022"],
    note: "Elliptical follow-up carries the prior tool (sales_total) + shifts the window to FY 2022-23; the standalone rewrite (→ '…FY 2022-23') is the P1 target. `compare` is intentionally UNASSERTED: nova-2-lite often returns this in comparison form (FY23-24 vs FY22-23), which is ACCEPTED — the intended window (FY22-23) is answered either way. Forcing single-window would mean regex-classifying the follow-up, which we've rejected on principle.",
  },
  {
    id: "followup-party",
    question: "what about Bharat Traders?",
    priorQuestions: ["how much revenue did we get from Acme Corp?"],
    path: "follow-up",
    outcome: "full-answer",
    expectTools: ["party_sales"],
    expectCompare: false,
    expectArgs: { party_name: "Bharat Traders" },
    expectStandaloneIncludes: ["revenue", "Bharat Traders"],
    note: "'what about X' carries the prior tool, swaps the party (not a comparison — compare stays false).",
  },

  /* ── Compositional / partial coverage (the headline §5 case) ── */
  {
    id: "compositional-cost-structure",
    question: "what's the best cost structure to maximise profit while balancing quality?",
    path: "compositional",
    outcome: "partial-coverage",
    expectAspects: ["cost", "quality"],
    expectUncovered: ["quality"],
    expectDisclosure: true,
    note: "Discriminates decompositional capability: the planner must break this into aspects (a cost aspect covered by money_flow/expense_heads/profit_loss) and disclose 'quality' as uncovered. Labels kept loose (fuzzy substring) — exact wording/tool varies by model; the test is that decomposition HAPPENS (non-empty aspects + quality uncovered), which a weak planner punts on by returning a bare KB query.",
  },

  /* ── E1 decouple: kbQuery ⊥ conceptual — the "numbers + cited guidance" plan ── */
  {
    id: "advisory-cited-guidance",
    question: "should I raise my prices to improve profitability?",
    path: "compositional",
    outcome: "partial-coverage",
    expectTools: ["profit_loss"],
    expectConceptual: false,
    expectKbQuery: true,
    note: "E1 decouple lock: a DATA + advisory ask must pull the metric (profitability → profit_loss) AND emit a kbQuery for the benchmark (pricing/margin best practice), producing the 'numbers + cited guidance' plan — WITHOUT flipping conceptual. Guards the coupling regression: kbQuery must be settable on a conceptual:false plan. Deliberately a PRICING ask — distinct from the prompt's marketing few-shot — so a pass reflects genuine decomposition, not prompt-memory recall. Doubles as the near-miss probe for the marketing few-shot ('should I spend more on marketing…' → expense_heads): copying it here would wrongly pick expense_heads over profit_loss.",
  },

  /* ── Few-shot OVER-COPY probes: questions SIMILAR to a prompt few-shot but that
        MUST map differently. They fail if the planner parrots the example instead of
        attending to the distinguishing feature — the empirical guard for prompt-memory
        recall. (The pricing case above is the third probe, for the marketing example.) ── */
  {
    id: "nearmiss-sales-by-product",
    question: "what were my sales last month by product?",
    path: "scalar",
    outcome: "full-answer",
    expectTools: ["stock_ranking"],
    note: "Near-miss to the few-shot 'what were my sales last month?' (→ sales_total). The 'by product' modifier MUST pull a product ranking (stock_ranking); a sales_total-only plan means the planner copied the example and dropped the modifier. Tests attend-to-breakdown.",
  },
  {
    id: "nearmiss-revenue-loyalty",
    question: "what's driving my revenue and are my customers loyal?",
    path: "compositional",
    outcome: "partial-coverage",
    forbidTools: ["expense_heads"],
    expectConceptual: false,
    note: "Near-miss to the few-shot 'what's driving my costs and are my suppliers reliable?' (→ expense_heads + supplier reliability uncovered). This swaps costs→revenue and suppliers→customers; expense_heads appearing means the planner copied the cost example instead of attending to the revenue/customer domain. Tests attend-to-domain-swap.",
  },
];
