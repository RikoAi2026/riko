/* ═══════════════════════════════════════════════════════════════
   skill-followups — "what next" suggestions for a finished run.

   A finished skill/job is a launchpad, not a terminus. Given a
   procedure slug, return 2-3 domain-aware next steps. Each fires
   `riko:ask-riko` with `query`, so the user continues the work in
   chat (the conversational thread) instead of dead-ending on a
   report page. Used by both the chat done-state
   (ChatProcedureLaunch) and the Work Job detail.

   Honesty: these are illustrative continuations on sample data.
   ═══════════════════════════════════════════════════════════════ */

export interface SkillFollowUp {
  /** Short chip label. */
  label: string;
  /** The message dropped into chat when the chip is tapped. */
  query: string;
}

/* Per-skill next steps. Keys are procedure slugs (procedures.ts).

   IMPORTANT: each `query` is a phrasing the chat classifier actually
   handles (drawn from the empty-state prompt grid + seed
   conversations), so tapping a chip produces a real answer/widget,
   never an "I didn't catch that" fallback. Labels can be skill-flavoured;
   queries stay on the proven set. Anything not listed → GENERIC below. */
const FOLLOWUPS: Record<string, SkillFollowUp[]> = {
  "monthly-receivables-dunning": [
    { label: "Who still owes me?", query: "Who owes me money?" },
    { label: "6-week cash forecast", query: "Show 6-week cash forecast" },
    { label: "Top customers", query: "Top customers by revenue" },
  ],
  "monthly-payables": [
    { label: "Who do I owe?", query: "Who do I owe?" },
    { label: "6-week cash forecast", query: "Show 6-week cash forecast" },
  ],
  "monthly-mis": [
    { label: "Revenue trend", query: "Revenue trend this year" },
    { label: "Top customers", query: "Top customers by revenue" },
    { label: "Recurring revenue %", query: "Recurring revenue %" },
  ],
  "gstr-2b-recon": [
    { label: "Reconcile 2B", query: "Reconcile March 2B" },
    { label: "Filing calendar", query: "Filing delay calendar" },
  ],
  "gstr-3b-summary-prep": [
    { label: "Reconcile 2B", query: "Reconcile March 2B" },
    { label: "Filing calendar", query: "Filing delay calendar" },
  ],
  "gstr-1-outward-prep": [
    { label: "State-wise sales", query: "State-wise sales" },
    { label: "Filing calendar", query: "Filing delay calendar" },
  ],
  "vendor-gstin-validation": [
    { label: "Related-party check", query: "Related-party transactions" },
    { label: "Filing calendar", query: "Filing delay calendar" },
  ],
  "bank-recon": [
    { label: "Who owes me money?", query: "Who owes me money?" },
    { label: "6-week cash forecast", query: "Show 6-week cash forecast" },
  ],
  "quick-post-adjustments": [
    { label: "Who owes me money?", query: "Who owes me money?" },
    { label: "6-week cash forecast", query: "Show 6-week cash forecast" },
  ],
  "multi-bank-treasury": [
    { label: "Cash runway", query: "What's my cash runway?" },
    { label: "6-week cash forecast", query: "Show 6-week cash forecast" },
  ],
  "top-customer-health-scan": [
    { label: "Top customers", query: "Top customers by revenue" },
    { label: "LTV vs recency", query: "Customer LTV vs recency" },
  ],
  "customer-health-snapshot": [
    { label: "Top customers", query: "Top customers by revenue" },
    { label: "LTV vs recency", query: "Customer LTV vs recency" },
  ],
  "daily-founder-briefing": [
    { label: "Cash runway", query: "What's my cash runway?" },
    { label: "Who owes me money?", query: "Who owes me money?" },
  ],
  "cash-flow-13w": [
    { label: "Cash runway", query: "What's my cash runway?" },
    { label: "6-week cash forecast", query: "Show 6-week cash forecast" },
  ],
  "voucher-anomaly-scan": [
    { label: "Cyclic transactions", query: "Cyclic transactions" },
    { label: "Related-party check", query: "Related-party transactions" },
  ],
  "reorder-recommendations": [
    { label: "Dead stock SKUs", query: "Dead stock SKUs" },
    { label: "State-wise sales", query: "State-wise sales" },
  ],
  "dead-stock-liquidation": [
    { label: "Dead stock SKUs", query: "Dead stock SKUs" },
    { label: "State-wise sales", query: "State-wise sales" },
  ],
  "weekly-sales-pulse": [
    { label: "Revenue trend", query: "Revenue trend this year" },
    { label: "State-wise sales", query: "State-wise sales" },
  ],
  "channel-performance-memo": [
    { label: "State-wise sales", query: "State-wise sales" },
    { label: "Top customers", query: "Top customers by revenue" },
  ],
  "sales-forecast-update": [
    { label: "Revenue trend", query: "Revenue trend this year" },
    { label: "Recurring revenue %", query: "Recurring revenue %" },
  ],
  /* Banking / ICICI demo */
  "icici-stock-book-debt": [
    { label: "Who owes me money?", query: "Who owes me money?" },
    { label: "Explore financing", query: "Explore financing for my Amazon receivable" },
  ],
  "drawing-power-monitor": [
    { label: "Who owes me money?", query: "Who owes me money?" },
    { label: "6-week cash forecast", query: "Show 6-week cash forecast" },
  ],
  "wc-gap-financing-scan": [
    { label: "Explore financing", query: "Explore financing for my Amazon receivable" },
    { label: "Who owes me money?", query: "Who owes me money?" },
  ],
};

/* Sensible fallback for any skill without bespoke next steps. Both
   queries are proven empty-state prompts, so they always answer. */
const GENERIC: SkillFollowUp[] = [
  { label: "Cash runway", query: "What's my cash runway?" },
  { label: "Revenue trend", query: "Revenue trend this year" },
];

/** Next-step suggestions for a finished run of `slug`. */
export function getSkillFollowUps(slug: string): SkillFollowUp[] {
  return FOLLOWUPS[slug] ?? GENERIC;
}
