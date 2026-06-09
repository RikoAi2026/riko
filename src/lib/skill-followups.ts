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

   IMPORTANT: each `query` is a phrasing the chat actually handles, so a
   tap never dead-ends on "I didn't catch that". Two kinds:
   - ACTION chips launch a real flow in chat (a procedure confirm wizard
     or the financing flow). To fire a launch the query must pass the
     classifier gate: start with an imperative (run/prep/post/…) OR carry
     a trailing "for <month>", AND match a PROCEDURE_PATTERNS regex
     (chat.tsx). Flagship skills lead with one of these.
   - EXPLORE chips reuse the proven empty-state / seed prompts (analytical
     widgets). Always-safe fallbacks.
   Labels can be skill-flavoured; queries stay on the proven set.
   Anything not listed → GENERIC below. */
const FOLLOWUPS: Record<string, SkillFollowUp[]> = {
  "monthly-receivables-dunning": [
    { label: "Send the reminders", query: "Send bulk reminders for May" },
    { label: "Who still owes me?", query: "Who owes me money?" },
    { label: "6-week cash forecast", query: "Show 6-week cash forecast" },
  ],
  "monthly-payables": [
    { label: "Record a payment", query: "Record a payment to Sandalwood Suppliers" },
    { label: "Who do I owe?", query: "Who do I owe?" },
    { label: "6-week cash forecast", query: "Show 6-week cash forecast" },
  ],
  "monthly-mis": [
    { label: "Revenue trend", query: "Revenue trend this year" },
    { label: "Top customers", query: "Top customers by revenue" },
    { label: "Recurring revenue %", query: "Recurring revenue %" },
  ],
  "gstr-2b-recon": [
    { label: "Prep GSTR-3B", query: "Prep GSTR-3B for May" },
    { label: "Reconcile 2B", query: "Reconcile March 2B" },
    { label: "Filing calendar", query: "Filing delay calendar" },
  ],
  "gstr-3b-summary-prep": [
    { label: "Prep GSTR-1", query: "Prep GSTR-1 for May" },
    { label: "Reconcile 2B", query: "Reconcile March 2B" },
    { label: "Filing calendar", query: "Filing delay calendar" },
  ],
  "gstr-1-outward-prep": [
    { label: "Prep GSTR-3B", query: "Prep GSTR-3B for May" },
    { label: "State-wise sales", query: "State-wise sales" },
  ],
  "vendor-gstin-validation": [
    { label: "Prep GSTR-3B", query: "Prep GSTR-3B for May" },
    { label: "Related-party check", query: "Related-party transactions" },
  ],
  "bank-recon": [
    { label: "Post the safe matches", query: "Post bank adjustments for May" },
    { label: "Who owes me money?", query: "Who owes me money?" },
  ],
  "quick-post-adjustments": [
    { label: "Post the safe matches", query: "Post bank adjustments for May" },
    { label: "6-week cash forecast", query: "Show 6-week cash forecast" },
  ],
  "multi-bank-treasury": [
    { label: "Cash runway", query: "What's my cash runway?" },
    { label: "6-week cash forecast", query: "Show 6-week cash forecast" },
  ],
  "top-customer-health-scan": [
    { label: "Draft a call list", query: "Prep a call script for my top customer" },
    { label: "Top customers", query: "Top customers by revenue" },
  ],
  "customer-health-snapshot": [
    { label: "Draft a call list", query: "Prep a call script for my top customer" },
    { label: "Top customers", query: "Top customers by revenue" },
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
    { label: "Prep for the QBR", query: "Prep a brief for the QBR" },
    { label: "Revenue trend", query: "Revenue trend this year" },
  ],
  "channel-performance-memo": [
    { label: "Prep for the QBR", query: "Prep a brief for the QBR" },
    { label: "State-wise sales", query: "State-wise sales" },
  ],
  "sales-forecast-update": [
    { label: "Prep for the QBR", query: "Prep a brief for the QBR" },
    { label: "Revenue trend", query: "Revenue trend this year" },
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
