"use client";

/* ═══════════════════════════════════════════════════════════════
   ChatProcedureLaunch — 3-state (4-state with needs_attention)
   inline widget rendered inside a chat message.

   When a user types "run MIS for May" (or similar), the chat
   classifier extracts { slug, period } and emits an assistant
   message with intent: 'run-procedure'. This widget then takes
   over that message: confirm → working → done (or paused for a
   needs_attention question mid-flight, then resumed).

   Modeled on chat-gst-recon.tsx — interactive widget inside a
   chat message, no modal navigation, mobile-first. Reuses the
   Procedure / Job / JobStepTrace shapes from lib/procedures.ts
   so synthesised jobs slot directly into the kanban.
   ═══════════════════════════════════════════════════════════════ */

import { useState, useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Sparkles,
  ChevronRight,
  Loader2,
  CheckCircle2,
  ExternalLink,
  RotateCw,
  CalendarClock,
  FileSpreadsheet,
  FileText,
  FileType,
} from "lucide-react";
import {
  type DeliverableType,
  DELIVERABLE_COLORS,
  PRACTICE_LABELS,
  PRACTICE_COLORS,
  getProcedure,
} from "@/lib/procedures";
import { useChatProcedureJob } from "@/lib/use-chat-procedure-job";
import { getSkillFollowUps } from "@/lib/skill-followups";
import { ProcedureIntakeWizard } from "@/components/work/procedure-intake-wizard";
import { RikoMark } from "@/components/ui/riko-mark";
import {
  pickTemplate,
  defaultVariableFill,
  renderTemplate,
  type PartyContext,
} from "@/lib/template-selector";
import {
  TONE_LABELS,
  TONE_COLORS,
  CHANNEL_LABELS,
  CHANNEL_ICONS,
} from "@/lib/templates";
import { ColumnMappingPanel } from "@/components/upload/column-mapping-panel";
import { BankLayoutPicker } from "@/components/upload/bank-layout-picker";
import { fetchGstr1Months, setGstr1PickedPeriod } from "@/lib/gstr1-live";
import { fetchGstr2bMonths, setGstr2bPickedPeriod } from "@/lib/gstr2b-live";

export interface ChatProcedureSpec {
  slug: string;
  period: string;
  company: string;
  /** Counterparty named in the launching command ("...for Buy More") —
   *  overrides the procedure's static party slot in the intake wizard so
   *  the clicked/typed party flows through instead of a hardcoded default. */
  party?: string;
  /** Raw launch command — monthly-mis decomposes it into a tailored MisSpec. */
  prompt?: string;
}

interface ChatProcedureLaunchProps {
  spec: ChatProcedureSpec;
}

export function ChatProcedureLaunch({ spec }: ChatProcedureLaunchProps) {
  const {
    procedure,
    state,
    job,
    currentStepIndex,
    pendingQuestion,
    start,
    resumeWithAnswer,
  } = useChatProcedureJob(spec);

  if (!procedure) {
    return (
      <div
        className="rounded-md p-3 text-[12px]"
        style={{
          background: "color-mix(in srgb, var(--red) 8%, transparent)",
          border: "1px solid color-mix(in srgb, var(--red) 25%, transparent)",
          color: "var(--text-2)",
        }}
      >
        Hmm — I don&apos;t recognise &ldquo;{spec.slug}&rdquo; as a skill I can run.
        Try one from the Library.
      </div>
    );
  }

  return (
    <>
      <motion.div
        layout
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="rounded-lg overflow-hidden"
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border)",
          maxWidth: 520,
        }}
      >
        {/* Header strip — sparkle + name + practice */}
        <div
          className="flex items-center justify-between gap-2 px-4 py-2.5"
          style={{
            borderBottom: "1px solid var(--border)",
            background: "color-mix(in srgb, var(--green) 5%, var(--bg-surface))",
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles size={14} style={{ color: "var(--text-2)", flexShrink: 0 }} />
            <p
              className="text-[12.5px] font-bold truncate"
              style={{ color: "var(--text-1)" }}
            >
              {procedure.name}
            </p>
          </div>
          <span
            className="text-[9.5px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full flex-shrink-0"
            style={{
              color: PRACTICE_COLORS[procedure.practice],
              background: `color-mix(in srgb, ${PRACTICE_COLORS[procedure.practice]} 12%, transparent)`,
              border: `1px solid color-mix(in srgb, ${PRACTICE_COLORS[procedure.practice]} 30%, transparent)`,
            }}
          >
            {PRACTICE_LABELS[procedure.practice]}
          </span>
        </div>

        {/* State-specific body */}
        <AnimatePresence mode="wait">
          {state === "confirm" && (
            <ProcedureIntakeWizard
              key="confirm"
              inline
              procedure={procedure}
              resolvedOverrides={{ period: spec.period, company: spec.company }}
              partyOverride={spec.party}
              onConfirm={start}
              summaryExtras={
                <ConfirmSummaryExtras
                  slug={spec.slug}
                  outputs={procedure.output_schema}
                />
              }
            />
          )}

          {(state === "working" || state === "needs_attention") && job && (
            <WorkingBody
              key="working"
              steps={job.steps}
              currentStepIndex={currentStepIndex}
              jobId={job.id}
              needsAttention={state === "needs_attention"}
              pendingQuestion={pendingQuestion}
              onResume={resumeWithAnswer}
              procedureSlug={spec.slug}
            />
          )}

          {state === "done" && job && (
            <DoneBody
              key="done"
              jobId={job.id}
              slug={spec.slug}
              procedureName={procedure.name}
              period={spec.period}
              company={job.client_name ?? spec.company}
              deliverables={job.deliverables}
              assumptions={job.assumptions ?? []}
            />
          )}
        </AnimatePresence>
      </motion.div>
    </>
  );
}

/* ───────────────────────────────────────────────────────────────
   STATE 1 — Confirm
   ─────────────────────────────────────────────────────────── */

function ConfirmSummaryExtras({
  slug,
  outputs,
}: {
  slug: string;
  outputs: { key: string; label: string; type: DeliverableType }[];
}) {
  // Procedure-specific content shown on the inline wizard's summary
  // step: the template Riko picked (sends), the column mapping or bank
  // layout it detected (uploads), and what this run delivers. The
  // per-question confirm flow above it is handled by the wizard.
  const isSingleSend = slug === "send-single-reminder";
  const isSpreadsheetImport = slug === "spreadsheet-import";
  const isBankStatementImport = slug === "bank-statement-import";
  const isGstr1 = slug === "gstr-1-outward-prep";
  const isGstr2b = slug === "gstr-2b-recon";
  return (
    <div className="flex flex-col gap-3">
      {isSingleSend && <TemplatePickPanel />}
      {isSpreadsheetImport && <ColumnMappingPanel />}
      {isBankStatementImport && <BankLayoutPicker />}
      {isGstr1 && <Gstr1MonthPicker />}
      {isGstr2b && <Gstr2bMonthPicker />}

      {/* Deliverables preview */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <span
          className="text-[10px] uppercase tracking-wider font-semibold"
          style={{ color: "var(--text-4)" }}
        >
          Delivers
        </span>
        {outputs.map((o) => {
          const Icon =
            o.type === "xlsx" ? FileSpreadsheet : o.type === "docx" ? FileText : FileType;
          return (
            <span
              key={o.key}
              className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded"
              style={{
                background: `color-mix(in srgb, ${DELIVERABLE_COLORS[o.type]} 10%, transparent)`,
                color: DELIVERABLE_COLORS[o.type],
                border: `1px solid color-mix(in srgb, ${DELIVERABLE_COLORS[o.type]} 28%, transparent)`,
              }}
            >
              <Icon size={9} />
              {o.label}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/* ───────────────────────────────────────────────────────────────
   STATE 2 — Working… (+ needs_attention)
   ─────────────────────────────────────────────────────────── */

function WorkingBody({
  steps,
  currentStepIndex,
  jobId,
  needsAttention,
  pendingQuestion,
  onResume,
  procedureSlug,
}: {
  steps: { step_key: string; title: string; state: "done" | "in_flight" | "pending" }[];
  currentStepIndex: number;
  jobId: string;
  needsAttention: boolean;
  pendingQuestion: string | null;
  onResume: (answer: string) => void;
  procedureSlug: string;
}) {
  const handleOpenJob = () => {
    window.dispatchEvent(
      new CustomEvent("riko:open-job", { detail: jobId }),
    );
  };

  // Show at most current + 2 ahead + all done so far. Keeps the
  // chat message compact even on a 16-step procedure like MIS.
  const visibleSteps = steps.filter((s, i) => {
    if (s.state === "done") return true;
    if (s.state === "in_flight") return true;
    return i <= currentStepIndex + 2;
  });

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      className="px-4 py-3 flex flex-col gap-2"
    >
      <div className="flex items-center gap-2">
        <span style={{ color: "var(--text-1)", flexShrink: 0 }}>
          <RikoMark size={20} mode={needsAttention ? "worried" : "thinking"} />
        </span>
        <p
          className="text-[12px] font-semibold"
          style={{ color: "var(--text-1)" }}
        >
          {needsAttention ? "Paused — needs your input" : "Working…"}
        </p>
      </div>

      <ul className="flex flex-col gap-1 pl-0.5">
        {visibleSteps.map((s) => (
          <li key={s.step_key} className="flex items-center gap-2">
            {s.state === "done" ? (
              <CheckCircle2 size={11} style={{ color: "var(--green)", flexShrink: 0 }} />
            ) : s.state === "in_flight" ? (
              <Loader2
                size={11}
                className="animate-spin flex-shrink-0"
                style={{ color: needsAttention ? "var(--orange)" : "var(--text-1)" }}
              />
            ) : (
              <span
                className="w-[10px] h-[10px] rounded-full flex-shrink-0"
                style={{ border: "1.5px solid var(--border)" }}
              />
            )}
            <span
              className="text-[11px]"
              style={{
                color:
                  s.state === "pending"
                    ? "var(--text-4)"
                    : s.state === "in_flight"
                    ? "var(--text-1)"
                    : "var(--text-3)",
                fontWeight: s.state === "in_flight" ? 600 : 400,
              }}
            >
              {s.title}
            </span>
          </li>
        ))}
      </ul>

      {/* needs_attention block */}
      {needsAttention && pendingQuestion && (
        <NeedsAttentionPanel
          question={pendingQuestion}
          procedureSlug={procedureSlug}
          onResume={onResume}
        />
      )}

      {/* Open Job deep-link (only during working, hidden during pause) */}
      {!needsAttention && (
        <div className="flex justify-end mt-1">
          <button
            onClick={handleOpenJob}
            className="text-[11px] font-medium flex items-center gap-1 cursor-pointer hover:underline"
            style={{ color: "var(--text-3)" }}
          >
            Open Job
            <ChevronRight size={11} />
          </button>
        </div>
      )}
    </motion.div>
  );
}

/* needs_attention quick-reply panel */

const ANSWER_CHIPS_BY_SLUG: Record<string, string[]> = {
  "bank-recon": [
    "Customer receipt",
    "Investor inflow",
    "Refund",
    "Not sure — open in Bank Recon",
  ],
};

function NeedsAttentionPanel({
  question,
  procedureSlug,
  onResume,
}: {
  question: string;
  procedureSlug: string;
  onResume: (answer: string) => void;
}) {
  const [freeText, setFreeText] = useState("");
  const chips = ANSWER_CHIPS_BY_SLUG[procedureSlug] ?? [];

  return (
    <div
      className="mt-1 rounded-md p-3 flex flex-col gap-2"
      style={{
        background: "color-mix(in srgb, var(--orange) 8%, transparent)",
        border: "1px solid color-mix(in srgb, var(--orange) 28%, transparent)",
      }}
    >
      <p className="text-[11.5px] leading-relaxed" style={{ color: "var(--text-1)" }}>
        {question}
      </p>
      {chips.length > 0 && (
        <div className="flex items-center gap-1 flex-wrap">
          {chips.map((c) => (
            <button
              key={c}
              onClick={() => onResume(c)}
              className="text-[10.5px] font-medium px-2 py-1 rounded-full cursor-pointer"
              style={{
                background: "var(--bg-surface)",
                color: "var(--text-1)",
                border: "1px solid color-mix(in srgb, var(--orange) 32%, transparent)",
              }}
            >
              {c}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center gap-1.5 pt-0.5">
        <input
          value={freeText}
          onChange={(e) => setFreeText(e.target.value)}
          placeholder="Or type your answer…"
          className="flex-1 text-[11px] px-2 py-1 rounded-md bg-transparent outline-none"
          style={{
            color: "var(--text-1)",
            border: "1px solid var(--border)",
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && freeText.trim()) {
              onResume(freeText.trim());
              setFreeText("");
            }
          }}
        />
        <button
          onClick={() => {
            if (freeText.trim()) {
              onResume(freeText.trim());
              setFreeText("");
            }
          }}
          disabled={!freeText.trim()}
          className="text-[10.5px] font-semibold px-2 py-1 rounded-md cursor-pointer disabled:opacity-40"
          style={{ background: "var(--orange)", color: "white" }}
        >
          Resume
        </button>
      </div>
    </div>
  );
}

/* ───────────────────────────────────────────────────────────────
   STATE 3 — Done
   ─────────────────────────────────────────────────────────── */

function DoneBody({
  jobId,
  slug,
  procedureName,
  period,
  company,
  deliverables,
  assumptions,
}: {
  jobId: string;
  slug: string;
  procedureName: string;
  period: string;
  company: string;
  deliverables: {
    key: string;
    label: string;
    filename: string;
    type: DeliverableType;
    size_kb: number;
  }[];
  assumptions: string[];
}) {
  const followUps = getSkillFollowUps(slug);
  const handleOpenJob = () => {
    window.dispatchEvent(
      new CustomEvent("riko:open-job", { detail: jobId }),
    );
  };
  const handleOpenDeliverable = (deliverableKey: string) => {
    window.dispatchEvent(
      new CustomEvent("riko:open-deliverable", {
        detail: { jobId, deliverableKey },
      }),
    );
  };
  // Continue the work in chat — the result is a launchpad, not a
  // terminus. Each chip drops a follow-up into the thread.
  const handleAsk = (query: string) => {
    window.dispatchEvent(new CustomEvent("riko:ask-riko", { detail: query }));
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      className="px-4 py-3 flex flex-col gap-3"
    >
      <div className="flex items-center gap-2">
        <CheckCircle2 size={14} style={{ color: "var(--green)" }} />
        <p
          className="text-[12px] font-semibold"
          style={{ color: "var(--text-1)" }}
        >
          Done — {procedureName} for {period}
        </p>
      </div>

      <p className="text-[11.5px] leading-relaxed" style={{ color: "var(--text-2)" }}>
        Delivered the workpaper set for <strong>{company}</strong>. Tap a file
        to preview the sheets, or pick a next step below to keep going.
      </p>

      {/* Assumptions used — Riko-voice first-person. Surfaced BEFORE
          deliverables per the Rillet output pattern: state what you
          assumed before showing the numbers. Builds trust as a habit. */}
      {assumptions.length > 0 && (
        <div
          className="rounded-md p-2.5 flex flex-col gap-1"
          style={{
            background: "color-mix(in srgb, var(--blue) 6%, transparent)",
            border: "1px solid color-mix(in srgb, var(--blue) 22%, transparent)",
          }}
        >
          <p
            className="text-[10px] uppercase tracking-wider font-bold flex items-center gap-1"
            style={{ color: "var(--blue)" }}
          >
            <Sparkles size={9} />
            Here&apos;s what I assumed
          </p>
          <ul className="flex flex-col gap-1 mt-0.5">
            {assumptions.map((a, i) => (
              <li
                key={i}
                className="text-[11px] leading-relaxed flex items-start gap-1.5"
                style={{ color: "var(--text-2)" }}
              >
                <span style={{ color: "var(--blue)" }}>•</span>
                <span>{a}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Deliverable chips — click opens the preview pane (now globally
          mounted in page.tsx via the riko:open-deliverable event). */}
      <div className="flex flex-col gap-1.5">
        {deliverables.map((d) => {
          const Icon =
            d.type === "xlsx" ? FileSpreadsheet : d.type === "docx" ? FileText : FileType;
          return (
            <button
              key={d.key}
              onClick={() => handleOpenDeliverable(d.key)}
              className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-md cursor-pointer text-left"
              style={{
                background: "var(--bg-primary)",
                border: "1px solid var(--border)",
              }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <Icon
                  size={14}
                  style={{ color: DELIVERABLE_COLORS[d.type], flexShrink: 0 }}
                />
                <div className="min-w-0">
                  <p
                    className="text-[11.5px] font-semibold truncate"
                    style={{ color: "var(--text-1)" }}
                  >
                    {d.filename}
                  </p>
                  <p className="text-[9.5px]" style={{ color: "var(--text-4)" }}>
                    {d.label} · {d.size_kb} KB
                  </p>
                </div>
              </div>
              <ExternalLink size={11} style={{ color: "var(--text-3)", flexShrink: 0 }} />
            </button>
          );
        })}
      </div>

      {/* Continue — next-step suggestions keep the work in the thread.
          The result is a launchpad, not a terminus: one tap fires the
          next task back into chat instead of ejecting to a report page. */}
      <div className="flex flex-col gap-1.5 pt-1">
        <p
          className="text-[10px] uppercase tracking-wider font-semibold"
          style={{ color: "var(--text-4)" }}
        >
          Continue
        </p>
        <div className="flex items-center gap-1.5 flex-wrap">
          {followUps.map((f) => (
            <button
              key={f.label}
              onClick={() => handleAsk(f.query)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer transition-opacity hover:opacity-90"
              style={{
                background: "color-mix(in srgb, var(--green) 12%, transparent)",
                color: "var(--green)",
                border: "1px solid color-mix(in srgb, var(--green) 30%, transparent)",
              }}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Utility actions — secondary. Open Job opens the audit record;
          it's no longer the loudest button, since continuing in chat is
          the common next step. */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <ActionChip
          icon={RotateCw}
          label="Re-run"
          onClick={() => handleAsk(`Run ${procedureName} for the next period`)}
        />
        <ActionChip
          icon={CalendarClock}
          label="Schedule monthly"
          onClick={() =>
            handleAsk(`Schedule ${procedureName} to run automatically each month`)
          }
        />
        <button
          onClick={handleOpenJob}
          className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1.5 rounded-md cursor-pointer"
          style={{
            background: "var(--bg-surface)",
            color: "var(--text-2)",
            border: "1px solid var(--border)",
          }}
        >
          Open Job
          <ChevronRight size={11} />
        </button>
      </div>
    </motion.div>
  );
}

function ActionChip({
  icon: Icon,
  label,
  onClick,
}: {
  icon: React.ComponentType<{ size?: number; style?: React.CSSProperties }>;
  label: string;
  onClick?: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1.5 rounded-md cursor-pointer"
      style={{
        background: "var(--bg-surface)",
        color: "var(--text-2)",
        border: "1px solid var(--border)",
      }}
    >
      <Icon size={11} />
      {label}
    </button>
  );
}

/* ═══════════════════════════════════════════════════════════════
   Gstr1MonthPicker — the GSTR-1 return-month dropdown.

   GSTR-1 is computed from the company's own sales register, which on
   the dev box is a frozen migration snapshot. Each company sits in its
   own date band (Bandra Soap and Purple end in different months), so
   the picker is company-aware: it lists the months that actually have
   sales (newest first) and defaults to the latest one. The choice is
   stashed in the module-level store the run reads — no prop threading.
   ═══════════════════════════════════════════════════════════════ */

function Gstr1MonthPicker() {
  const [months, setMonths] = useState<{ label: string; hasSales: boolean }[] | null>(null);
  const [companyName, setCompanyName] = useState("");
  const [selected, setSelected] = useState("");

  useEffect(() => {
    let alive = true;
    fetchGstr1Months()
      .then((r) => {
        if (!alive || !r) {
          if (alive) setMonths([]);
          return;
        }
        const withSales = r.months.filter((m) => m.hasSales);
        const list = withSales.length ? withSales : r.months;
        setMonths(list);
        setCompanyName(r.company.name);
        const def = r.defaultLabel ?? list[0]?.label ?? "";
        setSelected(def);
        setGstr1PickedPeriod(def || null);
      })
      .catch(() => {
        if (alive) setMonths([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (months === null) {
    return (
      <div
        className="rounded-md px-3 py-2 text-[11px]"
        style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-3)" }}
      >
        Loading your months…
      </div>
    );
  }
  // Live mode off / no sales history → no picker; the run defaults to the
  // company's latest month with sales and reports honestly if empty.
  if (!months.length) return null;

  return (
    <div
      className="rounded-md overflow-hidden"
      style={{
        background: "color-mix(in srgb, var(--green) 4%, transparent)",
        border: "1px solid color-mix(in srgb, var(--green) 24%, transparent)",
      }}
    >
      <div
        className="flex items-center gap-1.5 px-2.5 py-1.5"
        style={{ borderBottom: "1px solid color-mix(in srgb, var(--green) 18%, transparent)" }}
      >
        <CalendarClock size={11} style={{ color: "var(--green)", flexShrink: 0 }} />
        <span className="text-[10px] uppercase tracking-wider font-bold" style={{ color: "var(--green)" }}>
          Return month
        </span>
        {companyName && (
          <span className="text-[10px] truncate" style={{ color: "var(--text-4)" }}>
            · {companyName}
          </span>
        )}
      </div>
      <div className="px-2.5 py-2">
        <select
          value={selected}
          onChange={(e) => {
            setSelected(e.target.value);
            setGstr1PickedPeriod(e.target.value);
          }}
          className="w-full text-[12px] px-2 py-1.5 rounded-md cursor-pointer outline-none"
          style={{ background: "var(--bg-surface)", color: "var(--text-1)", border: "1px solid var(--border)" }}
        >
          {months.map((m) => (
            <option key={m.label} value={m.label}>
              {m.label}
            </option>
          ))}
        </select>
        <p className="text-[10px] mt-1.5" style={{ color: "var(--text-4)" }}>
          Defaults to your latest month with sales. Pick an earlier month to file or review it.
        </p>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   Gstr2bMonthPicker — the GSTR-2B recon-month dropdown.

   GSTR-2B's books side comes from the company's purchase register,
   which on the dev box is a frozen migration snapshot. Same company-
   aware month index as GSTR-1 (the activity series), so the picker
   lists months with activity (newest first) and defaults to the
   latest. The choice is stashed in gstr2b-live's module store the run
   reads — no prop threading.
   ═══════════════════════════════════════════════════════════════ */

function Gstr2bMonthPicker() {
  const [months, setMonths] = useState<{ label: string; hasSales: boolean }[] | null>(null);
  const [companyName, setCompanyName] = useState("");
  const [selected, setSelected] = useState("");

  useEffect(() => {
    let alive = true;
    fetchGstr2bMonths()
      .then((r) => {
        if (!alive || !r) {
          if (alive) setMonths([]);
          return;
        }
        const withSales = r.months.filter((m) => m.hasSales);
        const list = withSales.length ? withSales : r.months;
        setMonths(list);
        setCompanyName(r.company.name);
        const def = r.defaultLabel ?? list[0]?.label ?? "";
        setSelected(def);
        setGstr2bPickedPeriod(def || null);
      })
      .catch(() => {
        if (alive) setMonths([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (months === null) {
    return (
      <div
        className="rounded-md px-3 py-2 text-[11px]"
        style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-3)" }}
      >
        Loading your months…
      </div>
    );
  }
  // Live mode off / no purchase history → no picker; the run defaults to the
  // company's latest active month and reports honestly if empty.
  if (!months.length) return null;

  return (
    <div
      className="rounded-md overflow-hidden"
      style={{
        background: "color-mix(in srgb, var(--green) 4%, transparent)",
        border: "1px solid color-mix(in srgb, var(--green) 24%, transparent)",
      }}
    >
      <div
        className="flex items-center gap-1.5 px-2.5 py-1.5"
        style={{ borderBottom: "1px solid color-mix(in srgb, var(--green) 18%, transparent)" }}
      >
        <CalendarClock size={11} style={{ color: "var(--green)", flexShrink: 0 }} />
        <span className="text-[10px] uppercase tracking-wider font-bold" style={{ color: "var(--green)" }}>
          Recon month
        </span>
        {companyName && (
          <span className="text-[10px] truncate" style={{ color: "var(--text-4)" }}>
            · {companyName}
          </span>
        )}
      </div>
      <div className="px-2.5 py-2">
        <select
          value={selected}
          onChange={(e) => {
            setSelected(e.target.value);
            setGstr2bPickedPeriod(e.target.value);
          }}
          className="w-full text-[12px] px-2 py-1.5 rounded-md cursor-pointer outline-none"
          style={{ background: "var(--bg-surface)", color: "var(--text-1)", border: "1px solid var(--border)" }}
        >
          {months.map((m) => (
            <option key={m.label} value={m.label}>
              {m.label}
            </option>
          ))}
        </select>
        <p className="text-[10px] mt-1.5" style={{ color: "var(--text-4)" }}>
          Books side of 2B, from your purchase register. Defaults to your latest active month.
        </p>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   TemplatePickPanel — Addendum D / Phase 3.

   Shows Riko's picked template + scoring reasoning + rendered
   preview inside the confirm card for send-single-reminder. The
   transparency moment that makes a send feel agentic instead of
   automated. Mock-mode: uses a hard-coded PartyContext (Smytten
   with promise-broken modifier) so we can demo the scoring logic
   with realistic-looking output.
   ═══════════════════════════════════════════════════════════════ */

function TemplatePickPanel() {
  // Demo context — wired to match the Smytten / promise-broken
  // scenario surfaced in Outstanding's per-row dropdown.
  const ctx: PartyContext = {
    partyId: "smytten",
    partyName: "Smytten Pvt Ltd",
    invoiceNo: "INV-2026-03-0182",
    amount: "₹8,84,000",
    daysOverdue: 47,
    reminderCycle: 3,
    preferredChannel: "whatsapp",
    partyTier: "standard",
    contextModifiers: ["promise-broken"],
  };
  const selection = pickTemplate(ctx);
  if (!selection) {
    return (
      <div
        className="rounded-md px-3 py-2 text-[11px]"
        style={{
          background: "color-mix(in srgb, var(--orange) 8%, transparent)",
          border: "1px solid color-mix(in srgb, var(--orange) 25%, transparent)",
          color: "var(--text-2)",
        }}
      >
        I couldn&apos;t find an approved template that fits this party + channel
        combination. Pick a different channel or submit a new template for
        Meta approval first.
      </div>
    );
  }
  const { pick, runnerUp } = selection;
  const rendered = renderTemplate(
    pick.template,
    defaultVariableFill(ctx),
  );
  const toneColor = TONE_COLORS[pick.template.tone];

  return (
    <div
      className="rounded-md overflow-hidden flex flex-col"
      style={{
        background: "color-mix(in srgb, var(--green) 4%, transparent)",
        border: "1px solid color-mix(in srgb, var(--green) 24%, transparent)",
      }}
    >
      {/* Pick header */}
      <div
        className="flex items-center justify-between gap-2 px-2.5 py-1.5"
        style={{
          borderBottom: "1px solid color-mix(in srgb, var(--green) 18%, transparent)",
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles size={11} style={{ color: "var(--green)", flexShrink: 0 }} />
          <span
            className="text-[10px] uppercase tracking-wider font-bold"
            style={{ color: "var(--green)" }}
          >
            Riko picked
          </span>
          <span style={{ color: "var(--text-4)" }}>·</span>
          <span className="inline-flex items-center" aria-hidden>
            {(() => {
              const ChannelIcon = CHANNEL_ICONS[pick.template.channel];
              return (
                <ChannelIcon size={12} style={{ color: "var(--green)" }} />
              );
            })()}
          </span>
          <span
            className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded"
            style={{
              color: toneColor,
              background: `color-mix(in srgb, ${toneColor} 12%, transparent)`,
            }}
          >
            {TONE_LABELS[pick.template.tone]}
          </span>
        </div>
        <span
          className="text-[10px] font-bold tabular-nums px-1.5 py-0.5 rounded"
          style={{
            color: "var(--green)",
            background: "color-mix(in srgb, var(--green) 12%, transparent)",
          }}
          title="Score / 10"
        >
          {pick.score.toFixed(1)}
        </span>
      </div>

      {/* Reasoning chips */}
      <div className="px-2.5 py-1.5 flex flex-wrap gap-1">
        {pick.reasons.map((r, i) => (
          <span
            key={i}
            className="text-[9.5px] font-medium px-1.5 py-0.5 rounded"
            style={{
              background: "var(--bg-surface)",
              color: "var(--text-3)",
              border: "1px solid var(--border)",
            }}
          >
            {r.tag} +{r.points.toFixed(1)}
          </span>
        ))}
      </div>

      {/* Rendered preview */}
      <div
        className="px-2.5 py-2 text-[11px] leading-relaxed whitespace-pre-line"
        style={{
          background: "var(--bg-surface)",
          color: "var(--text-2)",
          borderTop: "1px solid color-mix(in srgb, var(--green) 18%, transparent)",
          borderBottom: "1px solid color-mix(in srgb, var(--green) 18%, transparent)",
        }}
      >
        {rendered.body}
      </div>

      {/* Runner-up + chooser link */}
      <div
        className="px-2.5 py-1.5 flex items-center justify-between gap-2"
        style={{
          background: "color-mix(in srgb, var(--green) 4%, transparent)",
        }}
      >
        <span className="text-[10px]" style={{ color: "var(--text-4)" }}>
          {runnerUp ? (
            <>
              Next best:{" "}
              <span style={{ color: "var(--text-3)" }}>
                {TONE_LABELS[runnerUp.template.tone]} · {CHANNEL_LABELS[runnerUp.template.channel]}
              </span>{" "}
              ({runnerUp.score.toFixed(1)})
            </>
          ) : (
            <>No close runner-up</>
          )}
        </span>
        <button
          type="button"
          className="text-[10.5px] font-semibold cursor-pointer hover:underline"
          style={{ color: "var(--text-3)" }}
          title="Open template catalog"
          onClick={() =>
            window.dispatchEvent(
              new CustomEvent("riko:navigate", { detail: "templates" }),
            )
          }
        >
          Pick different →
        </button>
      </div>
    </div>
  );
}
