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
      // All done — finalise the Job
      const finalJob: Job = {
        ...jobAtStart,
        status: "ready_for_review",
        steps: stepsRef.current.map((s) => ({ ...s, state: "done" })),
        deliverables: buildDeliverables(procedure),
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
