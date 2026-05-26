"use client";

/* ═══════════════════════════════════════════════════════════════
   useChatProcedureJob — drives the 3-state ChatProcedureLaunch
   widget. Pure mock state: no backend, no Supabase, no real
   procedure execution.

   When the user hits "Start Job" in the inline confirmation card:
   - We synthesise a Job object matching the same shape as the
     static JOBS array in procedures.ts.
   - We animate the procedure's step_plan through done → in_flight
     → pending states, with realistic 600-1200ms per step.
   - When all steps complete, we transition to "done" and surface
     deliverable file chips + action buttons.

   The synthesised Job is also kept in module-level state so the
   Jobs kanban / Job detail can render it when the user clicks
   "Open Job ▸". See `subscribeToChatJobs` / `getChatJobs`.

   Resumption (needs_attention) is mocked simply: if the procedure
   slug is "bank-recon", we pause on step 3 and surface a pending
   question with quick-reply chips. Any other answer just resumes.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  JOBS,
  type Job,
  type JobStepTrace,
  type Procedure,
  type JobStatus,
  getProcedure,
} from "./procedures";

export type ChatProcedureState = "confirm" | "working" | "done" | "needs_attention";

interface ChatProcedureSpec {
  slug: string;
  period: string;
  company: string;
}

/* ─── Module-level shared store of chat-spawned jobs ────────────
   Tiny pub-sub. Cheaper than a context for this demo. Both the
   chat widget and the Work kanban subscribe.                       */

const _chatJobs: Job[] = [];
const _subs = new Set<() => void>();

function notify() {
  for (const fn of _subs) fn();
}

export function getChatJobs(): Job[] {
  return _chatJobs;
}

export function subscribeToChatJobs(fn: () => void): () => void {
  _subs.add(fn);
  return () => {
    _subs.delete(fn);
  };
}

/** React hook variant — re-renders when the shared list changes. */
export function useChatJobsList(): Job[] {
  const [, setTick] = useState(0);
  useEffect(() => subscribeToChatJobs(() => setTick((t) => t + 1)), []);
  return _chatJobs;
}

/** Find a job across BOTH static seed data and chat-spawned runs.
 *  Use this anywhere that previously called procedures.getJob() so
 *  chat-launched jobs surface in the kanban / detail view too. */
export function findJobAcrossSources(id: string): Job | undefined {
  return (
    _chatJobs.find((j) => j.id === id) ?? JOBS.find((j) => j.id === id)
  );
}

/** Hook: returns the merged list of [chat-spawned (newest first), seed JOBS].
 *  Re-renders when chat-spawned jobs change. */
export function useAllJobs(): Job[] {
  const [, setTick] = useState(0);
  useEffect(() => subscribeToChatJobs(() => setTick((t) => t + 1)), []);
  return useMemo(() => [..._chatJobs, ...JOBS], [_chatJobs.length]);
}

/** Hook: jobs filtered by status across both sources. */
export function useAllJobsByStatus(status: JobStatus): Job[] {
  const all = useAllJobs();
  return useMemo(() => all.filter((j) => j.status === status), [all, status]);
}

function upsertChatJob(job: Job) {
  const i = _chatJobs.findIndex((j) => j.id === job.id);
  if (i >= 0) _chatJobs[i] = job;
  else _chatJobs.unshift(job); // newest first
  notify();
}

/* ─── The hook ──────────────────────────────────────────────── */

interface UseChatProcedureJobReturn {
  procedure: Procedure | null;
  state: ChatProcedureState;
  job: Job | null;
  /** Index of the step currently in_flight. -1 before start. */
  currentStepIndex: number;
  /** Mock pending question shown in needs_attention state. */
  pendingQuestion: string | null;
  start: () => void;
  resumeWithAnswer: (_answer: string) => void;
  reset: () => void;
}

/** Per-step delay (ms). Slight randomness keeps it from feeling robotic. */
function stepDelay(): number {
  return 700 + Math.floor(Math.random() * 500);
}

/** Should we pause for a needs_attention moment after a given step?
 *  Only used for bank-recon to demo the pending-question affordance.   */
function shouldPauseFor(slug: string, stepIdx: number): boolean {
  return slug === "bank-recon" && stepIdx === 2;
}

const PAUSE_QUESTIONS: Record<string, string> = {
  "bank-recon":
    "I found a ₹12.4L credit on 22-May that doesn't match any book entry. Was this a customer receipt, an investor inflow, or a refund?",
};

/* Per-procedure assumptions in first-person Riko voice. Surfaced in
   the chat Done state BEFORE deliverables — the Rillet pattern of
   stating what was assumed before showing the numbers.
   Borrowed from rillet.com/product/aura-ai output structure. */
const PROCEDURE_ASSUMPTIONS: Record<string, string[]> = {
  "monthly-mis": [
    "I treated all ledgers under primary_group = 'Direct Expenses' as COGS for the GM calculation.",
    "I excluded 7 cancelled vouchers (is_cancelled = true).",
    "I classified marketing spend by ledger-name pattern match — three new ledgers this month I'm flagging for your review.",
  ],
  "monthly-receivables-dunning": [
    "I aged invoices using due_date — not invoice_date — to match how your contracts settle.",
    "I excluded 4 parties on contractual hold (Yogesh marked them last month).",
    "I drafted reminders in your configured 'Friendly' tone; the 90+ bucket escalates to 'Final' automatically.",
  ],
  "gstr-2b-recon": [
    "I matched on GSTIN + invoice number first, then fuzzy-matched the remainder by date + amount within ₹100 tolerance.",
    "I excluded 2 self-invoices (reverse charge) from the match — these need a separate eligibility check.",
    "Vendor names with ≤80% string similarity I flagged as partial match rather than auto-match.",
  ],
  "bank-recon": [
    "I matched on UTR first, then date + amount within ₹1 tolerance.",
    "I treated bank charges under ₹500 as auto-postable without your approval.",
    "Unexplained credits over ₹5L I escalated for your call instead of guessing the contra entry.",
  ],
  "monthly-payables": [
    "I sized the suggested batch to keep your HDFC balance above the ₹10L floor you set last quarter.",
    "I prioritised MSME-registered vendors per the MSME Development Act (max 45-day window).",
    "Bills without GRN reference I excluded from auto-batch — they need a separate three-way match.",
  ],
  "voucher-proposal": [
    "I matched parties using fuzzy name + GSTIN; the unmatched ones I flagged rather than guessed.",
    "I applied your default expense ledgers per vendor category — overrides need your one-click confirm.",
    "I read OCR confidence per field; anything below 92% I flagged for your review.",
  ],
  "daily-founder-briefing": [
    "I picked the top 3 actions by combining $-impact, urgency, and your historical accept-rate on similar proposals.",
    "Cash position uses the live HDFC + ICICI snapshot from 6 AM IST — does not include intraday inflows after that.",
    "Runway is derived from the trailing-30d burn — single-month spikes (like Holi Edition launch) are smoothed by 30%.",
  ],
  "reorder-recommendations": [
    "I used 90-day rolling sell-through, not 30-day. The Holi launch made 30d unrepresentative for SKUs in the same channel.",
    "Safety stock floor = 7d per your Operations config. Anything ≤ 7d safety margin against the vendor lead time got flagged.",
    "Vendor lead times come from voucher history — average days from PO creation to receipt voucher for that supplier.",
    "Supplier ranking weighs price 40% · on-time delivery 35% · payment terms 25%. Premium options win when reliability matters more at current cover.",
  ],
  "dead-stock-liquidation": [
    "Dead-stock threshold = 90 days no movement (your default). 6 SKUs qualified out of 32 active.",
    "Recovery estimates use marketplace conversion rates from your last Holi campaign (4.2% click-to-buy at 40% off).",
    "Bundle recommendations matched dead-stock SKUs to top-sellers by customer-segment overlap and complementary use-case.",
    "Donation route considered for every dead-stock SKU — recommended only when the 30% tax benefit beats expected liquidation cash.",
  ],
  "top-customer-health-scan": [
    "I ranked customers by revenue over the 90d lookback, not all-time LTV — short cadence shifts show up faster this way.",
    "Churn risk uses last-purchase-date relative to each customer's own median order cadence, not a survival model. Good enough for the top-20; would change for the full book.",
    "Suggested actions are heuristic, not optimised. I draft them assuming you'll review and override anything that feels off.",
  ],
  "weekly-sales-pulse": [
    "I treated Friday 5 PM IST as the snapshot moment — orders posted after that don't show in this week's pulse.",
    "Anomalies flagged use a 15% WoW threshold — single-week spikes from things like Holi Edition launches aren't smoothed.",
    "Top-5-customers ranks by revenue THIS WEEK only, not all-time — so a one-off big order can land a customer in the top 5.",
  ],
  "channel-performance-memo": [
    "I classified channels using the existing CHANNEL_LEDGER_PATTERNS map. Three new ledgers this month I'm flagging in the ASSUMPTIONS tab.",
    "Marketplace commissions are netted out of revenue (shown gross-to-net), not surfaced as a separate cost line — matches how Nykaa and Amazon settlement statements read.",
    "CAC payback by channel uses trailing-3-month customer-acquisition cost averaged with the channel's median LTV. Single-month outliers are smoothed.",
  ],
  "sales-forecast-update": [
    "Forecast baseline is the trailing-3-month average plus a 5% growth assumption. Adjust the assumption in the ASSUMPTIONS tab if your plan reads differently.",
    "Variance attribution is heuristic — I assign the gap to channel / SKU / customer based on which moved most against expectation, not a regression.",
    "Single-month spikes (Holi Edition, festive bumps) are smoothed by 30% so they don't distort the trailing baseline going forward.",
  ],
};

function buildAssumptionsForSlug(slug: string): string[] {
  return (
    PROCEDURE_ASSUMPTIONS[slug] ?? [
      "I worked from the latest Tally sync; any voucher posted after the sync isn't reflected here.",
      "I excluded cancelled vouchers (is_cancelled = true) from all calculations.",
    ]
  );
}

export function useChatProcedureJob(
  spec: ChatProcedureSpec,
): UseChatProcedureJobReturn {
  const procedure = useMemo(() => getProcedure(spec.slug) ?? null, [spec.slug]);

  const [state, setState] = useState<ChatProcedureState>("confirm");
  const [currentStepIndex, setCurrentStepIndex] = useState(-1);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);

  /** Stable id for the synthesised job. Generated on first start. */
  const jobIdRef = useRef<string | null>(null);
  /** Mutable steps array — we mutate locally then upsert into shared. */
  const stepsRef = useRef<JobStepTrace[]>([]);
  /** Cancellation flag for pending step timers. */
  const cancelledRef = useRef(false);

  /** Synthesise the initial Job object (all steps pending). */
  const buildInitialJob = (procedure: Procedure): Job => ({
    id: jobIdRef.current ?? `job-chat-${Date.now()}`,
    procedure_slug: procedure.slug,
    procedure_name: procedure.name,
    client_name: spec.company,
    status: "in_progress",
    age: "just now",
    triggered_by: "user",
    preview: `${procedure.name} for ${spec.period}…`,
    deliverables: [],
    locked: false,
    steps: procedure.step_plan.map<JobStepTrace>((s) => ({
      step_key: s.step_key,
      title: s.title,
      state: "pending",
    })),
  });

  /** Synthesise the mock deliverables for the done state. */
  const buildDeliverables = (procedure: Procedure) =>
    procedure.output_schema.map((o, i) => ({
      key: o.key,
      label: o.label,
      filename: `${spec.company.replace(/\s+/g, "-")}-${procedure.slug}-${spec.period.replace(/\s+/g, "-")}.${o.type}`,
      type: o.type,
      size_kb: 80 + i * 40,
    }));

  const start = () => {
    if (!procedure || state !== "confirm") return;
    cancelledRef.current = false;
    jobIdRef.current = `job-chat-${Date.now()}`;
    const job = buildInitialJob(procedure);
    stepsRef.current = [...job.steps];
    upsertChatJob(job);
    setState("working");
    setCurrentStepIndex(0);
    advanceStep(0, job);
  };

  /** Recursively schedule the next step. */
  const advanceStep = (idx: number, jobAtStart: Job) => {
    if (cancelledRef.current || !procedure) return;
    if (idx >= stepsRef.current.length) {
      // All done — finalise the Job. Synthesise first-person
      // assumptions per the Rillet pattern (Assumptions block at top).
      const finalJob: Job = {
        ...jobAtStart,
        status: "ready_for_review",
        steps: stepsRef.current.map((s) => ({ ...s, state: "done" })),
        deliverables: buildDeliverables(procedure),
        assumptions: buildAssumptionsForSlug(procedure.slug),
        preview: `Delivered ${procedure.name} for ${spec.period}.`,
      };
      upsertChatJob(finalJob);
      setState("done");
      setCurrentStepIndex(-1);
      return;
    }

    // Mark current step as in_flight
    stepsRef.current = stepsRef.current.map((s, i) =>
      i === idx ? { ...s, state: "in_flight" } : s,
    );
    upsertChatJob({ ...jobAtStart, steps: [...stepsRef.current] });
    setCurrentStepIndex(idx);

    window.setTimeout(() => {
      if (cancelledRef.current) return;
      // Pause for needs_attention if applicable
      if (shouldPauseFor(spec.slug, idx)) {
        const q = PAUSE_QUESTIONS[spec.slug] ?? "Need your input to continue.";
        stepsRef.current = stepsRef.current.map((s, i) =>
          i === idx ? { ...s, state: "done" } : s,
        );
        const pausedJob: Job = {
          ...jobAtStart,
          status: "needs_attention",
          steps: [...stepsRef.current],
          pending_question: q,
          preview: q,
        };
        upsertChatJob(pausedJob);
        setPendingQuestion(q);
        setState("needs_attention");
        setCurrentStepIndex(idx);
        return;
      }
      // Otherwise mark done and advance
      stepsRef.current = stepsRef.current.map((s, i) =>
        i === idx ? { ...s, state: "done" } : s,
      );
      const progressJob: Job = {
        ...jobAtStart,
        steps: [...stepsRef.current],
      };
      upsertChatJob(progressJob);
      advanceStep(idx + 1, progressJob);
    }, stepDelay());
  };

  const resumeWithAnswer = (_answer: string) => {
    if (!procedure || state !== "needs_attention") return;
    setPendingQuestion(null);
    setState("working");
    // Resume from the step AFTER the paused one
    const resumeIdx = currentStepIndex + 1;
    setCurrentStepIndex(resumeIdx);
    const currentJob = _chatJobs.find((j) => j.id === jobIdRef.current);
    if (!currentJob) return;
    const resumedJob: Job = {
      ...currentJob,
      status: "in_progress",
      pending_question: undefined,
    };
    upsertChatJob(resumedJob);
    advanceStep(resumeIdx, resumedJob);
  };

  const reset = () => {
    cancelledRef.current = true;
    setState("confirm");
    setCurrentStepIndex(-1);
    setPendingQuestion(null);
    jobIdRef.current = null;
    stepsRef.current = [];
  };

  // Cancel timers on unmount
  useEffect(() => {
    return () => {
      cancelledRef.current = true;
    };
  }, []);

  const job = jobIdRef.current
    ? _chatJobs.find((j) => j.id === jobIdRef.current) ?? null
    : null;

  return {
    procedure,
    state,
    job,
    currentStepIndex,
    pendingQuestion,
    start,
    resumeWithAnswer,
    reset,
  };
}
