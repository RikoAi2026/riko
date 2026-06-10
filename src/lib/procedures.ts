/* ═══════════════════════════════════════════════════════════════
   Riko Procedures — mock catalog + sample jobs

   This is the UX-mockup data layer for the Basis-style Library /
   Jobs / Files surface (see docs/basis-ai-clone-prd-v3.md). Pure
   mock data. No database, no runtime, no real deliverables.

   When the real backend lands, the shape of `Procedure` and `Job`
   here mirrors the planned Supabase rows so the UI can swap from
   mock data to live data with minimal refactor.
   ═══════════════════════════════════════════════════════════════ */

export type Practice = "cas" | "tax" | "audit" | "compliance" | "fpa" | "banking" | "other";

export type JobStatus =
  | "in_progress"
  | "needs_attention"
  | "ready_for_review"
  | "viewed"
  | "failed"
  | "cancelled";

export type DeliverableType = "xlsx" | "docx" | "pdf";

export type InputAccepts = "file" | "tally" | "value";

export interface ProcedureInputSlot {
  slot_key: string;
  label: string;
  required: boolean;
  accepts: InputAccepts;
  /** Hint shown beneath the label, e.g. "Auto-pulled from Tally". */
  hint?: string;
  /** For accepts:'file' — allowed extensions, lowercase, no dot. */
  file_types?: ("pdf" | "xlsx" | "docx" | "csv")[];
  /** Can this slot hold more than one file? */
  multiple?: boolean;
  /** For accepts:'tally' — the resolved display value (mock). */
  tally_resolved?: string;
}

export interface ProcedureXlsxTab {
  name: string;
  /** Tabs are color-grouped — neutral / teal / green / amber / purple. */
  color_group: "neutral" | "teal" | "green" | "amber" | "purple";
  order: number;
  sheet_purpose:
    | "table_of_contents"
    | "overview"
    | "primary_statement"
    | "supporting"
    | "review_only";
}

export interface ProcedureOutput {
  key: string;
  label: string;
  type: DeliverableType;
  xlsx_template?: { tabs: ProcedureXlsxTab[] };
}

export interface ProcedureStep {
  step_key: string;
  title: string;
  order: number;
  kind: "tally_pull" | "compute" | "compose" | "render";
}

export interface Procedure {
  slug: string;
  name: string;
  description: string;
  tags: string[];
  practice: Practice;
  tier: 1 | 2;
  /** Human readable last-run hint for the Library card. */
  last_run?: string;
  input_schema: ProcedureInputSlot[];
  output_schema: ProcedureOutput[];
  step_plan: ProcedureStep[];
  /** Ramp-informed editable-SOP layer (Addendum J). A Skill is this
   *  Procedure viewed as an editable playbook. Optional — when absent,
   *  skills.ts derives a baseline from the fields above. */
  skill?: SkillDoc;
}

/* ─────────────────────────────────────────────────────────────
   Skills — Procedures viewed as editable SOPs (Addendum J).
   The 9-section blueprint Ramp Stack confirmed (Addendum H). The
   sections NOT already covered by description / input_schema /
   step_plan / output_schema live here.
   ─────────────────────────────────────────────────────────── */

/** One short happy-path or edge-case exchange. */
export interface SkillExample {
  /** What the founder / CA says. */
  user: string;
  /** How Riko responds or what it does. */
  riko: string;
}

/** Per-client override — a Skill is firm IP; each client can carry
 *  its own particulars (different GL accounts, GST treatment, tone). */
export interface SkillClientNote {
  /** Matches a CLIENTS name in data.ts. */
  client: string;
  notes: string[];
}

export interface SkillDoc {
  /** Positive scope — when this skill should fire. */
  use_when: string[];
  /** Negative scope — when it should NOT fire. */
  do_not_use_when: string[];
  /** Other skills that compose with this one (names). */
  composes_with?: string[];
  /** Explicit constraints + decision criteria with concrete
   *  thresholds (GST rates, TDS sections, e-invoice limits, GSTIN
   *  format). The part a CA reads, edits, and trusts. */
  key_rules: string[];
  /** Boundaries — what this skill deliberately does not attempt. */
  not_supported: string[];
  /** 1-2 short conversations showing the happy path / an edge case. */
  examples: SkillExample[];
  /** Concrete observable exit conditions. Falls back to output_schema. */
  done_when?: string[];
  /** Grows over time as production issues are discovered. */
  known_issues?: string[];
  /** Per-client variants — firm IP, scoped per client. */
  client_notes?: SkillClientNote[];
  /** Provenance: Riko default vs the firm's own customisation. */
  source?: "riko-default" | "firm-custom";
  /** Mockup edit-state metadata (local-demo only). */
  edited_by?: string;
  edited_at?: string;
}

export interface JobDeliverable {
  key: string;
  label: string;
  filename: string;
  type: DeliverableType;
  size_kb: number;
}

export interface JobStepTrace {
  step_key: string;
  title: string;
  state: "done" | "in_flight" | "pending";
  reasoning?: string;
}

export interface JobKeyResult {
  label: string;
  value: string;
}

/** Timestamped agent action for the Job-detail activity timeline.
 *  Ramp-informed (Addendum I): every output traces back to its source. */
export interface JobActivity {
  ts: string;
  verb: string;
  source?: "tally" | "bank" | "gst" | "drive" | "compute" | "render" | "post";
  file?: string;
}

export interface Job {
  id: string;
  procedure_slug: string;
  procedure_name: string;
  client_name: string;
  /** Accounting period this job covers, e.g. "May 2026". Drives the
   *  board's client+period grouping/filtering. Optional — jobPeriod()
   *  falls back to parsing the job's text for legacy/seed jobs. */
  period?: string;
  status: JobStatus;
  age: string;
  triggered_by: "user" | "schedule" | "whatsapp";
  preview: string;
  deliverables: JobDeliverable[];
  /** Narrative summary shown in Job detail body. */
  summary_paragraph?: string;
  key_results?: JobKeyResult[];
  findings_paragraphs?: string[];
  assumptions?: string[];
  /** Steps for the right drawer (in detail view) and Working… checklist. */
  steps: JobStepTrace[];
  /** Optional hand-authored activity feed; if absent the Job-detail
   *  timeline derives one from steps + deliverables. */
  activity?: JobActivity[];
  /** If status === 'needs_attention'. */
  pending_question?: string;
  /** Lock icon state. */
  locked: boolean;
}

/** The accounting period a job covers — the explicit field when set,
 *  else parsed from the job's preview/summary so seed jobs that name
 *  "May 2026" in prose still tag correctly on the board. */
export function jobPeriod(job: Job): string | undefined {
  if (job.period) return job.period;
  const text = `${job.preview} ${job.summary_paragraph ?? ""}`;
  const month = text.match(
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}\b/i,
  );
  if (month) return month[0];
  const quarter = text.match(/\bQ[1-4](?:\s*FY)?\s*['-]?\s*\d{2,4}\b/i);
  return quarter ? quarter[0].replace(/\s+/g, " ").trim() : undefined;
}

/* ─────────────────────────────────────────────────────────────
   The 14 Procedures (Tier 1 = ships first, Tier 2 = follow-up)
   ─────────────────────────────────────────────────────────── */

export const PROCEDURES: Procedure[] = [
  // ───── TIER 1 ─────
  // Daily Founder Briefing — first because it's the founder's daily
  // touchpoint. Sketch A from the founder-perspective addendum.
  // 5-minute morning brief: cash + 7d delta, top 3 actions, what
  // needs approval, one forward-looking nudge. The output is a
  // 1-page DOCX you can read between two meetings.
  {
    slug: "daily-founder-briefing",
    name: "Daily Founder Briefing",
    description:
      "Your 5-minute morning brief — cash position with 7-day delta, top 3 actions for today, what needs your approval, and one forward-looking nudge. Built for the founder, not the workpaper.",
    tags: ["Founder", "Daily", "FP&A"],
    practice: "fpa",
    tier: 1,
    last_run: "Today, 6:02 AM",
    input_schema: [
      {
        slot_key: "as_of",
        label: "As of",
        required: true,
        accepts: "value",
        tally_resolved: "Today (26 May 2026)",
        hint: "Defaults to right now",
      },
      {
        slot_key: "company",
        label: "Company",
        required: true,
        accepts: "tally",
        tally_resolved: "Bandra Soap Pvt Ltd",
      },
      {
        slot_key: "channel",
        label: "Delivery channel",
        required: false,
        accepts: "value",
        tally_resolved: "WhatsApp + 1-page DOCX (default)",
        hint: "WhatsApp · Email · DOCX",
      },
    ],
    output_schema: [
      { key: "briefing_docx", label: "Daily Founder Briefing", type: "docx" },
    ],
    step_plan: [
      { step_key: "pull_cash", title: "Pulling live cash balance + 7-day trend", order: 1, kind: "tally_pull" },
      { step_key: "pull_overnight", title: "Reading what the team approved overnight", order: 2, kind: "tally_pull" },
      { step_key: "score_actions", title: "Scoring today's top 3 actions by impact + urgency", order: 3, kind: "compute" },
      { step_key: "find_approvals", title: "Collecting items waiting on your approval", order: 4, kind: "compute" },
      { step_key: "spot_forward", title: "Spotting one forward-looking nudge", order: 5, kind: "compute" },
      { step_key: "draft_brief", title: "Drafting your briefing in founder voice", order: 6, kind: "compose" },
      { step_key: "render", title: "Rendering 1-page brief", order: 7, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-05-30",
      use_when: [
        "The founder's first look of the day — a 5-minute read before meetings start.",
        "Someone asks 'where do I stand?' and wants the answer in one breath, not a workbook.",
        "Scheduled 6 AM IST as the daily touchpoint.",
      ],
      do_not_use_when: [
        "Deep financial analysis is needed — that's the Monthly MIS Pack.",
        "Building an investor or board pack — separate skill, longer form.",
        "Briefing a CA firm across its whole client book — that's the Portfolio Morning Brief.",
      ],
      composes_with: ["Monthly MIS Pack", "Cash Runway Scenarios"],
      key_rules: [
        "Cash position is the lifeline metric. Lead with it and the 7-day delta, always.",
        "Surface at most 3 actions, ranked by impact × urgency. Never a longer list — the founder has four minutes.",
        "Founder voice: declarative, Indian context (lakhs / crores), no corporate jargon, no AI cosplay.",
        "Only surface approvals that are actually within the founder's authority to clear.",
        "One forward-looking nudge, not five. Pick the single thing worth thinking about today.",
      ],
      not_supported: [
        "Sending the brief over WhatsApp itself (Riko drafts; dispatch is a labelled preview today).",
        "Personalised investment or financing advice — Riko states the numbers, it does not advise.",
        "Multi-company roll-ups in one brief — one company per brief.",
      ],
      examples: [
        {
          user: "what's my morning brief?",
          riko: "Cash ₹38.2L, down ₹4.1L over 7 days. Top 3: approve the Pinehill payable batch, chase Nykaa's ₹4.8L promise (due today), file GSTR-3B before the 20th. One nudge: runway is 24 days — worth a pricing look this week.",
        },
        {
          user: "why is hiring flagged?",
          riko: "Runway is 24 days. A ₹1.2L/month hire pulls it to 19. Deferring the start by a month keeps you above your 21-day floor — your call.",
        },
      ],
      known_issues: [
        "The 7-day delta needs at least 7 days of synced Tally data; new companies show 'building baseline' instead.",
        "Overnight approvals only appear if the team acted inside Riko — actions taken straight in Tally aren't captured yet.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "Runway is the headline — Yogesh reads this number first.",
            "Cash floor is ₹10L; flag amber the moment projected balance dips below it.",
          ],
        },
      ],
    },
  },
  {
    slug: "monthly-receivables-dunning",
    name: "Monthly Receivables & Dunning Pack",
    description:
      "Ages receivables, identifies overdue parties by bucket, and drafts WhatsApp/email reminders per party — ready to review and dispatch.",
    tags: ["Receivables", "Dunning", "CAS", "Monthly"],
    practice: "cas",
    tier: 1,
    last_run: "3d ago",
    input_schema: [
      {
        slot_key: "period",
        label: "Period",
        required: true,
        accepts: "value",
        tally_resolved: "May 2026",
        hint: "As-of date for ageing buckets",
      },
      {
        slot_key: "company",
        label: "Company",
        required: true,
        accepts: "tally",
        tally_resolved: "Bandra Soap Pvt Ltd",
      },
      {
        slot_key: "dunning_tone",
        label: "Dunning tone",
        required: false,
        accepts: "value",
        tally_resolved: "Friendly (default)",
        hint: "Friendly / Firm / Final",
      },
    ],
    output_schema: [
      {
        key: "ar_workbook",
        label: "Aged Debtors Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "AGED DEBTORS", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "0-30 DAYS", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "31-60 DAYS", color_group: "green", order: 5, sheet_purpose: "supporting" },
            { name: "61-90 DAYS", color_group: "green", order: 6, sheet_purpose: "supporting" },
            { name: "90+ DAYS", color_group: "amber", order: 7, sheet_purpose: "review_only" },
            { name: "DUNNING DRAFTS", color_group: "purple", order: 8, sheet_purpose: "review_only" },
          ],
        },
      },
      { key: "dunning_summary", label: "Dunning Summary Memo", type: "docx" },
    ],
    step_plan: [
      { step_key: "resolve_period", title: "Resolving period boundaries", order: 1, kind: "compute" },
      { step_key: "pull_open_invoices", title: "Pulling open sales invoices", order: 2, kind: "tally_pull" },
      { step_key: "pull_receipts", title: "Pulling unallocated receipts", order: 3, kind: "tally_pull" },
      { step_key: "compute_ageing", title: "Computing ageing buckets", order: 4, kind: "compute" },
      { step_key: "score_overdue", title: "Scoring overdue severity by party", order: 5, kind: "compute" },
      { step_key: "draft_dunning", title: "Drafting per-party reminder copy", order: 6, kind: "compose" },
      { step_key: "render_xlsx", title: "Rendering aged debtors workbook", order: 7, kind: "render" },
      { step_key: "render_docx", title: "Rendering dunning summary memo", order: 8, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-05-26",
      use_when: [
        "Month-end receivables ageing with per-party reminder drafts.",
        "A party tips into a new ageing bucket and needs a nudge.",
        "The founder asks 'who's overdue?' or 'send today's reminders'.",
      ],
      do_not_use_when: [
        "Dispatching reminders at scale — that's the template-bound Send Bulk Reminders pipeline.",
        "Legal or recovery action on a defaulting party.",
        "Writing off a bad debt — that's a journal entry, not a dunning run.",
      ],
      composes_with: ["Send Bulk Reminders", "Top Customer Health Scan"],
      key_rules: [
        "Age on the invoice due date, not the invoice date.",
        "Buckets are 0-30 / 31-60 / 61-90 / 90+ days. Tone escalates with the bucket: Friendly → Firm → Final.",
        "Never auto-escalate a party flagged promise-to-pay within the last 14 days — hold at the current tone.",
        "Reminders are template-bound (DLT for SMS, WABA for WhatsApp). Riko picks and fills an approved template; it does not free-draft message bodies.",
        "Top-tier customers stay on a relationship-aware tone even past 60 days unless the founder says otherwise.",
      ],
      not_supported: [
        "Actually sending the messages (read-only today; drafts are a labelled preview).",
        "Issuing legal notices or filing in MSME Samadhaan.",
        "Settling a disputed invoice — that needs a human decision.",
      ],
      examples: [
        {
          user: "run dunning for May",
          riko: "Ages 47 parties, drafts 23 reminders across Friendly / Firm / Final tones, and flags Maharashtra-Pune-Premium (₹12L, just crossed 91 days) for a call before the reminder fires.",
        },
        {
          user: "skip Nykaa this round",
          riko: "Excluded. They promised payment by the 24th — I'll hold and re-check after.",
        },
      ],
      known_issues: [
        "A party with multiple GSTINs can double-count across buckets; pick the billing GSTIN if it looks doubled.",
        "Manually-raised credit notes aren't netted before ageing yet — verify large 90+ balances.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "Nykaa E-Retail is top-tier — keep a Friendly tone even past 60 days.",
            "Distributor parties (Pune, Nagpur) are fine on the standard escalation ladder.",
          ],
        },
      ],
    },
  },
  {
    slug: "monthly-payables",
    name: "Monthly Payables Prioritisation",
    description:
      "Builds a payables priority list with cash-on-hand context and suggests a dispatch batch sized to your bank balance.",
    tags: ["Payables", "Cash", "CAS", "Monthly"],
    practice: "cas",
    tier: 1,
    last_run: "5d ago",
    input_schema: [
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "period", label: "Period", required: true, accepts: "value", tally_resolved: "May 2026" },
      { slot_key: "bank_ledger", label: "Primary bank ledger", required: true, accepts: "tally", tally_resolved: "HDFC Current 4521" },
      { slot_key: "cash_floor", label: "Minimum bank balance to retain", required: false, accepts: "value", tally_resolved: "₹10L (default)" },
    ],
    output_schema: [
      {
        key: "ap_workbook",
        label: "Payables Priority Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "PAYABLE PICKS", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "ALL PAYABLES", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "BANK BALANCES", color_group: "green", order: 5, sheet_purpose: "supporting" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 6, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [
      { step_key: "resolve_period", title: "Resolving period boundaries", order: 1, kind: "compute" },
      { step_key: "pull_payables", title: "Pulling open purchase bills", order: 2, kind: "tally_pull" },
      { step_key: "pull_bank", title: "Pulling bank balances", order: 3, kind: "tally_pull" },
      { step_key: "score_priority", title: "Scoring payment priority · MSE 45-day first", order: 4, kind: "compute" },
      { step_key: "pick_batch", title: "Selecting payable batch under cash floor", order: 5, kind: "compute" },
      { step_key: "render_xlsx", title: "Rendering payables workbook", order: 6, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-09",
      use_when: [
        "Prioritising which vendor bills to pay this cycle within a cash floor.",
        "Protecting the tax deduction on Micro & Small enterprise (MSE) dues.",
        "Proposing a payment batch sized to the bank balance.",
      ],
      do_not_use_when: [
        "Making the payment or releasing funds — Riko drafts the batch; you pay.",
        "Determining a vendor's legal MSE status authoritatively (confirm via Udyam).",
      ],
      composes_with: ["Multi-Bank Treasury Snapshot"],
      key_rules: [
        "Pay Micro & Small (MSE) vendors approaching their MSMED-Act limit first — 45 days with a written agreement, 15 days without. Sec 43B(h) (from 1 Apr 2024) disallows the expense in the current FY if an MSE isn't paid in time; it becomes deductible only when actually paid.",
        "Late MSE payment also attracts compound interest at 3× the RBI bank rate (MSMED Act), and that interest is itself not tax-deductible. Flag the at-risk MSE bills explicitly.",
        "Identify MSE vendors from the Udyam flag in the master; the buyer need not be registered for 43B(h) to bite. Where MSE status is unknown, flag for confirmation rather than assume.",
        "After the MSE-first layer, sequence the rest by due date, early-payment discount, and supplier criticality — sized to keep the bank balance above your cash floor.",
        "Riko proposes a payment batch for your approval; it never pays — payment is your action on the bank/portal.",
      ],
      not_supported: [
        "Executing payments or scheduling bank transfers.",
        "A definitive MSME-classification ruling.",
      ],
      examples: [
        {
          user: "who do I pay first this month?",
          riko: "Two Udyam-registered MSE vendors cross their 45-day mark in 4 days — pay those first, or you lose the deduction this FY under 43B(h) and trigger 3× bank-rate interest. After them, the batch keeps HDFC above your ₹10L floor.",
        },
      ],
      done_when: [
        "MSE vendors at risk of the 43B(h) cut-off are surfaced first, with the at-risk amount.",
        "The proposed batch is sequenced + sized to the cash floor and rendered for your approval.",
      ],
      known_issues: [
        "MSE status depends on the Udyam flag in the vendor master; if it's missing, the 43B(h) risk can't be auto-detected — keep vendor MSE flags current.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "Check which suppliers are Udyam-registered; their bills jump the queue near 45 days to protect the deduction.",
          ],
        },
      ],
    },
  },
  {
    slug: "gstr-2b-recon",
    name: "GSTR-2B Reconciliation",
    description:
      "Pulls 2B via INFINI, reconciles it against book GST entries, and produces a match report with filing draft.",
    tags: ["GST", "2B", "Compliance", "Monthly"],
    practice: "compliance",
    tier: 1,
    last_run: "7d ago",
    input_schema: [
      { slot_key: "gstin", label: "GSTIN", required: true, accepts: "tally", tally_resolved: "27AABCS1234L1Z5" },
      { slot_key: "period", label: "Return period", required: true, accepts: "value", tally_resolved: "May 2026" },
      { slot_key: "supporting", label: "Supplier statements (optional)", required: false, accepts: "file", multiple: true, file_types: ["pdf", "xlsx"] },
    ],
    output_schema: [
      {
        key: "recon_workbook",
        label: "GSTR-2B Match Report",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "MATCHED", color_group: "green", order: 3, sheet_purpose: "supporting" },
            { name: "PARTIAL MATCH", color_group: "amber", order: 4, sheet_purpose: "review_only" },
            { name: "UNMATCHED", color_group: "amber", order: 5, sheet_purpose: "review_only" },
            { name: "FILING DRAFT", color_group: "purple", order: 6, sheet_purpose: "primary_statement" },
          ],
        },
      },
    ],
    step_plan: [
      { step_key: "pull_2b", title: "Pulling GSTR-2B via INFINI", order: 1, kind: "tally_pull" },
      { step_key: "pull_book", title: "Pulling book GST entries", order: 2, kind: "tally_pull" },
      { step_key: "match", title: "Matching invoice-by-invoice", order: 3, kind: "compute" },
      { step_key: "score_partials", title: "Flagging partial matches", order: 4, kind: "compute" },
      { step_key: "draft_filing", title: "Drafting filing entries", order: 5, kind: "compose" },
      { step_key: "render_xlsx", title: "Rendering match report", order: 6, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-05-28",
      use_when: [
        "Reconciling purchase ITC against the GSTR-2B for a return period.",
        "Before filing GSTR-3B, to confirm how much input credit is actually claimable.",
        "Investigating a gap between book ITC and the portal ITC figure.",
      ],
      do_not_use_when: [
        "Filing the return on the GST portal — Riko drafts the figures, it does not file.",
        "Reconciling outward supplies — that is GSTR-1 prep, a separate skill.",
        "Chasing a supplier who hasn't filed — that's the receivables / vendor-follow-up skill.",
      ],
      composes_with: ["GSTR-3B Summary Prep", "Vendor GSTIN Validation"],
      key_rules: [
        "Match on GSTIN + invoice number first. Only then fuzzy-match the remainder by date + amount within ₹100 tolerance.",
        "Every line resolves to one of four outcomes, each handled differently: matched (stage the ITC), in-2B-not-books (draft the missing purchase voucher), in-books-not-2B (supplier hasn't filed — park, not claimable yet), value-mismatch-over-tolerance (flag for review).",
        "Claim ITC strictly as it appears in 2B. Rule 36(4) provisional credit was removed from Jan 2022 (Sec 16(2)(aa)) — no claiming ahead of the supplier's filing.",
        "Sec 16(2)(c): if the supplier files after the cut-off (11th, or 13th under QRMP) the invoice misses this period's 2B — defer the claim to the period it appears in.",
        "Blocked credits u/s 17(5) and reverse-charge self-invoices leave the 2B match path — exclude them and route RCM to GSTR-3B Table 3.1(d), checked separately.",
        "Above the materiality threshold, a human disposes the unmatched credit — receipt, refund, defer, or chase. Riko never auto-resolves a material gap.",
        "ITC taken in 3B above the 2B figure beyond the threshold triggers a Rule 88D intimation (DRC-01C): pay with interest or explain within 7 days. Keep 3B ITC ≤ 2B unless there's a documented reason.",
        "IMS actions (accept / reject / pending) change what lands in 2B — reconcile against the post-IMS statement, not the raw feed.",
        "The return period must equal the 2B period exactly. A May return reconciles against May 2B, never April — the single most common error.",
        "GSTIN must be 15 characters and active; vendor names under 80% similarity are flagged partial, never auto-matched.",
      ],
      not_supported: [
        "Filing on the GST portal (Riko is read-only on Tally today; figures are a labelled preview).",
        "Amending a filed GSTR-1 or raising credit notes.",
        "Cross-period carry-forward of unclaimed ITC (manual call for now).",
      ],
      done_when: [
        "Every 2B line is matched or assigned one of the four outcomes.",
        "Each material unmatched credit has a human disposition recorded.",
        "The eligible-ITC figure is set and the 2B Match Report is rendered for your review.",
      ],
      examples: [
        {
          user: "run 2b recon for May",
          riko: "Confirms the GSTIN (27AABCS1234L1Z5) and period (May 2026), pulls 2B via INFINI, matches invoice-by-invoice, and returns a match report: ₹6.79L claimable, 124 matched, 18 unmatched, 2 self-invoices excluded.",
        },
        {
          user: "why is ₹6,790 being held?",
          riko: "That invoice from Sandalwood Suppliers isn't in your 2B yet — they haven't filed their GSTR-1 for the period. It's not claimable until they do. I've flagged it to chase.",
        },
      ],
      known_issues: [
        "Fuzzy matching can over-match when two invoices share the same amount and date — review the PARTIAL MATCH tab before posting.",
        "Multi-GSTIN companies must have the GSTIN picked explicitly in intake; Riko won't guess which registration.",
        "IMS is recent and still settling — if a supplier amends after you've actioned a record, the 2B can shift; re-pull before filing.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "27AABCS1234L1Z5 is the active Maharashtra GSTIN — reconcile against this one.",
            "Ignore the dormant Gujarat registration; it carries no inward supplies.",
          ],
        },
      ],
    },
  },
  {
    slug: "monthly-mis",
    name: "Monthly MIS Pack",
    description:
      "Builds a monthly P&L with Gross Margin, CM1, CM2, and EBITDA bridges, plus a chart pack — live-formula workbook and a Word memo summarising findings.",
    tags: ["MIS", "P&L", "Monthly Close", "CAS"],
    practice: "fpa",
    tier: 1,
    last_run: "2h ago",
    input_schema: [
      { slot_key: "period", label: "Period", required: true, accepts: "value", tally_resolved: "May 2026" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "supporting_docs", label: "Supporting documents", required: false, accepts: "file", multiple: true, file_types: ["pdf", "xlsx", "docx"], hint: "Optional — reclassification memos, etc." },
    ],
    output_schema: [
      {
        key: "mis_workbook",
        label: "Monthly MIS Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "P&L", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "GROSS MARGIN", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "CM1 BRIDGE", color_group: "green", order: 5, sheet_purpose: "supporting" },
            { name: "CM2 BRIDGE", color_group: "green", order: 6, sheet_purpose: "supporting" },
            { name: "EBITDA BRIDGE", color_group: "green", order: 7, sheet_purpose: "supporting" },
            { name: "TIE-OUTS", color_group: "amber", order: 8, sheet_purpose: "review_only" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 9, sheet_purpose: "review_only" },
          ],
        },
      },
      { key: "mis_memo", label: "Monthly MIS Memo", type: "docx" },
    ],
    step_plan: [
      { step_key: "resolve_period", title: "Resolving period boundaries", order: 1, kind: "compute" },
      { step_key: "pull_revenue", title: "Pulling sales revenue ledgers", order: 2, kind: "tally_pull" },
      { step_key: "compute_gm", title: "Computing gross margin by SKU and overall", order: 3, kind: "compute" },
      { step_key: "pull_variable_costs", title: "Pulling variable cost ledgers", order: 4, kind: "tally_pull" },
      { step_key: "build_cm1", title: "Building CM1 bridge", order: 5, kind: "compute" },
      { step_key: "pull_marketing", title: "Pulling marketing and S&D spend", order: 6, kind: "tally_pull" },
      { step_key: "build_cm2", title: "Computing CM2 contribution", order: 7, kind: "compute" },
      { step_key: "pull_overheads", title: "Pulling fixed overhead ledgers", order: 8, kind: "tally_pull" },
      { step_key: "build_ebitda", title: "Building EBITDA bridge", order: 9, kind: "compute" },
      { step_key: "tie_out_pnl", title: "Tying P&L back to trial balance", order: 10, kind: "compute" },
      { step_key: "spot_variances", title: "Spotting MoM variances >15%", order: 11, kind: "compute" },
      { step_key: "write_summary", title: "Drafting executive summary", order: 12, kind: "compose" },
      { step_key: "write_findings", title: "Drafting notable findings", order: 13, kind: "compose" },
      { step_key: "write_assumptions", title: "Documenting assumptions made", order: 14, kind: "compose" },
      { step_key: "render_xlsx", title: "Rendering MIS workbook", order: 15, kind: "render" },
      { step_key: "render_docx", title: "Rendering MIS memo", order: 16, kind: "render" },
    ],
  },
  {
    slug: "bank-recon",
    name: "Bank Reconciliation",
    description:
      "Reconciles bank statement against Tally bank ledger, proposes corrective vouchers, and writes an exception narrative.",
    tags: ["Bank", "Recon", "CAS", "Monthly"],
    practice: "cas",
    tier: 1,
    last_run: "1d ago",
    input_schema: [
      { slot_key: "bank_ledger", label: "Bank ledger", required: true, accepts: "tally", tally_resolved: "HDFC Current 4521" },
      { slot_key: "statement", label: "Bank statement", required: true, accepts: "file", file_types: ["pdf", "xlsx", "csv"], hint: "PDF or CSV from net-banking" },
      { slot_key: "period", label: "Period", required: true, accepts: "value", tally_resolved: "May 2026" },
    ],
    output_schema: [
      {
        key: "recon_workbook",
        label: "Bank Recon Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "MATCHED", color_group: "green", order: 3, sheet_purpose: "supporting" },
            { name: "EXCEPTIONS", color_group: "amber", order: 4, sheet_purpose: "review_only" },
            { name: "PROPOSED VOUCHERS", color_group: "purple", order: 5, sheet_purpose: "review_only" },
          ],
        },
      },
      { key: "exception_memo", label: "Exception Narrative", type: "docx" },
    ],
    step_plan: [
      { step_key: "parse_statement", title: "Parsing bank statement", order: 1, kind: "compute" },
      { step_key: "pull_book", title: "Pulling book bank ledger", order: 2, kind: "tally_pull" },
      { step_key: "match", title: "Matching transactions", order: 3, kind: "compute" },
      { step_key: "classify_exceptions", title: "Classifying exceptions", order: 4, kind: "compute" },
      { step_key: "propose_vouchers", title: "Proposing corrective vouchers", order: 5, kind: "compose" },
      { step_key: "render", title: "Rendering deliverables", order: 6, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-01",
      use_when: [
        "Monthly bank reconciliation — statement against the Tally bank ledger.",
        "Unmatched transactions need classifying and explaining.",
        "Before month-end close, to confirm the bank balance ties out.",
      ],
      do_not_use_when: [
        "Posting the corrective vouchers in bulk — those are review-only proposals; Quick Post Adjustments handles the safe ones.",
        "A multi-bank treasury snapshot across HDFC + ICICI + Axis — separate skill.",
        "Categorising fresh bank-feed lines into ledgers — that's voucher proposal / day book.",
      ],
      composes_with: ["Quick Post Adjustments", "Voucher Proposal from Documents"],
      key_rules: [
        "Match on UTR / cheque reference first, then by amount + date within a ₹1 rounding tolerance.",
        "The statement opening balance must tie to last period's reconciled closing balance before matching starts.",
        "Classify every unmatched line: bank-only, book-only, timing difference, or error. Never leave one uncategorised.",
        "Proposed vouchers are review-only. Nothing posts to Tally without a one-click human confirm (maker ≠ checker).",
        "Any unmatched line above ₹5L is flagged for the founder's call — never auto-proposed.",
      ],
      not_supported: [
        "Posting to Tally (read-only today; proposed vouchers are a labelled preview).",
        "Pulling the statement from net-banking — the statement file is an input.",
        "FX conversion on foreign-currency credits (manual rate for now).",
      ],
      examples: [
        {
          user: "reconcile HDFC for May",
          riko: "124 of 142 lines matched, 18 unmatched, matched value ₹54.82L. One high-value credit (₹12.4L, 22-May) has no matching invoice — flagged for your call before I propose anything.",
        },
        {
          user: "what's the ₹12.4L?",
          riko: "A credit landed on 22-May with no invoice or UTR I can tie it to. Could be an advance or an inter-company transfer — I need your call before drafting a voucher.",
        },
      ],
      known_issues: [
        "PDF statements with merged narration columns can mis-parse; reconcile against the CSV when net-banking offers one.",
        "Two lines with the same amount on the same day can cross-match — check the EXCEPTIONS tab.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "HDFC Current 4521 is the primary operating account — reconcile this monthly.",
            "ICICI is used only for inter-company transfers; expect matched pairs, not third-party activity.",
          ],
        },
      ],
    },
  },
  {
    slug: "voucher-proposal",
    name: "Voucher Proposal from Documents",
    description:
      "Reads supplier invoices and bank statements, proposes Tally vouchers — Sales Invoice, Receipt, Credit Note in v1. Review-only; nothing posts to Tally without you.",
    tags: ["Vouchers", "OCR", "CAS"],
    practice: "cas",
    tier: 1,
    last_run: "Never run",
    input_schema: [
      { slot_key: "documents", label: "Source documents", required: true, accepts: "file", multiple: true, file_types: ["pdf", "xlsx"], hint: "Invoices, receipts, bank statements" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      {
        key: "proposal_batch",
        label: "Voucher Proposal Batch",
        type: "xlsx",
        // Lands the deliverable directly on PROPOSED VOUCHERS so the
        // preview pane shows the drafted purchase/receipt vouchers
        // (balanced Dr/Cr) with the gated Post-to-Tally footer.
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "PROPOSED VOUCHERS", color_group: "purple", order: 2, sheet_purpose: "primary_statement" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 3, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [
      { step_key: "ocr", title: "OCR + structured field extraction", order: 1, kind: "compute" },
      { step_key: "classify", title: "Classifying voucher type", order: 2, kind: "compute" },
      { step_key: "match_party", title: "Matching party ledger", order: 3, kind: "tally_pull" },
      { step_key: "draft", title: "Drafting voucher proposals", order: 4, kind: "compose" },
      { step_key: "render", title: "Rendering review batch", order: 5, kind: "render" },
    ],
  },
  {
    slug: "post-to-tally",
    name: "Post to Tally",
    description:
      "Takes approved vouchers and prepares the Tally write-back — checks the masters exist, stamps a unique ID so re-runs never duplicate, and pre-flights the entry. Maker ≠ checker. Today the post is a labelled preview; the live write-back is on the roadmap.",
    tags: ["Tally", "Write-back", "CAS", "Posting"],
    practice: "cas",
    tier: 1,
    last_run: "—",
    input_schema: [
      { slot_key: "source", label: "Approved vouchers", required: true, accepts: "value", tally_resolved: "From a proposal / import / chat draft" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      {
        key: "writeback_record",
        label: "Tally Write-back Record",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "VOUCHERS TO POST", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "MASTERS CHECK", color_group: "amber", order: 4, sheet_purpose: "review_only" },
            { name: "IMPORT PAYLOAD", color_group: "purple", order: 5, sheet_purpose: "supporting" },
            { name: "AUDIT LOG", color_group: "green", order: 6, sheet_purpose: "supporting" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 7, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [
      { step_key: "collect", title: "Collecting the approved vouchers", order: 1, kind: "compute" },
      { step_key: "masters", title: "Checking required masters exist (ledgers / parties)", order: 2, kind: "tally_pull" },
      { step_key: "build_payload", title: "Building the Tally import payload (XML)", order: 3, kind: "compute" },
      { step_key: "stamp_id", title: "Stamping a unique ID per voucher (idempotency)", order: 4, kind: "compute" },
      { step_key: "preflight", title: "Pre-flighting · company open · Dr=Cr · date · GST", order: 5, kind: "compute" },
      { step_key: "render", title: "Staging the write-back for approval", order: 6, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-09",
      use_when: [
        "Posting approved vouchers back to Tally (from a proposal, an import, or a chat draft).",
        "Preparing a Tally-ready import payload after a human has approved the entries.",
        "Closing the loop from 'Riko drafted it' to 'it's in the books' — with an audit trail.",
      ],
      do_not_use_when: [
        "Drafting the vouchers in the first place — that's Voucher Proposal, Bank Statement Import, or a chat entry.",
        "Posting something that hasn't been approved (maker ≠ checker is enforced).",
        "Bypassing the firm's approval thresholds.",
      ],
      composes_with: ["Voucher Proposal from Documents", "Quick Post Bank Adjustments", "Bank Reconciliation"],
      key_rules: [
        "Riko is read-only on Tally today. This skill PREPARES the write-back (the voucher + the import-ready payload) and stages it; the live post is on the roadmap. Today the post is a labelled preview — nothing is written to Tally without that being live.",
        "Maker ≠ checker: the person who drafted or edited a voucher cannot be the one who approves the post, and approval is gated by amount per the firm's thresholds.",
        "Masters before vouchers: every ledger, party, and voucher type the voucher references must already exist in Tally — missing masters are created / flagged first, or the import fails.",
        "Each voucher carries a unique ID (a GUID / REMOTEID). Re-running is idempotent — a voucher whose ID already exists in Tally is skipped, never duplicated. This is the single most common real-world write-back bug.",
        "Pre-flight every voucher before posting: the target company is open, debits = credits, the date is in an open period, and GST / TDS tax lines compute correctly.",
        "When the connector is live, the post is an HTTP / XML import into the open company (Tally's import gateway, port 9000); the response is captured — created, or a line-level error (LINEERROR) surfaced for a human, never silently dropped.",
        "Every post (or staged preview) is audit-logged: who approved, when, the source, the voucher, and the Tally voucher number on success — the trail an auditor or the bank can follow.",
      ],
      not_supported: [
        "Writing to Tally today (read-only); the live XML-gateway post is roadmap.",
        "Posting without a human approval, or by the same person who drafted it.",
        "Creating masters silently — missing ledgers / parties are surfaced for confirmation.",
      ],
      examples: [
        {
          user: "post the approved May vouchers to Tally",
          riko: "8 approved vouchers ready, ₹6.4L. All ledgers + parties exist; each carries a unique ID so a re-run won't duplicate. Pre-flight is green (Dr=Cr, period open). Staged for the approver — today it's a labelled preview; the live write-back posts via the Tally gateway once the connector is on.",
        },
        {
          user: "what if I run it twice?",
          riko: "It's idempotent — every voucher has a unique ID, so the second run skips anything already posted. No duplicates. That's the REMOTEID rule Tally enforces.",
        },
      ],
      done_when: [
        "Every voucher's masters exist, it carries a unique ID, and pre-flight is green.",
        "An approver (not the drafter) has signed off, within their threshold.",
        "The write-back is posted (when live) with the Tally voucher number captured — or staged as a labelled preview today — and the audit log is written.",
      ],
      known_issues: [
        "Live write-back depends on the Tally connector, which is roadmap; today the payload is a labelled preview / for manual import.",
        "Reversals or edits after posting go back through this skill as a fresh approved voucher, not by editing in place — to keep the audit trail intact.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "Posts route to the accounts-head for approval; the founder approves anything above the threshold.",
            "Purchases + receipts are the common write-backs from the bank-recon + document flows.",
          ],
        },
      ],
    },
  },

  // ─── Build slice 1 (SKILLS_ROADMAP.md) — five validated skills.
  // Validation record: NEW_SKILLS_VALIDATION.md (cited 10 Jun 2026).

  // A1 — Month-End Close Checklist. The orchestrator the accountant was
  // missing: the T+N close calendar + per-area tie-out status that runs
  // the other skills (bank recon, GST preps, TDS, MIS).
  {
    slug: "month-end-close",
    name: "Month-End Close Checklist",
    description:
      "Runs the close itself — builds your T+N close calendar, checks every tie-out (banks, sub-ledgers, recurring JEs, GST registers vs books), tracks sign-offs per area, and tells you exactly what's blocking the lock. The accountant's month, on one board.",
    tags: ["Close", "Month-end", "CAS", "Checklist"],
    practice: "cas",
    tier: 1,
    last_run: "—",
    input_schema: [
      { slot_key: "period", label: "Period to close", required: true, accepts: "value", tally_resolved: "May 2026" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "close_sla", label: "Close target", required: false, accepts: "value", tally_resolved: "T+5 working days (your SLA)" },
    ],
    output_schema: [
      {
        key: "close_pack",
        label: "Month-End Close Pack",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "CLOSE CALENDAR", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "TASK STATUS", color_group: "green", order: 4, sheet_purpose: "primary_statement" },
            { name: "EXCEPTIONS", color_group: "amber", order: 5, sheet_purpose: "review_only" },
            { name: "SIGN-OFFS", color_group: "purple", order: 6, sheet_purpose: "supporting" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 7, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [
      { step_key: "pull", title: "Pulling close status · banks · sub-ledgers · registers", order: 1, kind: "tally_pull" },
      { step_key: "calendar", title: "Building the T+N close calendar for the period", order: 2, kind: "compute" },
      { step_key: "recons", title: "Checking reconciliations · 4 banks · AR / AP control ties", order: 3, kind: "compute" },
      { step_key: "jes", title: "Checking recurring JEs · depreciation · prepaids · provisions", order: 4, kind: "compute" },
      { step_key: "gst_tie", title: "Tying GST registers to books · GSTR-1 / 3B readiness", order: 5, kind: "compute" },
      { step_key: "exceptions", title: "Collecting exceptions + assigning owners", order: 6, kind: "compose" },
      { step_key: "render", title: "Rendering the close pack + sign-off sheet", order: 7, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-10",
      use_when: [
        "Running or tracking the month-end close — 'are we ready to close May?'",
        "Generating the close calendar and seeing what's blocking the lock.",
        "Coordinating the close across people: who owns which tie-out, what's signed off.",
      ],
      do_not_use_when: [
        "Filing the returns themselves — GSTR-1 / GSTR-3B / TDS skills do the filings; this skill checks they're ready.",
        "Daily posting or bank matching (Quick Post Bank Adjustments / Bank Reconciliation).",
        "The year-end / audit close — that's the Year-End Audit Pack with a different bar.",
      ],
      composes_with: ["Bank Reconciliation", "GSTR-1 Outward Supplies Prep", "GSTR-3B Summary Prep", "Quick TDS Return Filing", "Monthly MIS Pack", "Voucher Anomaly Scan"],
      key_rules: [
        "The statutory anchors are fixed: TDS deposited by the 7th of the following month; GSTR-1 by the 11th; PF and ESI contributions by the 15th; GSTR-3B by the 20th (monthly filers — QRMP dates differ); professional tax per your state. The close calendar is built backwards from these.",
        "The T+N day targets (T+1 banks + payroll tie, T+2 sub-ledgers, T+3 recurring JEs, T+4 review + flux, T+5 lock + MIS) are YOUR firm's SLA, not law — Riko tracks them as commitments, the statutory dates as hard deadlines.",
        "An item is done only when its tie-out is green — bank rec difference zero or explained, AR/AP control account equals the sub-ledger, GST registers equal books. 'Someone said it's done' doesn't close an item.",
        "Lock the period in Tally after sign-off. Anything found later goes through a fresh journal in the open period — never an edit to a locked one. That keeps the audit trail intact.",
        "Maker ≠ checker per area: whoever prepared an area's tie-out can't be its sign-off. The sign-off sheet records both names.",
        "Riko is read-only on Tally: it checks, ties, and tracks; the JEs and the period lock are done by your team through the entries flow.",
      ],
      not_supported: [
        "Filing GST / TDS returns (the filing skills do that; this tracks readiness).",
        "Posting the recurring JEs itself — it detects what's missing and routes drafts for approval.",
        "Changing Tally period locks — that stays a deliberate human action in Tally.",
      ],
      examples: [
        {
          user: "are we ready to close May?",
          riko: "9 of 12 items green. Blocking: ICICI bank rec has a ₹1.2L unexplained credit, May depreciation JE not yet posted, and GSTR-1 register vs books shows a ₹40K gap on credit notes. Owners assigned; T+5 target is Friday — still achievable if the bank item resolves by Wednesday.",
        },
        {
          user: "what's left before I lock the period?",
          riko: "Two sign-offs: AR (prepared by Priya, needs a different reviewer — maker ≠ checker) and GST (waiting on the 3B tie). Once both are green, lock May in Tally and I'll mark the close done and date-stamp the pack.",
        },
      ],
      done_when: [
        "Every checklist item is green or has a named owner + date.",
        "Each area is signed off by someone other than its preparer.",
        "The period is locked in Tally, and the close pack + MIS are out.",
      ],
      known_issues: [
        "Depends on bank feeds being current — a stale feed shows false 'unreconciled' items.",
        "QRMP / composition-scheme filers have different GST dates; set the scheme in the client note.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "Four banks (HDFC, ICICI, Axis, Kotak) — all four recs must be green before lock.",
            "Monthly GST filer; close SLA is T+5 working days; MIS goes to Yogesh same day as lock.",
          ],
        },
      ],
    },
  },

  // C1 — CA Review & Sign-off. Turns the CA from a read-only viewer into
  // a participant: review a Riko pack, trace figures to source, record
  // observations, sign — with the UDIN the CA generates themselves.
  {
    slug: "ca-review-signoff",
    name: "CA Review & Sign-off",
    description:
      "The CA's review flow on any Riko deliverable — traces key figures to source, drafts observations and queries, logs resolutions, and prepares the sign-off note. The UDIN field stays with the CA: Riko logs the number you generate on the ICAI portal, it never invents one.",
    tags: ["CA", "Review", "Sign-off", "UDIN"],
    practice: "audit",
    tier: 1,
    last_run: "—",
    input_schema: [
      { slot_key: "target", label: "Pack under review", required: true, accepts: "value", tally_resolved: "GSTR-3B Summary Pack · May 2026" },
      { slot_key: "company", label: "Client", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "reviewer", label: "Reviewing CA", required: true, accepts: "value", tally_resolved: "NXTLVL & Associates" },
    ],
    output_schema: [
      { key: "review_note", label: "CA Review Note & Sign-off", type: "docx" },
    ],
    step_plan: [
      { step_key: "load", title: "Loading the pack under review + its stated assumptions", order: 1, kind: "compute" },
      { step_key: "trace", title: "Tracing key figures to source · provenance check", order: 2, kind: "compute" },
      { step_key: "observe", title: "Drafting observations + queries to the preparer", order: 3, kind: "compose" },
      { step_key: "resolve", title: "Logging resolutions · resolved / explained / qualified", order: 4, kind: "compose" },
      { step_key: "note", title: "Preparing the review note + sign-off block", order: 5, kind: "compose" },
      { step_key: "render", title: "Rendering · UDIN field left for the CA", order: 6, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-10",
      use_when: [
        "A CA is reviewing a Riko deliverable before it goes out — a GST pack, a TDS return draft, an MIS a lender will see.",
        "Recording review observations, the client's responses, and the final sign-off in one traceable note.",
        "Building the firm's sign-off log: what was reviewed, by whom, when, with which UDIN.",
      ],
      do_not_use_when: [
        "A statutory audit or tax audit engagement — those are full engagements (Year-End Audit Pack territory), not a review note.",
        "Drafting the underlying pack itself — the preparing skill does that; this reviews it.",
        "Generating a UDIN — only the CA does that, on the ICAI portal.",
      ],
      composes_with: ["GSTR-3B Summary Prep", "Quick TDS Return Filing", "Monthly MIS Pack", "Year-End Audit Pack"],
      key_rules: [
        "Riko prepares, the CA signs. The sign-off block records reviewer, date, observations, and the UDIN — and the UDIN comes from the CA, generated on udin.icai.org. Riko never generates, predicts, or fabricates a UDIN.",
        "UDIN facts (ICAI): an 18-digit number — 2 digits of the year, the 6-digit membership number, 10 system-generated characters — created at signing or within 60 days of it (ICAI Council, 405th meeting). The skill stores what the CA brings back and links it to the document.",
        "Every review point must land in exactly one bucket: resolved (with the evidence linked), management-explained (noted in the file), or qualified (carried into the note). No silent drops.",
        "The note separates facts from opinion: Riko drafts the facts layer (what was traced, what tied, what didn't); the professional judgement and any qualification wording are the CA's.",
        "Maker ≠ checker at the practice level: the person who prepared the underlying pack cannot be its sign-off reviewer.",
      ],
      not_supported: [
        "UDIN generation or any interaction with the ICAI portal — the CA does that.",
        "Drafting the CA's opinion or qualification language — Riko stops at the facts.",
        "Submitting anything to a regulator on the CA's behalf.",
      ],
      examples: [
        {
          user: "review the May GSTR-3B pack and prepare my sign-off",
          riko: "Loaded the pack. 12 key figures traced to source — 11 tie; the ITC claimed (₹4.61L) is ₹6,200 above the 2B-eligible figure, flagged as observation 1 with the voucher list. One query to the preparer drafted. The note is ready with the sign-off block; the UDIN field is yours after you generate it on the ICAI portal.",
        },
        {
          user: "the client explained the ITC gap — it's a reverse-charge entry",
          riko: "Logged as management-explained with their note and the RCM voucher reference attached. Zero open observations. The review note is final — sign it, generate the UDIN within the 60-day window, and give me the number to log.",
        },
      ],
      done_when: [
        "Every key figure is traced to source or carries a flagged observation.",
        "Every observation is resolved, management-explained, or qualified into the note.",
        "The note is rendered with the sign-off block, and the CA-generated UDIN is logged against it.",
      ],
      known_issues: [
        "The sign-off log is local to this demo — the real product needs the firm-level registry.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "NXTLVL & Associates reviews the monthly GST packs and the quarterly TDS returns.",
            "MIS packs going to ICICI also route through this review before dispatch.",
          ],
        },
      ],
    },
  },

  // S1 — Customer Statement of Account. The most-asked artifact in
  // Indian B2B: the party ledger as a clean, WhatsApp-ready statement.
  {
    slug: "customer-statement",
    name: "Customer Statement of Account",
    description:
      "The party ledger as a clean statement — opening balance, every invoice and receipt with voucher numbers, running balance, closing, and the ageing strip. WhatsApp-ready PDF. 'Bhai, statement bhej do' — handled.",
    tags: ["Receivables", "Statement", "CAS", "WhatsApp"],
    practice: "cas",
    tier: 1,
    last_run: "—",
    input_schema: [
      { slot_key: "party", label: "Party", required: true, accepts: "value", tally_resolved: "Nykaa E-Retail Pvt Ltd" },
      { slot_key: "period", label: "Period", required: true, accepts: "value", tally_resolved: "1 Apr 2026 – 10 Jun 2026" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      { key: "statement_pdf", label: "Statement of Account (PDF)", type: "pdf" },
    ],
    step_plan: [
      { step_key: "ledger", title: "Pulling the party ledger · opening balance + entries", order: 1, kind: "tally_pull" },
      { step_key: "tie", title: "Tying invoices ↔ receipts · computing the running balance", order: 2, kind: "compute" },
      { step_key: "ageing", title: "Computing the ageing strip · 0-30 / 31-60 / 61-90 / 90+", order: 3, kind: "compute" },
      { step_key: "render", title: "Rendering the statement · WhatsApp-ready PDF", order: 4, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-10",
      use_when: [
        "A party asks for their statement — the single most common ask in Indian B2B collections.",
        "Before a collections call or a reconciliation conversation, so both sides look at the same ledger.",
        "Month-end statements to your top accounts as a habit (statements out = fewer disputes later).",
      ],
      do_not_use_when: [
        "Chasing payment with tone — that's Send Reminder (template-bound) or Draft Call Script.",
        "A formal demand or legal notice — this is a neutral statement of facts, not a demand.",
        "Reconciling a disputed balance — run Bank Reconciliation / ledger checks first, then send the corrected statement.",
      ],
      composes_with: ["Send Single Reminder", "Draft Call Script", "Monthly Receivables & Dunning Pack"],
      key_rules: [
        "A statement is ledger facts, neutrally stated: opening balance, dated entries with voucher numbers, running balance, closing. No tone, no demand language — the covering message carries the ask, and that goes through the approved-template flow (WhatsApp/SMS sends are template-bound in India).",
        "Balances are per OUR books as of the last Tally sync — the statement says so, and invites the party to flag mismatches. That sentence is what starts reconciliation conversations instead of arguments.",
        "The statement must foot: opening + debits − credits = closing, and the closing must equal the party's figure on the Outstanding screen. If they disagree, the statement does NOT go out — fix the books first.",
        "The ageing strip (0-30 / 31-60 / 61-90 / 90+) rides along so the conversation is grounded in how old the dues actually are.",
        "No interest or late-fee lines unless your contract terms define them — invented charges destroy trust and aren't enforceable.",
      ],
      not_supported: [
        "Demand notices or legal language — neutral facts only.",
        "Restating or guessing the party's side of the ledger.",
        "Interest computation absent agreed contractual terms.",
      ],
      examples: [
        {
          user: "send Nykaa their statement",
          riko: "Statement drafted for Nykaa E-Retail: opening ₹3.86L on 1 Apr, 6 invoices + 4 receipts since, closing ₹5.33L — matches the Outstanding screen. Ageing: ₹4.8L under 30 days, ₹53K in 31-60. PDF is ready; the covering WhatsApp uses your approved 'statement attached' template.",
        },
        {
          user: "their accountant says the closing is wrong",
          riko: "Then we don't argue — we reconcile. The statement carries voucher numbers, so ask them for their last three entries; the usual gap is a receipt they've posted that we haven't matched. If it's on the HDFC feed I'll find it in Bank Reconciliation and the corrected statement goes out same day.",
        },
      ],
      done_when: [
        "The statement foots and the closing equals the Outstanding screen figure.",
        "The PDF is rendered with voucher-level detail + the ageing strip.",
        "If dispatched, the send is logged with its template ID (the audit trail).",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "Nykaa and Amazon ask for statements monthly — schedule them for the 1st.",
            "Marketplace settlements net their commission — the statement shows gross invoice + the commission credit note so their team can tie it.",
          ],
        },
      ],
    },
  },

  // F1 — Cash Runway Scenarios. The founder's what-if: directional
  // runway under explicit levers, never dressed up as a forecast.
  {
    slug: "cash-runway-scenarios",
    name: "Cash Runway Scenarios",
    description:
      "What-if on your runway — base case from cash and trailing burn, then explicit levers: cut marketing, add hires (full CTC), change price, defer a payable batch. Directional answers to 'can I afford this?' — the 13-week cash flow stays the operational forecast.",
    tags: ["Cash", "Runway", "FP&A", "Founder"],
    practice: "fpa",
    tier: 1,
    last_run: "—",
    input_schema: [
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "levers", label: "Levers to model", required: false, accepts: "value", tally_resolved: "Marketing −20% / −50% · Hire +2 · Price +5% · Defer payables 15d" },
      { slot_key: "horizon", label: "Horizon", required: false, accepts: "value", tally_resolved: "Next 6 months" },
    ],
    output_schema: [
      {
        key: "scenarios_workbook",
        label: "Runway Scenarios Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "BASE CASE", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "SCENARIOS", color_group: "green", order: 4, sheet_purpose: "primary_statement" },
            { name: "LEVER DETAIL", color_group: "purple", order: 5, sheet_purpose: "supporting" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 6, sheet_purpose: "review_only" },
          ],
        },
      },
      { key: "recommendation_memo", label: "Founder's Recommendation Memo", type: "docx" },
    ],
    step_plan: [
      { step_key: "pull", title: "Pulling cash balances + trailing 3-month burn", order: 1, kind: "tally_pull" },
      { step_key: "base", title: "Computing the base case · runway = cash ÷ avg net burn", order: 2, kind: "compute" },
      { step_key: "levers", title: "Modelling each lever · stated lags + full CTC loads", order: 3, kind: "compute" },
      { step_key: "rank", title: "Ranking scenarios · runway delta vs base", order: 4, kind: "compute" },
      { step_key: "memo", title: "Drafting the recommendation memo", order: 5, kind: "compose" },
      { step_key: "render", title: "Rendering the workbook + memo", order: 6, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-10",
      use_when: [
        "'Can I afford to hire two people?' / 'What if I cut marketing by half?' — decision questions about runway.",
        "Before a spend commitment, a hire, or a price change — to see the runway delta first.",
        "Monthly, as the founder's what-if companion to the 13-Week Cash Flow.",
      ],
      do_not_use_when: [
        "The operational cash forecast — that's the 13-Week Cash Flow Projection (receivable-by-receivable).",
        "Fundraise modelling (valuation, dilution, SAFE math) — out of scope.",
        "Anything needing a probabilistic forecast — this skill is explicitly directional.",
      ],
      composes_with: ["13-Week Cash Flow Projection", "Multi-Bank Treasury Snapshot", "Monthly Payables Prioritisation"],
      key_rules: [
        "Runway = available cash ÷ average net burn over the trailing 3 months. Directional by design — one big collection or one missed marketplace settlement moves runway more than most levers, and the memo says so.",
        "Every lever is a simple, stated delta with a stated lag: a marketing cut hits burn from next month; a hire hits from joining month at FULL CTC (employer PF and statutory load included, not take-home); a price change applies to projected billings with no elasticity assumed unless you give one.",
        "Scenarios are independent unless explicitly combined — combined scenarios are computed and labelled separately, never silently stacked.",
        "No probability language. Riko computes the arithmetic; the founder makes the call. 'Likely' and '70% chance' do not appear.",
        "Every scenario states its inputs on the sheet — the founder should be able to re-derive any number with a calculator.",
      ],
      not_supported: [
        "Statistical or ML forecasting — plain arithmetic on stated assumptions.",
        "Fundraising / dilution modelling.",
        "Hidden elasticity or growth assumptions — if it's not stated on the sheet, it's not in the number.",
      ],
      examples: [
        {
          user: "can I afford 2 hires at 12 lakh CTC each?",
          riko: "Base: ₹86L cash ÷ ₹20.4L avg net burn = 4.2 months. Two hires at ₹12L CTC each add ₹2L/month from joining month → 3.8 months. If marketing also comes down 20% (−₹1.6L/month from next month), the combined case is 4.1 months. Directional — one Nykaa settlement (₹4.8L) shifts any of these by a week-plus.",
        },
        {
          user: "what single lever buys the most runway?",
          riko: "Deferring the non-MSME payable batch 15 days buys the most this quarter (+0.4 months one-time), but it's one-time and strains vendor terms. The durable lever is marketing −20%: +0.3 months every month. The memo ranks all five with the math shown.",
        },
      ],
      done_when: [
        "Base case + every requested lever + any combined case computed, with inputs stated per scenario.",
        "Scenarios ranked by runway delta; the memo names a recommendation and its trade-off.",
        "The founder picks a move or asks for a variant — the decision is logged on the job.",
      ],
      known_issues: [
        "Trailing-3-month burn misreads businesses with strong seasonality — widen the window in the client note if needed.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "Marketplace settlements (Nykaa, Amazon) are lumpy — read runway with the treasury snapshot alongside.",
            "Hiring loads: use ₹12L CTC ≈ ₹1L/month fully loaded as the default for mid-level roles.",
          ],
        },
      ],
    },
  },

  // S4 — CMA Data Preparation. The classic bank-borrowing workbook,
  // validated against the standard six-statement format + Tandon MPBF.
  {
    slug: "cma-data-prep",
    name: "CMA Data Preparation",
    description:
      "The bank's CMA workbook for a CC/OD renewal or enhancement — the standard six statements (limits, operating statement, balance-sheet analysis, comparative CA/CL, MPBF, fund flow) with projections that tie to your actuals. Indicative: your bank's format and sanction terms govern.",
    tags: ["Banking", "CMA", "MPBF", "Renewal"],
    practice: "banking",
    tier: 1,
    last_run: "—",
    input_schema: [
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "facility", label: "Facility", required: true, accepts: "value", tally_resolved: "CC renewal · ₹2Cr limit · ICICI" },
      { slot_key: "years", label: "Years covered", required: false, accepts: "value", tally_resolved: "FY24-25 + FY25-26 actuals · FY26-27 estimate · 2 projected" },
    ],
    output_schema: [
      {
        key: "cma_workbook",
        label: "CMA Data Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "FORM I LIMITS", color_group: "teal", order: 3, sheet_purpose: "supporting" },
            { name: "FORM II OPERATING", color_group: "teal", order: 4, sheet_purpose: "primary_statement" },
            { name: "FORM III BALANCE SHEET", color_group: "purple", order: 5, sheet_purpose: "primary_statement" },
            { name: "FORM IV CA-CL", color_group: "purple", order: 6, sheet_purpose: "supporting" },
            { name: "FORM V MPBF", color_group: "green", order: 7, sheet_purpose: "primary_statement" },
            { name: "FORM VI FUND FLOW", color_group: "purple", order: 8, sheet_purpose: "supporting" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 9, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [
      { step_key: "pull", title: "Pulling 2 years of financials + current-year books", order: 1, kind: "tally_pull" },
      { step_key: "operating", title: "Building Form II · operating statement + projections", order: 2, kind: "compute" },
      { step_key: "bs", title: "Building Form III · balance-sheet analysis", order: 3, kind: "compute" },
      { step_key: "cacl", title: "Building Form IV · comparative CA / CL + holding levels", order: 4, kind: "compute" },
      { step_key: "mpbf", title: "Computing Form V · MPBF (Tandon method II)", order: 5, kind: "compute" },
      { step_key: "fundflow", title: "Building Form VI · fund flow", order: 6, kind: "compute" },
      { step_key: "render", title: "Rendering the CMA workbook", order: 7, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-10",
      use_when: [
        "A CC/OD renewal or enhancement is due and the bank asks for CMA data (they ask by name).",
        "A fresh working-capital facility application needs the standard projections workbook.",
        "Sizing how much limit the books actually justify before you ask.",
      ],
      do_not_use_when: [
        "The monthly stock statement / drawing power cycle after sanction — that's CC/OD Stock & Book-Debt Statement and Drawing Power Monitor.",
        "Term-loan / DSCR appraisal — the Credit / Underwriting Pack covers ratio-based appraisal.",
        "Promising eligibility — Riko proposes the working; the bank decides.",
      ],
      composes_with: ["CC/OD Stock & Book-Debt Statement", "ICICI Credit / Underwriting Pack", "Drawing Power Monitor"],
      key_rules: [
        "CMA data is the standard six-statement lender working: (I) particulars of existing + proposed limits, (II) operating statement — 2 years actuals, current-year estimate, projected years, (III) analysis of balance sheet, (IV) comparative current assets / current liabilities, (V) MPBF computation, (VI) fund flow.",
        "MPBF per the Tandon framework: working-capital gap = current assets − current liabilities other than bank borrowings. Method I = 75% of the gap. Method II (the commonly applied basis) = borrower margin of 25% of TOTAL current assets — i.e. MPBF = 75% of current assets − other current liabilities. The workbook shows both, labels Method II as the operative one.",
        "Projections must tie to the past: growth, margins, and holding levels (debtor days, stock days, creditor days) consistent with the actuals — a banker reads the breaks first. Any break carries a stated reason on the sheet.",
        "The current-asset build-up is what justifies the limit: the projected CA/CL levels must support the facility being asked, or the ask gets cut to what MPBF supports.",
        "Indicative throughout: every bank has its own CMA template and margin norms — the bank's format and the sanction letter govern. Riko produces the standard working, clearly labelled.",
      ],
      not_supported: [
        "Bank-specific template replication — the standard six-statement working only.",
        "Sanction or eligibility promises — the lender decides.",
        "Audited-financials substitution — the CMA cites your books; the bank may ask for audited figures alongside.",
      ],
      examples: [
        {
          user: "prepare CMA data for the CC renewal",
          riko: "Six statements built from FY24-25 + FY25-26 actuals and the FY26-27 estimate. MPBF under method II works out to ₹1.71Cr against the ₹2Cr ask — the ₹29L gap traces to creditor days lengthening (38 → 51), which cuts the working-capital gap. Either justify the creditor build-up or trim the ask; the sheet shows both paths.",
        },
        {
          user: "why is method II lower than method I?",
          riko: "Method I makes you margin 25% of the GAP; method II makes you margin 25% of TOTAL current assets — a bigger number, so the bank finances less. Banks apply method II precisely because it's stricter. Both are on Form V with the arithmetic shown.",
        },
      ],
      done_when: [
        "All six statements render and internally tie (Form III closes, Form VI foots).",
        "MPBF is computed both ways with Method II operative, against the ask.",
        "Projections tie to actuals or carry stated reasons for the breaks; the indicative label is on every sheet.",
      ],
      known_issues: [
        "Banks differ on margin norms and on netting creditors — confirm against the sanction letter / the bank's CMA template before submission.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "ICICI CC ₹2Cr renewal due Aug 2026 — start the CMA 6 weeks ahead.",
            "Negative EBITDA this FY: expect the RM to lean on the buyer-backed receivables story from the credit pack alongside the CMA.",
          ],
        },
      ],
    },
  },

  // Top Customer Health Scan — Sketch C ship-first procedure. Monthly
  // cadence. Ranks the top-N customers by revenue over a lookback
  // window, computes churn risk + LTV opportunity per customer, and
  // proposes a next action for each (call / discount / upsell / let go).
  // Output: XLSX workbook (TOP CUSTOMERS · AT-RISK · OPPORTUNITY ·
  // SUGGESTED ACTIONS) + DOCX call list.
  {
    slug: "top-customer-health-scan",
    name: "Top Customer Health Scan",
    description:
      "Ranks your top 20 customers by revenue, computes churn risk and LTV opportunity per customer, and proposes a next action for each — call, discount, upsell, or let go. The 'who do I call this week' workpaper.",
    tags: ["Customers", "Health", "FP&A", "Monthly"],
    practice: "fpa",
    tier: 1,
    last_run: "1d ago",
    input_schema: [
      {
        slot_key: "as_of",
        label: "As-of date",
        required: true,
        accepts: "value",
        tally_resolved: "Today (26 May 2026)",
      },
      {
        slot_key: "company",
        label: "Company",
        required: true,
        accepts: "tally",
        tally_resolved: "Bandra Soap Pvt Ltd",
      },
      {
        slot_key: "top_n",
        label: "Top N customers",
        required: false,
        accepts: "value",
        tally_resolved: "20 (default)",
        hint: "Defaults to top-20 by revenue",
      },
      {
        slot_key: "lookback",
        label: "Lookback window",
        required: false,
        accepts: "value",
        tally_resolved: "90 days (default)",
        hint: "Affects revenue ranking + churn-risk signal",
      },
    ],
    output_schema: [
      {
        key: "health_workbook",
        label: "Customer Health Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "TOP CUSTOMERS", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "AT-RISK", color_group: "amber", order: 4, sheet_purpose: "review_only" },
            { name: "OPPORTUNITY", color_group: "green", order: 5, sheet_purpose: "supporting" },
            { name: "SUGGESTED ACTIONS", color_group: "purple", order: 6, sheet_purpose: "primary_statement" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 7, sheet_purpose: "review_only" },
          ],
        },
      },
      { key: "call_list_memo", label: "Call List Memo", type: "docx" },
    ],
    step_plan: [
      { step_key: "resolve_window", title: "Resolving as-of date + lookback window", order: 1, kind: "compute" },
      { step_key: "pull_customers", title: "Pulling customer master from Tally", order: 2, kind: "tally_pull" },
      { step_key: "pull_sales", title: "Pulling sales vouchers for the lookback period", order: 3, kind: "tally_pull" },
      { step_key: "rank_revenue", title: "Ranking customers by revenue", order: 4, kind: "compute" },
      { step_key: "compute_ltv", title: "Computing LTV + AOV per customer", order: 5, kind: "compute" },
      { step_key: "score_churn", title: "Scoring churn risk by recency + cadence shifts", order: 6, kind: "compute" },
      { step_key: "identify_opportunity", title: "Identifying under-served high-LTV customers", order: 7, kind: "compute" },
      { step_key: "draft_actions", title: "Drafting suggested next action per customer", order: 8, kind: "compose" },
      { step_key: "render_xlsx", title: "Rendering customer health workbook", order: 9, kind: "render" },
      { step_key: "render_docx", title: "Rendering call list memo", order: 10, kind: "render" },
    ],
  },

  // Weekly Sales Pulse — Tier 1, founder-facing. Friday 5 PM cadence.
  // 5-minute Friday recap: top 5 customers this week, channel mix
  // delta, anomalies flagged, next week's priority. Output: 1-page
  // DOCX + WhatsApp summary.
  {
    slug: "weekly-sales-pulse",
    name: "Weekly Sales Pulse",
    description:
      "Your 5-minute Friday recap of the week's sales — top 5 customers, channel mix delta, anomalies flagged, next week's priority. Built for the founder, not the workpaper.",
    tags: ["Sales", "Weekly", "Founder", "FP&A"],
    practice: "fpa",
    tier: 1,
    last_run: "Last Friday",
    input_schema: [
      { slot_key: "as_of", label: "Week ending", required: true, accepts: "value", tally_resolved: "Friday 23 May 2026" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      { key: "pulse_memo", label: "Weekly Sales Pulse", type: "docx" },
    ],
    step_plan: [
      { step_key: "pull_week_sales", title: "Pulling this week's sales vouchers", order: 1, kind: "tally_pull" },
      { step_key: "rank_top_customers", title: "Ranking top 5 customers this week", order: 2, kind: "compute" },
      { step_key: "compute_channel_delta", title: "Computing channel-mix delta vs last week", order: 3, kind: "compute" },
      { step_key: "spot_anomalies", title: "Spotting anomalies (>15% WoW swings)", order: 4, kind: "compute" },
      { step_key: "draft_pulse", title: "Drafting the pulse in founder voice", order: 5, kind: "compose" },
      { step_key: "render", title: "Rendering 1-page memo", order: 6, kind: "render" },
    ],
  },

  // Channel Performance Memo — Tier 1, monthly per-channel deep dive.
  // D2C / Marketplace / B2B / Influencer. Margin, returns rate, AOV,
  // growth, CAC payback. Output: XLSX (channel-tabs) + DOCX memo.
  {
    slug: "channel-performance-memo",
    name: "Channel Performance Memo",
    description:
      "Per-channel deep dive — D2C, Marketplace, B2B, Influencer. Margin, returns rate, AOV, growth, CAC payback. The 'where are we putting marketing spend' workpaper.",
    tags: ["Sales", "Channels", "FP&A", "Monthly"],
    practice: "fpa",
    tier: 1,
    input_schema: [
      { slot_key: "period", label: "Period", required: true, accepts: "value", tally_resolved: "May 2026" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      {
        key: "channel_workbook",
        label: "Channel Performance Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "D2C", color_group: "green", order: 3, sheet_purpose: "supporting" },
            { name: "MARKETPLACE", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "B2B", color_group: "green", order: 5, sheet_purpose: "supporting" },
            { name: "INFLUENCER", color_group: "green", order: 6, sheet_purpose: "supporting" },
            { name: "CAC PAYBACK", color_group: "amber", order: 7, sheet_purpose: "review_only" },
          ],
        },
      },
      { key: "channel_memo", label: "Channel Performance Memo", type: "docx" },
    ],
    step_plan: [],
  },

  // Sales Forecast Update — Tier 2, monthly forecast vs actual.
  // Variance analysis: what's pulling, what's pushing. Pairs with
  // 13-week cash flow.
  {
    slug: "sales-forecast-update",
    name: "Sales Forecast Update",
    description:
      "Monthly forecast vs actual with variance analysis. What's pulling the numbers up, what's pushing them down, and which levers move them.",
    tags: ["Sales", "Forecast", "FP&A", "Monthly"],
    practice: "fpa",
    tier: 2,
    input_schema: [
      { slot_key: "period", label: "Forecast period", required: true, accepts: "value", tally_resolved: "May 2026" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      { key: "forecast_workbook", label: "Sales Forecast Workbook", type: "xlsx" },
    ],
    step_plan: [],
  },

  // Reorder Recommendations — weekly cadence. Reads 90d sales
  // velocity, factors in vendor lead time + safety stock, flags
  // SKUs below reorder point. Output: PO drafts + supplier-option
  // matrix. Sketch A from the Outstanding+Items addendum.
  {
    slug: "reorder-recommendations",
    name: "Reorder Recommendations",
    description:
      "Looks at 90-day sell-through, vendor lead times, and safety stock floors. Surfaces SKUs that need a PO this week with quantity, supplier, and cash-impact for each.",
    tags: ["Stock", "Reorder", "CAS", "Weekly"],
    practice: "cas",
    tier: 1,
    last_run: "4d ago",
    input_schema: [
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "lookback", label: "Sales lookback", required: false, accepts: "value", tally_resolved: "90 days (default)" },
      { slot_key: "threshold", label: "Reorder threshold", required: false, accepts: "value", tally_resolved: "≤ safety stock + lead-time cover" },
      { slot_key: "godown", label: "Godown", required: false, accepts: "tally", tally_resolved: "All godowns" },
    ],
    output_schema: [
      {
        key: "reorder_workbook",
        label: "Reorder Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "REORDER LIST", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "SUPPLIER OPTIONS", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "VELOCITY ANALYSIS", color_group: "green", order: 5, sheet_purpose: "supporting" },
            { name: "CASH IMPACT", color_group: "amber", order: 6, sheet_purpose: "review_only" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 7, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [
      { step_key: "pull_inventory", title: "Pulling current stock + reorder points per SKU", order: 1, kind: "tally_pull" },
      { step_key: "pull_velocity", title: "Computing 90-day sales velocity per SKU", order: 2, kind: "tally_pull" },
      { step_key: "pull_leadtimes", title: "Reading vendor lead times + safety stock", order: 3, kind: "tally_pull" },
      { step_key: "score_reorder", title: "Scoring SKUs by days-of-cover vs lead-time gap", order: 4, kind: "compute" },
      { step_key: "rank_suppliers", title: "Ranking suppliers by price + reliability + cash-friendly terms", order: 5, kind: "compute" },
      { step_key: "draft_pos", title: "Drafting PO recommendations", order: 6, kind: "compose" },
      { step_key: "render_xlsx", title: "Rendering reorder workbook", order: 7, kind: "render" },
    ],
  },

  // Dead Stock Liquidation Plan — monthly inventory cleanup.
  // Per dead-stock SKU (90+d no sales): propose liquidate / bundle /
  // donate / write-off with cash recovery estimate.
  {
    slug: "dead-stock-liquidation",
    name: "Dead Stock Liquidation Plan",
    description:
      "For every SKU with no sales in 90+ days, proposes the best exit — discount-liquidate, bundle with a top seller, donate, or write off (tax treatment per your CA) — with cash recovery estimates per option.",
    tags: ["Stock", "Dead Stock", "CAS", "Monthly"],
    practice: "cas",
    tier: 1,
    last_run: "12d ago",
    input_schema: [
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "threshold_days", label: "Dead-stock threshold", required: false, accepts: "value", tally_resolved: "90 days (default)" },
      { slot_key: "discount_band", label: "Acceptable discount band", required: false, accepts: "value", tally_resolved: "Up to 40% off MRP" },
    ],
    output_schema: [
      {
        key: "liquidation_workbook",
        label: "Liquidation Plan Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "DEAD STOCK PICKS", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "LIQUIDATION PLAN", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "BUNDLE OPPORTUNITIES", color_group: "green", order: 5, sheet_purpose: "supporting" },
            { name: "WRITE-OFF QUEUE", color_group: "amber", order: 6, sheet_purpose: "review_only" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 7, sheet_purpose: "review_only" },
          ],
        },
      },
      { key: "liquidation_memo", label: "Liquidation Summary Memo", type: "docx" },
    ],
    step_plan: [
      { step_key: "pull_dead", title: "Pulling SKUs with 90+ days no movement", order: 1, kind: "tally_pull" },
      { step_key: "compute_recovery", title: "Computing recovery estimates per option", order: 2, kind: "compute" },
      { step_key: "find_bundles", title: "Finding bundle pairs with top-sellers", order: 3, kind: "compute" },
      { step_key: "score_donate", title: "Scoring donate / write-off candidates", order: 4, kind: "compute" },
      { step_key: "rank_actions", title: "Ranking options per SKU", order: 5, kind: "compute" },
      { step_key: "draft_plan", title: "Drafting liquidation plan + memo", order: 6, kind: "compose" },
      { step_key: "render", title: "Rendering deliverables", order: 7, kind: "render" },
    ],
  },

  // ───── TIER 2 ─────
  {
    slug: "year-end-audit-pack",
    name: "Year-End Audit Pack",
    description:
      "Anomaly scan across the books — duplicate vouchers, suspicious round-trips, missing approvals, ledger discontinuities — with evidence links.",
    tags: ["Audit", "Annual"],
    practice: "audit",
    tier: 2,
    input_schema: [
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "fy", label: "Financial year", required: true, accepts: "value", tally_resolved: "FY 2024-25" },
    ],
    output_schema: [
      { key: "findings_report", label: "Audit Findings Report", type: "docx" },
    ],
    step_plan: [
      { step_key: "duplicates", title: "Scanning for duplicate vouchers", order: 1, kind: "compute" },
      { step_key: "round_trips", title: "Detecting round-trip patterns", order: 2, kind: "compute" },
      { step_key: "missing_approval", title: "Finding entries without approval trail", order: 3, kind: "compute" },
      { step_key: "discontinuities", title: "Checking ledger discontinuities", order: 4, kind: "compute" },
      { step_key: "compose", title: "Composing findings with evidence", order: 5, kind: "compose" },
      { step_key: "render", title: "Rendering report", order: 6, kind: "render" },
    ],
  },
  {
    slug: "receivables-risk-scoring",
    name: "Receivables Risk Scoring Refresh",
    description:
      "Scores each debtor on the live ledger by ageing severity, payment-history regularity, and broken-promise signals, and returns a per-debtor risk band with the reasons behind it. Rules + recency/severity scoring, not a survival model.",
    tags: ["Receivables", "ML", "Quarterly"],
    practice: "cas",
    tier: 2,
    input_schema: [
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "as_of", label: "As-of date", required: true, accepts: "value", tally_resolved: "26 May 2026" },
    ],
    output_schema: [
      {
        key: "risk_workbook",
        label: "Risk Scoring Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "RISK SCORES", color_group: "purple", order: 3, sheet_purpose: "primary_statement" },
            { name: "WATCHLIST", color_group: "amber", order: 4, sheet_purpose: "review_only" },
            { name: "SCORING MODEL", color_group: "green", order: 5, sheet_purpose: "supporting" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 6, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [],
  },
  {
    slug: "tds-working",
    name: "TDS Working & Return Draft",
    description:
      "Compiles TDS deductions across the period and prepares the filing working with section-wise summary.",
    tags: ["TDS", "Compliance", "Quarterly"],
    practice: "compliance",
    tier: 2,
    input_schema: [
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "period", label: "Quarter", required: true, accepts: "value", tally_resolved: "Q4 FY 2024-25" },
    ],
    output_schema: [
      {
        key: "tds_workbook",
        label: "TDS Working Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "SECTIONS", color_group: "purple", order: 3, sheet_purpose: "primary_statement" },
            { name: "DEDUCTEES", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "CHALLAN", color_group: "green", order: 5, sheet_purpose: "supporting" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 6, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [
      { step_key: "pull_deductions", title: "Pulling the period's TDS deductions", order: 1, kind: "tally_pull" },
      { step_key: "group_sections", title: "Grouping by section + deductee", order: 2, kind: "compute" },
      { step_key: "tie_challans", title: "Tying deducted against deposited (challan / CIN)", order: 3, kind: "compute" },
      { step_key: "flag_exposure", title: "Flagging interest / short-deduction exposure", order: 4, kind: "compute" },
      { step_key: "render_xlsx", title: "Rendering the TDS working workbook", order: 5, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-09",
      use_when: [
        "Building the period's TDS working paper — section-wise + deductee-wise + challan-wise summary.",
        "Reconciling TDS deducted vs deposited before the return is drafted.",
        "Preparing the analytical working the quarterly return draws from.",
      ],
      do_not_use_when: [
        "Producing the filing-ready return + challan draft — that's Quick TDS Return Filing.",
        "Issuing Form 16A certificates — that's Batch Form 16A.",
        "Filing or paying on the portal.",
      ],
      composes_with: ["Quick TDS Return Filing"],
      key_rules: [
        "This is the working paper that feeds the return — section -> deductee -> challan, with deducted-vs-deposited tied out per section + month.",
        "A deducted-but-not-deposited gap flags the late-deposit interest exposure (1.5%/month, deducted-to-deposited) before it becomes a TRACES default.",
        "Thresholds run on the FY aggregate, not the single bill (194C ₹30k / ₹1L, 194J ₹30k, 194Q ₹50L YTD).",
        "FY 2025-26: 194T (partner pay, 10% over ₹20k/FY) is in; 206AB / 206CCA and 206C(1H) are out — do not apply the removed checks.",
        "Every PAN validated; an invalid PAN means a 20% short-deduction (206AA) and a downstream broken Form 16A.",
      ],
      not_supported: [
        "Filing the return or making the challan payment.",
        "Issuing certificates (Batch Form 16A) or lower-deduction certificates (sec 197).",
      ],
      examples: [
        {
          user: "build the TDS working for Q4",
          riko: "Section-wise working for Q4: 194C ₹1.2L, 194J ₹0.8L, 194I ₹0.3L across 18 deductees. Deducted ₹2.3L vs deposited ₹2.3L — ties out. One March deduction was deposited 9 Apr, so 201(1A) interest is flagged.",
        },
      ],
      done_when: [
        "Section / deductee / challan working is compiled and deducted ties to deposited.",
        "Interest / short-deduction exposures are flagged, ready to feed the return.",
      ],
      known_issues: [
        "Lower-deduction certificates (sec 197) aren't modelled; assumes the standard rate.",
        "From 1 Apr 2026 the Income-tax Act 2025 reports non-salary TDS by payment codes (1001-1067) under Sec 393, not section numbers; rates and dates unchanged. Verify against the latest CBDT notification.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "Mostly 194C + 194J; tie the March deductions carefully — the 30 Apr deposit date is the usual slip.",
          ],
        },
      ],
    },
  },
  {
    slug: "cash-flow-13w",
    name: "13-Week Cash Flow Projection",
    description:
      "Rolling 13-week cash forecast from receivables ageing, payables, recurring items, and current bank balance.",
    tags: ["Cash", "FP&A", "Weekly"],
    practice: "fpa",
    tier: 2,
    input_schema: [
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "start_week", label: "Starting week", required: true, accepts: "value", tally_resolved: "Week of 26 May 2026" },
    ],
    output_schema: [
      {
        key: "cashflow_workbook",
        label: "13-Week Cash Flow",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "13-WEEK FORECAST", color_group: "purple", order: 3, sheet_purpose: "primary_statement" },
            { name: "INFLOWS", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "OUTFLOWS", color_group: "green", order: 5, sheet_purpose: "supporting" },
            { name: "SCENARIOS", color_group: "amber", order: 6, sheet_purpose: "review_only" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 7, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [],
  },
  {
    slug: "three-way-match",
    name: "Three-Way Match",
    description:
      "Reconciles purchase order, GRN/receipt, and supplier invoice; flags exceptions where any leg disagrees.",
    tags: ["Procurement", "CAS"],
    practice: "cas",
    tier: 2,
    input_schema: [
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "period", label: "Period", required: true, accepts: "value", tally_resolved: "May 2026" },
    ],
    output_schema: [
      {
        key: "exception_workbook",
        label: "Three-Way Exceptions",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "THREE-WAY MATCHES", color_group: "purple", order: 3, sheet_purpose: "primary_statement" },
            { name: "MATCH EXCEPTIONS", color_group: "amber", order: 4, sheet_purpose: "review_only" },
            { name: "MISSING DOCS", color_group: "green", order: 5, sheet_purpose: "supporting" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 6, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [],
  },
  {
    slug: "rev-rec-memo",
    name: "Revenue Recognition Memo (Ind AS 115)",
    description:
      "Per-contract analysis of performance obligations, transaction price allocation, and recognition timing under Ind AS 115.",
    tags: ["Audit", "Ind AS 115"],
    practice: "audit",
    tier: 2,
    input_schema: [
      { slot_key: "contracts", label: "Contract files", required: true, accepts: "file", multiple: true, file_types: ["pdf", "docx"] },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      { key: "memo", label: "Rev-Rec Memo", type: "docx" },
      {
        key: "workings",
        label: "Allocation Workings",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "REV SCHEDULE", color_group: "purple", order: 3, sheet_purpose: "primary_statement" },
            { name: "DEFERRED", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 5, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [],
  },
  {
    slug: "payroll-je",
    name: "Payroll Journal Entry",
    description:
      "Imports payroll register from your payroll system or upload, proposes the payroll JE batch — review only.",
    tags: ["Payroll", "CAS", "Monthly"],
    practice: "cas",
    tier: 2,
    input_schema: [
      { slot_key: "payroll_register", label: "Payroll register", required: true, accepts: "file", file_types: ["xlsx", "csv"] },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      {
        key: "je_batch",
        label: "Payroll JE Batch",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "JOURNAL", color_group: "purple", order: 3, sheet_purpose: "primary_statement" },
            { name: "STATUTORY", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 5, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [],
  },
  /* ═══════════════════════════════════════════════════════════════
     Send-pipeline procedures.
     Addendum D / Phase 3.

     These are template-bound — Riko doesn't draft free text. It
     picks the best-fitting approved template from the catalog
     (via template-selector.ts), fills the variables, shows you
     the choice with reasoning, and dispatches via the provider
     gateway. The deliverable is a "what I'd send + why I picked
     this template + the rendered preview" doc, which is also
     the audit record.
     ═══════════════════════════════════════════════════════════════ */
  {
    slug: "send-single-reminder",
    name: "Send Single Reminder",
    description:
      "Pick the best-fit approved template for one party, fill the variables, and send via the provider gateway. The deliverable is a 'what I sent + why I picked this template' doc.",
    tags: ["Receivables", "Send", "Light", "CAS"],
    practice: "cas",
    tier: 1,
    last_run: "12m ago",
    input_schema: [
      { slot_key: "party", label: "Party", required: true, accepts: "tally", tally_resolved: "Smytten Pvt Ltd" },
      { slot_key: "invoice_no", label: "Invoice", required: false, accepts: "value", tally_resolved: "INV-2026-03-0182 (oldest unpaid)" },
      { slot_key: "channel", label: "Channel", required: false, accepts: "value", tally_resolved: "WhatsApp (party preference)", hint: "WhatsApp / Email / SMS" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      { key: "send_record", label: "Send Record + Reasoning", type: "docx" },
    ],
    step_plan: [
      { step_key: "load_party", title: "Loading party context", order: 1, kind: "tally_pull" },
      { step_key: "detect_modifiers", title: "Detecting context modifiers (festive · promise-broken · tier)", order: 2, kind: "compute" },
      { step_key: "score_templates", title: "Scoring approved templates against party context", order: 3, kind: "compute" },
      { step_key: "pick_template", title: "Picking the best-fit template", order: 4, kind: "compute" },
      { step_key: "fill_variables", title: "Filling template variables from Tally + party master", order: 5, kind: "compute" },
      { step_key: "preview", title: "Generating rendered preview for your review", order: 6, kind: "compose" },
      { step_key: "render", title: "Rendering send record + reasoning doc", order: 7, kind: "render" },
    ],
  },
  {
    slug: "send-bulk-reminders",
    name: "Send Bulk Reminders",
    description:
      "Pick + render the best-fit template per party for a batch of overdue parties. Each party gets its own pick + reasoning; the deliverable is a roll-up with per-party records.",
    tags: ["Receivables", "Send", "Bulk", "CAS"],
    practice: "cas",
    tier: 1,
    last_run: "Yesterday",
    input_schema: [
      { slot_key: "filter", label: "Party filter", required: true, accepts: "value", tally_resolved: "All overdue 31-60 days (8 parties)", hint: "Aging bucket / specific list" },
      { slot_key: "channel", label: "Default channel", required: false, accepts: "value", tally_resolved: "WhatsApp + Email fallback (default)", hint: "Mixed channels supported" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      {
        key: "send_workbook",
        label: "Bulk Send Record",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "SEND RECORDS", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "TEMPLATE PICKS", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "RUNNERS-UP", color_group: "amber", order: 5, sheet_purpose: "review_only" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 6, sheet_purpose: "review_only" },
          ],
        },
      },
      { key: "send_memo", label: "Bulk Send Memo", type: "docx" },
    ],
    step_plan: [
      { step_key: "load_batch", title: "Loading party batch from filter", order: 1, kind: "tally_pull" },
      { step_key: "detect_per_party", title: "Detecting per-party context modifiers", order: 2, kind: "compute" },
      { step_key: "score_per_party", title: "Scoring + picking template per party", order: 3, kind: "compute" },
      { step_key: "fill_per_party", title: "Filling variables for each party", order: 4, kind: "compute" },
      { step_key: "draft_memo", title: "Drafting batch memo with reasoning roll-up", order: 5, kind: "compose" },
      { step_key: "render_xlsx", title: "Rendering bulk send workbook", order: 6, kind: "render" },
      { step_key: "render_docx", title: "Rendering bulk send memo", order: 7, kind: "render" },
    ],
  },
  /* ═══════════════════════════════════════════════════════════════
     Light internal-document procedures.
     Addendum D / Phase 2.

     These are the "feels agentic in 30 seconds" surfaces. No
     provider gateways involved — Riko drafts freely. Each is a
     single-page DOCX scoped to one party / customer.

     They live in the Library so they're discoverable, but the
     primary entry point is the per-row Run dropdown on Outstanding
     (Phase 4) and chat ("draft call script for nykaa").
     ═══════════════════════════════════════════════════════════════ */
  {
    slug: "draft-call-script",
    name: "Draft Call Script",
    description:
      "A 1-page call script for one party — talking points based on their payment history, last contact, and current outstanding. Gives the founder or AM a confident opener.",
    tags: ["Receivables", "Light", "CAS"],
    practice: "cas",
    tier: 1,
    last_run: "Yesterday",
    input_schema: [
      { slot_key: "party", label: "Party", required: true, accepts: "tally", tally_resolved: "Nykaa E-Retail Ltd" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "call_purpose", label: "Call purpose", required: false, accepts: "value", tally_resolved: "Collection conversation (default)", hint: "Collection / dispute / relationship / commercial" },
    ],
    output_schema: [
      { key: "call_script", label: "Call Script", type: "docx" },
    ],
    step_plan: [
      { step_key: "pull_history", title: "Pulling 12-month payment history", order: 1, kind: "tally_pull" },
      { step_key: "read_last_contact", title: "Reading last contact + reminder thread", order: 2, kind: "tally_pull" },
      { step_key: "score_relationship", title: "Scoring relationship temperature", order: 3, kind: "compute" },
      { step_key: "draft_opener", title: "Drafting opener in your voice", order: 4, kind: "compose" },
      { step_key: "render", title: "Rendering 1-page script", order: 5, kind: "render" },
    ],
  },
  {
    slug: "meeting-prep-brief",
    name: "Meeting Prep Brief",
    description:
      "A 1-page brief for one upcoming customer / vendor meeting. Account snapshot, recent activity, outstanding items, suggested topics. Shareable with the team before the meeting.",
    tags: ["Light", "FP&A", "Customers"],
    practice: "fpa",
    tier: 1,
    last_run: "3d ago",
    input_schema: [
      { slot_key: "party", label: "Party", required: true, accepts: "tally", tally_resolved: "Amazon India Pvt Ltd" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "meeting_date", label: "Meeting date", required: false, accepts: "value", tally_resolved: "Tomorrow 11 AM (default)" },
      { slot_key: "meeting_purpose", label: "Meeting purpose", required: false, accepts: "value", tally_resolved: "Quarterly review (default)" },
    ],
    output_schema: [
      { key: "meeting_brief", label: "Meeting Prep Brief", type: "docx" },
    ],
    step_plan: [
      { step_key: "pull_snapshot", title: "Pulling account snapshot — revenue, orders, AOV", order: 1, kind: "tally_pull" },
      { step_key: "read_recent", title: "Reading last 90 days of activity", order: 2, kind: "tally_pull" },
      { step_key: "pull_open_items", title: "Pulling open invoices + disputes", order: 3, kind: "tally_pull" },
      { step_key: "draft_topics", title: "Drafting suggested topics + asks", order: 4, kind: "compose" },
      { step_key: "render", title: "Rendering 1-page brief", order: 5, kind: "render" },
    ],
  },
  {
    slug: "schedule-follow-up",
    name: "Schedule Follow-up",
    description:
      "Logs a follow-up commitment with one party — date, channel, expected outcome, owner. Produces a short note + calendar-style summary the team can act on.",
    tags: ["Receivables", "Light", "CAS"],
    practice: "cas",
    tier: 1,
    last_run: "2d ago",
    input_schema: [
      { slot_key: "party", label: "Party", required: true, accepts: "tally", tally_resolved: "Smytten Pvt Ltd" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "follow_up_date", label: "Follow-up date", required: true, accepts: "value", tally_resolved: "3 days from now (default)" },
      { slot_key: "channel", label: "Channel", required: false, accepts: "value", tally_resolved: "Phone call (default)", hint: "Call / WhatsApp / Email / In-person" },
      { slot_key: "owner", label: "Owner", required: false, accepts: "value", tally_resolved: "Bhaskara (you)" },
    ],
    output_schema: [
      { key: "follow_up_note", label: "Follow-up Note", type: "docx" },
    ],
    step_plan: [
      { step_key: "lookup_party", title: "Looking up party context", order: 1, kind: "tally_pull" },
      { step_key: "log_commitment", title: "Logging commitment + deadline", order: 2, kind: "compute" },
      { step_key: "compose_note", title: "Composing follow-up note", order: 3, kind: "compose" },
      { step_key: "render", title: "Rendering note + calendar summary", order: 4, kind: "render" },
    ],
  },
  {
    slug: "customer-health-snapshot",
    name: "Customer Health Snapshot",
    description:
      "A 1-page snapshot of one customer's health — revenue trend, order cadence, last 5 invoices, churn-risk score, suggested next action. The mini version of the full Top-20 Health Scan.",
    tags: ["Customers", "Light", "FP&A", "Health"],
    practice: "fpa",
    tier: 1,
    last_run: "1d ago",
    input_schema: [
      { slot_key: "customer", label: "Customer", required: true, accepts: "tally", tally_resolved: "Maharashtra-Pune-Premium" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "lookback", label: "Lookback window", required: false, accepts: "value", tally_resolved: "90 days (default)" },
    ],
    output_schema: [
      { key: "health_snapshot", label: "Health Snapshot", type: "docx" },
    ],
    step_plan: [
      { step_key: "pull_revenue", title: "Pulling 90d revenue + order cadence", order: 1, kind: "tally_pull" },
      { step_key: "pull_invoices", title: "Pulling last 5 invoices + payment dates", order: 2, kind: "tally_pull" },
      { step_key: "score_risk", title: "Scoring churn risk vs customer's own median cadence", order: 3, kind: "compute" },
      { step_key: "draft_action", title: "Drafting suggested next action", order: 4, kind: "compose" },
      { step_key: "render", title: "Rendering 1-page snapshot", order: 5, kind: "render" },
    ],
  },
  {
    slug: "account-manager-handover-brief",
    name: "Account Manager Handover Brief",
    description:
      "A 1-page handover doc for transitioning a customer relationship from one AM to another. Captures relationship history, open items, contact preferences, sensitivities the new AM should know.",
    tags: ["Customers", "Light", "Onboarding"],
    practice: "cas",
    tier: 2,
    last_run: "—",
    input_schema: [
      { slot_key: "party", label: "Party", required: true, accepts: "tally", tally_resolved: "Reliance Retail Ltd" },
      { slot_key: "prior_am", label: "Prior AM", required: true, accepts: "value", tally_resolved: "Sunil Kumar (departing)" },
      { slot_key: "new_am", label: "New AM", required: true, accepts: "value", tally_resolved: "Priya Sharma (incoming)" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      { key: "handover_brief", label: "Handover Brief", type: "docx" },
    ],
    step_plan: [
      { step_key: "pull_relationship", title: "Pulling 24-month relationship arc", order: 1, kind: "tally_pull" },
      { step_key: "read_threads", title: "Compiling logged interactions + contact notes", order: 2, kind: "tally_pull" },
      { step_key: "compile_open", title: "Compiling open items + commitments", order: 3, kind: "compute" },
      { step_key: "infer_preferences", title: "Inferring contact preferences + sensitivities", order: 4, kind: "compute" },
      { step_key: "draft", title: "Drafting handover in respectful tone", order: 5, kind: "compose" },
      { step_key: "render", title: "Rendering 1-page brief", order: 6, kind: "render" },
    ],
  },

  /* ═══════════════════════════════════════════════════════════════
     Addendum E — GST / TDS / Bank Recon / Day Book / Reports
     agentic sweep. 8 new procedures across compliance + audit +
     CAS + FP&A so every operational screen has procedures to
     surface in its <AgentInResidence> quick-launch row.
     ═══════════════════════════════════════════════════════════════ */

  /* ─── GST (3 procedures) ─────────────────────────────────────── */
  {
    slug: "gstr-3b-summary-prep",
    name: "GSTR-3B Summary Prep",
    description:
      "Pulls GSTR-2B + sales registers, drafts the filing-ready GSTR-3B summary with Output Tax, ITC Claimed, and Net Payable bridges. Hands you a workbook you can review and a 1-page memo your CA can sign.",
    tags: ["GST", "Compliance", "Filing", "Monthly"],
    practice: "compliance",
    tier: 1,
    last_run: "—",
    input_schema: [
      { slot_key: "period", label: "Period", required: true, accepts: "value", tally_resolved: "May 2026" },
      { slot_key: "gstin", label: "GSTIN", required: true, accepts: "tally", tally_resolved: "27ABCDE1234F1Z5" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      {
        key: "gstr3b_workbook",
        label: "GSTR-3B Summary Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "OUTPUT TAX", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "ITC CLAIMED", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "NET PAYABLE", color_group: "teal", order: 5, sheet_purpose: "primary_statement" },
            { name: "RECON 2B vs 3B", color_group: "amber", order: 6, sheet_purpose: "review_only" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 7, sheet_purpose: "review_only" },
          ],
        },
      },
      { key: "filing_memo", label: "GSTR-3B Filing Memo", type: "docx" },
    ],
    step_plan: [
      { step_key: "resolve_period", title: "Resolving period + filing deadline", order: 1, kind: "compute" },
      { step_key: "pull_sales", title: "Pulling sales registers (B2B + B2C)", order: 2, kind: "tally_pull" },
      { step_key: "pull_2b", title: "Pulling latest GSTR-2B from portal", order: 3, kind: "tally_pull" },
      { step_key: "compute_output_tax", title: "Computing output tax by rate slab", order: 4, kind: "compute" },
      { step_key: "compute_itc", title: "Computing eligible ITC vs ineligible", order: 5, kind: "compute" },
      { step_key: "compute_net", title: "Computing net payable (Output - ITC)", order: 6, kind: "compute" },
      { step_key: "reconcile_2b_3b", title: "Reconciling against 2B match results", order: 7, kind: "compute" },
      { step_key: "render_xlsx", title: "Rendering GSTR-3B workbook", order: 8, kind: "render" },
      { step_key: "render_docx", title: "Rendering filing memo", order: 9, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-02",
      use_when: [
        "Drafting the GSTR-3B summary before filing for a return period.",
        "Computing net GST payable for the month.",
        "Tying the 2B input credit into the 3B bridge.",
      ],
      do_not_use_when: [
        "Filing or paying on the GST portal — Riko drafts the figures only.",
        "Preparing outward supplies — that's GSTR-1 Outward Prep.",
        "Reconciling 2B invoice-by-invoice — that's GSTR-2B Reconciliation (this skill consumes its result).",
      ],
      composes_with: ["GSTR-2B Reconciliation", "GSTR-1 Outward Supplies Prep"],
      key_rules: [
        "GSTR-1 must be filed before 3B every period, and 3B is blocked while a prior-period 3B is pending. Monthly: GSTR-1 by 11th, 2B on 14th, 3B by 20th; QRMP shifts to 13th / 22nd–24th.",
        "Since July 2025 Tables 3.1 and 3.2 (outward liability) are non-editable — they're fed from the filed GSTR-1 / 1A / IFF. A wrong outward number cannot be fixed inside 3B.",
        "The only correction path for an outward error is the GSTR-1A loop, and it closes the moment 3B is filed. Miss the window and the liability carries forward or settles via DRC-03 with interest.",
        "Table 3.1(d) reverse charge is NOT auto-populated — enter imports and unregistered-supplier RCM by hand. Forgetting this is the trap.",
        "If RCM ITC appears in Table 4A(2)/(3) but 3.1(d) is empty, the RCM Liability/ITC Statement goes negative and the portal blocks 3B filing (GSTN advisory, Dec 2025). Pay the 3.1(d) RCM liability in cash first.",
        "ITC claimed comes strictly from the 2B reconciliation result, never raw book ITC. Table 4 is still editable today but must tie to 2B; ITC hard-locking is targeted for ~July 2026.",
        "Compute output tax by rate slab (0 / 5 / 12 / 18 / 28%) and keep the breakdown visible. Net payable = output tax − eligible ITC, never below zero in cash — excess ITC carries forward.",
        "3B output short of GSTR-1 beyond the threshold triggers a Rule 88C intimation (DRC-01B); hard-locking since July 2025 largely prevents this.",
        "Round to the rupee per portal convention.",
      ],
      not_supported: [
        "Filing or making the challan payment on the portal — Riko drafts the figures and the recon, you file and pay.",
        "Editing the locked outward tables (3.1 / 3.2) — corrections route through the GSTR-1A loop, not this skill.",
        "Late-fee or interest computation (manual for now).",
      ],
      done_when: [
        "Locked 3.1 / 3.2 reconcile to books, or any gap is routed to GSTR-1A / DRC-03.",
        "Table 3.1(d) RCM is entered and the RCM balance is non-negative (so the portal won't block filing).",
        "Net payable is computed from the 2B-tied ITC, and the 3B draft + the 1-vs-3B-vs-2B recon are ready for your sign-off.",
      ],
      examples: [
        {
          user: "prep 3b for May",
          riko: "Output tax ₹8.21L, eligible ITC ₹6.79L (from the May 2B recon), net payable ₹1.42L, due 20 Jun. The 2B-vs-3B tab shows ₹0.47L held against unfiled suppliers.",
        },
        {
          user: "why is net payable higher than last month?",
          riko: "ITC dropped — 3 suppliers haven't filed their GSTR-1, so ₹0.47L isn't claimable yet. Chase them before the 20th and your net payable falls.",
        },
      ],
      known_issues: [
        "Depends on the 2B reconciliation having run for the same period; if the 2B is stale, the ITC figure lags.",
        "Amendments to prior-period returns aren't folded into the current bridge.",
        "Table 3.1(d) RCM is entered manually — if an import or unregistered-RCM line is missed upstream, the negative-balance filing block only surfaces at the portal.",
        "Reflects the mid-2026 hard-locking regime; verify table-lock status and the QRMP variant against the latest GSTN advisory before filing.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "Monthly filer on 27AABCS1234L1Z5 — GSTR-1 by the 11th, 3B by the 20th.",
            "No reverse-charge exposure except inbound freight; that freight RCM must be keyed into Table 3.1(d) by hand. Flag any other RCM line for review.",
          ],
        },
      ],
    },
  },
  {
    slug: "gstr-1-outward-prep",
    name: "GSTR-1 Outward Supplies Prep",
    description:
      "Pulls sales invoices and maps them to GSTR-1 schedules — B2B, B2C, CDNR, HSN, exports. Drafts the filing-ready workbook with the per-schedule totals tied back to your books.",
    tags: ["GST", "Compliance", "Filing", "Monthly"],
    practice: "compliance",
    tier: 1,
    last_run: "—",
    input_schema: [
      { slot_key: "period", label: "Period", required: true, accepts: "value", tally_resolved: "May 2026" },
      { slot_key: "gstin", label: "GSTIN", required: true, accepts: "tally", tally_resolved: "27ABCDE1234F1Z5" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      {
        key: "gstr1_workbook",
        label: "GSTR-1 Outward Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "B2B", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "B2C", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "CDNR", color_group: "amber", order: 5, sheet_purpose: "supporting" },
            { name: "HSN", color_group: "green", order: 6, sheet_purpose: "supporting" },
            { name: "EXPORTS", color_group: "purple", order: 7, sheet_purpose: "supporting" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 8, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [
      { step_key: "resolve_period", title: "Resolving period boundaries", order: 1, kind: "compute" },
      { step_key: "pull_sales", title: "Pulling sales invoices from Tally", order: 2, kind: "tally_pull" },
      { step_key: "classify", title: "Classifying B2B / B2C / CDNR / Exports", order: 3, kind: "compute" },
      { step_key: "map_hsn", title: "Mapping HSN codes per line", order: 4, kind: "compute" },
      { step_key: "tie_out", title: "Tying schedules back to sales register", order: 5, kind: "compute" },
      { step_key: "render_xlsx", title: "Rendering GSTR-1 workbook", order: 6, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-09",
      use_when: [
        "Drafting the GSTR-1 outward-supplies return before the filing deadline.",
        "Classifying sales into B2B, B2C-large, B2C-small, exports, nil-rated, and credit/debit notes.",
        "Checking e-invoice (IRN) coverage and GSTIN validity before a return goes out.",
      ],
      do_not_use_when: [
        "Filing on the GST portal — Riko drafts the JSON and the summary; you file.",
        "Reconciling input credit — that is GSTR-2B Reconciliation.",
        "Amending an already-filed GSTR-1 after 3B has locked — that routes through the GSTR-1A loop, not a fresh prep.",
      ],
      composes_with: ["GSTR-3B Summary Prep", "Vendor GSTIN Validation"],
      key_rules: [
        "GSTR-1 is filed before GSTR-3B every period — monthly by the 11th, QRMP by the 13th. The period's 3B is blocked until this is in.",
        "Gateway — GSTIN: validate format and live/active status on every B2B line. A cancelled or inactive GSTIN is held for correction, never auto-reported.",
        "Gateway — e-invoice: above the e-invoicing turnover threshold, a B2B invoice with no IRN is invalid. Fetch or generate the IRN first; an IRN reported after the portal's time-limit is rejected.",
        "Gateway — book vs source: cross-check against e-invoice and e-way-bill data; any missing or mismatched invoice routes to your review before drafting.",
        "Honour the current B2C-large threshold for separate inter-state reporting — it is configurable because it has moved over time.",
        "Link every credit / debit note to its original invoice (CDNR) before reporting.",
        "Build the HSN summary at 4 or 6 digits per the turnover band.",
      ],
      not_supported: [
        "Filing on the GST portal (Riko is read-only on Tally today; the JSON is a labelled preview).",
        "Generating IRNs or e-way bills — it checks coverage, it does not mint them.",
        "The GSTR-1A amendment loop — a separate correction path once 3B context exists.",
      ],
      examples: [
        {
          user: "prep GSTR-1 for May",
          riko: "Classified 312 invoices — 184 B2B, 121 B2C, 7 CDNR. One B2B line to Sundry Retail has no IRN and you're above the e-invoice threshold, so it's held on the review tab before the JSON is final.",
        },
        {
          user: "why is that Nykaa invoice flagged?",
          riko: "Its GSTIN comes back inactive on the portal master. I won't auto-report a B2B line to a cancelled GSTIN — confirm the right registration or move it to B2C before filing.",
        },
      ],
      done_when: [
        "Every B2B line has a valid, active GSTIN and, where required, an IRN.",
        "Schedules tie back to the sales register with no unexplained delta.",
        "The GSTR-1 JSON + filing summary are rendered and waiting for your sign-off.",
      ],
      known_issues: [
        "IRN time-limit checks assume the portal's current window; verify the band if turnover changed mid-year.",
        "The B2C-large threshold is config-driven — confirm it matches the latest notification before relying on the split.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "Above the e-invoice threshold — every B2B invoice must carry an IRN.",
            "Marketplace sales (Amazon, Nykaa) report as B2B to the marketplace GSTIN, not B2C.",
          ],
        },
      ],
    },
  },
  {
    slug: "vendor-gstin-validation",
    name: "Vendor GSTIN Validation",
    description:
      "Cross-checks every vendor GSTIN in Tally against the GST portal master. Flags mismatches, suggests corrections, lists vendors with no GSTIN where one is required.",
    tags: ["GST", "Compliance", "Vendor", "Audit"],
    practice: "compliance",
    tier: 2,
    last_run: "—",
    input_schema: [
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      {
        key: "validation_workbook",
        label: "Vendor GSTIN Validation",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "VALID", color_group: "green", order: 3, sheet_purpose: "supporting" },
            { name: "INVALID", color_group: "amber", order: 4, sheet_purpose: "review_only" },
            { name: "SUGGESTED CORRECTIONS", color_group: "purple", order: 5, sheet_purpose: "primary_statement" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 6, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [
      { step_key: "pull_vendors", title: "Pulling vendor master from Tally", order: 1, kind: "tally_pull" },
      { step_key: "fetch_portal", title: "Fetching live status from GST portal", order: 2, kind: "tally_pull" },
      { step_key: "compare", title: "Comparing Tally vs portal", order: 3, kind: "compute" },
      { step_key: "draft_corrections", title: "Drafting suggested corrections", order: 4, kind: "compose" },
      { step_key: "render", title: "Rendering validation workbook", order: 5, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-09",
      use_when: [
        "Cross-checking vendor GSTINs in Tally against the GST portal master.",
        "Catching cancelled / suspended supplier registrations before they cost you ITC.",
        "Cleaning up the vendor master before a return cycle.",
      ],
      do_not_use_when: [
        "Editing the GST portal or a vendor's registration — this is read-only.",
        "Confirming ITC invoice-by-invoice — that's GSTR-2B Reconciliation.",
      ],
      composes_with: ["GSTR-2B Reconciliation"],
      key_rules: [
        "A GSTIN is 15 characters: 2-digit state code + 10-char PAN + 1 entity code + default 'Z' + 1 checksum. A structurally invalid GSTIN fails before any portal call.",
        "Status is read live from the GST portal's public taxpayer search (via the GSP) — Active / Cancelled / Suspended, with registration + cancellation dates. Read-only; Riko never edits the portal.",
        "A cancelled or suspended supplier GSTIN puts ITC on their invoices at risk — flag it before the next purchase, don't silently pass it.",
        "Match the portal's legal name to the Tally vendor master; a name mismatch on the same GSTIN is a data-hygiene flag, not an auto-fix.",
        "Flag vendors with no GSTIN where one is required (a registered supplier above the threshold).",
      ],
      not_supported: [
        "Registering, amending, or cancelling a GSTIN.",
        "Filing anything on the portal.",
      ],
      examples: [
        {
          user: "check my vendor GSTINs",
          riko: "248 vendors checked — 3 cancelled, 1 suspended, 5 with a name mismatch vs Tally, 2 missing a GSTIN. The cancelled ones put their ITC at risk; corrections are on the SUGGESTED CORRECTIONS tab for your review.",
        },
      ],
      done_when: [
        "Every vendor GSTIN is format-checked and status-checked against the portal.",
        "Cancelled / suspended / mismatched / missing cases are flagged with suggested corrections for your review.",
      ],
      known_issues: [
        "Portal status reflects the last successful fetch; re-run before relying on it for a large purchase.",
        "Live status is fetched via the GSP — confirm it's the same provider used elsewhere (INFINI).",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "Marketplace + logistics vendors change GSTIN status periodically; re-validate before quarter-end.",
          ],
        },
      ],
    },
  },

  /* ─── TDS (2 procedures) ─────────────────────────────────────── */
  {
    slug: "quick-tds-return",
    name: "Quick TDS Return Filing",
    description:
      "Validates the quarter's TDS deductions, generates a filing-ready 24Q / 26Q / 27Q draft, prepares challan info, and surfaces tie-outs against your books. One click + one confirm.",
    tags: ["TDS", "Compliance", "Filing", "Quarterly"],
    practice: "compliance",
    tier: 1,
    last_run: "—",
    input_schema: [
      { slot_key: "quarter", label: "Quarter", required: true, accepts: "value", tally_resolved: "Q4 FY 2025-26" },
      { slot_key: "form", label: "Form", required: true, accepts: "value", tally_resolved: "24Q (salary)", hint: "24Q / 26Q / 27Q" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      {
        key: "tds_return_workbook",
        label: "TDS Return Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "SECTIONS", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "DEDUCTEES", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "CHALLAN", color_group: "purple", order: 5, sheet_purpose: "primary_statement" },
            { name: "VALIDATIONS", color_group: "amber", order: 6, sheet_purpose: "review_only" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 7, sheet_purpose: "review_only" },
          ],
        },
      },
      { key: "filing_draft", label: "Filing Draft", type: "pdf" },
    ],
    step_plan: [
      { step_key: "resolve_quarter", title: "Resolving quarter boundaries", order: 1, kind: "compute" },
      { step_key: "pull_deductions", title: "Pulling deductions by section", order: 2, kind: "tally_pull" },
      { step_key: "validate_pans", title: "Validating deductee PANs", order: 3, kind: "compute" },
      { step_key: "build_challan", title: "Building challan-wise summary", order: 4, kind: "compute" },
      { step_key: "tie_out", title: "Tying back to TDS ledger", order: 5, kind: "compute" },
      { step_key: "render_xlsx", title: "Rendering TDS return workbook", order: 6, kind: "render" },
      { step_key: "render_pdf", title: "Rendering filing draft", order: 7, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-02",
      use_when: [
        "Running the TDS cycle for a period — deduct at source, deposit monthly, file the quarterly return.",
        "Computing the deduction at a covered payment (section, rate, PAN, Sec 197, residency).",
        "Drafting a quarterly TDS return (24Q / 26Q / 27Q) and the challan-wise summary before filing.",
      ],
      do_not_use_when: [
        "Filing on TRACES or the income-tax portal — Riko drafts only.",
        "Issuing Form 16A certificates — that's the Batch Form 16A skill.",
        "Paying the challan or moving any money.",
      ],
      composes_with: ["Batch Form 16A Issuance", "TDS Working & Return Draft"],
      key_rules: [
        "The cycle: deduct at each covered payment/credit -> deposit monthly -> file quarterly -> certificates + reconcile. Riko drafts; you approve the deduction, pay the challan, and file.",
        "Section by nature of payment — 194C (contractors), 194J (professional/technical), 194I (rent), 194H (commission), 194Q (purchase of goods), 194T (partner pay)… or none. Form maps to type: 24Q = salary (192), 26Q = resident non-salary, 27Q = non-resident (195).",
        "Thresholds run on the FY aggregate, not the single bill: 194C ₹30k single / ₹1L aggregate, 194J ₹30k, 194Q ₹50L purchases YTD (then 0.1%).",
        "FY 2025-26 — 194T is NEW: 10% on partner salary/interest/commission/bonus over ₹20k per FY; even a credit to the capital account triggers it.",
        "FY 2025-26 — 206AB / 206CCA are REMOVED: do NOT check the payee's ITR-filing status. Applying the old higher rate now over-deducts.",
        "FY 2025-26 — 206C(1H) TCS-on-goods is REMOVED: the seller no longer collects; it's the buyer's 194Q only.",
        "No / invalid PAN -> flat 20% under Sec 206AA. A Sec 197 lower/nil certificate overrides the normal rate. Flag, never silently fix.",
        "Deposit by the 7th (30 Apr for March). Late deduction -> 1%/month interest (201(1A), due-to-deducted); late deposit -> 1.5%/month (deducted-to-deposited). Interest runs per month or part-month — one day late = a full month. Challan ITNS-281; capture the CIN.",
        "Return due 31 Jul / Oct / Jan / May. Every deduction must tie to a paid challan (CIN) before filing. Late filing -> 234E fee ₹200/day (capped at the TDS); the portal blocks filing until it's paid.",
        "Form 16 (salary) by 15 June; Form 16A (non-salary) within ~15 days of the return due date. Corrections only within 2 years of FY-end (since 1 Apr 2025); 271H penalty ₹10k–₹1L.",
      ],
      not_supported: [
        "Filing on TRACES or the income-tax portal, or making the challan payment.",
        "Auto-posting a deduction — it's proposed; it posts to Tally only on your approval.",
        "Form 16A issuance (use Batch Form 16A) and lower-deduction certificates under section 197.",
      ],
      done_when: [
        "Every deduction maps to a paid challan (CIN) and every deductee PAN is valid.",
        "Interest and late-fee exposures (201(1A), 234E) are surfaced before you file.",
        "The 24Q / 26Q / 27Q draft + challan summary + tie-out are rendered for your sign-off.",
      ],
      examples: [
        {
          user: "draft Q4 TDS return",
          riko: "24Q for ₹2.3L across 18 deductees, challan ₹2.3L, due 31 May. One deductee PAN is invalid — flagged on the VALIDATIONS tab (206AA risk) before you file.",
        },
        {
          user: "what about the 194Q threshold?",
          riko: "Reliance crossed ₹50L of purchases YTD on 18-May. TDS at 0.1% applies from that invoice onward — I've picked it up in the SECTIONS tab.",
        },
      ],
      known_issues: [
        "PAN-Aadhaar inoperative status isn't checked yet — that would also trigger 206AA higher deduction.",
        "Lower-deduction certificates (sec 197) aren't modelled; deductions assume the standard rate.",
        "Reflects the Income-tax Act 1961 for FY 2025-26. From 1 Apr 2026 (Tax Year 2026-27) the Income-tax Act 2025 consolidates non-salary TDS under Sec 393 (payment codes 1001-1067, not section numbers), salary under Sec 392, and renumbers forms (16->130, 16A->131, 24Q->138, 27D->133); rates, dates, interest and fees are unchanged. Verify against the latest CBDT notification before filing.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "Mostly 194C (contractors) and 194J (professional fees) — expect 26Q.",
            "One non-resident vendor needs a 27Q; keep it on a separate challan.",
            "Watch the new 194T if any partner drawings run through the books — 10% over ₹20k/FY.",
          ],
        },
      ],
    },
  },
  {
    slug: "batch-form-16a",
    name: "Batch Form 16A Issuance",
    description:
      "Generates Form 16A certificates for every deductee in the quarter, ready to dispatch. Includes per-deductee certificate + bulk ZIP for email or download.",
    tags: ["TDS", "Compliance", "Certificate", "Quarterly"],
    practice: "compliance",
    tier: 1,
    last_run: "—",
    input_schema: [
      { slot_key: "quarter", label: "Quarter", required: true, accepts: "value", tally_resolved: "Q4 FY 2025-26" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      {
        key: "form_16a_workbook",
        label: "Form 16A Batch Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "CERTIFICATES", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 4, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [
      { step_key: "pull_deductees", title: "Pulling all deductees in the quarter", order: 1, kind: "tally_pull" },
      { step_key: "compile_certs", title: "Compiling per-deductee certificate data", order: 2, kind: "compute" },
      { step_key: "validate", title: "Validating Form 16A formatting", order: 3, kind: "compute" },
      { step_key: "render", title: "Rendering batch workbook + certificates", order: 4, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-09",
      use_when: [
        "Issuing Form 16A (non-salary TDS) certificates for a quarter, in bulk.",
        "After a TDS return has been processed on TRACES and the certificates can be generated.",
        "Preparing the per-deductee certificate batch + ZIP for dispatch.",
      ],
      do_not_use_when: [
        "Filing the return itself — that's Quick TDS Return Filing.",
        "Issuing Form 16 (salary) — that's annual, by 15 June, a separate flow.",
        "Generating certificates before the return is processed on TRACES.",
      ],
      composes_with: ["Quick TDS Return Filing"],
      key_rules: [
        "Form 16A covers non-salary TDS (26Q / 27Q); Form 16 is the annual salary certificate (192, by 15 June) — different form, different cadence.",
        "Generate only AFTER the quarter's return is filed and processed on TRACES — certificates draw from the processed return, not the books.",
        "Due within ~15 days of the return due date. One certificate per deductee per quarter, keyed by deductee PAN + your TAN.",
        "An invalid / missing PAN breaks the certificate — fix it in the return first (the same invalid PAN caused a 206AA short-deduction).",
        "Each certificate ties back to the deductee's 26AS; a mismatch means the return data needs correcting, not the certificate.",
      ],
      not_supported: [
        "Filing the return or downloading from TRACES on your behalf — Riko compiles the batch; you pull / dispatch.",
        "Form 16 (salary) issuance.",
        "Correcting PANs or deductions — that routes back through the return.",
      ],
      examples: [
        {
          user: "issue Form 16A for Q4",
          riko: "Compiled 17 certificates for the Q4 26Q deductees, ₹2.3L total TDS, bundled as a ZIP. One deductee's PAN is flagged — its certificate is held until the return correction clears.",
        },
      ],
      done_when: [
        "Every quarter deductee has a certificate and all PANs are valid.",
        "The per-deductee certificates + the dispatch ZIP are rendered for your review.",
      ],
      known_issues: [
        "Depends on the return being processed on TRACES first; if it isn't, certificates can't be generated yet.",
        "From 1 Apr 2026 Form 16A is renumbered 131 under the Income-tax Act 2025 — rates and dates unchanged. Verify against the latest CBDT notification.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "Mostly 26Q certificates (contractors + professionals); one 27Q for the non-resident vendor.",
          ],
        },
      ],
    },
  },

  /* ─── Bank Recon (2 procedures) ──────────────────────────────── */
  {
    slug: "quick-post-adjustments",
    name: "Quick Post Bank Adjustments",
    description:
      "Auto-detects bank entries safe to post (matched UTR + amount, under your floor). Drafts the voucher batch, surfaces what was skipped and why, and hands you the proposal — review and approve in one go.",
    tags: ["Bank", "Recon", "CAS", "Vouchers"],
    practice: "cas",
    tier: 1,
    last_run: "—",
    input_schema: [
      { slot_key: "bank_ledger", label: "Bank ledger", required: true, accepts: "tally", tally_resolved: "HDFC Current 4521" },
      { slot_key: "auto_threshold", label: "Auto-post threshold", required: false, accepts: "value", tally_resolved: "₹5L (default)" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      {
        key: "adjustments_workbook",
        label: "Proposed Adjustments Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "PROPOSED VOUCHERS", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "SKIPPED", color_group: "amber", order: 4, sheet_purpose: "review_only" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 5, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [
      { step_key: "pull_unmatched", title: "Pulling unmatched bank entries", order: 1, kind: "tally_pull" },
      { step_key: "score_safety", title: "Scoring auto-post safety per entry", order: 2, kind: "compute" },
      { step_key: "draft_vouchers", title: "Drafting voucher proposals", order: 3, kind: "compose" },
      { step_key: "compile_skipped", title: "Compiling skipped + reasons", order: 4, kind: "compute" },
      { step_key: "render", title: "Rendering adjustments workbook", order: 5, kind: "render" },
    ],
  },
  {
    slug: "multi-bank-treasury",
    name: "Multi-Bank Treasury Snapshot",
    description:
      "Daily treasury position across every bank — HDFC, ICICI, Axis, Kotak. Today's receipts, tomorrow's payables, week-ahead forecast. The single number that tells you whether you're solvent today.",
    tags: ["Bank", "Treasury", "CAS", "Daily"],
    practice: "cas",
    tier: 2,
    last_run: "—",
    input_schema: [
      { slot_key: "as_of", label: "As-of date", required: true, accepts: "value", tally_resolved: "Today (26 May 2026)" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      {
        key: "treasury_workbook",
        label: "Treasury Snapshot Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "PER BANK", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "RECEIPTS TODAY", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "PAYABLES TODAY", color_group: "green", order: 5, sheet_purpose: "supporting" },
            { name: "WEEK FORECAST", color_group: "purple", order: 6, sheet_purpose: "supporting" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 7, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [
      { step_key: "pull_balances", title: "Pulling balances across banks", order: 1, kind: "tally_pull" },
      { step_key: "pull_today_in", title: "Pulling today's confirmed receipts", order: 2, kind: "tally_pull" },
      { step_key: "pull_today_out", title: "Pulling today's confirmed payables", order: 3, kind: "tally_pull" },
      { step_key: "forecast_week", title: "Forecasting the 7d window", order: 4, kind: "compute" },
      { step_key: "render", title: "Rendering treasury snapshot", order: 5, kind: "render" },
    ],
  },

  /* ─── Day Book (1 procedure) ─────────────────────────────────── */
  {
    slug: "voucher-anomaly-scan",
    name: "Voucher Anomaly Scan",
    description:
      "Sweeps recent vouchers for duplicates, outliers, and missing-GST entries. Flags only what looks unusual against this party's own history — not generic rule-breaks.",
    tags: ["Audit", "Vouchers", "Day Book", "Weekly"],
    practice: "audit",
    tier: 1,
    last_run: "—",
    input_schema: [
      { slot_key: "lookback", label: "Lookback window", required: false, accepts: "value", tally_resolved: "Last 7 days (default)" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      {
        key: "anomaly_workbook",
        label: "Voucher Anomaly Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "DUPLICATES", color_group: "amber", order: 3, sheet_purpose: "review_only" },
            { name: "OUTLIERS", color_group: "amber", order: 4, sheet_purpose: "review_only" },
            { name: "GST GAPS", color_group: "amber", order: 5, sheet_purpose: "review_only" },
            { name: "RULES APPLIED", color_group: "green", order: 6, sheet_purpose: "supporting" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 7, sheet_purpose: "review_only" },
          ],
        },
      },
      { key: "anomaly_memo", label: "Anomaly Summary Memo", type: "docx" },
    ],
    step_plan: [
      { step_key: "pull_vouchers", title: "Pulling vouchers in lookback window", order: 1, kind: "tally_pull" },
      { step_key: "detect_duplicates", title: "Detecting duplicate entries", order: 2, kind: "compute" },
      { step_key: "detect_outliers", title: "Detecting per-party amount outliers", order: 3, kind: "compute" },
      { step_key: "check_gst", title: "Checking missing GST tags", order: 4, kind: "compute" },
      { step_key: "draft_memo", title: "Drafting anomaly summary memo", order: 5, kind: "compose" },
      { step_key: "render_xlsx", title: "Rendering anomaly workbook", order: 6, kind: "render" },
      { step_key: "render_docx", title: "Rendering memo", order: 7, kind: "render" },
    ],
  },

  /* ─── Reports (1 procedure) ──────────────────────────────────── */
  {
    slug: "report-consistency-audit",
    name: "Report Consistency Audit",
    description:
      "Cross-checks P&L vs MIS for COGS, OpEx, EBITDA, and revenue lines. Flags discrepancies above a delta threshold and tells you which underlying report is likely correct.",
    tags: ["Reports", "Audit", "FP&A", "Monthly"],
    practice: "fpa",
    tier: 1,
    last_run: "—",
    input_schema: [
      { slot_key: "period", label: "Period", required: true, accepts: "value", tally_resolved: "May 2026" },
      { slot_key: "delta_threshold", label: "Delta threshold", required: false, accepts: "value", tally_resolved: "₹25K (default)" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      {
        key: "audit_workbook",
        label: "Report Consistency Workbook",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "FLAGGED LINES", color_group: "amber", order: 3, sheet_purpose: "review_only" },
            { name: "TIE-OUTS", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 5, sheet_purpose: "review_only" },
          ],
        },
      },
      { key: "audit_memo", label: "Audit Memo", type: "docx" },
    ],
    step_plan: [
      { step_key: "pull_pnl", title: "Pulling P&L for the period", order: 1, kind: "tally_pull" },
      { step_key: "pull_mis", title: "Pulling MIS for the period", order: 2, kind: "tally_pull" },
      { step_key: "compare", title: "Comparing line-by-line", order: 3, kind: "compute" },
      { step_key: "score_flags", title: "Scoring flagged lines by impact", order: 4, kind: "compute" },
      { step_key: "draft_memo", title: "Drafting 1-page audit memo", order: 5, kind: "compose" },
      { step_key: "render_xlsx", title: "Rendering audit workbook", order: 6, kind: "render" },
      { step_key: "render_docx", title: "Rendering audit memo", order: 7, kind: "render" },
    ],
  },

  /* ═══════════════════════════════════════════════════════════════
     Addendum F — Upload feature procedures.

     Three procedures that turn uploaded files into Tally entries.
     spreadsheet-import handles CSV/XLSX with the column-mapping
     layer. bank-statement-import auto-detects bank layouts.
     bulk-invoice-extraction handles multi-file PDF/image batches.

     See RIKO_UPLOAD_CAPABILITIES.md for the full capability spec.
     ═══════════════════════════════════════════════════════════════ */
  {
    slug: "spreadsheet-import",
    name: "Spreadsheet Import",
    description:
      "Read a CSV or Excel file row-by-row, map every column to the right Tally field, validate against your existing books, draft entries. Remembers the mapping next time.",
    tags: ["Upload", "CSV", "Excel", "CAS"],
    practice: "cas",
    tier: 1,
    last_run: "—",
    input_schema: [
      { slot_key: "file", label: "Spreadsheet file", required: true, accepts: "file", file_types: ["xlsx", "csv"], hint: "CSV or Excel; one sheet per upload" },
      { slot_key: "template", label: "Mapping template (optional)", required: false, accepts: "value", tally_resolved: "Auto-detect from filename", hint: "Pick a saved column-mapping template" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      {
        key: "import_record",
        label: "Import Record",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "SOURCE PREVIEW", color_group: "green", order: 3, sheet_purpose: "supporting" },
            { name: "DETECTED COLUMNS", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "MAPPING", color_group: "teal", order: 5, sheet_purpose: "primary_statement" },
            { name: "EXTRACTED ROWS", color_group: "teal", order: 6, sheet_purpose: "primary_statement" },
            { name: "VALIDATION FLAGS", color_group: "amber", order: 7, sheet_purpose: "review_only" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 8, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [
      { step_key: "sniff_schema", title: "Sniffing schema · reading first 10 rows", order: 1, kind: "compute" },
      { step_key: "match_template", title: "Checking against saved column-mapping templates", order: 2, kind: "compute" },
      { step_key: "propose_mapping", title: "Proposing column mapping (fuzzy-match canonical fields)", order: 3, kind: "compute" },
      { step_key: "user_confirm", title: "Waiting for your mapping confirmation", order: 4, kind: "compose" },
      { step_key: "parse_rows", title: "Parsing all rows with the confirmed mapping", order: 5, kind: "compute" },
      { step_key: "validate", title: "Validating · duplicates · dates · GSTIN · totals", order: 6, kind: "compute" },
      { step_key: "draft_entries", title: "Drafting Tally entries per row", order: 7, kind: "compose" },
      { step_key: "render", title: "Rendering import record workbook", order: 8, kind: "render" },
    ],
  },
  {
    slug: "bank-statement-import",
    name: "Bank Statement Import",
    description:
      "Read a bank statement PDF or CSV. Auto-detect the bank layout (HDFC / ICICI / Axis / etc). Extract every line. Match credits to open invoices, debits to vendor bills, flag the rest.",
    tags: ["Upload", "Bank", "Recon", "CAS"],
    practice: "cas",
    tier: 1,
    last_run: "—",
    input_schema: [
      { slot_key: "statement_file", label: "Bank statement file", required: true, accepts: "file", file_types: ["pdf", "csv", "xlsx"] },
      { slot_key: "bank_ledger", label: "Bank ledger", required: true, accepts: "tally", tally_resolved: "HDFC Current 4521" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      {
        key: "bank_import",
        label: "Bank Import Record",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "LAYOUT DETECTED", color_group: "green", order: 3, sheet_purpose: "supporting" },
            { name: "EXTRACTED LINES", color_group: "teal", order: 4, sheet_purpose: "primary_statement" },
            { name: "MATCHED", color_group: "green", order: 5, sheet_purpose: "supporting" },
            { name: "UNMATCHED", color_group: "amber", order: 6, sheet_purpose: "review_only" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 7, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [
      { step_key: "detect_layout", title: "Detecting bank layout · scoring against 7 saved templates", order: 1, kind: "compute" },
      { step_key: "extract_lines", title: "Extracting every transaction line", order: 2, kind: "compute" },
      { step_key: "match_invoices", title: "Matching credits → open invoices (FIFO)", order: 3, kind: "tally_pull" },
      { step_key: "match_bills", title: "Matching debits → open vendor bills", order: 4, kind: "tally_pull" },
      { step_key: "draft_vouchers", title: "Drafting Receipt + Payment vouchers", order: 5, kind: "compose" },
      { step_key: "flag_unmatched", title: "Flagging unmatched lines for your call", order: 6, kind: "compute" },
      { step_key: "render", title: "Rendering bank import workbook", order: 7, kind: "render" },
    ],
  },
  {
    slug: "bulk-invoice-extraction",
    name: "Bulk Invoice Extraction",
    description:
      "Drop a folder of bills, invoices, or paper-bill photos. Riko OCRs every file, validates against your books, and drafts the entries. High-confidence ones queue for one-click approve.",
    tags: ["Upload", "OCR", "Batch", "CAS"],
    practice: "cas",
    tier: 1,
    last_run: "—",
    input_schema: [
      { slot_key: "files", label: "Files (up to 100)", required: true, accepts: "file", file_types: ["pdf", "csv"], multiple: true, hint: "Drag-and-drop a folder of bills or photos" },
      { slot_key: "default_voucher_type", label: "Default voucher type", required: false, accepts: "value", tally_resolved: "Purchase (vendor bills)", hint: "Sales / Purchase / Receipt / Payment" },
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      {
        key: "batch_extraction",
        label: "Batch Extraction Record",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "EXTRACTED INVOICES", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "FAILED", color_group: "amber", order: 4, sheet_purpose: "review_only" },
            { name: "DUPLICATES", color_group: "amber", order: 5, sheet_purpose: "review_only" },
            { name: "VALIDATION FLAGS", color_group: "amber", order: 6, sheet_purpose: "review_only" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 7, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [
      { step_key: "classify_each", title: "Classifying each file (bill / invoice / photo)", order: 1, kind: "compute" },
      { step_key: "ocr_each", title: "OCR + extraction per file (parallel)", order: 2, kind: "compute" },
      { step_key: "apply_memory", title: "Applying vendor + ledger memory from prior runs", order: 3, kind: "tally_pull" },
      { step_key: "validate_each", title: "Validating each extraction against your books", order: 4, kind: "compute" },
      { step_key: "draft_batch", title: "Drafting entries · routing by confidence tier", order: 5, kind: "compose" },
      { step_key: "summarize", title: "Building per-file confidence summary", order: 6, kind: "compute" },
      { step_key: "render", title: "Rendering batch extraction workbook", order: 7, kind: "render" },
    ],
  },
  {
    slug: "custom",
    name: "Custom Skill",
    description:
      "Empty template you fill in. Use the 'Create Skill from Job' button on any job to seed one from an existing run.",
    tags: ["Custom"],
    practice: "other",
    tier: 2,
    input_schema: [],
    output_schema: [],
    step_plan: [],
  },

  // ───── BANKING & CREDIT (ICICI demo) ─────
  {
    slug: "icici-stock-book-debt",
    name: "CC/OD Stock & Book-Debt Statement",
    description: "ICICI format · drawing power ₹1.82Cr vs ₹2Cr limit · ready to submit",
    tags: ["Banking", "ICICI", "CC/OD", "Monthly"],
    practice: "banking",
    tier: 1,
    last_run: "Submitted May · due again 7 Jun",
    input_schema: [
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "period", label: "Statement month", required: true, accepts: "value", tally_resolved: "June 2026" },
      { slot_key: "facility", label: "Facility", required: true, accepts: "tally", tally_resolved: "ICICI CC/OD ····4021 · ₹2Cr limit" },
    ],
    output_schema: [
      {
        key: "stock_statement",
        label: "ICICI Stock & Book-Debt Statement",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "STOCK & BOOK-DEBT", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "DRAWING POWER", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 5, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [
      { step_key: "pull_stock", title: "Pulling paid-for stock from Tally", order: 1, kind: "tally_pull" },
      { step_key: "pull_debtors", title: "Ageing book debts (<90d eligible)", order: 2, kind: "tally_pull" },
      { step_key: "compute_dp", title: "Computing drawing power · margins + net creditors", order: 3, kind: "compute" },
      { step_key: "render", title: "Rendering ICICI-format statement", order: 4, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-09",
      use_when: [
        "Preparing the monthly CC/OD stock & book-debt statement for the bank.",
        "Computing drawing power against the sanctioned working-capital limit.",
        "Before a drawdown, to confirm available headroom.",
      ],
      do_not_use_when: [
        "Submitting to the bank portal — Riko drafts the ICICI-format statement; you submit.",
        "A term loan or non-fund facility — this is the fund-based CC/OD drawing-power statement.",
        "Valuing or auditing the stock itself — it reads the Tally stock + debtors as recorded.",
      ],
      composes_with: ["Drawing Power Monitor", "ICICI Credit / Underwriting Pack"],
      key_rules: [
        "Drawing power = [eligible paid-for stock − margin] + [eligible book debts − margin], net of trade creditors against that stock. Riko proposes; the bank's sanction governs.",
        "Only insured, paid-for stock counts; consignment, in-transit, and supplier-financed (creditor-backed) stock is excluded.",
        "Book debts are eligible only up to 90 days (or the sanction's cut-off); 90+ / disputed receivables drop out of DP.",
        "Margins are sanction-specific — stock is commonly ~25%, book debts often higher (~40%). This statement uses the margins ICICI has indicated for this facility; confirm against the sanction letter.",
        "Recompute monthly from the stock statement; banks require the statement to be no older than three months (RBI norm).",
        "Every figure is indicative, subject to ICICI review — Riko does not set or approve the limit.",
      ],
      not_supported: [
        "Submitting or signing the statement with the bank.",
        "Setting the margin or the sanctioned limit (that is the bank's call).",
        "Independent stock valuation or a stock audit.",
      ],
      examples: [
        {
          user: "prep the CC/OD statement for June",
          riko: "Drawing power ₹1.82Cr vs the ₹2Cr limit — paid-for stock ₹73.33L and <90-day book debts ₹1.69Cr, each after the indicated margin, net of creditors. ₹38L of book debt crosses 90 days next cycle, which would pull DP toward ₹1.54Cr. Indicative, subject to ICICI review.",
        },
      ],
      done_when: [
        "Eligible stock + <90-day book debts are netted of creditors and margins, tying to the Tally stock summary + bills outstanding.",
        "Drawing power vs the sanctioned limit (and the headroom) is shown.",
        "The ICICI-format statement is rendered for your submission.",
      ],
      known_issues: [
        "Stock insurance status isn't auto-verified — confirm cover before relying on the stock leg.",
        "Margins + eligibility are read from the indicated sanction terms; if the sanction changes, update them.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "ICICI CC/OD ····4021, ₹2Cr limit. Submit the statement monthly; due again 7 Jun.",
            "Watch the ₹38L of book debt ageing past 90 days — it drops out of DP-eligible debtors.",
          ],
        },
      ],
    },
  },
  {
    slug: "icici-credit-pack",
    name: "ICICI Credit / Underwriting Pack",
    description: "RM-facing underwriting pack: ratios, GST-vs-books + bank-vs-books recon, debtor concentration, a deterministic risk score and a 1-page memo.",
    tags: ["Banking", "ICICI", "Underwriting", "RM"],
    practice: "banking",
    tier: 1,
    input_schema: [
      { slot_key: "borrower", label: "Borrower", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
      { slot_key: "basis", label: "Basis", required: true, accepts: "value", tally_resolved: "FY 2024-25 audited + May 2026 MTD" },
    ],
    output_schema: [
      {
        key: "credit_pack",
        label: "ICICI Credit Pack",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "RATIOS", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "RECONCILIATION", color_group: "green", order: 4, sheet_purpose: "supporting" },
            { name: "CONCENTRATION", color_group: "green", order: 5, sheet_purpose: "supporting" },
            { name: "RISK SCORE", color_group: "purple", order: 6, sheet_purpose: "primary_statement" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 7, sheet_purpose: "review_only" },
          ],
        },
      },
      { key: "credit_memo", label: "1-page Credit Memo", type: "docx" },
    ],
    step_plan: [
      { step_key: "pull_financials", title: "Pulling P&L, balance sheet, bank + GST", order: 1, kind: "tally_pull" },
      { step_key: "ratios", title: "Computing ratios (DSCR, interest cover, leverage)", order: 2, kind: "compute" },
      { step_key: "recon", title: "GST-vs-books + bank-vs-books reconciliation", order: 3, kind: "compute" },
      { step_key: "score", title: "Scoring risk + drafting memo", order: 4, kind: "compose" },
      { step_key: "render", title: "Rendering credit pack + memo", order: 5, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-09",
      use_when: [
        "Building the RM-facing underwriting / credit pack for a borrower.",
        "Computing the standard credit ratios + the GST-vs-books and bank-vs-books recons.",
        "Producing a 1-page credit memo to accompany a facility review.",
      ],
      do_not_use_when: [
        "Making the credit decision — Riko produces an indicative pack; ICICI underwrites and decides.",
        "A statutory audit or a CMA-data submission (a different format).",
      ],
      composes_with: ["CC/OD Stock & Book-Debt Statement", "Portfolio Early-Warning Monitor"],
      key_rules: [
        "Compute the standard ratios: DSCR, interest coverage, current ratio, and leverage (TOL/TNW). State each with its inputs so the RM can trace it.",
        "DSCR = EBITDA ÷ annual debt service (interest + scheduled repayments). Below 1.0x means operations don't cover debt service — flag it, don't soften it.",
        "Reconcile GST turnover vs books and bank credits vs books; an unexplained gap is a diligence flag, not a number to massage.",
        "Surface debtor concentration — over-reliance on one buyer is a credit risk in its own right.",
        "The risk score is a deterministic, indicative aid — NOT a sanction. Label it 'indicative, subject to ICICI review'; the bank's own model governs.",
      ],
      not_supported: [
        "Approving, pricing, or sanctioning the facility.",
        "CMA data preparation or a statutory audit.",
        "Overriding the bank's own risk rating.",
      ],
      examples: [
        {
          user: "build the ICICI credit pack",
          riko: "Risk score 39/100 (B−, Caution) — EBITDA is negative this period so DSCR is below 1.0x, and GST turnover ties to books within tolerance. The pack flags single-buyer concentration. Indicative; ICICI underwrites.",
        },
      ],
      done_when: [
        "Ratios, the two recons, and debtor concentration are computed and tie to the source ledgers.",
        "The indicative risk score + the 1-page memo are rendered for the RM, clearly labelled subject to ICICI review.",
      ],
      known_issues: [
        "The score is a transparent rule-based aid, not the bank's credit model — never present it as a decision.",
        "Ratio definitions follow common practice; align to ICICI's preferred definitions if they differ.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "FY 2024-25 audited + May 2026 MTD basis. Negative EBITDA this period — DSCR < 1; position the fit as buyer-backed discounting, not fresh term debt.",
          ],
        },
      ],
    },
  },
  {
    slug: "drawing-power-monitor",
    name: "Drawing Power Monitor",
    description: "₹38L of book debt is about to cross 90 days — once it ages out, drawing power slips from ₹1.82Cr to ₹1.54Cr (the ₹38L backs ~₹28L of DP after the 25% margin) vs the ₹2Cr limit. Watch headroom before your next drawdown.",
    tags: ["Banking", "ICICI", "Alert", "Daily"],
    practice: "banking",
    tier: 1,
    last_run: "Today, 7:10 AM",
    input_schema: [
      { slot_key: "facility", label: "Facility", required: true, accepts: "tally", tally_resolved: "ICICI CC/OD ····4021 · ₹2Cr limit" },
    ],
    output_schema: [
      {
        key: "dp_monitor",
        label: "Drawing Power Monitor",
        type: "xlsx",
        xlsx_template: {
          tabs: [
            { name: "INDEX", color_group: "neutral", order: 1, sheet_purpose: "table_of_contents" },
            { name: "SUMMARY -->", color_group: "teal", order: 2, sheet_purpose: "overview" },
            { name: "DRAWING POWER", color_group: "teal", order: 3, sheet_purpose: "primary_statement" },
            { name: "BOOK-DEBT AGEING", color_group: "amber", order: 4, sheet_purpose: "supporting" },
            { name: "ASSUMPTIONS", color_group: "amber", order: 5, sheet_purpose: "review_only" },
          ],
        },
      },
    ],
    step_plan: [
      { step_key: "age", title: "Ageing book debts", order: 1, kind: "tally_pull" },
      { step_key: "recompute", title: "Recomputing drawing power", order: 2, kind: "compute" },
      { step_key: "render", title: "Flagging the headroom change", order: 3, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-09",
      use_when: [
        "Watching drawing-power headroom between the monthly statements.",
        "Alerting before book debts age past the eligibility cut-off and erode DP.",
        "Ahead of a drawdown, to confirm available headroom against the limit.",
      ],
      do_not_use_when: [
        "Preparing the formal monthly statement — that's the CC/OD Stock & Book-Debt Statement.",
        "Changing the sanctioned limit or margins (the bank's call).",
      ],
      composes_with: ["CC/OD Stock & Book-Debt Statement"],
      key_rules: [
        "Re-age book debts; debts crossing the 90-day (or sanctioned) cut-off drop out of DP-eligible receivables.",
        "Recompute DP on the same formula as the statement — eligible stock + eligible book debts, less margins, net of creditors — so the monitor and the statement agree.",
        "Flag the headroom change (DP vs the sanctioned limit), not just the DP figure — headroom is what governs the next drawdown.",
        "Indicative, subject to ICICI review; Riko monitors, it does not draw funds.",
      ],
      not_supported: [
        "Initiating a drawdown or any transaction on the facility.",
        "Submitting to the bank or altering the sanction.",
      ],
      examples: [
        {
          user: "what's my drawing-power headroom?",
          riko: "DP ₹1.82Cr vs the ₹2Cr limit today. ₹38L of book debt crosses 90 days next cycle; once it ages out, DP slips toward ₹1.54Cr. Watch headroom before your next drawdown. Indicative, subject to ICICI review.",
        },
      ],
      done_when: [
        "Book debts are re-aged and DP recomputed on the statement's formula.",
        "The headroom vs the limit, and the projected DP after upcoming ageing, are flagged.",
      ],
      known_issues: [
        "Uses the same indicated margins / eligibility as the statement; update if the sanction changes.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "ICICI CC/OD ····4021, ₹2Cr limit. ₹38L is the near-term ageing risk to DP.",
          ],
        },
      ],
    },
  },
  {
    slug: "portfolio-early-warning",
    name: "Portfolio Early-Warning Monitor",
    description: "RM-facing — 3 of 5 accounts show early stress this month: DP erosion, GST turnover dips, ageing receivables.",
    tags: ["Banking", "ICICI", "RM", "Portfolio"],
    practice: "banking",
    tier: 1,
    input_schema: [
      { slot_key: "portfolio", label: "Portfolio", required: true, accepts: "value", tally_resolved: "5 ICICI accounts" },
    ],
    output_schema: [
      { key: "early_warning", label: "Portfolio Early-Warning", type: "xlsx" },
    ],
    step_plan: [
      { step_key: "scan", title: "Scanning portfolio signals", order: 1, kind: "tally_pull" },
      { step_key: "score", title: "Scoring stress per account", order: 2, kind: "compute" },
      { step_key: "render", title: "Ranking the watchlist", order: 3, kind: "render" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-09",
      use_when: [
        "RM-facing — scanning a portfolio of accounts for early signs of stress.",
        "Building a watchlist before the monthly review.",
        "Flagging accounts that may need a closer look under the bank's EWS framework.",
      ],
      do_not_use_when: [
        "Classifying an account as fraud or a Red-Flagged Account — that is the bank's formal process and reporting.",
        "Replacing the bank's own EWS / CRILC monitoring.",
      ],
      composes_with: ["Drawing Power Monitor", "ICICI Credit / Underwriting Pack"],
      key_rules: [
        "Ground signals in RBI's Early Warning Signals framework (Master Direction on Fraud Risk Management, 2024) — e.g. default in undisputed statutory dues, LC devolvement / frequent BG invocation, under-insured stock, postponed stock inspections, funds routed from other banks to service the loan.",
        "Blend those with credit-stress signals visible from the books: drawing-power erosion, GST turnover decline, ageing receivables, overdue interest / instalments.",
        "An account with one or more signals is a watchlist candidate for a human to review — flagging is not classification. Formal Red-Flagged-Account status + CRILC reporting (within 7 days) is the bank's call.",
        "RM-facing and indicative; Riko surfaces signals, the bank investigates and decides.",
      ],
      not_supported: [
        "Declaring a Red-Flagged Account, reporting to CRILC, or a fraud determination.",
        "Any action on the account — it is a watchlist, not a decision.",
      ],
      examples: [
        {
          user: "any accounts to watch this month?",
          riko: "3 of 5 show early stress: one with DP erosion + ageing receivables, one with a GST turnover dip, one nearing an insurance lapse. Watchlist for your review — not an RFA classification.",
        },
      ],
      done_when: [
        "Each account is scanned against the EWS + credit-stress signal set and scored.",
        "The watchlist is ranked for the RM, with the triggering signals shown per account.",
      ],
      known_issues: [
        "Signal coverage depends on what's visible in the consented data; it does not replace the bank's full EWS system.",
        "Validate the signal set against ICICI's own EWS indicators before relying on it operationally.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "On the watchlist: DP erosion as the ₹38L ages out, plus the negative-EBITDA month.",
          ],
        },
      ],
    },
  },
  {
    slug: "wc-gap-financing-scan",
    name: "Working-Capital Gap & Financing Scan",
    description: "Detects the cash gap (₹45L stuck >60d, ₹30L payables due in 15) and proposes buyer-backed financing to bridge it.",
    tags: ["Banking", "Working Capital", "FP&A"],
    practice: "banking",
    tier: 1,
    input_schema: [
      { slot_key: "company", label: "Company", required: true, accepts: "tally", tally_resolved: "Bandra Soap Pvt Ltd" },
    ],
    output_schema: [
      { key: "wc_scan", label: "Working-Capital Gap Scan", type: "xlsx" },
    ],
    step_plan: [
      { step_key: "ar", title: "Ageing receivables + payables", order: 1, kind: "tally_pull" },
      { step_key: "gap", title: "Sizing the cash gap", order: 2, kind: "compute" },
      { step_key: "match", title: "Matching a financing instrument", order: 3, kind: "compose" },
    ],
    skill: {
      source: "riko-default",
      edited_by: "Riko",
      edited_at: "2026-06-09",
      use_when: [
        "Detecting a working-capital cash gap from ageing receivables vs near-term payables.",
        "Surfacing a financing route to bridge a temporary gap.",
      ],
      do_not_use_when: [
        "Giving investment or credit advice, or committing to a facility — Riko proposes, the lender decides.",
        "Replacing a full working-capital assessment by the bank.",
      ],
      composes_with: ["CC/OD Stock & Book-Debt Statement", "Multi-Bank Treasury Snapshot"],
      key_rules: [
        "Size the gap from receivables ageing (cash stuck) vs payables due in the near window — show the timing mismatch, not just totals.",
        "For receivables financing, the real instrument is bill / invoice discounting — including TReDS, the RBI-regulated platform for MSME receivables (RXIL / M1xchange / Invoicemart). Name the instrument honestly.",
        "Riko proposes an indicative bridge and can tee up a lead; the lender underwrites and decides the rate / limit. This is not financial advice.",
        "Buyer quality matters — discounting a blue-chip buyer's invoice prices better; flag concentration either way.",
      ],
      not_supported: [
        "Arranging, underwriting, or pricing the facility.",
        "Financial / investment advice.",
      ],
      examples: [
        {
          user: "how do I bridge the cash gap?",
          riko: "₹45L is stuck in receivables over 60 days and ₹30L of payables fall due in 15. A blue-chip buyer invoice could be discounted (e.g. via TReDS) to bridge it. Indicative — the lender decides the rate and limit.",
        },
      ],
      done_when: [
        "The cash gap and its timing are sized from ageing.",
        "An indicative financing route (bill / invoice discounting · TReDS) is proposed, clearly as a lead, not advice.",
      ],
      known_issues: [
        "Indicative rates only — actual pricing is the financier's, set on the platform / at sanction.",
      ],
      client_notes: [
        {
          client: "Bandra Soap Pvt Ltd",
          notes: [
            "₹45L >60d receivables vs ₹30L payables due in 15 — a timing gap, not insolvency. Amazon / Nykaa invoices discount well.",
          ],
        },
      ],
    },
  },
];

/* ─────────────────────────────────────────────────────────────
   Sample Jobs across all 4 lifecycle states
   ─────────────────────────────────────────────────────────── */

export const JOBS: Job[] = [
  // ─── Build slice 1 — seed jobs for the five new skills ───
  {
    id: "job-close-seed",
    procedure_slug: "month-end-close",
    procedure_name: "Month-End Close Checklist",
    client_name: "Bandra Soap",
    period: "May 2026",
    status: "ready_for_review",
    age: "2h ago",
    triggered_by: "schedule",
    preview: "9 of 12 items green · 3 exceptions assigned · T+5 target Friday, on track.",
    deliverables: [
      { key: "close_pack", label: "Month-End Close Pack", filename: "Bandra-Soap-Close-Pack-May-2026.xlsx", type: "xlsx", size_kb: 88 },
    ],
    summary_paragraph:
      "May close is 9 of 12 green. All four bank recs tie except ICICI (₹1.2L unexplained credit, owner: Priya), the May depreciation JE is drafted awaiting approval, and the GSTR-1 register shows a ₹40K credit-note gap vs books. Statutory anchors ahead: TDS deposited on the 6th ✓, GSTR-1 due the 11th, PF/ESI the 15th, GSTR-3B the 20th. Lock target is T+5 (Friday) — achievable if the ICICI item resolves by Wednesday.",
    key_results: [
      { label: "Close status", value: "9 / 12 green" },
      { label: "Banks reconciled", value: "3 / 4" },
      { label: "Open exceptions", value: "3 · owners assigned" },
      { label: "Lock target", value: "T+5 · on track" },
    ],
    assumptions: [
      "Statutory dates per the monthly calendar: TDS 7th · GSTR-1 11th · PF/ESI 15th · GSTR-3B 20th (monthly filer).",
      "T+5 is the firm's own SLA, tracked as a commitment, not law.",
      "An item is green only when its tie-out is green — not when marked done.",
    ],
    locked: false,
    steps: [],
  },
  {
    id: "job-ca-signoff-seed",
    procedure_slug: "ca-review-signoff",
    procedure_name: "CA Review & Sign-off",
    client_name: "Bandra Soap",
    period: "May 2026",
    status: "ready_for_review",
    age: "1h ago",
    triggered_by: "user",
    preview: "GSTR-3B pack reviewed · 12 figures traced, 1 observation resolved · UDIN field awaits the CA.",
    deliverables: [
      { key: "review_note", label: "CA Review Note & Sign-off", filename: "Bandra-Soap-CA-Review-Note-GSTR3B-May-2026.docx", type: "docx", size_kb: 42 },
    ],
    summary_paragraph:
      "Review of the May GSTR-3B Summary Pack for NXTLVL & Associates. 12 key figures traced to source; 11 tie cleanly. The ITC claimed (₹4.61L) ran ₹6,200 above the 2B-eligible figure — resolved as management-explained (an RCM entry, voucher linked). The review note is final with the sign-off block; the UDIN is generated by the CA on the ICAI portal (18 digits, within 60 days of signing) and logged here once provided.",
    key_results: [
      { label: "Figures traced", value: "12 / 12" },
      { label: "Observations", value: "1 · resolved" },
      { label: "Qualifications", value: "0" },
      { label: "UDIN", value: "Awaiting CA" },
    ],
    assumptions: [
      "Riko drafts the facts layer only — opinion and qualification wording stay with the CA.",
      "The UDIN is never generated by Riko; the CA creates it on udin.icai.org and we log it.",
      "Maker ≠ checker: the pack's preparer is not its reviewer.",
    ],
    locked: false,
    steps: [],
  },
  {
    id: "job-stmt-seed",
    procedure_slug: "customer-statement",
    procedure_name: "Customer Statement of Account",
    client_name: "Bandra Soap",
    period: "Apr–Jun 2026",
    status: "ready_for_review",
    age: "30m ago",
    triggered_by: "user",
    preview: "Nykaa statement · closing ₹5.33L matches Outstanding · ageing attached · WhatsApp-ready.",
    deliverables: [
      { key: "statement_pdf", label: "Statement of Account (PDF)", filename: "Nykaa-Statement-Apr-Jun-2026.pdf", type: "pdf", size_kb: 64 },
    ],
    summary_paragraph:
      "Statement for Nykaa E-Retail, 1 Apr – 10 Jun 2026: opening ₹3.86L, 6 invoices and 4 receipts since, closing ₹5.33L — foots and matches the Outstanding screen. Ageing: ₹4.80L under 30 days, ₹53K in 31-60. Balances are per our books as of the last sync; the statement invites Nykaa to flag mismatches. Covering WhatsApp goes via the approved 'statement attached' template.",
    key_results: [
      { label: "Closing balance", value: "₹5.33L" },
      { label: "Ties to Outstanding", value: "Yes ✓" },
      { label: "Entries", value: "6 inv · 4 rcpt" },
      { label: "90+ days", value: "₹0" },
    ],
    assumptions: [
      "Statement of facts, neutral tone — the ask lives in the covering template-bound message.",
      "Closing must equal the Outstanding figure or the statement doesn't go out.",
      "No interest lines — contract terms don't define any.",
    ],
    locked: false,
    steps: [],
  },
  {
    id: "job-runway-seed",
    procedure_slug: "cash-runway-scenarios",
    procedure_name: "Cash Runway Scenarios",
    client_name: "Bandra Soap",
    period: "Jun–Nov 2026",
    status: "ready_for_review",
    age: "1h ago",
    triggered_by: "user",
    preview: "Base 4.2 months · best durable lever: marketing −20% → 4.5 · 2 hires → 3.8.",
    deliverables: [
      { key: "scenarios_workbook", label: "Runway Scenarios Workbook", filename: "Bandra-Soap-Runway-Scenarios-Jun-2026.xlsx", type: "xlsx", size_kb: 74 },
      { key: "recommendation_memo", label: "Founder's Recommendation Memo", filename: "Bandra-Soap-Runway-Memo-Jun-2026.docx", type: "docx", size_kb: 38 },
    ],
    summary_paragraph:
      "Base case: ₹86L available cash against ₹20.4L average net burn (trailing 3 months) = 4.2 months. Levers: marketing −20% adds 0.3 months durably; two hires at ₹12L CTC each (fully loaded, from joining month) cost 0.4 months; price +5% on projected billings adds 0.3 with no elasticity assumed; deferring the non-MSME payable batch buys 0.4 one-time. Directional, not a forecast — one Nykaa settlement moves any case by a week-plus. The memo recommends the marketing trim now and the hires after the ICICI renewal.",
    key_results: [
      { label: "Base runway", value: "4.2 months" },
      { label: "Best durable lever", value: "Mktg −20% · +0.3mo" },
      { label: "2 hires (₹12L CTC)", value: "3.8 months" },
      { label: "Combined case", value: "4.1 months" },
    ],
    assumptions: [
      "Runway = cash ÷ trailing-3-month average net burn — directional by design.",
      "Hire cost is full CTC including employer PF / statutory load, from joining month.",
      "Scenarios independent unless combined; the combined case is labelled separately.",
    ],
    locked: false,
    steps: [],
  },
  {
    id: "job-cma-seed",
    procedure_slug: "cma-data-prep",
    procedure_name: "CMA Data Preparation",
    client_name: "Bandra Soap",
    period: "FY24-25 → FY28-29",
    status: "ready_for_review",
    age: "3h ago",
    triggered_by: "user",
    preview: "Six statements built · MPBF (method II) ₹1.71Cr vs ₹2Cr ask · creditor-days break flagged.",
    deliverables: [
      { key: "cma_workbook", label: "CMA Data Workbook", filename: "Bandra-Soap-CMA-Data-FY26-27.xlsx", type: "xlsx", size_kb: 132 },
    ],
    summary_paragraph:
      "CMA workbook for the ICICI CC renewal (₹2Cr): two years of actuals, the FY26-27 estimate, and two projected years across the six statements. MPBF under Tandon method II computes to ₹1.71Cr against the ₹2Cr ask — the ₹29L gap traces to creditor days lengthening from 38 to 51, which shrinks the working-capital gap the bank finances. Either the creditor build-up gets a stated justification or the ask trims. Indicative throughout: ICICI's CMA template and the sanction letter govern.",
    key_results: [
      { label: "MPBF · method II", value: "₹1.71Cr" },
      { label: "Facility ask", value: "₹2.00Cr" },
      { label: "Gap", value: "−₹29L" },
      { label: "Projection breaks", value: "1 · creditor days" },
    ],
    assumptions: [
      "Standard six-statement CMA working; Method II operative (margin = 25% of total current assets).",
      "Projections tie to actuals except the flagged creditor-days break.",
      "Indicative — the bank's format and margin norms govern.",
    ],
    locked: false,
    steps: [],
  },
  // ─── BANKING & CREDIT (ICICI demo) — ready deliverables ───
  {
    id: "job-icici-stmt-seed",
    procedure_slug: "icici-stock-book-debt",
    procedure_name: "CC/OD Stock & Book-Debt Statement",
    client_name: "Bandra Soap",
    period: "June 2026",
    status: "ready_for_review",
    age: "1h ago",
    triggered_by: "schedule",
    preview: "Drawing power ₹1.82Cr vs ₹2Cr limit · ICICI format · ready to submit.",
    deliverables: [
      { key: "stock_statement", label: "ICICI Stock & Book-Debt Statement", filename: "Bandra-Soap-ICICI-Stock-BookDebt-Jun-2026.xlsx", type: "xlsx", size_kb: 96 },
    ],
    summary_paragraph:
      "Drawing power for June is ₹1.82Cr against the ₹2Cr CC limit — ₹18L of unused headroom. Paid stock contributes ₹55L of drawing value and eligible (<90-day) book debts ₹1.27Cr, both after the standard 25% margin. ₹38L of book debt is approaching 90 days; once it ages out, drawing power falls to ₹1.54Cr.",
    key_results: [
      { label: "Drawing power", value: "₹1.82Cr" },
      { label: "Sanctioned limit", value: "₹2.00Cr" },
      { label: "Headroom", value: "₹18L" },
      { label: "DP at risk next cycle", value: "−₹28L" },
    ],
    assumptions: [
      "25% margin on both paid stock and eligible book debts, per the ICICI sanction terms.",
      "Only book debts under 90 days are eligible; ₹38L is approaching that cut-off.",
      "Stock valued at cost (lower of cost / NRV); unpaid-for stock (creditors) is excluded.",
    ],
    locked: false,
    steps: [],
  },
  {
    id: "job-icici-pack-seed",
    procedure_slug: "icici-credit-pack",
    procedure_name: "ICICI Credit / Underwriting Pack",
    client_name: "Bandra Soap",
    period: "FY 2024-25",
    status: "ready_for_review",
    age: "2h ago",
    triggered_by: "user",
    preview: "Risk score 39/100 (B− · Caution). Negative EBITDA → DSCR <1; fit is buyer-backed discounting.",
    deliverables: [
      { key: "credit_pack", label: "ICICI Credit Pack", filename: "Bandra-Soap-ICICI-Credit-Pack.xlsx", type: "xlsx", size_kb: 142 },
      { key: "credit_memo", label: "1-page Credit Memo", filename: "Bandra-Soap-ICICI-Credit-Memo.docx", type: "docx", size_kb: 48 },
    ],
    summary_paragraph:
      "Honest read: strong gross margin (73.5%) and clean compliance, but the company is loss-making (EBITDA −₹20.4L), so DSCR is below 1 and interest cover is negative. Unsecured exposure is not advised on current cash flows. The fit is buyer-backed bill discounting on blue-chip receivables (Amazon, Nykaa), underwritten on the buyer's credit rather than the borrower's P&L.",
    key_results: [
      { label: "Risk score", value: "39 / 100 · B−" },
      { label: "DSCR", value: "0.0x" },
      { label: "Interest cover", value: "−3.1x" },
      { label: "Current ratio", value: "1.32x" },
    ],
    assumptions: [
      "Ratios on FY 2024-25 audited + May 2026 MTD; EBITDA is negative this period.",
      "Risk score is a deterministic weighted model (liquidity, debt service, profitability, leverage, margin, compliance).",
      "All figures indicative, subject to ICICI review.",
    ],
    locked: false,
    steps: [],
  },
  // ─── IN PROGRESS ───
  {
    id: "job-001",
    procedure_slug: "monthly-mis",
    procedure_name: "Monthly MIS Pack",
    client_name: "Bandra Soap",
    status: "in_progress",
    age: "2m ago",
    triggered_by: "user",
    preview: "Computing CM1 against May 2026 sales data…",
    deliverables: [],
    locked: false,
    steps: [
      { step_key: "resolve_period", title: "Resolving period boundaries", state: "done" },
      { step_key: "pull_revenue", title: "Pulling sales revenue ledgers", state: "done" },
      { step_key: "compute_gm", title: "Computing gross margin by SKU and overall", state: "done" },
      { step_key: "pull_variable_costs", title: "Pulling variable cost ledgers", state: "done" },
      { step_key: "build_cm1", title: "Building CM1 bridge", state: "in_flight" },
      { step_key: "pull_marketing", title: "Pulling marketing and S&D spend", state: "pending" },
      { step_key: "build_cm2", title: "Computing CM2 contribution", state: "pending" },
      { step_key: "build_ebitda", title: "Building EBITDA bridge", state: "pending" },
    ],
  },
  {
    id: "job-002",
    procedure_slug: "gstr-2b-recon",
    procedure_name: "GSTR-2B Reconciliation",
    client_name: "Vile Parle Electronics",
    status: "in_progress",
    age: "12m ago",
    triggered_by: "schedule",
    preview: "Matching invoice 247 of 482…",
    deliverables: [],
    locked: false,
    steps: [
      { step_key: "pull_2b", title: "Pulling GSTR-2B via INFINI", state: "done" },
      { step_key: "pull_book", title: "Pulling book GST entries", state: "done" },
      { step_key: "match", title: "Matching invoice-by-invoice", state: "in_flight" },
    ],
  },
  {
    id: "job-003",
    procedure_slug: "monthly-receivables-dunning",
    procedure_name: "Monthly Receivables & Dunning Pack",
    client_name: "Sable Creek Properties",
    status: "in_progress",
    age: "30s ago",
    triggered_by: "whatsapp",
    preview: "Scoring overdue severity for 41 parties…",
    deliverables: [],
    locked: true,
    steps: [
      { step_key: "resolve_period", title: "Resolving period boundaries", state: "done" },
      { step_key: "pull_open_invoices", title: "Pulling open sales invoices", state: "done" },
      { step_key: "pull_receipts", title: "Pulling unallocated receipts", state: "done" },
      { step_key: "compute_ageing", title: "Computing ageing buckets", state: "done" },
      { step_key: "score_overdue", title: "Scoring overdue severity by party", state: "in_flight" },
    ],
  },

  // ─── NEEDS ATTENTION ───
  {
    id: "job-004",
    procedure_slug: "bank-recon",
    procedure_name: "Bank Reconciliation",
    client_name: "Caraway Health Group",
    status: "needs_attention",
    age: "45m ago",
    triggered_by: "user",
    preview: "Found a ₹12.4L credit on 22-May that doesn't match any book entry. Is this a customer receipt, a refund, or an interest credit?",
    pending_question: "Found a ₹12.4L credit on 22-May that doesn't match any book entry. Is this a customer receipt, a refund, or an interest credit?",
    deliverables: [],
    locked: false,
    steps: [
      { step_key: "parse_statement", title: "Parsing bank statement", state: "done" },
      { step_key: "pull_book", title: "Pulling book bank ledger", state: "done" },
      { step_key: "match", title: "Matching transactions", state: "in_flight", reasoning: "Paused — 1 unexplained credit requires clarification before I can classify the remaining exceptions." },
    ],
  },

  // ─── READY FOR REVIEW ───
  {
    id: "job-005",
    procedure_slug: "monthly-mis",
    procedure_name: "Monthly MIS Pack",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "34m ago",
    triggered_by: "user",
    preview: "Delivered the May 2026 MIS pack for Bandra Soap. Net revenue ₹59.08L, GM 73.5%, EBITDA negative ₹20.40L.",
    deliverables: [
      { key: "mis_workbook", label: "Monthly MIS Workbook", filename: "Bandra-Soap-MIS-May-2026.xlsx", type: "xlsx", size_kb: 248 },
      { key: "mis_memo", label: "Monthly MIS Memo", filename: "Bandra-Soap-MIS-Memo.docx", type: "docx", size_kb: 64 },
    ],
    summary_paragraph:
      "Delivered the May 2026 MIS pack for Bandra Soap (Bandra Soap Pvt Ltd, GSTIN 27AABCS1234L1Z5). Net revenue is up 8% MoM but EBITDA swung negative this month — marketing spend grew 41% while contribution stayed flat, dragging CM2 down 220 bps. Foreign-tax and other M-1 items are nil this month; no Schedule K-equivalent adjustments needed.",
    key_results: [
      { label: "Net Revenue", value: "₹59,08,142" },
      { label: "Gross Margin", value: "73.5% (₹43,40,438)" },
      { label: "CM1", value: "44.0% (₹25,99,582)" },
      { label: "CM2", value: "15.4% (₹9,09,854)" },
      { label: "EBITDA", value: "₹(20,40,212)" },
    ],
    findings_paragraphs: [
      "Marketing spend grew 41% MoM while revenue grew 8%. CM2 compression of 220 bps is fully attributable to the Meta / Amazon ads push for the Holi Edition launch. Worth a separate review on payback period.",
      "Three new D2C SKUs (Holi Edition · Rose Attar · Vetiver) added in May contributed ₹4.2L revenue but ₹6.8L COGS — first-batch yield was low. Expect this to normalise from June; flag for re-review next month.",
      "Foreign-tax overlap handling: no K-1 box 21 equivalent in May. M-1 delta = 0. No double-counting risk.",
    ],
    assumptions: [
      "I treated all ledgers under primary_group = 'Direct Expenses' as COGS for the GM line.",
      "I excluded 7 cancelled vouchers — flag them in chat if you want them included.",
      "I classified marketing spend by ledger-name pattern (see MARKETING_LEDGER_PATTERNS in the ASSUMPTIONS tab). Three new ledgers this month I'm flagging for your review.",
      "I assigned the new Holi Edition SKUs to D2C for the CM2 split — confirm if any of them are actually marketplace-routed.",
    ],
    locked: false,
    steps: [
      { step_key: "resolve_period", title: "Resolving period boundaries", state: "done" },
      { step_key: "pull_revenue", title: "Pulling sales revenue ledgers", state: "done", reasoning: "Pulled 482 sales voucher rows for period 2026-05-01 to 2026-05-31, grouped by SKU and channel. Excluded 7 cancelled vouchers." },
      { step_key: "compute_gm", title: "Computing gross margin by SKU and overall", state: "done", reasoning: "Used SKU-level COGS from inventory_valuation table. Overall GM 73.5% — within ±2% of last 3 months trend." },
      { step_key: "pull_variable_costs", title: "Pulling variable cost ledgers", state: "done" },
      { step_key: "build_cm1", title: "Building CM1 bridge", state: "done" },
      { step_key: "pull_marketing", title: "Pulling marketing and S&D spend", state: "done", reasoning: "Marketing identified via ledger name pattern match. ₹17.4L Meta ads + ₹6.8L Amazon ads + ₹2.1L influencer payouts = ₹26.3L total marketing (41% MoM growth)." },
      { step_key: "build_cm2", title: "Computing CM2 contribution", state: "done" },
      { step_key: "pull_overheads", title: "Pulling fixed overhead ledgers", state: "done" },
      { step_key: "build_ebitda", title: "Building EBITDA bridge", state: "done" },
      { step_key: "tie_out_pnl", title: "Tying P&L back to trial balance", state: "done", reasoning: "Tie-out delta ₹0. All TIE-OUTS tab rows evaluate to OK." },
      { step_key: "spot_variances", title: "Spotting MoM variances >15%", state: "done" },
      { step_key: "write_summary", title: "Drafting executive summary", state: "done" },
      { step_key: "write_findings", title: "Drafting notable findings", state: "done" },
      { step_key: "write_assumptions", title: "Documenting assumptions made", state: "done" },
      { step_key: "render_xlsx", title: "Rendering MIS workbook", state: "done" },
      { step_key: "render_docx", title: "Rendering MIS memo", state: "done" },
    ],
  },
  {
    id: "job-006",
    procedure_slug: "monthly-receivables-dunning",
    procedure_name: "Monthly Receivables & Dunning Pack",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "1h ago",
    triggered_by: "schedule",
    preview: "₹2.4Cr outstanding across 47 parties. Drafted reminders for 23 overdue parties (>30d).",
    deliverables: [
      { key: "ar_workbook", label: "Aged Debtors Workbook", filename: "Bandra-Soap-Aged-Debtors-May-2026.xlsx", type: "xlsx", size_kb: 142 },
      { key: "dunning_summary", label: "Dunning Summary", filename: "Dunning-Summary-May-2026.docx", type: "docx", size_kb: 48 },
    ],
    summary_paragraph:
      "₹2.4Cr total outstanding across 47 parties as of 26 May 2026. 0-30 days: ₹1.6Cr (35 parties, healthy). 31-60 days: ₹54L (8 parties — Nykaa, Amazon Marketplace, and 6 D2C distributors). 61-90 days: ₹18L (3 parties). 90+ days: ₹12L (1 party — Pune-based distributor, 4-month delay, recommend escalation).",
    key_results: [
      { label: "Total outstanding", value: "₹2,40,18,500" },
      { label: "Parties overdue", value: "12 of 47" },
      { label: "Reminders drafted", value: "23" },
      { label: "Suggested escalations", value: "1" },
    ],
    findings_paragraphs: [
      "One distributor (Maharashtra-Pune-Premium) has rolled into the 90+ bucket for the first time. ₹12L outstanding, oldest invoice 124 days. Recommend a direct call before sending a written reminder.",
      "Nykaa is consistently paying at day 45-50 vs their 30-day contract. Pattern across last 4 months — worth raising at the next QBR.",
    ],
    locked: false,
    steps: [
      { step_key: "resolve_period", title: "Resolving period boundaries", state: "done" },
      { step_key: "pull_open_invoices", title: "Pulling open sales invoices", state: "done" },
      { step_key: "pull_receipts", title: "Pulling unallocated receipts", state: "done" },
      { step_key: "compute_ageing", title: "Computing ageing buckets", state: "done" },
      { step_key: "score_overdue", title: "Scoring overdue severity by party", state: "done" },
      { step_key: "draft_dunning", title: "Drafting per-party reminder copy", state: "done", reasoning: "Generated 23 personalized reminders in the configured Friendly tone. Tone escalates to Firm for 31-60 day bucket, Final for 90+." },
      { step_key: "render_xlsx", title: "Rendering aged debtors workbook", state: "done" },
      { step_key: "render_docx", title: "Rendering dunning summary memo", state: "done" },
    ],
  },
  {
    id: "job-007",
    procedure_slug: "monthly-payables",
    procedure_name: "Monthly Payables Prioritisation",
    client_name: "Pinehill Construction Co.",
    status: "ready_for_review",
    age: "3h ago",
    triggered_by: "user",
    preview: "Suggested batch: 14 payables totalling ₹38.5L. Bank balance after batch: ₹11.2L (above ₹10L floor).",
    deliverables: [
      { key: "ap_workbook", label: "Payables Priority Workbook", filename: "Pinehill-Payables-May-2026.xlsx", type: "xlsx", size_kb: 96 },
    ],
    locked: false,
    steps: [
      { step_key: "resolve_period", title: "Resolving period boundaries", state: "done" },
      { step_key: "pull_payables", title: "Pulling open purchase bills", state: "done" },
      { step_key: "pull_bank", title: "Pulling bank balances", state: "done" },
      { step_key: "score_priority", title: "Scoring payment priority", state: "done" },
      { step_key: "pick_batch", title: "Selecting payable batch under cash floor", state: "done" },
      { step_key: "render_xlsx", title: "Rendering payables workbook", state: "done" },
    ],
  },

  // ─── VIEWED ───
  {
    id: "job-008",
    procedure_slug: "monthly-mis",
    procedure_name: "Monthly MIS Pack",
    client_name: "Alder River Growth Partners",
    status: "viewed",
    age: "2d ago",
    triggered_by: "schedule",
    preview: "Net Revenue ₹3.2Cr, GM 41.8%, EBITDA ₹46L. Strong April. Reviewed by Priya 22h ago.",
    deliverables: [
      { key: "mis_workbook", label: "April MIS Workbook", filename: "Alder-River-MIS-Apr-2026.xlsx", type: "xlsx", size_kb: 312 },
      { key: "mis_memo", label: "April MIS Memo", filename: "Alder-River-MIS-Memo-Apr-2026.docx", type: "docx", size_kb: 72 },
    ],
    locked: false,
    steps: [],
  },
  {
    id: "job-009",
    procedure_slug: "gstr-2b-recon",
    procedure_name: "GSTR-2B Reconciliation",
    client_name: "Brevard Logistics",
    status: "viewed",
    age: "5d ago",
    triggered_by: "user",
    preview: "248 invoices matched, 12 partial, 3 unmatched. ITC claimed: ₹14.2L. Reviewed by Harsh.",
    deliverables: [
      { key: "recon_workbook", label: "GSTR-2B Match Report", filename: "Brevard-2B-Recon-Apr-2026.xlsx", type: "xlsx", size_kb: 188 },
    ],
    locked: false,
    steps: [],
  },
  {
    id: "job-010",
    procedure_slug: "monthly-mis",
    procedure_name: "Monthly MIS Pack",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "6h ago",
    triggered_by: "whatsapp",
    preview: "Yogesh asked over WhatsApp at 8:14 AM — Net Revenue ₹56.4L, GM 71.8%, EBITDA −₹18.6L for partial-month May.",
    deliverables: [
      { key: "mis_workbook", label: "Mid-Month MIS", filename: "Bandra-Soap-Mid-MIS-May-2026.xlsx", type: "xlsx", size_kb: 218 },
    ],
    summary_paragraph:
      "Mid-month snapshot Yogesh asked for over WhatsApp. Partial-month numbers — should not be used for board reporting. Trends consistent with the full May projection.",
    locked: false,
    steps: [],
  },
  // Today's Daily Founder Briefing — runs every morning at 6 AM IST.
  {
    id: "job-011",
    procedure_slug: "daily-founder-briefing",
    procedure_name: "Daily Founder Briefing",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "Today 6:02 AM",
    period: "26 May 2026",
    triggered_by: "schedule",
    preview: "Cash ₹14.2L (up ₹1.8L over 7 days). 3 actions for today. 2 approvals waiting. Watch: Nykaa AR ₹12.6L tipping into 91+.",
    deliverables: [
      { key: "briefing_docx", label: "Daily Briefing", filename: "Bandra-Soap-Daily-Brief-26-May-2026.docx", type: "docx", size_kb: 22 },
    ],
    summary_paragraph:
      "Good morning, Yogesh. Cash is ₹14.2L — up ₹1.8L over the last 7 days, driven by Nykaa's partial payment landing on Friday. Runway sits at 24 days at trailing burn. The team approved 4 vouchers overnight (3 receipts + 1 purchase return) and they're now in Tally. Two items wait on your call: the Pinehill payable batch and the new D2C ad ledger classification. One forward-looking note — Maharashtra-Pune-Premium rolled into 91+ days overnight, ₹12L outstanding, recommend a direct call before the next reminder.",
    key_results: [
      { label: "Cash position", value: "₹14,18,432" },
      { label: "7-day cash delta", value: "+₹1,82,400" },
      { label: "Runway at trailing burn", value: "24 days" },
      { label: "Approvals waiting", value: "2 items" },
      { label: "Top action this morning", value: "Call Maharashtra-Pune-Premium" },
    ],
    findings_paragraphs: [
      "Nykaa's ₹4.8L Friday payment is the headline good news this week. Pattern continues from last 4 months — they pay at day 45-50 vs the 30-day contract. Worth raising at the next QBR but not an emergency.",
      "Maharashtra-Pune-Premium's ₹12L distributor account just tipped into 91+ days overdue. Sunil drafted a Firm-tone reminder; my recommendation is you call Vikram (their owner) first before the reminder fires tomorrow.",
      "Marketing spend pace this month is running 38% above April. Holi Edition launch is the driver — if you want CM2 to recover, we'd need to cut roughly ₹6L from the next two weeks of Meta + Amazon ads.",
    ],
    assumptions: [
      "I picked the top 3 actions by combining ₹-impact, urgency, and your historical accept-rate on similar proposals.",
      "Cash position uses the live HDFC + ICICI snapshot from 6:02 AM IST — does not include intraday inflows after that.",
      "Runway is derived from trailing-30d burn — single-month spikes (like the Holi Edition launch) are smoothed by 30%.",
    ],
    locked: false,
    steps: [
      { step_key: "pull_cash", title: "Pulling live cash balance + 7-day trend", state: "done" },
      { step_key: "pull_overnight", title: "Reading what the team approved overnight", state: "done", reasoning: "Sunil and Nikhil approved 4 vouchers between 11 PM and 6 AM — 3 receipts (Nykaa, Amazon, Smytten) and 1 purchase return. All within their approval thresholds." },
      { step_key: "score_actions", title: "Scoring today's top 3 actions by impact + urgency", state: "done" },
      { step_key: "find_approvals", title: "Collecting items waiting on your approval", state: "done" },
      { step_key: "spot_forward", title: "Spotting one forward-looking nudge", state: "done", reasoning: "Maharashtra-Pune-Premium crossed the 91-day threshold at 12:02 AM. This is the first time this account has gone past 90d in 18 months — escalating it before the auto-reminder fires." },
      { step_key: "draft_brief", title: "Drafting your briefing in founder voice", state: "done" },
      { step_key: "render", title: "Rendering 1-page brief", state: "done" },
    ],
  },

  // ─── BHANDARI · stock procedures (Sketch A from addendum) ───

  // Reorder Recommendations — most recent run
  {
    id: "job-012",
    procedure_slug: "reorder-recommendations",
    procedure_name: "Reorder Recommendations",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "Today 4:18 AM",
    triggered_by: "schedule",
    preview: "3 SKUs need a PO this week. Sandalwood Oil (urgent, 18d cover), Vetiver Body Wash (28d), Rose Attar (32d). Total cash impact ₹14.8L.",
    deliverables: [
      { key: "reorder_workbook", label: "Reorder Workbook", filename: "Bandra-Soap-Reorder-26-May-2026.xlsx", type: "xlsx", size_kb: 96 },
    ],
    summary_paragraph:
      "Three SKUs trip the reorder signal this week — Sandalwood Oil Bar (100g), Vetiver Body Wash (250ml), and Rose Attar Roll-On (10ml). Sandalwood is the urgent one — 18-day cover left and a 14-day vendor lead time leaves only 4 days of safety margin. I've ranked supplier options for each SKU; Mysuru Sandalwood Co. remains the right call for SKU-001 despite the 4% price premium because their on-time-rate is 96% versus Bangalore Aroma's 78%.",
    key_results: [
      { label: "SKUs flagged", value: "3 of 32" },
      { label: "Total cash impact if approved", value: "₹14,82,000" },
      { label: "Most urgent (Sandalwood Oil)", value: "18d cover · 14d lead" },
      { label: "Safety margin remaining", value: "4 days" },
      { label: "Estimated revenue at risk if no PO", value: "₹4,12,000 next 30d" },
    ],
    findings_paragraphs: [
      "Sandalwood Oil Bar (100g) is the urgent one — only 4 days of safety margin between current cover and vendor lead time. Mysuru Sandalwood Co. PO of 2,800 units (~45 days cover) recommended.",
      "Vetiver Body Wash and Rose Attar both have ~2 weeks of buffer before reorder pressure peaks. Group these with Sandalwood into one batch if cash allows — saves ₹18K in combined freight.",
      "Holi Edition Gift Set is the OPPOSITE problem — see the dead-stock-liquidation job for that conversation.",
    ],
    assumptions: [
      "I used 90-day sell-through (78.9 units/day for Sandalwood) rather than 30-day. Holi launch noise made 30d unrepresentative.",
      "Safety stock floor = 7d (your config from the Operations doc). Cover = current_stock / 30d_velocity.",
      "Vendor lead times come from voucher history: average days from PO creation to receipt voucher for that supplier.",
    ],
    locked: false,
    steps: [
      { step_key: "pull_inventory", title: "Pulling current stock + reorder points per SKU", state: "done" },
      { step_key: "pull_velocity", title: "Computing 90-day sales velocity per SKU", state: "done", reasoning: "90d window chosen instead of 30d because the Holi Edition launch in March made 30d unrepresentative for SKUs in the same channel." },
      { step_key: "pull_leadtimes", title: "Reading vendor lead times + safety stock", state: "done" },
      { step_key: "score_reorder", title: "Scoring SKUs by days-of-cover vs lead-time gap", state: "done" },
      { step_key: "rank_suppliers", title: "Ranking suppliers by price + reliability + cash-friendly terms", state: "done", reasoning: "Mysuru Sandalwood Co. ranked first for SKU-001 despite a 4% price premium — their 96% on-time rate vs Bangalore Aroma's 78% is the swing factor at the current cover level." },
      { step_key: "draft_pos", title: "Drafting PO recommendations", state: "done" },
      { step_key: "render_xlsx", title: "Rendering reorder workbook", state: "done" },
    ],
  },

  // Dead Stock Liquidation Plan — last month's run, viewed
  {
    id: "job-013",
    procedure_slug: "dead-stock-liquidation",
    procedure_name: "Dead Stock Liquidation Plan",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "12d ago",
    triggered_by: "schedule",
    preview: "6 dead-stock SKUs · ₹34.2L locked · recommended actions = ₹13.6L net cash recovery in 4-6 weeks.",
    deliverables: [
      { key: "liquidation_workbook", label: "Liquidation Plan Workbook", filename: "Bandra-Soap-Liquidation-Plan-May-2026.xlsx", type: "xlsx", size_kb: 132 },
      { key: "liquidation_memo", label: "Liquidation Summary Memo", filename: "Bandra-Soap-Liquidation-Memo-May-2026.docx", type: "docx", size_kb: 38 },
    ],
    summary_paragraph:
      "Six SKUs have no movement in 90+ days, holding ₹34.2L in inventory at COGS. The recommended actions recover ₹13.6L of cash over 4-6 weeks — Holi Edition Gift Set as the headline (40% discount campaign, ₹3.2L expected). Two SKUs (Khus Aftershave and Hibiscus Hair Oil) are better as bundles with top-sellers rather than standalone discounts. One SKU (4-year-old discontinued Khus After-Bath Powder) should be written off — ₹1.1L hit but cleaner books + tax benefit.",
    key_results: [
      { label: "Dead-stock SKUs", value: "6 of 32" },
      { label: "Total locked at COGS", value: "₹34,18,000" },
      { label: "Recoverable via plan", value: "₹13,62,000" },
      { label: "Recommended write-offs", value: "₹1,12,000" },
      { label: "Plan execution window", value: "4-6 weeks" },
    ],
    findings_paragraphs: [
      "Holi Edition Gift Set is the biggest single opportunity — 612 units at ₹2.96L COGS, recoverable as ~₹3.2L at 40% off MRP via a 4-week marketplace campaign. Net cash positive even after marketing.",
      "Khus Aftershave and Hibiscus Hair Oil don't liquidate well standalone (low brand awareness) but bundle nicely with Vetiver Body Wash and Rose Attar — recommended as 'Festive Trio' bundles.",
      "Khus After-Bath Powder (discontinued 14 months ago, 4-year-old stock) should be written off rather than discounted. The discount that would move it is below COGS; better to take the hit, get the tax benefit, and free the warehouse space.",
    ],
    assumptions: [
      "Dead-stock threshold = 90 days no movement, your default. Six SKUs qualified vs 32 total active SKUs.",
      "Recovery estimates assume marketplace conversion rates from your last Holi campaign (4.2% click-to-buy at 40% off).",
      "Bundle recommendations matched dead-stock SKUs to top-sellers by complementary use-case + similar customer segment.",
      "Donation route considered for 1 SKU (Rose Attar 10ml bottle samples) but rejected — tax benefit < liquidation cash recovery.",
    ],
    locked: false,
    steps: [
      { step_key: "pull_dead", title: "Pulling SKUs with 90+ days no movement", state: "done" },
      { step_key: "compute_recovery", title: "Computing recovery estimates per option", state: "done" },
      { step_key: "find_bundles", title: "Finding bundle pairs with top-sellers", state: "done", reasoning: "Matched on customer-segment overlap + complementary use-case. Khus Aftershave + Vetiver Body Wash scored highest (both grooming category, masculine skew)." },
      { step_key: "score_donate", title: "Scoring donate / write-off candidates", state: "done" },
      { step_key: "rank_actions", title: "Ranking options per SKU", state: "done" },
      { step_key: "draft_plan", title: "Drafting liquidation plan + memo", state: "done" },
      { step_key: "render", title: "Rendering deliverables", state: "done" },
    ],
  },

  // Top Customer Health Scan — Sketch C ship-first procedure sample.
  // 20 customers analysed, 6 at-risk, 4 opportunity surfaced, 8
  // suggested actions ranked by urgency.
  {
    id: "job-014",
    procedure_slug: "top-customer-health-scan",
    procedure_name: "Top Customer Health Scan",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "1d ago",
    triggered_by: "schedule",
    preview:
      "20 customers analysed · 6 at-risk (₹80.5L LTV at stake) · 4 opportunity (₹18-24L incremental) · 8 actions drafted.",
    deliverables: [
      { key: "health_workbook", label: "Customer Health Workbook", filename: "Bandra-Soap-Customer-Health-May-2026.xlsx", type: "xlsx", size_kb: 184 },
      { key: "call_list_memo", label: "Call List Memo", filename: "Bandra-Soap-Call-List-May-2026.docx", type: "docx", size_kb: 56 },
    ],
    summary_paragraph:
      "Your top 20 customers carry 89% of revenue (₹2.66Cr of ₹2.98Cr). Six are at-risk — most urgently Maharashtra-Pune-Premium (124d silent, ₹8.8L LTV) and Smytten (promise-to-pay broken on 24 May, ₹14.7L LTV). Four customers are opportunity-grade: Tata 1mg is ordering only sandalwood line (cross-sell fragrance, ~₹4-6L incremental), Nykaa hasn't had a QBR in 90 days (schedule strategic conversation), Amazon is stocking out twice this month on Holi Edition (raise reorder point). Eight suggested actions drafted with owner + timing.",
    key_results: [
      { label: "Top-20 revenue share", value: "89% (₹2.66Cr / ₹2.98Cr)" },
      { label: "At-risk customers", value: "6 (₹80.5L LTV)" },
      { label: "Opportunity customers", value: "4 (₹18-24L incremental)" },
      { label: "Actions drafted", value: "8 (3 urgent, 3 this week, 2 next 2 weeks)" },
      { label: "Top urgent action", value: "Call Pune-Premium (Yogesh, today)" },
    ],
    findings_paragraphs: [
      "Maharashtra-Pune-Premium is the highest-urgency at-risk — 124 days silent on what was a 14-day order cadence. This is the first time this customer has gone past 90d in 18 months. Recommend Yogesh calls Vikram (owner) directly before the dunning auto-reminder fires tomorrow.",
      "Nykaa is the highest-leverage opportunity — biggest customer (₹84L LTV, 161 orders) but zero CRM touch in 90 days. The strategic move is a QBR call: understand their roadmap, expand SKU mix. Not a sales push — a relationship moment.",
      "Three at-risk patterns are different from each other: Pune-Premium = relationship rupture (silence), Smytten = cash crunch (broken promise), Vanity Wagon = seasonal vs structural (skipped one restock cycle). Different actions for each.",
    ],
    assumptions: [
      "I ranked customers by revenue over the 90d lookback, not all-time LTV — short cadence shifts show up faster this way.",
      "Churn risk uses last-purchase-date relative to each customer's own median order cadence, not a survival model. Good enough for top-20; would change for the full book.",
      "Suggested actions are heuristic, not optimised. Override anything that doesn't read right — your relationship knowledge beats the model.",
    ],
    locked: false,
    steps: [
      { step_key: "resolve_window", title: "Resolving as-of date + lookback window", state: "done" },
      { step_key: "pull_customers", title: "Pulling customer master from Tally", state: "done" },
      { step_key: "pull_sales", title: "Pulling sales vouchers for the lookback period", state: "done" },
      { step_key: "rank_revenue", title: "Ranking customers by revenue", state: "done" },
      { step_key: "compute_ltv", title: "Computing LTV + AOV per customer", state: "done" },
      { step_key: "score_churn", title: "Scoring churn risk by recency + cadence shifts", state: "done", reasoning: "Pune-Premium scored highest risk: cadence drifted from 14d to 124d, no contact attempts logged. Smytten next: cadence stable but promise-to-pay broken." },
      { step_key: "identify_opportunity", title: "Identifying under-served high-LTV customers", state: "done" },
      { step_key: "draft_actions", title: "Drafting suggested next action per customer", state: "done" },
      { step_key: "render_xlsx", title: "Rendering customer health workbook", state: "done" },
      { step_key: "render_docx", title: "Rendering call list memo", state: "done" },
    ],
  },
  /* ─── Light internal-document procedures (Addendum D / Phase 2) ─── */
  {
    id: "job-015",
    procedure_slug: "draft-call-script",
    procedure_name: "Draft Call Script",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "4h ago",
    triggered_by: "user",
    preview:
      "Call script for Maharashtra-Pune-Premium · 4-month overdue · suggested opener acknowledges the recent silence",
    deliverables: [
      {
        key: "call_script",
        label: "Call Script — Maharashtra-Pune-Premium",
        filename: "Call-Script-Pune-Premium-26-May.docx",
        type: "docx",
        size_kb: 38,
      },
    ],
    summary_paragraph:
      "Suggested opener: acknowledge the gap rather than dive into the invoice. Their last on-time payment was in January, and the relationship has been strong since 2023 — the long silence is the unusual part, not the unpaid invoice. The script reads as 'I want to understand what's happening', not 'we want our ₹12L'.",
    key_results: [
      { label: "Party", value: "Maharashtra-Pune-Premium" },
      { label: "Outstanding", value: "₹12,00,000" },
      { label: "Days silent", value: "94 days" },
      { label: "Last on-time payment", value: "Jan 2026" },
    ],
    assumptions: [
      "I read the last 90 days of contact history — anything older I weighted lower. The 2023-onward relationship arc still informed the opener tone.",
      "I drafted in collection-leaning mode. If the call needs to be commercial (re-negotiating terms), hit Edit details and I'll redraft.",
      "Opener uses your voice based on past threads. Specific, not corporate. Review the first line before dialling.",
    ],
    locked: false,
    steps: [
      { step_key: "pull_history", title: "Pulling 12-month payment history", state: "done" },
      { step_key: "read_last_contact", title: "Reading last contact + reminder thread", state: "done", reasoning: "Last touch was a Firm-tone WhatsApp on 12 Apr. No reply. Before that, monthly receipt confirmations on time." },
      { step_key: "score_relationship", title: "Scoring relationship temperature", state: "done", reasoning: "Long-term + recently silent. Cooler-than-normal, but recoverable." },
      { step_key: "draft_opener", title: "Drafting opener in your voice", state: "done" },
      { step_key: "render", title: "Rendering 1-page script", state: "done" },
    ],
  },
  {
    id: "job-016",
    procedure_slug: "customer-health-snapshot",
    procedure_name: "Customer Health Snapshot",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "1d ago",
    triggered_by: "user",
    preview:
      "Snapshot for Nykaa E-Retail · revenue stable but order cadence slipped from monthly to every 6 weeks · suggested action: schedule QBR",
    deliverables: [
      {
        key: "health_snapshot",
        label: "Health Snapshot — Nykaa E-Retail",
        filename: "Health-Snapshot-Nykaa-25-May.docx",
        type: "docx",
        size_kb: 32,
      },
    ],
    summary_paragraph:
      "Nykaa's revenue is stable (₹4.8L MTD vs ₹4.6L 90d-average), but order cadence shifted from monthly to ~6-week intervals over the last quarter. Not a churn signal yet, but worth surfacing at the next QBR — typically the early indicator before a marketplace partner reduces shelf share. Suggested action: book a 30-min review.",
    key_results: [
      { label: "Customer", value: "Nykaa E-Retail" },
      { label: "MTD Revenue", value: "₹4,80,000" },
      { label: "Cadence shift", value: "monthly → ~6wk" },
      { label: "Churn risk", value: "Low-to-moderate" },
    ],
    assumptions: [
      "Churn risk uses last-purchase-date vs Nykaa's own median cadence — not a survival model. Single-customer view, so rougher than the Top-20 Health Scan.",
      "Suggested next action (book QBR) is heuristic. For top-tier marketplace partners the relationship overrides the math; verify before scheduling.",
      "90-day lookback by default. Nykaa's pattern is consistent across longer windows too, so the read is solid.",
    ],
    locked: false,
    steps: [
      { step_key: "pull_revenue", title: "Pulling 90d revenue + order cadence", state: "done" },
      { step_key: "pull_invoices", title: "Pulling last 5 invoices + payment dates", state: "done" },
      { step_key: "score_risk", title: "Scoring churn risk vs customer's own median cadence", state: "done", reasoning: "Median cadence drifted from 30d to 42d. Below the 'cadence break' threshold (60d) — flagged 'low-to-moderate', not 'high'." },
      { step_key: "draft_action", title: "Drafting suggested next action", state: "done" },
      { step_key: "render", title: "Rendering 1-page snapshot", state: "done" },
    ],
  },
  /* ─── Addendum E sample jobs ─── */
  {
    id: "job-017",
    procedure_slug: "gstr-3b-summary-prep",
    procedure_name: "GSTR-3B Summary Prep",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "1h ago",
    triggered_by: "user",
    preview:
      "Output tax ₹2.18L · ITC claimed ₹6.79L · Net refund eligible ₹4.61L · file by 20 Jun",
    deliverables: [
      { key: "gstr3b_workbook", label: "GSTR-3B Workbook", filename: "GSTR-3B-Summary-May-2026.xlsx", type: "xlsx", size_kb: 124 },
      { key: "filing_memo", label: "Filing Memo", filename: "GSTR-3B-Memo-May-2026.docx", type: "docx", size_kb: 48 },
    ],
    summary_paragraph:
      "May 2026 GSTR-3B summary is ready. Output tax of ₹2.18L vs ITC claimed of ₹6.79L results in a net refund position of ₹4.61L. 2B-to-3B reconciliation shows 3 partial-match invoices in the ITC claim — flagged in the RECON tab for review before filing on or before 20 Jun.",
    key_results: [
      { label: "Output Tax", value: "₹2,18,000" },
      { label: "ITC Claimed", value: "₹6,79,000" },
      { label: "Net Position", value: "₹4,61,000 refund" },
      { label: "2B Match Rate", value: "97% (3 partial)" },
    ],
    assumptions: [
      "I claimed ITC only on invoices that matched 2B by GSTIN + invoice + ±₹100. Partial matches I flagged for your review, didn't claim by default.",
      "I excluded 2 self-invoices (reverse-charge) from the ITC claim — they need a separate eligibility check.",
      "Refund position assumes the 3 partial matches resolve as full matches; if they don't, refund drops by roughly ₹47K.",
    ],
    locked: false,
    steps: [
      { step_key: "resolve_period", title: "Resolving period + filing deadline", state: "done" },
      { step_key: "pull_sales", title: "Pulling sales registers", state: "done" },
      { step_key: "pull_2b", title: "Pulling latest GSTR-2B from portal", state: "done" },
      { step_key: "compute_output_tax", title: "Computing output tax by rate slab", state: "done" },
      { step_key: "compute_itc", title: "Computing eligible ITC", state: "done", reasoning: "Matched 187 of 192 invoices fully. 3 partial-match on Sandalwood Suppliers (GSTIN typo on portal side); 2 self-invoice reverse-charge excluded per assumptions." },
      { step_key: "compute_net", title: "Computing net payable", state: "done" },
      { step_key: "reconcile_2b_3b", title: "Reconciling against 2B match results", state: "done" },
      { step_key: "render_xlsx", title: "Rendering GSTR-3B workbook", state: "done" },
      { step_key: "render_docx", title: "Rendering filing memo", state: "done" },
    ],
  },
  {
    id: "job-018",
    procedure_slug: "quick-tds-return",
    procedure_name: "Quick TDS Return Filing",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "3h ago",
    triggered_by: "user",
    preview:
      "Q4 FY 2025-26 · ₹2.3L deducted across 18 deductees · 3 PAN validation flags",
    deliverables: [
      { key: "tds_return_workbook", label: "TDS Return Workbook", filename: "TDS-Return-Q4-FY26.xlsx", type: "xlsx", size_kb: 86 },
      { key: "filing_draft", label: "Filing Draft (Form 24Q)", filename: "Form-24Q-Q4-FY26.pdf", type: "pdf", size_kb: 142 },
    ],
    summary_paragraph:
      "Q4 FY 2025-26 TDS return draft ready. ₹2.3L total deducted across 18 deductees, with section 192 (salary) the largest at ₹1.4L. 3 deductees have PAN validation issues — flagged in the VALIDATIONS tab. Filing window closes 31 May; recommended to resolve PAN flags before submission.",
    key_results: [
      { label: "Total TDS", value: "₹2,32,400" },
      { label: "Deductees", value: "18" },
      { label: "Sections", value: "192, 194Q, 194J, 194C, 194I" },
      { label: "PAN flags", value: "3 need review" },
    ],
    assumptions: [
      "I built section-wise summary using the Tally TDS ledger. If you've posted entries outside the TDS group, they won't show here — flag in chat if so.",
      "PAN validation uses the format check only (10 chars · 4 letters + 5 digits + 1 letter). I can't verify against the Income Tax portal without the live integration.",
      "Section 194Q crossed threshold on Reliance this quarter — first time this FY. Worth confirming the rate applied (0.1%) vs default (5%) is correct.",
    ],
    locked: false,
    steps: [
      { step_key: "resolve_quarter", title: "Resolving quarter boundaries", state: "done" },
      { step_key: "pull_deductions", title: "Pulling deductions by section", state: "done" },
      { step_key: "validate_pans", title: "Validating deductee PANs", state: "done", reasoning: "15 PANs valid format. 3 flagged: missing PAN on 2 (sub-₹50K payments — Form 27Q exempt), 1 format-invalid PAN on Rajesh Kumar (single 'O' instead of '0'?)." },
      { step_key: "build_challan", title: "Building challan-wise summary", state: "done" },
      { step_key: "tie_out", title: "Tying back to TDS ledger", state: "done" },
      { step_key: "render_xlsx", title: "Rendering TDS return workbook", state: "done" },
      { step_key: "render_pdf", title: "Rendering filing draft", state: "done" },
    ],
  },
  {
    id: "job-019",
    procedure_slug: "quick-post-adjustments",
    procedure_name: "Quick Post Bank Adjustments",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "30m ago",
    triggered_by: "user",
    preview:
      "8 voucher proposals · ₹6.4L total · under ₹5L floor · 15 entries skipped for your review",
    deliverables: [
      { key: "adjustments_workbook", label: "Proposed Adjustments", filename: "Bank-Adjustments-HDFC-4521.xlsx", type: "xlsx", size_kb: 64 },
    ],
    summary_paragraph:
      "8 bank entries on HDFC 4521 are matched on UTR + amount and under your ₹5L auto-post floor — drafted as voucher proposals, ready to approve in one batch. 15 other unmatched entries need your review: 1 high-value ₹12.4L credit with no matching invoice, 5 small bank charges (auto-postable but the auto-charges rule isn't ON), and 9 partial-match candidates.",
    key_results: [
      { label: "Auto-post ready", value: "8 entries · ₹6,42,000" },
      { label: "Needs review", value: "15 entries · ₹15,80,000" },
      { label: "High-value flag", value: "₹12.4L credit (no match)" },
    ],
    assumptions: [
      "I auto-flagged for posting only entries with: UTR match + amount within ₹1 + party identified in the past 90d of voucher history. Anything outside this triple-match I left for your review.",
      "The ₹5L floor is your config from last quarter — change in Edit details if it should be different for this batch.",
      "5 bank charges under ₹500 are auto-postable per your default but the AUTO_CHARGES rule is OFF — surfaced in SKIPPED tab so you can decide if it should be ON globally.",
    ],
    locked: false,
    steps: [
      { step_key: "pull_unmatched", title: "Pulling unmatched bank entries", state: "done" },
      { step_key: "score_safety", title: "Scoring auto-post safety per entry", state: "done", reasoning: "8 entries scored 10/10 (triple-match). 7 scored 5-7 (partial). 8 scored ≤4 (need investigation)." },
      { step_key: "draft_vouchers", title: "Drafting voucher proposals", state: "done" },
      { step_key: "compile_skipped", title: "Compiling skipped + reasons", state: "done" },
      { step_key: "render", title: "Rendering adjustments workbook", state: "done" },
    ],
  },
  {
    id: "job-020",
    procedure_slug: "voucher-anomaly-scan",
    procedure_name: "Voucher Anomaly Scan",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "2h ago",
    triggered_by: "schedule",
    preview:
      "3 anomalies flagged from 214 vouchers · 1 duplicate · 1 outlier · 5 GST gaps",
    deliverables: [
      { key: "anomaly_workbook", label: "Anomaly Workbook", filename: "Voucher-Anomalies-22-May.xlsx", type: "xlsx", size_kb: 52 },
      { key: "anomaly_memo", label: "Anomaly Memo", filename: "Voucher-Anomalies-Memo.docx", type: "docx", size_kb: 24 },
    ],
    summary_paragraph:
      "Scanned 214 vouchers from the last 7 days. 1 likely duplicate (Nykaa INV-2841 ₹5.24L appearing twice on 22-May), 1 amount outlier (Paytm ₹2.1L receipt on 22-May vs their typical ₹50-80K range), 5 sales vouchers missing GST tag (₹18.4L cumulative — fix before next filing). No payment-cycle issues this week.",
    key_results: [
      { label: "Vouchers scanned", value: "214" },
      { label: "Duplicates", value: "1 (Nykaa INV-2841)" },
      { label: "Amount outliers", value: "1 (Paytm ₹2.1L)" },
      { label: "GST tag missing", value: "5 vouchers · ₹18.4L" },
    ],
    assumptions: [
      "Duplicate detection: same party + amount within ±10% + within 7 days of each other. Catches re-entry slips, won't catch deliberately-split entries.",
      "Outliers use rolling 90-day per-party mean with 2σ threshold. Paytm's 90d mean is ₹64K so ₹2.1L is ~3.3σ — worth a check.",
      "GST-gap check: sales vouchers without a CGST/SGST/IGST ledger line where the party is GSTIN-registered. Doesn't flag composition dealers correctly yet — that's on the roadmap.",
    ],
    locked: false,
    steps: [
      { step_key: "pull_vouchers", title: "Pulling vouchers in lookback window", state: "done" },
      { step_key: "detect_duplicates", title: "Detecting duplicate entries", state: "done", reasoning: "Nykaa INV-2841 ₹5.24L posted at 09:14 and 09:23 on 22-May — both by Sunil. Likely re-entry after a save error, not deliberate." },
      { step_key: "detect_outliers", title: "Detecting per-party amount outliers", state: "done" },
      { step_key: "check_gst", title: "Checking missing GST tags", state: "done" },
      { step_key: "draft_memo", title: "Drafting anomaly summary memo", state: "done" },
      { step_key: "render_xlsx", title: "Rendering anomaly workbook", state: "done" },
      { step_key: "render_docx", title: "Rendering memo", state: "done" },
    ],
  },
  {
    id: "job-021",
    procedure_slug: "report-consistency-audit",
    procedure_name: "Report Consistency Audit",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "5h ago",
    triggered_by: "user",
    preview:
      "P&L vs MIS · 1 flagged line (COGS ₹50K delta) · 3 tie-outs clean",
    deliverables: [
      { key: "audit_workbook", label: "Consistency Audit", filename: "Report-Consistency-May-2026.xlsx", type: "xlsx", size_kb: 42 },
      { key: "audit_memo", label: "Audit Memo", filename: "Consistency-Audit-Memo.docx", type: "docx", size_kb: 22 },
    ],
    summary_paragraph:
      "Cross-checked P&L vs MIS for May 2026. Revenue, gross profit, OpEx, and EBITDA all tie. COGS shows a ₹50K delta — MIS uses inventory valuation as-of month-end whereas P&L uses moving average, which can drift on months with significant inventory turnover (like May's Holi Edition campaign). MIS is correct; P&L COGS understated by ₹50K.",
    key_results: [
      { label: "Lines checked", value: "12 (Revenue, GP, OpEx, EBITDA, etc)" },
      { label: "Tie-outs clean", value: "11 of 12" },
      { label: "Delta flagged", value: "COGS ₹50K (MIS > P&L)" },
      { label: "Likely correct", value: "MIS (month-end inventory)" },
    ],
    assumptions: [
      "Delta threshold defaulted to ₹25K. Anything under that I considered tie-out clean, even if there's a rounding gap.",
      "When MIS and P&L diverge, I picked the source whose calculation is more rigorous for the specific line (inventory-driven lines lean MIS, accrual-driven lean P&L). Override in Edit details if you want a different default.",
      "I didn't run consistency against Cash Flow this month — depends on Bank Recon being current, and that was 1d old at scan time. Re-run after Bank Recon closes for May.",
    ],
    locked: false,
    steps: [
      { step_key: "pull_pnl", title: "Pulling P&L for the period", state: "done" },
      { step_key: "pull_mis", title: "Pulling MIS for the period", state: "done" },
      { step_key: "compare", title: "Comparing line-by-line", state: "done", reasoning: "12 lines checked. 11 within ₹25K threshold. COGS off by ₹50K — MIS at ₹4.42Cr vs P&L at ₹4.37Cr." },
      { step_key: "score_flags", title: "Scoring flagged lines by impact", state: "done" },
      { step_key: "draft_memo", title: "Drafting 1-page audit memo", state: "done" },
      { step_key: "render_xlsx", title: "Rendering audit workbook", state: "done" },
      { step_key: "render_docx", title: "Rendering audit memo", state: "done" },
    ],
  },
  /* ─── Addendum F: upload feature sample jobs ─── */
  {
    id: "job-022",
    procedure_slug: "spreadsheet-import",
    procedure_name: "Spreadsheet Import",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "12m ago",
    triggered_by: "user",
    preview:
      "Nykaa Settlement CSV · 126 rows mapped from saved template · 124 draft sales vouchers ready · 2 flagged",
    deliverables: [
      { key: "import_record", label: "Import Record", filename: "Nykaa-Settlement-May-import.xlsx", type: "xlsx", size_kb: 96 },
    ],
    summary_paragraph:
      "Imported the May 2026 Nykaa Settlement CSV (126 rows, ₹38.4L gross). The saved 'Bandra Soap × Nykaa Settlement CSV' mapping template auto-applied — all 14 columns mapped cleanly. 124 rows passed validation and are queued as draft Sales vouchers. 2 rows flagged: 1 duplicate (already-posted invoice from 22-May), 1 missing buyer GSTIN.",
    key_results: [
      { label: "Rows extracted", value: "126" },
      { label: "Drafts queued", value: "124" },
      { label: "Flagged", value: "2 (1 duplicate, 1 missing GSTIN)" },
      { label: "Total gross", value: "₹38,42,000" },
    ],
    assumptions: [
      "The mapping template auto-applied because the filename matched the saved pattern. If Nykaa changes their report format mid-month I'd flag the mismatch before importing.",
      "I treated 'Place of Supply' as the GST place-of-supply, not the buyer's billing state. For B2C orders these match; for B2B with separate ship-to addresses, verify before posting.",
      "I matched buyer names against the existing party master with ≥0.9 fuzzy threshold. The 1 row flagged 'missing GSTIN' is a new buyer not in your master — needs to be added before posting.",
    ],
    locked: false,
    steps: [
      { step_key: "sniff_schema", title: "Sniffing schema · reading first 10 rows", state: "done" },
      { step_key: "match_template", title: "Checking against saved column-mapping templates", state: "done", reasoning: "Matched template 'tmpl-bs-nykaa-settlement' (4 prior uses, 98% accuracy). Auto-applied." },
      { step_key: "propose_mapping", title: "Proposing column mapping", state: "done" },
      { step_key: "user_confirm", title: "Mapping confirmed (auto-approved)", state: "done" },
      { step_key: "parse_rows", title: "Parsing all 126 rows", state: "done" },
      { step_key: "validate", title: "Validating · duplicates · dates · GSTIN · totals", state: "done", reasoning: "126 rows in. 1 duplicate detected against existing voucher RV-2026-05-1840. 1 row has buyer GSTIN missing." },
      { step_key: "draft_entries", title: "Drafting 124 Sales vouchers", state: "done" },
      { step_key: "render", title: "Rendering import record workbook", state: "done" },
    ],
  },
  {
    id: "job-023",
    procedure_slug: "bank-statement-import",
    procedure_name: "Bank Statement Import",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "45m ago",
    triggered_by: "user",
    preview:
      "HDFC Current 4521 · May 2026 · 142 lines extracted · 124 matched, 18 unmatched",
    deliverables: [
      { key: "bank_import", label: "Bank Import Record", filename: "HDFC-4521-May-2026-import.xlsx", type: "xlsx", size_kb: 78 },
    ],
    summary_paragraph:
      "Imported the May 2026 HDFC Current 4521 statement (142 lines, ₹64.2L total flow). Bank layout auto-detected as 'HDFC Current Account v2' from header signature. 124 of 142 lines matched cleanly: 84 credits → open invoices (FIFO), 40 debits → vendor bills. 18 unmatched lines flagged for your call — 12 are bank charges (auto-postable if you enable the rule), 6 are unknown remitters or unfamiliar references.",
    key_results: [
      { label: "Layout detected", value: "HDFC Current Account v2" },
      { label: "Lines extracted", value: "142" },
      { label: "Matched", value: "124 (84 receipts, 40 payments)" },
      { label: "Unmatched", value: "18 (12 charges, 6 unknown)" },
    ],
    assumptions: [
      "Auto-matching used UTR-first then amount-within-₹1-and-date-within-3d. Tighter than my default for the bank-recon skill because the statement period is fresh.",
      "Bank charges under ₹500 I flagged but didn't auto-post — your AUTO_CHARGES rule is OFF in Settings. Flip it on if you want me to handle these next time.",
      "Unknown remitters (6 entries totalling ₹3.4L) likely include 1 large customer not yet in your party master. Review the UNMATCHED tab and add the party before next sync.",
    ],
    locked: false,
    steps: [
      { step_key: "detect_layout", title: "Detecting bank layout", state: "done", reasoning: "Header signature matched HDFC Current Account v2 (98.2% confidence; 18 prior matches in your history)." },
      { step_key: "extract_lines", title: "Extracting 142 transaction lines", state: "done" },
      { step_key: "match_invoices", title: "Matching 84 credits → open invoices", state: "done" },
      { step_key: "match_bills", title: "Matching 40 debits → open vendor bills", state: "done" },
      { step_key: "draft_vouchers", title: "Drafting 124 Receipt + Payment vouchers", state: "done" },
      { step_key: "flag_unmatched", title: "Flagging 18 unmatched lines", state: "done" },
      { step_key: "render", title: "Rendering bank import workbook", state: "done" },
    ],
  },
  {
    id: "job-024",
    procedure_slug: "bulk-invoice-extraction",
    procedure_name: "Bulk Invoice Extraction",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "2h ago",
    triggered_by: "user",
    preview:
      "47-file batch · 41 high-confidence · 4 medium · 2 failed · ₹38.4L total",
    deliverables: [
      { key: "batch_extraction", label: "Batch Extraction Record", filename: "Q4-Bills-Batch-2026-05.xlsx", type: "xlsx", size_kb: 168 },
    ],
    summary_paragraph:
      "Processed your 47-file Q4 bills folder. 41 high-confidence bills drafted as Purchase vouchers ready for one-click approve (₹35.2L). 4 medium-confidence drafts queued with field-level review flags (₹2.4L). 2 files failed: 1 corrupted PDF, 1 photo too blurry for OCR. The vendor + ledger memory from prior runs auto-classified 38 of the 41 high-confidence entries to their correct expense ledgers.",
    key_results: [
      { label: "Files processed", value: "47" },
      { label: "High confidence (auto-draft)", value: "41 · ₹35.2L" },
      { label: "Medium (needs review)", value: "4 · ₹2.4L" },
      { label: "Failed", value: "2 (1 corrupt PDF, 1 blurry photo)" },
    ],
    assumptions: [
      "Vendor alias memory kicked in for 38 of 41 high-confidence entries — saved you the 'is this the same Patel Traders' question for vendors I've seen before.",
      "Photos were perspective-corrected before OCR. The 1 blurry one is below my retry threshold — needs re-scanning with better lighting.",
      "Duplicate detection ran against the last 90 days of posted vouchers. 0 duplicates this batch, but worth noting if the folder might overlap with last quarter's already-posted bills.",
      "For the 4 medium-confidence drafts, the field-level flags are in the VALIDATION FLAGS tab — most are missing GSTINs that need lookups, not full re-extractions.",
    ],
    locked: false,
    steps: [
      { step_key: "classify_each", title: "Classifying each file (bill / invoice / photo)", state: "done" },
      { step_key: "ocr_each", title: "OCR + extraction per file (parallel)", state: "done", reasoning: "45 succeeded, 2 failed. Average extraction time 4.2s per file. Confidence distribution: 41 ≥0.90, 4 in 0.78-0.89, 2 below threshold (failed)." },
      { step_key: "apply_memory", title: "Applying vendor + ledger memory", state: "done", reasoning: "Vendor alias map matched 38/41 high-confidence drafts (Patel Traders, Sandalwood Suppliers, BoxFit, Razorpay all auto-classified)." },
      { step_key: "validate_each", title: "Validating each extraction", state: "done" },
      { step_key: "draft_batch", title: "Drafting entries · routing by confidence", state: "done" },
      { step_key: "summarize", title: "Building per-file confidence summary", state: "done" },
      { step_key: "render", title: "Rendering batch extraction workbook", state: "done" },
    ],
  },
  // Standing voucher-proposal artifact so the chat→draft→review→post
  // loop is demoable from the board without re-running chat. Opening
  // its deliverable shows the PROPOSED VOUCHERS sheet (balanced Dr/Cr +
  // gated Post-to-Tally that stages each into the Entries queue).
  {
    id: "job-025",
    procedure_slug: "voucher-proposal",
    procedure_name: "Voucher Proposal from Documents",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "25m ago",
    triggered_by: "user",
    period: "May 2026",
    preview:
      "4 vouchers drafted from this week's bills + bank feed · review-only, nothing posted to Tally yet.",
    deliverables: [
      { key: "proposal_batch", label: "Voucher Proposal Batch", filename: "Bandra-Soap-Voucher-Proposals-May-2026.xlsx", type: "xlsx", size_kb: 96 },
    ],
    summary_paragraph:
      "Read 4 source documents (1 supplier bill, 1 marketplace settlement, 1 card auto-debit, 1 bank charge) and drafted the matching Tally vouchers with balanced Dr/Cr. Each is review-only: Post to Tally stages it into the Entries queue routed to the right approver by amount. Nothing is written to Tally — write-back is a labelled preview today.",
    key_results: [
      { label: "Vouchers drafted", value: "4" },
      { label: "Total value", value: "₹18.96L" },
      { label: "ITC eligible", value: "₹1.90L (Patel Traders bill)" },
      { label: "Above your post limit", value: "1 (Purchase ₹12.4L → admin)" },
    ],
    assumptions: [
      "Voucher type was inferred per document: supplier bill → Purchase, marketplace settlement with UTR match → Receipt, card auto-debit → Payment, bank service charge → Journal.",
      "GST was split into Input CGST/SGST only where the GSTIN matched the party master and the bill was ITC-eligible. The Klaviyo card payment is an import of service — I flagged it but didn't auto-add RCM.",
      "Party ledgers were matched against the Tally master. Patel Traders, Nykaa and HDFC matched exactly; no new ledgers were created.",
      "Posting stages each voucher for review by the correct approver (amount-based). I'm the maker (junior-accounts), so I can't approve my own drafts — maker ≠ checker.",
    ],
    locked: false,
    steps: [
      { step_key: "ocr", title: "OCR + structured field extraction", state: "done", reasoning: "4 documents read. Avg field confidence 0.96. Patel Traders bill INV-2026-04-122 and the HDFC charge line both above 0.95." },
      { step_key: "classify", title: "Classifying voucher type", state: "done", reasoning: "Purchase / Receipt / Payment / Journal assigned by document signature + ledger pattern." },
      { step_key: "match_party", title: "Matching party ledger", state: "done", reasoning: "3 of 4 parties matched the Tally master exactly; the bank charge is a self-ledger Journal, no party." },
      { step_key: "draft", title: "Drafting voucher proposals", state: "done", reasoning: "4 balanced vouchers drafted. Each Dr total ties to its Cr total to the rupee." },
      { step_key: "render", title: "Rendering review batch", state: "done" },
    ],
  },
  // Sales invoice as a PDF document (the "output like an invoice will be
  // a pdf" half of Addendum M). voucher-proposal drafts Sales Invoice /
  // Receipt / Credit Note; a sales voucher produces an invoice document,
  // not a ledger-entry card. Opening this deliverable renders the
  // InvoiceDocument; Post-to-Tally stages the sales voucher for review.
  {
    id: "job-026",
    procedure_slug: "voucher-proposal",
    procedure_name: "Voucher Proposal from Documents",
    client_name: "Bandra Soap",
    status: "ready_for_review",
    age: "12m ago",
    triggered_by: "user",
    period: "May 2026",
    preview:
      "Drafted a sales invoice to Nykaa for the May dispatch · ₹5.33L incl. GST · review-only.",
    deliverables: [
      { key: "sales_invoice", label: "Sales Invoice · Nykaa", filename: "Bandra-Soap-SV-2627-0042-Nykaa.pdf", type: "pdf", size_kb: 88 },
    ],
    summary_paragraph:
      "Drafted the sales invoice for the May dispatch to Nykaa E-Retail (intra-state, Maharashtra → Maharashtra, so CGST + SGST). Three SKUs, taxable ₹4.52L, GST ₹81,360, grand total ₹5,33,360. The invoice is a document you can review and issue; Post to Tally stages the matching Sales voucher into Entries for the right approver.",
    key_results: [
      { label: "Invoice no", value: "SV/26-27/0042" },
      { label: "Taxable value", value: "₹4,52,000" },
      { label: "GST (CGST+SGST 18%)", value: "₹81,360" },
      { label: "Grand total", value: "₹5,33,360" },
    ],
    assumptions: [
      "Place of supply is Maharashtra (buyer GSTIN starts 27), same as the seller, so I split GST into CGST + SGST rather than IGST.",
      "Rates are exclusive of GST; I computed tax on the taxable value, not back-calculated from an inclusive price.",
      "HSN codes came from the item master (340111 for soaps/bars, 330499 for the face wash). Confirm if any SKU has been re-classified.",
      "This drafts the invoice document only. Posting stages the Sales voucher for review — I'm the maker, so a different approver posts it (maker ≠ checker).",
    ],
    locked: false,
    steps: [
      { step_key: "pull_order", title: "Pulling the May dispatch + sales order", state: "done", reasoning: "Matched 3 dispatched SKUs against open Sales Order SO/26-27/0031 for Nykaa." },
      { step_key: "price", title: "Applying price list + computing taxable value", state: "done" },
      { step_key: "gst", title: "Splitting GST by place of supply", state: "done", reasoning: "Buyer GSTIN 27AAACN6153K1Z5 = Maharashtra = intra-state → CGST 9% + SGST 9%." },
      { step_key: "draft", title: "Drafting the tax invoice", state: "done" },
      { step_key: "render", title: "Rendering invoice document", state: "done" },
    ],
  },
];

/* ─────────────────────────────────────────────────────────────
   Helpers
   ─────────────────────────────────────────────────────────── */

export const PRACTICE_LABELS: Record<Practice, string> = {
  cas: "CAS",
  tax: "Tax",
  audit: "Audit",
  compliance: "Compliance",
  fpa: "FP&A",
  banking: "Banking & Credit",
  other: "Other",
};

export const PRACTICE_COLORS: Record<Practice, string> = {
  cas: "var(--green)",
  tax: "var(--purple)",
  audit: "var(--blue)",
  compliance: "var(--orange)",
  fpa: "var(--yellow)",
  banking: "var(--banking)",
  other: "var(--text-3)",
};

export const STATUS_LABELS: Record<JobStatus, string> = {
  in_progress: "In Progress",
  needs_attention: "Needs Attention",
  ready_for_review: "Ready for Review",
  viewed: "Viewed",
  failed: "Failed",
  cancelled: "Cancelled",
};

export const STATUS_COLORS: Record<JobStatus, string> = {
  in_progress: "var(--text-3)",
  needs_attention: "var(--orange)",
  ready_for_review: "var(--green)",
  viewed: "var(--text-4)",
  failed: "var(--red)",
  cancelled: "var(--text-4)",
};

/** Deliverable type → chip color (matches Basis convention). */
export const DELIVERABLE_COLORS: Record<DeliverableType, string> = {
  xlsx: "var(--green)",
  docx: "var(--blue)",
  pdf: "var(--red)",
};

export function getProcedure(slug: string): Procedure | undefined {
  return PROCEDURES.find((p) => p.slug === slug);
}

export function getJob(id: string): Job | undefined {
  return JOBS.find((j) => j.id === id);
}

export function getJobsByStatus(status: JobStatus): Job[] {
  return JOBS.filter((j) => j.status === status);
}
