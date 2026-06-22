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
import {
  fetchLiveBriefing,
  registerLiveBriefing,
  liveBriefingAssumptions,
  liveBriefingKeyResults,
  liveBriefingSummary,
  resolveLiveCompany,
  type LiveBriefing,
} from "./founder-briefing-live";
import {
  fetchLiveMis,
  registerLiveMis,
  liveMisAssumptions,
  liveMisKeyResults,
  liveMisSummary,
  type LiveMis,
} from "./mis-live";
import {
  computeCashRunwayLive,
  registerLiveRunway,
  liveRunwayAssumptions,
  liveRunwayKeyResults,
  liveRunwaySummary,
  type CashRunwayLive,
} from "./cash-runway-live";
import {
  fetchLiveGstr1,
  registerLiveGstr1,
  liveGstr1Assumptions,
  liveGstr1KeyResults,
  liveGstr1Summary,
  getGstr1PickedPeriod,
  type LiveGstr1,
} from "./gstr1-live";
import {
  fetchLiveGstr2b,
  registerLiveGstr2b,
  liveGstr2bAssumptions,
  liveGstr2bKeyResults,
  liveGstr2bSummary,
  getGstr2bPickedPeriod,
  type LiveGstr2b,
} from "./gstr2b-live";
import { fetchLiveTopCustomerHealth } from "./top-customer-health-live";
import { fetchLiveReceivablesDunning } from "./receivables-dunning-live";
import { fetchLiveGstr3b } from "./gstr3b-live";
import {
  registerLiveProcedure,
  liveProcedureAssumptions,
  liveProcedureKeyResults,
  liveProcedureSummary,
  type LiveProcedureResult,
} from "./live-procedure";
import {
  runMisSpec,
  registerLiveMisReport,
  liveMisReportAssumptions,
  liveMisReportKeyResults,
  liveMisReportSummary,
} from "./mis-engine";
import { decomposeMisRequest } from "./mis-decompose";
import { parseReportPeriod, type ReportPeriodRange } from "./period-utils";
import type { LiveMisReport } from "./mis-spec";

/* ─── Live data hook-in (Daily Founder Briefing + Monthly MIS) ───
   When live mode is configured (EC2), these runs fetch REAL figures
   from the AWS backend in parallel with the step animation — the
   MIS additionally gets DeepSeek R1 management commentary through
   POST /chat/bedrock-chat. The finished job carries the data and
   the doc renders real numbers. Resolves null on Vercel / any
   failure → simulated fallback.                                     */

type LiveRun =
  | { kind: "briefing"; data: LiveBriefing }
  | { kind: "mis"; data: LiveMis }
  | { kind: "mis-report"; data: LiveMisReport }
  | { kind: "runway"; data: CashRunwayLive }
  | { kind: "gstr1"; data: LiveGstr1 }
  | { kind: "gstr2b"; data: LiveGstr2b }
  | { kind: "generic"; data: LiveProcedureResult };

/** Fallback report period (current Indian FY) when the launch names none. */
function currentFyPeriod(): ReportPeriodRange {
  const now = new Date();
  const y = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return (
    parseReportPeriod(`FY ${y}-${String((y + 1) % 100).padStart(2, "0")}`) ?? {
      label: `FY ${y}`,
      start: new Date(y, 3, 1),
      end: new Date(y + 1, 2, 31),
      kind: "fy" as const,
    }
  );
}

/** Turn the cash-runway intake choices into the lever overrides the
 *  computation accepts. Absent answers fall back to the defaults inside
 *  computeCashRunwayLive, so Skip = today's behaviour. */
function parseRunwayLevers(
  answers?: Record<string, string | string[]>,
): { hires?: number; ctcPerHire?: number; priceIncreasePct?: number } | undefined {
  if (!answers) return undefined;
  const pick = (k: string): string | undefined => {
    const v = answers[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const digits = (s: string): number => Number(s.replace(/[^\d]/g, "")) || 0;
  const out: { hires?: number; ctcPerHire?: number; priceIncreasePct?: number } = {};
  const h = pick("rw_hires");
  if (h != null) out.hires = /\bno\b/i.test(h) ? 0 : digits(h);
  const c = pick("rw_ctc");
  if (c != null && digits(c) > 0) out.ctcPerHire = digits(c);
  const p = pick("rw_price");
  if (p != null) out.priceIncreasePct = /\bno\b/i.test(p) ? 0 : digits(p);
  return Object.keys(out).length ? out : undefined;
}

/** Turn the founder's intake DECISIONS into honest first-person lines
 *  describing how the run used them, appended to the done-state
 *  assumptions. This is what makes every procedure's wizard functional
 *  (not just cash-runway, whose levers feed the live computation): the
 *  "Here's what I assumed" block reflects exactly what you picked. Keys
 *  match CONTEXTUAL_QUESTIONS in procedure-intake-wizard.tsx. The rw_*
 *  runway levers are owned by liveRunwayAssumptions, so they're skipped
 *  here to avoid double-stating. Plain "confirm" slots (period/company)
 *  aren't decisions, so they produce no line. */
function intakeAssumptions(
  answers?: Record<string, string | string[]>,
): string[] {
  if (!answers) return [];
  const str = (k: string): string => {
    const v = answers[k];
    return (Array.isArray(v) ? v[0] : v) ?? "";
  };
  const arr = (k: string): string[] => {
    const v = answers[k];
    return Array.isArray(v) ? v : v ? [v] : [];
  };
  const lines: string[] = [];

  const channels = arr("channels");
  if (channels.length) {
    const skipped = ["WhatsApp", "Email", "SMS"].filter((c) => !channels.includes(c));
    lines.push(
      `You picked ${channels.join(" + ")} — I drafted on those approved templates only${skipped.length ? `, leaving ${skipped.join(" / ")} out` : ""}.`,
    );
  }
  const msme = str("msme");
  if (msme)
    lines.push(
      /yes/i.test(msme)
        ? "You asked me to clear MSME 45-day dues first, so those sort to the top ahead of plain due-date order."
        : "You chose strict due-date order, so MSME dues aren't prioritised separately this run.",
    );
  const scope = str("scope");
  if (scope)
    lines.push(
      /multiple|consolidat/i.test(scope)
        ? "You're reconciling multiple GSTINs, so I consolidated across your registrations."
        : "Single-GSTIN scope, so I didn't consolidate across registrations.",
    );
  const tolerance = str("tolerance");
  if (tolerance) {
    const t = /strict/i.test(tolerance)
      ? "exact to the paisa"
      : /loose/i.test(tolerance)
      ? "within ₹1,000"
      : "within ₹100";
    lines.push(`I auto-matched invoices ${t} and flagged the rest for your eye.`);
  }
  const unmatched = str("unmatched");
  if (unmatched)
    lines.push(
      /propose|corrective|voucher/i.test(unmatched)
        ? "For unmatched lines I drafted corrective vouchers for review — anything over ₹5L I left for you to decide first."
        : "For unmatched lines I only flagged them — I didn't draft any vouchers.",
    );
  const rcm = str("rcm");
  if (rcm)
    lines.push(
      /yes/i.test(rcm)
        ? "You confirmed reverse-charge this period, so I added RCM to output tax and ITC separately."
        : "No reverse-charge this period, so RCM is left out of the summary.",
    );
  const form16a = str("form16a");
  if (form16a)
    lines.push(
      /yes/i.test(form16a)
        ? "You asked for Form 16A too, so I batched a certificate per deductee alongside the return."
        : "Return only — I didn't generate Form 16A certificates this run.",
    );
  const lead = arr("lead");
  if (lead.length) lines.push(`I led your brief with ${lead.join(", then ")}.`);
  const action = str("action");
  if (action)
    lines.push(
      /yes/i.test(action)
        ? "Each customer carries my recommended next move — call, discount, upsell or hold."
        : "Ranking only — I left the next-action column off this run.",
    );

  return lines;
}

function startLiveRunFetch(
  slug: string,
  period?: string,
  answers?: Record<string, string | string[]>,
  prompt?: string,
): Promise<LiveRun | null> | null {
  if (slug === "daily-founder-briefing") {
    return fetchLiveBriefing()
      .then((d): LiveRun | null => (d ? { kind: "briefing", data: d } : null))
      .catch(() => null);
  }
  if (slug === "monthly-mis") {
    // Prompt-tailored MIS: decompose the launch text into a spec (constrained to
    // the capability map), run it, and carry any unbacked cuts honestly. The
    // period is parsed deterministically; falls back to the current FY.
    return (async (): Promise<LiveRun | null> => {
      const company = await resolveLiveCompany();
      if (!company) return null;
      const fallback = parseReportPeriod(period ?? "") ?? currentFyPeriod();
      const { spec, unsupported } = await decomposeMisRequest(prompt || period || "MIS", fallback);
      const report = await runMisSpec(spec, company);
      report.unsupported = [...unsupported, ...report.unsupported];
      return { kind: "mis-report", data: report };
    })().catch(() => null);
  }
  if (slug === "cash-runway-scenarios") {
    return computeCashRunwayLive(parseRunwayLevers(answers))
      .then((d): LiveRun | null => (d ? { kind: "runway", data: d } : null))
      .catch(() => null);
  }
  if (slug === "gstr-1-outward-prep") {
    // Month comes from the confirm-card picker (module-level store); null
    // falls back to the company's latest month with sales.
    return fetchLiveGstr1(getGstr1PickedPeriod())
      .then((d): LiveRun | null => (d ? { kind: "gstr1", data: d } : null))
      .catch(() => null);
  }
  if (slug === "gstr-2b-recon") {
    // Books/ITC side from the purchase register; the portal-2B match stays NA.
    return fetchLiveGstr2b(getGstr2bPickedPeriod())
      .then((d): LiveRun | null => (d ? { kind: "gstr2b", data: d } : null))
      .catch(() => null);
  }
  if (slug === "top-customer-health-scan") {
    return fetchLiveTopCustomerHealth(period)
      .then((d): LiveRun | null => (d ? { kind: "generic", data: d } : null))
      .catch(() => null);
  }
  if (slug === "monthly-receivables-dunning") {
    return fetchLiveReceivablesDunning(period)
      .then((d): LiveRun | null => (d ? { kind: "generic", data: d } : null))
      .catch(() => null);
  }
  if (slug === "gstr-3b-summary-prep") {
    return fetchLiveGstr3b(period)
      .then((d): LiveRun | null => (d ? { kind: "generic", data: d } : null))
      .catch(() => null);
  }
  return null;
}

/** Skills that render live data ONLY — no simulated fallback exists. */
const LIVE_ONLY_SLUGS = new Set(["daily-founder-briefing", "monthly-mis", "cash-runway-scenarios", "gstr-1-outward-prep", "gstr-2b-recon"]);

const safeName = (s: string) => s.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "");

/** Deliverable filenames carry the REAL company + reporting period. */
function liveFilenames(job: Job, companyName: string, anchorLabel: string | null): Job["deliverables"] {
  const period = safeName(anchorLabel ?? job.period ?? "report");
  return job.deliverables.map((d) => ({
    ...d,
    filename: `${safeName(companyName)}-${job.procedure_slug}-${period}.${d.type}`,
  }));
}

/** Stamp the REAL selected live company onto a finished job that has no
 *  live-data run of its own (top-customer-health-scan, month-end-close,
 *  the draft/send skills, …). The live-data slugs already carry the
 *  right company via run.data.companyName; this covers everything else
 *  so the Done card text and deliverable filenames never show the
 *  procedure's static mock company ("Bandra Soap") while the user is
 *  actually viewing a different company. Resolves to null when live mode
 *  is off (pure Vercel demo) — then the static spec company is kept. */
function stampLiveCompany(job: Job, companyName: string | null): Job {
  if (!companyName || companyName === job.client_name) return job;
  return {
    ...job,
    client_name: companyName,
    deliverables: liveFilenames(job, companyName, null),
  };
}

function applyLiveRun(job: Job, run: LiveRun | null): Job {
  if (!run) {
    if (LIVE_ONLY_SLUGS.has(job.procedure_slug)) {
      // No simulated stand-in: the job says plainly that no live data
      // was available, and the document renders the same notice.
      return {
        ...job,
        assumptions: [
          "This skill renders live data only. This deployment isn't connected to the live data plane (or the read failed mid-run), so this run carries no figures — nothing simulated is shown in their place.",
        ],
        key_results: undefined,
        summary_paragraph: undefined,
      };
    }
    return job;
  }
  if (run.kind === "briefing") {
    registerLiveBriefing(job.id, run.data);
    return {
      ...job,
      client_name: run.data.companyName,
      deliverables: liveFilenames(job, run.data.companyName, run.data.anchorLabel),
      summary_paragraph: liveBriefingSummary(run.data),
      key_results: liveBriefingKeyResults(run.data),
      assumptions: liveBriefingAssumptions(run.data),
    };
  }
  if (run.kind === "runway") {
    registerLiveRunway(job.id, run.data);
    return {
      ...job,
      client_name: run.data.companyName,
      deliverables: liveFilenames(job, run.data.companyName, null),
      summary_paragraph: liveRunwaySummary(run.data),
      key_results: liveRunwayKeyResults(run.data),
      assumptions: liveRunwayAssumptions(run.data),
    };
  }
  if (run.kind === "gstr1") {
    registerLiveGstr1(job.id, run.data);
    return {
      ...job,
      client_name: run.data.companyName,
      // The picked month becomes the job's period — the card, board and
      // filenames all show the real reporting month, not the static default.
      period: run.data.periodLabel,
      deliverables: liveFilenames(job, run.data.companyName, run.data.periodLabel),
      summary_paragraph: liveGstr1Summary(run.data),
      key_results: liveGstr1KeyResults(run.data),
      assumptions: liveGstr1Assumptions(run.data),
    };
  }
  if (run.kind === "gstr2b") {
    registerLiveGstr2b(job.id, run.data);
    return {
      ...job,
      client_name: run.data.companyName,
      period: run.data.periodLabel,
      deliverables: liveFilenames(job, run.data.companyName, run.data.periodLabel),
      summary_paragraph: liveGstr2bSummary(run.data),
      key_results: liveGstr2bKeyResults(run.data),
      assumptions: liveGstr2bAssumptions(run.data),
    };
  }
  if (run.kind === "generic") {
    registerLiveProcedure(job.id, run.data);
    return {
      ...job,
      client_name: run.data.companyName,
      period: run.data.anchorLabel ?? job.period,
      deliverables: liveFilenames(job, run.data.companyName, run.data.anchorLabel),
      summary_paragraph: liveProcedureSummary(run.data),
      key_results: liveProcedureKeyResults(run.data),
      assumptions: liveProcedureAssumptions(run.data),
    };
  }
  if (run.kind === "mis-report") {
    registerLiveMisReport(job.id, run.data);
    return {
      ...job,
      client_name: run.data.companyName,
      period: run.data.spec.period.label,
      deliverables: liveFilenames(job, run.data.companyName, run.data.spec.period.label),
      summary_paragraph: liveMisReportSummary(run.data),
      key_results: liveMisReportKeyResults(run.data),
      assumptions: liveMisReportAssumptions(run.data),
    };
  }
  registerLiveMis(job.id, run.data);
  return {
    ...job,
    client_name: run.data.companyName,
    deliverables: liveFilenames(job, run.data.companyName, run.data.anchorLabel),
    summary_paragraph: liveMisSummary(run.data),
    key_results: liveMisKeyResults(run.data),
    assumptions: liveMisAssumptions(run.data),
  };
}

export type ChatProcedureState = "confirm" | "working" | "done" | "needs_attention";

export interface ChatProcedureSpec {
  slug: string;
  period: string;
  company: string;
  /** Counterparty named in the launching command ("...for Buy More") —
   *  overrides the procedure's static party slot in the intake wizard so
   *  the clicked/typed party flows through instead of a hardcoded default. */
  party?: string;
  /** The raw launch command — for monthly-mis this is decomposed into a
   *  tailored MisSpec (e.g. "MIS with month-on-month revenue and top customers
   *  each month"). Absent → the default MIS preset. */
  prompt?: string;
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

/* ─── Spawn a procedure run WITHOUT chat ─────────────────────────
   The Library "Start" button (and any non-chat launcher) used to be a
   no-op that just navigated to the board. This drives the SAME job
   lifecycle the chat ChatProcedureLaunch does — in_progress → animate
   the step_plan → ready_for_review with deliverables + assumptions —
   but against the shared store directly (no React hook), so a caller
   can spawn a job and open it, and the kanban / job detail (which
   subscribe via useChatJobsList) animate it through to the output.
   Returns the new job id. Runs straight to done (no needs_attention
   pause) so the flow always reaches the deliverables.                */
export function spawnProcedureJob(spec: ChatProcedureSpec): string {
  const procedure = getProcedure(spec.slug);
  if (!procedure) return "";
  const company = spec.company;
  const period = spec.period;
  // Stable id keyed by slug+company+period so re-running the same
  // procedure for the same period refreshes that one job instead of
  // spawning a duplicate card (previously keyed by Date.now()).
  const key = `${spec.slug}-${company}-${period}`.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const id = `job-run-${key}`;
  const steps: JobStepTrace[] = procedure.step_plan.map((s) => ({
    step_key: s.step_key,
    title: s.title,
    state: "pending",
  }));
  const deliverables = procedure.output_schema.map((o, i) => ({
    key: o.key,
    label: o.label,
    filename: `${company.replace(/\s+/g, "-")}-${procedure.slug}-${period.replace(/\s+/g, "-")}.${o.type}`,
    type: o.type,
    size_kb: 80 + i * 40,
  }));
  const base: Job = {
    id,
    procedure_slug: procedure.slug,
    procedure_name: procedure.name,
    client_name: company,
    period,
    status: "in_progress",
    age: "just now",
    triggered_by: "user",
    preview: `${procedure.name} · ${period}…`,
    deliverables: [],
    locked: false,
    steps,
  };
  upsertChatJob(base);
  const livePromise = startLiveRunFetch(procedure.slug, spec.period, undefined, spec.prompt);

  // If a step_plan is missing (some procedures declare none), still
  // finalise so the job reaches output rather than hanging.
  let idx = 0;
  const run = () => {
    if (idx >= steps.length) {
      const done: Job = {
        ...base,
        status: "ready_for_review",
        steps: steps.map((s) => ({ ...s, state: "done" })),
        deliverables,
        assumptions: buildAssumptionsForSlug(procedure.slug),
        preview: `Delivered ${procedure.name} · ${period}.`,
      };
      const stampThenUpsert = () =>
        resolveLiveCompany()
          .then((c) => upsertChatJob(stampLiveCompany(done, c?.name ?? null)))
          .catch(() => upsertChatJob(done));
      if (livePromise) {
        livePromise.then((live) => {
          if (live) upsertChatJob(applyLiveRun(done, live));
          else stampThenUpsert();
        });
      } else {
        stampThenUpsert();
      }
      return;
    }
    steps[idx] = { ...steps[idx], state: "in_flight" };
    upsertChatJob({ ...base, steps: [...steps] });
    window.setTimeout(() => {
      steps[idx] = { ...steps[idx], state: "done" };
      upsertChatJob({ ...base, steps: [...steps] });
      idx += 1;
      window.setTimeout(run, 90);
    }, stepDelay());
  };
  window.setTimeout(run, 250);
  return id;
}

/** Reset the chat-spawned job store — used by the demo "Reset" control
 *  so a run-through can be replayed cleanly. */
export function clearChatJobs(): void {
  _chatJobs.length = 0;
  notify();
}

/** Banking demo (A1): run the CC/OD Stock & Book-Debt Statement.
 *  Immediately adds (1) a ready-for-review deliverable and (2) a
 *  needs-attention approval item "Submit June stock & book-debt
 *  statement to ICICI?". Returns the deliverable job id. */
export function runStockBookDebtStatement(company: string, period: string): string {
  // Stable ids keyed by company+period so clicking "Run" repeatedly
  // REFRESHES the same deliverable + approval pair instead of piling up
  // duplicate cards on the board (these were previously keyed by
  // Date.now(), so every click created a new pair).
  const key = `${company}-${period}`.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const deliverableId = `job-icici-stmt-${key}`;
  upsertChatJob({
    id: deliverableId,
    procedure_slug: "icici-stock-book-debt",
    procedure_name: "CC/OD Stock & Book-Debt Statement",
    client_name: company,
    period,
    status: "ready_for_review",
    age: "just now",
    triggered_by: "user",
    preview: "Drawing power ₹1.82Cr vs ₹2Cr limit · ICICI format · ready to submit.",
    deliverables: [
      {
        key: "stock_statement",
        label: "ICICI Stock & Book-Debt Statement",
        filename: `${company.replace(/\s+/g, "-")}-ICICI-Stock-BookDebt-${period.replace(/\s+/g, "-")}.xlsx`,
        type: "xlsx",
        size_kb: 96,
      },
    ],
    summary_paragraph:
      "Drawing power is ₹1.82Cr against the ₹2Cr CC limit (₹18L headroom). Paid stock contributes ₹55L and eligible (<90-day) book debts ₹1.27Cr, after the standard 25% margin. ₹38L of book debt is approaching 90 days; once it ages out, DP falls to ₹1.54Cr.",
    key_results: [
      { label: "Drawing power", value: "₹1.82Cr" },
      { label: "Sanctioned limit", value: "₹2.00Cr" },
      { label: "Headroom", value: "₹18L" },
    ],
    assumptions: buildAssumptionsForSlug("icici-stock-book-debt"),
    locked: false,
    steps: [],
  });
  upsertChatJob({
    id: `job-icici-appr-${key}`,
    procedure_slug: "icici-stock-book-debt",
    procedure_name: "CC/OD Stock & Book-Debt Statement",
    client_name: company,
    period,
    status: "needs_attention",
    age: "just now",
    triggered_by: "user",
    preview: "Statement ready in ICICI format. Your sign-off needed before it goes to the bank.",
    pending_question: "Submit June stock & book-debt statement to ICICI?",
    deliverables: [],
    locked: false,
    steps: [],
  });
  return deliverableId;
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

/** Broadcast the chat procedure's lifecycle so the desktop Result
 *  panel can resolve from "running" to a real done state instead of
 *  staying frozen on "running" (Tier 0 polish). Module-scoped so a
 *  remounted panel can read the last state. */
export interface ChatProcStateDetail {
  state: "working" | "needs_attention" | "done" | "idle";
  procedureName: string;
  period: string;
  deliverableCount: number;
  jobId: string | null;
}
function emitProcState(detail: ChatProcStateDetail) {
  try {
    window.dispatchEvent(
      new CustomEvent("riko:chat-procedure-state", { detail }),
    );
  } catch {
    /* ignore */
  }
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
  "month-end-close": [
    "I built the calendar backwards from the statutory anchors — TDS 7th, GSTR-1 11th, PF/ESI 15th, GSTR-3B 20th — and treated your T+5 target as the firm's own SLA, not law.",
    "An item shows green only when its tie-out is green (bank rec zero/explained, control = sub-ledger, registers = books) — not when someone marked it done.",
    "I don't post JEs or lock the period — those stay human actions; I track and chase.",
  ],
  "ca-review-signoff": [
    "I drafted the facts layer only — what traced, what tied, what didn't. Opinion and qualification wording stay with the CA.",
    "The UDIN field is blank by design: the CA generates it on udin.icai.org (18 digits, within 60 days of signing) and I log what they bring back. I never create one.",
    "Maker ≠ checker: I checked that the pack's preparer is not its reviewer.",
  ],
  "customer-statement": [
    "Balances are per OUR books as of the last Tally sync — the statement says so and invites the party to flag mismatches.",
    "I verified the statement foots and the closing equals the Outstanding screen figure before rendering; if they disagreed I would have stopped.",
    "Neutral facts only — no interest lines (your terms don't define any) and no demand language; the covering message uses an approved template.",
  ],
  "cash-runway-scenarios": [
    "Runway = available cash ÷ average net burn over the trailing 3 months — directional, not a forecast; one large settlement moves it by a week-plus.",
    "Hires are costed at full CTC (employer PF + statutory load) from joining month, not take-home.",
    "Scenarios are independent unless you asked me to combine them; the combined case is labelled separately.",
  ],
  "cma-data-prep": [
    "I used the standard six-statement CMA working with Tandon method II operative (borrower margin = 25% of total current assets); method I is shown alongside.",
    "Projections tie to your actuals except the creditor-days break, which is flagged with its reason on the sheet.",
    "Indicative throughout — your bank's CMA template and the sanction letter govern.",
  ],
  "monthly-mis": [
    "I treated all ledgers under primary_group = 'Direct Expenses' as COGS for the GM calculation.",
    "I excluded 7 cancelled vouchers.",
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
  /* ─── Light internal-document procedures (Addendum D / Phase 2) ─── */
  "draft-call-script": [
    "I read the last 90 days of contact history — anything older I weighted lower. If the relationship had a big moment 6 months ago, I'd miss the texture of it; flag me to look further back if needed.",
    "Talking points assume a collection-leaning conversation. If the call is about dispute resolution or commercial terms, hit Edit details and I'll redraft.",
    "The opener is built from this party's payment history and the contact Riko has logged with them, so it stays specific, not corporate. Review the first line before dialling; it's the highest-leverage sentence.",
  ],
  "meeting-prep-brief": [
    "I treated the last 90 days as the relevant window. Quarterly review meetings benefit from the longer arc; switch to 12m lookback in Edit details if you want history.",
    "I included open invoices + disputes because they're the elephant in the room. If the meeting is purely relationship-building, you may want to omit that section before sharing externally.",
    "Suggested topics are ordered by likely-strategic-value, not by urgency. The 'asks' section is what I'd raise if I were you — feel free to delete or reorder.",
  ],
  "schedule-follow-up": [
    "Follow-up date defaults to 3 working days out, skipping weekends. Festival dates aren't auto-skipped — verify if you're scheduling around Holi or Diwali.",
    "Owner defaults to you. If this should land with Sunil or the AM, change the Owner field in Edit details.",
    "I don't sync to your calendar app yet (no calendar integration in v1). The note + summary are for your records and team alignment; you'll still need to add the calendar block manually.",
  ],
  "customer-health-snapshot": [
    "Churn risk score uses last-purchase-date relative to this customer's median order cadence — not a survival model. Single-customer view, so the score is rougher than the Top-20 Health Scan.",
    "Suggested next action is one-shot heuristic, not optimised. I draft assuming you'll override anything that feels off — especially for top-tier customers where the relationship overrides the math.",
    "90-day lookback by default. For seasonal customers (festive-driven, B2B-bulk), the 90d window can miss patterns — bump to 12m in Edit details if relevant.",
  ],
  /* ─── Send-pipeline procedures (Addendum D / Phase 3) ─── */
  "send-single-reminder": [
    "I picked from approved templates only. WABA / DLT / Resend require provider-approved templates — I cannot draft free text without breaking the gateway.",
    "I scored against: aging bucket, reminder cycle, party tier, and context modifiers. Modifiers (promise-broken, festive, AM-changed) carry more weight than tone preference because the relationship signal is stronger than the bucket signal.",
    "If you want a different template, the runner-up is shown in the deliverable. You can also pick any approved template from the chooser before I send.",
    "Every send writes an audit record (template ID + variables + party + timestamp + delivery status) to satisfy GST / RBI scrutiny defence.",
  ],
  "send-bulk-reminders": [
    "I scored each party independently. Two parties with the same days-overdue can get different templates if their context modifiers differ — that's intentional.",
    "Channel defaults to WhatsApp with Email fallback if the party has no opted-in WhatsApp number. SMS only used when both fail.",
    "Parties with 'contractual hold' or 'distress' flags I excluded from the batch — they need handling outside auto-send. Listed separately in the RUNNERS-UP tab.",
    "The TEMPLATE PICKS tab shows the picked template per party with the score breakdown. RUNNERS-UP shows what I considered but ranked lower, so you can spot-check the logic.",
  ],
  "account-manager-handover-brief": [
    "I read 24 months of relationship history. Anything pre-Tally I can't see — if the relationship pre-dates your accounting system, mention that to the new AM before handing this over.",
    "Sensitivities I inferred from tone shifts in past threads (e.g. 'firm responses around payment terms'). These are observational, not psychometric — calibrate against your own read of the relationship.",
    "I kept the tone respectful to both AMs. The departing AM should review before this lands with the incoming AM to ensure I haven't missed nuance you'd add yourself.",
  ],
  /* ─── Addendum E procedures (GST / TDS / Bank Recon / Day Book / Reports) ─── */
  "gstr-3b-summary-prep": [
    "I claimed ITC only on invoices that matched GSTR-2B by GSTIN + invoice number + amount within ₹100. Partial matches I flagged for your review rather than auto-claiming.",
    "I excluded reverse-charge self-invoices from the ITC claim — they need a separate eligibility check that I don't run here.",
    "Refund position assumes the partial-match invoices resolve to full matches. If they don't, the refund drops; I called the worst-case in the RECON 2B vs 3B tab.",
    "Filing deadline I read from the portal calendar (currently 20th of following month for monthly filers). If you're on a different filing frequency, override in Edit details.",
  ],
  "gstr-1-outward-prep": [
    "I classified invoices into B2B / B2C / CDNR / Exports using the recipient's GSTIN-on-file. A B2C customer who later registers and gives you a GSTIN won't be reclassified for past invoices — those stay B2C as posted.",
    "HSN mapping uses your Tally item master's HSN field. Items without HSN I flagged in ASSUMPTIONS rather than guessing.",
    "Tie-out compares schedule totals back to the sales register. If your sales register includes inter-company / inter-godown transfers, they'd show up as a tie-out delta — that's expected and I noted it.",
  ],
  "vendor-gstin-validation": [
    "I called the GST portal master for each vendor GSTIN; that takes a moment per vendor so the skill is slower on first run than re-runs (results cache for 7 days).",
    "Mismatches I'd categorise as: format invalid (typo), portal status 'cancelled' (vendor lost registration), portal status 'active but different legal name' (probable wrong GSTIN entirely). Each gets a different suggested correction.",
    "I excluded composition-scheme vendors from ITC-eligibility checks — they're flagged separately. You can't claim ITC on their invoices regardless of GSTIN validity.",
  ],
  "quick-tds-return": [
    "Section-wise summary uses your Tally TDS ledger groupings. If you've posted TDS entries outside the TDS group, they won't show — flag in chat if so.",
    "PAN validation is format-only (10 chars, 4 letters + 5 digits + 1 letter). I can't verify against the Income Tax portal without the live integration — assume the live check happens at filing time.",
    "Section 194Q threshold tracking: I check the trailing 12-month cumulative spend per vendor. If a vendor crossed ₹50L in the period, I flag the section applicability (you may still be exempt under specific conditions).",
    "Form selection (24Q / 26Q / 27Q) follows your existing filing pattern. 24Q for salary TDS, 26Q for other resident payments, 27Q for non-residents. Override if your situation differs.",
  ],
  "batch-form-16a": [
    "Form 16A includes the deductor's TAN and the deductee's PAN. If either is missing or malformed, I skip that certificate and flag it — don't issue a partial Form 16A.",
    "Each certificate is generated per deductee per quarter. If a deductee was deducted under multiple sections (rare for 16A), I combine into one consolidated certificate.",
    "Dispatch via email is recommended over physical send — IT department prefers digital records since FY 2023-24. I generate a ZIP for download; physical send is a manual followup.",
  ],
  "quick-post-adjustments": [
    "Auto-post safety requires: UTR match + amount within ₹1 + party identified in last 90d of voucher history. Anything outside this triple-match I leave for your review.",
    "The auto-post floor is your config (default ₹5L). Change it in Edit details if this batch needs a different threshold — e.g., lower for end-of-month reconciliation.",
    "Bank charges under ₹500 are auto-postable per your default, but the AUTO_CHARGES rule may be OFF — surfaced in SKIPPED tab so you can decide globally vs per-batch.",
    "I won't auto-post anything that looks like a duplicate of an existing voucher (same party + amount + within 7 days). Those go to SKIPPED with the cross-reference.",
  ],
  "multi-bank-treasury": [
    "Balances are pulled at the moment of run — anything posted to a bank ledger after this timestamp won't reflect until the next snapshot. For intraday accuracy, re-run.",
    "Today's receipts include confirmed (UTR generated) only — pending receipts (cheques deposited but uncleared) sit in TODAY's payables-side as expected outflow against the bank balance.",
    "Week forecast leans on the receivables aging + payables schedule + recurring patterns. Single-week predictions are roughly accurate; don't extrapolate beyond.",
  ],
  "voucher-anomaly-scan": [
    "Duplicate detection: same party + amount within ±10% + within 7 days. Catches re-entry slips and double-postings, won't catch deliberately-split entries (those need a separate rule).",
    "Outlier detection uses rolling 90-day per-party mean with 2σ threshold. Brand-new parties (no history) get a heuristic threshold based on category instead.",
    "GST-gap check flags sales vouchers without CGST/SGST/IGST lines where the party is GSTIN-registered. Composition dealers may flag falsely — roadmap fix.",
    "I won't flag vouchers your team has already marked as 'reviewed' or 'expected unusual' (e.g., monthly inventory write-off). Override the suppression in Edit details if needed.",
  ],
  "report-consistency-audit": [
    "Delta threshold defaults to ₹25K. Lines below threshold I consider tie-out clean even with rounding gaps. Raise the threshold for board-level audits, lower for transaction-level reviews.",
    "When MIS and P&L diverge, I pick the source whose calculation is more rigorous for the specific line (inventory-driven lean MIS, accrual-driven lean P&L). Override in Edit details for a different default.",
    "I didn't run consistency against Cash Flow — that depends on Bank Recon being current, which it may not be at scan time. Re-run after Bank Recon closes for the period.",
  ],
  /* ─── Upload feature (Addendum F) ─── */
  "spreadsheet-import": [
    "I checked the filename against saved mapping templates first. If your file matched a known pattern (Nykaa Settlement, Amazon Sales, HDFC Statement, etc.) I auto-applied the saved mapping — saves you the column-mapping step.",
    "Fuzzy header matching uses Levenshtein + token overlap. 'Invoice No' / 'Invoice Number' / 'Inv #' / 'Bill No' all map to canonical `invoice_no`. If I had to guess on a low-confidence column, I flagged it for your confirmation before drafting.",
    "Date parsing tries DD/MM/YYYY first (Indian default). If a column has ambiguous values (e.g., 03/04/2026 could be 3 April or 4 March), I cross-check against other dates in the same file for consistency.",
    "Duplicate detection runs against the last 90 days of posted vouchers — same party + amount + date within ±7d. Stops you from double-posting if you re-uploaded a month-end report.",
    "If you toggled 'Save as template' during the confirmation step, the mapping is saved per-business per-source-pattern. Next month's file with a matching name auto-applies it.",
  ],
  "bank-statement-import": [
    "Bank layout detection scored your file against 7 saved templates (HDFC, ICICI, Axis, Kotak, SBI, BoB, Yes). Top match wins above 0.75 confidence. If nothing matched, I'd have asked you to pick or define a custom layout.",
    "Match logic: UTR first, then amount-within-₹1 + date-within-3d + party-in-history. Anything that needed a guess I left unmatched rather than drafting a low-confidence voucher.",
    "FIFO matching for receipts: oldest open invoice from the same party gets the credit first. Adjust the rule in Settings if you'd prefer matching by invoice-number-on-narration first.",
    "Bank charges under ₹500 I flagged but didn't auto-post — your AUTO_CHARGES rule defaults to OFF. Flip it on in Settings to have me handle them silently next time.",
    "Unmatched lines stay unmatched until you confirm the party or split. I don't try to guess a new party from narration alone — too easy to mis-classify.",
  ],
  "bulk-invoice-extraction": [
    "Each file ran through its own classifier first (bill / invoice / photo). The OCR tier picked itself based on the file type — text-PDF, scanned PDF, or photo. Per-tier confidence baselines differ.",
    "Vendor + ledger memory applies BEFORE I draft. If I've seen 'Patel Trd' before and you mapped them to 'Patel Traders Pvt Ltd → Sandalwood Raw Materials ledger', that auto-applies — no question.",
    "Confidence routing: ≥90% → auto-draft + queue for one-click approve. 78-89% → queue with field-level review flags. <78% → I'll surface in chat next time you open Entries.",
    "Duplicate detection runs across all 47 files (intra-batch) + against the last 90 days of posted vouchers (inter-batch). Same vendor + amount + date within ±7d → duplicate flag.",
    "Failed files don't abort the batch. Each file's failure is independent and reported in the FAILED tab. Re-upload just those once you've fixed them (re-scan, decrypt PDF, etc).",
  ],
  "icici-stock-book-debt": [
    "Drawing power uses a 25% margin on both paid stock and eligible book debts, per the ICICI sanction.",
    "Only book debts under 90 days are eligible. ₹38L is approaching the cut-off and will drop DP from ₹1.82Cr to ₹1.54Cr next cycle.",
    "Stock is at cost (lower of cost / NRV); creditors for unpaid-for stock are excluded.",
  ],
  "icici-credit-pack": [
    "Ratios are on FY 2024-25 audited + May 2026 MTD. EBITDA is negative, so DSCR is below 1 and interest cover is negative — stated plainly, not smoothed.",
    "The risk score is a deterministic weighted model (liquidity, debt service, profitability, leverage, margin, compliance); components are shown in the pack.",
    "All credit figures are indicative, subject to ICICI review. Discounting eligibility is buyer-backed (Amazon), not the borrower's P&L.",
  ],
};

function buildAssumptionsForSlug(slug: string): string[] {
  return (
    PROCEDURE_ASSUMPTIONS[slug] ?? [
      "I worked from the latest Tally sync; any voucher posted after the sync isn't reflected here.",
      "I excluded cancelled vouchers from all calculations.",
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
  /** In-flight live-data fetch (founder briefing / monthly MIS). */
  const liveRunRef = useRef<Promise<LiveRun | null> | null>(null);
  /** The founder's intake answers for this run — carried onto the job
   *  and turned into "here's what I assumed" lines at finalize. */
  const intakeRef = useRef<Record<string, string | string[]> | undefined>(undefined);

  /** Synthesise the initial Job object (all steps pending). */
  const buildInitialJob = (procedure: Procedure): Job => ({
    id:
      jobIdRef.current ??
      `job-chat-${procedure.slug}-${spec.company}-${spec.period}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-"),
    procedure_slug: procedure.slug,
    procedure_name: procedure.name,
    client_name: spec.company,
    period: spec.period,
    status: "in_progress",
    age: "just now",
    triggered_by: "user",
    preview: `${procedure.name} · ${spec.period}…`,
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

  const start = (answers?: Record<string, string | string[]>) => {
    if (!procedure || state !== "confirm") return;
    cancelledRef.current = false;
    // Stable id keyed by slug+company+period so a re-run (or a dev
    // StrictMode double-invoke) refreshes the same job instead of
    // spawning a duplicate board card.
    jobIdRef.current = `job-chat-${procedure.slug}-${spec.company}-${spec.period}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-");
    intakeRef.current = answers;
    const job = { ...buildInitialJob(procedure), intake: answers };
    stepsRef.current = [...job.steps];
    upsertChatJob(job);
    liveRunRef.current = startLiveRunFetch(procedure.slug, spec.period, answers, spec.prompt);
    setState("working");
    emitProcState({
      state: "working",
      procedureName: procedure.name,
      period: spec.period,
      deliverableCount: procedure.output_schema.length,
      jobId: jobIdRef.current,
    });
    setCurrentStepIndex(0);
    advanceStep(0, job);
  };

  /** Recursively schedule the next step. */
  const advanceStep = (idx: number, jobAtStart: Job) => {
    if (cancelledRef.current || !procedure) return;
    if (idx >= stepsRef.current.length) {
      // All steps done. Hold on the fully-checked list for a beat so
      // the run doesn't snap straight to the result card, THEN finalise.
      stepsRef.current = stepsRef.current.map((s) => ({ ...s, state: "done" }));
      upsertChatJob({ ...jobAtStart, steps: [...stepsRef.current] });
      setCurrentStepIndex(stepsRef.current.length);
      window.setTimeout(() => {
        if (cancelledRef.current || !procedure) return;
        // Finalise the Job. Synthesise first-person assumptions per the
        // Rillet pattern (Assumptions block at top). If a live-data
        // fetch is in flight (founder briefing), wait for it so the
        // done card + document carry real figures.
        const finalize = (live: LiveRun | null, liveCompanyName: string | null) => {
          if (cancelledRef.current) return;
          let liveJob: Job = applyLiveRun(
            {
              ...jobAtStart,
              status: "ready_for_review",
              steps: stepsRef.current.map((s) => ({ ...s, state: "done" })),
              deliverables: buildDeliverables(procedure),
              assumptions: buildAssumptionsForSlug(procedure.slug),
              preview: `Delivered ${procedure.name} · ${spec.period}.`,
            },
            live,
          );
          // Procedures with no live-data run still carry the static spec
          // company — stamp the real selected company so the Done card and
          // filenames match what the user is viewing.
          if (!live) liveJob = stampLiveCompany(liveJob, liveCompanyName);
          // Append the founder's intake decisions as honest first-person
          // lines so the "here's what I assumed" block reflects exactly
          // what they picked — every procedure's wizard now changes the
          // output, not only cash-runway's levers.
          const intakeLines = intakeAssumptions(intakeRef.current);
          const finalJob: Job = {
            ...liveJob,
            intake: intakeRef.current,
            assumptions: intakeLines.length
              ? [...(liveJob.assumptions ?? []), ...intakeLines]
              : liveJob.assumptions,
          };
          upsertChatJob(finalJob);
          setState("done");
          setCurrentStepIndex(-1);
          emitProcState({
            state: "done",
            procedureName: procedure.name,
            period: spec.period,
            deliverableCount: finalJob.deliverables.length,
            jobId: jobIdRef.current,
          });
        };
        // For live-data runs the company comes from the run itself; for
        // everything else, resolve the real selected company before
        // finalising so the Done card never shows the mock default.
        const finishWith = (live: LiveRun | null) => {
          if (live) {
            finalize(live, null);
            return;
          }
          resolveLiveCompany()
            .then((c) => finalize(null, c?.name ?? null))
            .catch(() => finalize(null, null));
        };
        const pending = liveRunRef.current;
        if (pending) {
          pending.then(finishWith, () => finishWith(null));
        } else {
          finishWith(null);
        }
      }, 900);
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
        emitProcState({
          state: "needs_attention",
          procedureName: procedure.name,
          period: spec.period,
          deliverableCount: procedure.output_schema.length,
          jobId: jobIdRef.current,
        });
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
    emitProcState({
      state: "idle",
      procedureName: "",
      period: "",
      deliverableCount: 0,
      jobId: null,
    });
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
