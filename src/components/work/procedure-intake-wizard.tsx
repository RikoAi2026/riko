"use client";

/* ═══════════════════════════════════════════════════════════════
   ProcedureIntakeWizard — confirm-first paginated intake.

   Ramp-informed (Addendum I, item 2). Instead of a single
   Required|Value table, Riko asks one question per screen, confirms
   the auto-resolved inputs, then echoes a summary before running.

   Two render modes:
   - inline (chat): renders the flow directly inside the procedure-
     launch card so the questions are a visible cue in the thread, the
     way Ramp / Claude surface them. No overlay, no global key handler.
   - modal: the original centered overlay (kept for any non-chat use).

   Questions are CONTEXTUAL per procedure (see CONTEXTUAL_QUESTIONS) —
   a dunning run asks tone + channels, a TDS return asks which form.
   Mockup-only: onConfirm starts the (mock) job.
   ═══════════════════════════════════════════════════════════════ */

import { useState, useEffect, useCallback, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  X,
  ChevronLeft,
  ChevronRight,
  Check,
  Database,
  Sparkles,
  ArrowRight,
} from "lucide-react";
import { type Procedure } from "@/lib/procedures";

type WizardQ =
  | { kind: "confirm"; key: string; label: string; value: string; hint?: string }
  | { kind: "choice"; key: string; label: string; options: string[]; hint?: string }
  | { kind: "multi"; key: string; label: string; options: string[]; hint?: string };

/* Per-procedure decision questions. Each procedure asks only what's
   relevant to IT — a dunning run asks about tone + channel, a GSTR-2B
   recon asks about GSTIN scope + match tolerance, a TDS return asks
   which form. Procedures not listed here just confirm their (already
   contextual) input_schema slots. This is what makes each run feel
   like its own flow instead of one generic questionnaire. */
const CONTEXTUAL_QUESTIONS: Record<string, WizardQ[]> = {
  "gstr-2b-recon": [
    { kind: "choice", key: "scope", label: "Single GSTIN or multiple?", options: ["Single GSTIN", "Multiple GSTINs · consolidated"], hint: "Drives whether Riko consolidates across registrations." },
    { kind: "choice", key: "tolerance", label: "Amount-match tolerance?", options: ["Strict — exact to the paisa", "Standard — within ₹100", "Loose — within ₹1,000"], hint: "How close amounts must be to auto-match an invoice." },
  ],
  "monthly-receivables-dunning": [
    { kind: "multi", key: "channels", label: "Which channels?", options: ["WhatsApp", "Email", "SMS"], hint: "Approved templates only — toggle the ones to use." },
  ],
  "monthly-payables": [
    { kind: "choice", key: "msme", label: "Prioritise MSME vendors?", options: ["Yes — MSME 45-day dues first", "No — strictly by due date"], hint: "MSME dues attract interest if paid late." },
  ],
  "bank-recon": [
    { kind: "choice", key: "unmatched", label: "For unmatched lines, should I…", options: ["Propose corrective vouchers (review-only)", "Just flag them — don't draft"], hint: "Anything above ₹5L always comes to you first." },
  ],
  "gstr-3b-summary-prep": [
    { kind: "choice", key: "rcm", label: "Reverse-charge this period?", options: ["Yes — add RCM liability", "No RCM this period"], hint: "RCM adds to output tax and ITC separately." },
  ],
  "quick-tds-return": [
    { kind: "choice", key: "form16a", label: "Also generate Form 16A certificates?", options: ["Yes — for all deductees", "No — the return only"], hint: "Riko can batch the certificates alongside the return." },
  ],
  "daily-founder-briefing": [
    { kind: "multi", key: "lead", label: "Lead the brief with…", options: ["Cash & runway", "Approvals waiting on you", "Top 3 actions", "One forward nudge"], hint: "Riko orders your brief around these." },
  ],
  "top-customer-health-scan": [
    { kind: "choice", key: "action", label: "Include a suggested next action per customer?", options: ["Yes — call / discount / upsell / hold", "No — just the ranking"], hint: "Adds Riko's recommended move for each customer." },
  ],
  "cash-runway-scenarios": [
    { kind: "choice", key: "rw_hires", label: "How many new hires should I model?", options: ["No new hires", "+1 hire", "+2 hires", "+3 hires"], hint: "Adds the full monthly CTC to your burn from the joining month." },
    { kind: "choice", key: "rw_ctc", label: "Monthly cost per hire (full CTC)?", options: ["₹1,00,000", "₹1,25,000", "₹1,50,000", "₹2,00,000"], hint: "Employer CTC incl. PF + statutory load — an assumption, not from a payroll plan." },
    { kind: "choice", key: "rw_price", label: "Price increase to test?", options: ["No change", "+5%", "+10%"], hint: "Applied to your recent revenue, assuming volume holds." },
  ],
};

function buildQuestions(p: Procedure): WizardQ[] {
  const qs: WizardQ[] = p.input_schema.map((s) => ({
    kind: "confirm" as const,
    key: s.slot_key,
    label: s.label,
    value:
      s.accepts === "tally"
        ? s.tally_resolved ?? "Pulled from Tally"
        : s.accepts === "file"
        ? "You'll attach this at run"
        : s.tally_resolved ?? "—",
    hint: s.hint,
  }));
  // Contextual decision questions for THIS procedure (if any).
  for (const q of CONTEXTUAL_QUESTIONS[p.slug] ?? []) qs.push(q);
  return qs;
}

interface Props {
  procedure: Procedure | null;
  open?: boolean;
  /** Receives the founder's intake answers so the run can use them
   *  (e.g. cash-runway levers feed computeCashRunwayLive). */
  onConfirm: (answers: Record<string, string | string[]>) => void;
  onCancel?: () => void;
  /** Render inline (inside the chat launch card) instead of as a modal. */
  inline?: boolean;
  /** Content shown on the summary step (deliverables, template pick,
   *  column mapping…) — supplied by the chat launch card. */
  summaryExtras?: ReactNode;
}

export function ProcedureIntakeWizard({
  procedure,
  open = false,
  onConfirm,
  onCancel,
  inline = false,
  summaryExtras,
}: Props) {
  const questions = procedure ? buildQuestions(procedure) : [];
  const total = questions.length;
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (open || inline) {
      setStep(0);
      setAnswers({});
      setStarting(false);
    }
  }, [open, inline, procedure?.slug]);

  const isSummary = step >= total;
  const next = useCallback(() => setStep((s) => Math.min(s + 1, total)), [total]);
  const back = useCallback(() => setStep((s) => Math.max(s - 1, 0)), []);
  // Brief "Starting…" beat so confirming doesn't snap straight into the run.
  const confirmRun = useCallback(() => {
    setStarting((p) => {
      if (p) return p;
      window.setTimeout(() => onConfirm(answers), 850);
      return true;
    });
  }, [onConfirm, answers]);

  useEffect(() => {
    // Inline mode shares the page with the chat composer — a global
    // Enter handler would hijack the user's typing, so keyboard nav is
    // modal-only.
    if (inline || !open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel?.();
      else if (e.key === "Enter") {
        if (isSummary) confirmRun();
        else next();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inline, open, isSummary, next, confirmRun, onCancel]);

  const q = !isSummary ? questions[step] : null;
  const setChoice = (key: string, val: string) =>
    setAnswers((a) => ({ ...a, [key]: val }));
  const toggleMulti = (key: string, val: string) =>
    setAnswers((a) => {
      const cur = (a[key] as string[]) ?? [];
      return {
        ...a,
        [key]: cur.includes(val) ? cur.filter((v) => v !== val) : [...cur, val],
      };
    });

  return (
    <AnimatePresence>
      {(open || inline) && procedure && (
        <>
          {!inline && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="fixed inset-0 z-[80]"
              style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(2px)" }}
              onClick={() => onCancel?.()}
            />
          )}
          <motion.div
            initial={inline ? { opacity: 0 } : { opacity: 0, y: 24, scale: 0.98 }}
            animate={inline ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
            exit={inline ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className={
              inline
                ? "w-full"
                : "fixed inset-0 z-[90] flex items-center justify-center p-4 pointer-events-none"
            }
          >
            <div
              className={
                inline
                  ? "w-full flex flex-col"
                  : "w-full max-w-lg rounded-lg overflow-hidden pointer-events-auto flex flex-col"
              }
              style={
                inline
                  ? { background: "transparent" }
                  : {
                      background: "var(--bg-surface)",
                      border: "1px solid var(--border)",
                      boxShadow: "0 24px 60px rgba(0,0,0,0.5)",
                      maxHeight: "92vh",
                    }
              }
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header — modal shows the name + a close button; inline
                  shows a slim "Confirm with Riko · X of N" cue (the chat
                  card already carries the procedure name above this). */}
              <div
                className={
                  inline
                    ? "px-4 pt-3 pb-1 flex items-center justify-between gap-3"
                    : "px-5 py-3 flex items-center justify-between gap-3"
                }
                style={inline ? undefined : { borderBottom: "1px solid var(--border)" }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles size={inline ? 12 : 14} style={{ color: "var(--green)", flexShrink: 0 }} />
                  <p
                    className={
                      inline
                        ? "text-[10px] font-bold uppercase tracking-wider"
                        : "text-[12px] font-bold truncate"
                    }
                    style={{ color: inline ? "var(--text-4)" : "var(--text-1)" }}
                  >
                    {inline
                      ? starting
                        ? "Starting Riko"
                        : isSummary
                        ? "Review & run"
                        : "Confirm with Riko"
                      : procedure.name}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className="text-[10px] tabular-nums"
                    style={{ color: "var(--text-4)" }}
                  >
                    {isSummary ? "Review" : `${step + 1} of ${total}`}
                  </span>
                  {!inline && (
                    <button
                      onClick={() => onCancel?.()}
                      className="cursor-pointer"
                      style={{ color: "var(--text-4)" }}
                      aria-label="Close"
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
              </div>

              {/* Progress bar */}
              <div className="h-0.5" style={{ background: "var(--border)" }}>
                <div
                  style={{
                    height: "100%",
                    width: `${(Math.min(step, total) / total) * 100}%`,
                    background: "var(--green)",
                    transition: "width 200ms",
                  }}
                />
              </div>

              {/* Body */}
              <div className={inline ? "px-4 py-3" : "px-5 py-5 overflow-y-auto"}>
                {starting ? (
                  <div className="flex flex-col items-center justify-center py-10 text-center">
                    <Sparkles
                      size={28}
                      className="animate-pulse mb-3"
                      style={{ color: "var(--green)" }}
                    />
                    <p
                      className="text-[14px] font-bold"
                      style={{
                        color: "var(--text-1)",
                        fontFamily: "'Space Grotesk', sans-serif",
                      }}
                    >
                      Starting Riko…
                    </p>
                    <p className="text-[11px] mt-1" style={{ color: "var(--text-3)" }}>
                      Spinning up {procedure.name}. Watch the steps in the chat thread.
                    </p>
                  </div>
                ) : !isSummary && q ? (
                  <div>
                    <p
                      className="text-[14px] font-bold mb-1"
                      style={{
                        color: "var(--text-1)",
                        fontFamily: "'Space Grotesk', sans-serif",
                      }}
                    >
                      {q.label}
                    </p>
                    {q.hint && (
                      <p className="text-[11px] mb-3" style={{ color: "var(--text-3)" }}>
                        {q.hint}
                      </p>
                    )}

                    {q.kind === "confirm" && (
                      <div
                        className="flex items-center gap-2 rounded-md px-3 py-2.5 mt-2"
                        style={{
                          background: "color-mix(in srgb, var(--green) 8%, transparent)",
                          border:
                            "1px solid color-mix(in srgb, var(--green) 26%, transparent)",
                        }}
                      >
                        <Database
                          size={13}
                          style={{ color: "var(--green)", flexShrink: 0 }}
                        />
                        <span
                          className="text-[12px] flex-1 min-w-0"
                          style={{ color: "var(--text-1)" }}
                        >
                          {q.value}
                        </span>
                        <span
                          className="text-[10px] font-semibold"
                          style={{ color: "var(--green)" }}
                        >
                          auto
                        </span>
                      </div>
                    )}

                    {q.kind === "choice" && (
                      <div className="flex flex-col gap-2 mt-2">
                        {q.options.map((opt, i) => {
                          const sel = answers[q.key] === opt;
                          return (
                            <button
                              key={opt}
                              onClick={() => setChoice(q.key, opt)}
                              className="flex items-center gap-2 rounded-md px-3 py-2.5 text-left cursor-pointer text-[12px]"
                              style={{
                                background: sel
                                  ? "color-mix(in srgb, var(--green) 12%, transparent)"
                                  : "var(--bg-primary)",
                                border: `1px solid ${
                                  sel
                                    ? "color-mix(in srgb, var(--green) 40%, transparent)"
                                    : "var(--border)"
                                }`,
                                color: "var(--text-1)",
                              }}
                            >
                              <span
                                className="w-4 h-4 rounded-full flex items-center justify-center flex-shrink-0"
                                style={{
                                  border: `1.5px solid ${sel ? "var(--green)" : "var(--border)"}`,
                                  background: sel ? "var(--green)" : "transparent",
                                }}
                              >
                                {sel && <Check size={10} style={{ color: "#fff" }} />}
                              </span>
                              <span
                                className="text-[10px] font-bold"
                                style={{ color: "var(--text-4)" }}
                              >
                                {i + 1}
                              </span>
                              {opt}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {q.kind === "multi" && (
                      <div className="flex flex-col gap-2 mt-2">
                        {q.options.map((opt) => {
                          const cur = (answers[q.key] as string[]) ?? [];
                          const sel = cur.includes(opt);
                          return (
                            <button
                              key={opt}
                              onClick={() => toggleMulti(q.key, opt)}
                              className="flex items-center gap-2 rounded-md px-3 py-2.5 text-left cursor-pointer text-[12px]"
                              style={{
                                background: sel
                                  ? "color-mix(in srgb, var(--green) 12%, transparent)"
                                  : "var(--bg-primary)",
                                border: `1px solid ${
                                  sel
                                    ? "color-mix(in srgb, var(--green) 40%, transparent)"
                                    : "var(--border)"
                                }`,
                                color: "var(--text-1)",
                              }}
                            >
                              <span
                                className="w-4 h-4 rounded flex items-center justify-center flex-shrink-0"
                                style={{
                                  border: `1.5px solid ${sel ? "var(--green)" : "var(--border)"}`,
                                  background: sel ? "var(--green)" : "transparent",
                                }}
                              >
                                {sel && <Check size={10} style={{ color: "#fff" }} />}
                              </span>
                              {opt}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  <div>
                    <p
                      className="text-[14px] font-bold mb-1"
                      style={{
                        color: "var(--text-1)",
                        fontFamily: "'Space Grotesk', sans-serif",
                      }}
                    >
                      Here&apos;s what I&apos;ll run
                    </p>
                    <p className="text-[11px] mb-3" style={{ color: "var(--text-3)" }}>
                      Confirm and Riko starts. Nothing posts to Tally without your
                      sign-off.
                    </p>
                    <div className="flex flex-col gap-1.5">
                      {questions.map((qq) => {
                        const a = answers[qq.key];
                        const display = Array.isArray(a)
                          ? a.length
                            ? a.join(", ")
                            : "Skipped"
                          : a ?? (qq.kind === "confirm" ? qq.value : "Skipped");
                        return (
                          <div
                            key={qq.key}
                            className="flex items-start justify-between gap-3 rounded-md px-3 py-2"
                            style={{
                              background: "var(--bg-primary)",
                              border: "1px solid var(--border)",
                            }}
                          >
                            <span
                              className="text-[10.5px] flex-shrink-0"
                              style={{ color: "var(--text-4)" }}
                            >
                              {qq.label}
                            </span>
                            <span
                              className="text-[11.5px] text-right"
                              style={{ color: "var(--text-1)" }}
                            >
                              {display}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    {summaryExtras && (
                      <div className="mt-3">{summaryExtras}</div>
                    )}
                  </div>
                )}
              </div>

              {/* Footer nav — hidden during the Starting… beat */}
              {!starting && (
              <div
                className={
                  inline
                    ? "px-4 py-3 flex items-center justify-between gap-2"
                    : "px-5 py-3 flex items-center justify-between gap-2"
                }
                style={{
                  borderTop: "1px solid var(--border)",
                  background: inline ? "transparent" : "var(--bg-secondary)",
                }}
              >
                {step > 0 ? (
                  <button
                    onClick={back}
                    className="flex items-center gap-1 text-[11px] font-medium px-2.5 py-1.5 rounded-md cursor-pointer"
                    style={{ color: "var(--text-3)" }}
                  >
                    <ChevronLeft size={13} />
                    Back
                  </button>
                ) : inline ? (
                  <span />
                ) : (
                  <button
                    onClick={() => onCancel?.()}
                    className="flex items-center gap-1 text-[11px] font-medium px-2.5 py-1.5 rounded-md cursor-pointer"
                    style={{ color: "var(--text-3)" }}
                  >
                    <ChevronLeft size={13} />
                    Cancel
                  </button>
                )}
                <div className="flex items-center gap-2">
                  {!isSummary && (
                    <button
                      onClick={next}
                      className="text-[11px] font-medium px-2.5 py-1.5 rounded-md cursor-pointer"
                      style={{ color: "var(--text-4)" }}
                    >
                      Skip
                    </button>
                  )}
                  {isSummary ? (
                    <button
                      onClick={confirmRun}
                      className="flex items-center gap-1 text-[11px] font-semibold px-3 py-1.5 rounded-md cursor-pointer"
                      style={{ background: "var(--green)", color: "#fff" }}
                    >
                      Start job
                      <ArrowRight size={12} />
                    </button>
                  ) : (
                    <button
                      onClick={next}
                      className="flex items-center gap-1 text-[11px] font-semibold px-3 py-1.5 rounded-md cursor-pointer"
                      style={{ background: "var(--green)", color: "#fff" }}
                    >
                      {step === total - 1 ? "Review" : "Next"}
                      <ChevronRight size={12} />
                    </button>
                  )}
                </div>
              </div>
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
