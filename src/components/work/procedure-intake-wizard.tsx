"use client";

/* ═══════════════════════════════════════════════════════════════
   ProcedureIntakeWizard — confirm-first paginated intake.

   Ramp / Claude-informed. Instead of a single Required|Value table,
   Riko asks one question per screen, confirms the auto-resolved
   inputs, then echoes a summary before running.

   Keyboard-native (the Claude reference): number keys 1–9 pick an
   option, Enter continues / runs, Backspace goes back, a single
   choice auto-advances, and any choice/multi offers a free-text
   "Other". Keys are bound to the CARD (a focusable container), not
   window — so inline, in the chat thread, they never hijack the
   message composer: focus the card and keys drive the wizard; click
   into the composer and keys type there.

   Two render modes:
   - inline (chat): renders directly inside the procedure-launch card.
   - modal: the original centered overlay (kept for any non-chat use).

   Questions are CONTEXTUAL per procedure (see CONTEXTUAL_QUESTIONS),
   and the answers are FUNCTIONAL: onConfirm hands them to the run,
   which threads them into the computation (cash-runway levers) and
   into the "here's what I assumed" block for every procedure.
   ═══════════════════════════════════════════════════════════════ */

import { useState, useEffect, useCallback, useRef, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  X,
  ChevronLeft,
  ChevronRight,
  Check,
  Database,
  Sparkles,
  ArrowRight,
  Plus,
  Pencil,
} from "lucide-react";
import { type Procedure } from "@/lib/procedures";
import { resolveLiveCompany } from "@/lib/founder-briefing-live";

/* GST procedures resolve their company + month from the LIVE books (the
   company-aware month dropdown in the confirm card). For these, the
   static company/GSTIN mock strings would contradict the live picker —
   so the wizard overrides them with the real resolved company. */
const LIVE_GST_SLUGS = new Set(["gstr-1-outward-prep", "gstr-2b-recon"]);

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

function buildQuestions(
  p: Procedure,
  resolvedOverrides: Record<string, string> = {},
): WizardQ[] {
  // GSTR-1 and GSTR-2B both pick their month via the live, company-aware
  // dropdown in the confirm card, so skip the static "period" confirm here
  // to avoid two competing period controls.
  const qs: WizardQ[] = p.input_schema
    .filter((s) => !(LIVE_GST_SLUGS.has(p.slug) && s.slot_key === "period"))
    .map((s) => {
      const resolved = resolvedOverrides[s.slot_key] ?? s.tally_resolved;
      return {
        kind: "confirm" as const,
        key: s.slot_key,
        label: s.label,
        value:
          s.accepts === "tally"
            ? resolved ?? "Pulled from Tally"
            : s.accepts === "file"
            ? "You'll attach this at run"
            : resolved ?? "—",
        hint: s.hint,
      };
    });
  // Contextual decision questions for THIS procedure (if any).
  for (const q of CONTEXTUAL_QUESTIONS[p.slug] ?? []) qs.push(q);
  return qs;
}

interface Props {
  procedure: Procedure | null;
  open?: boolean;
  /** Receives the founder's intake answers so the run can use them
   *  (cash-runway levers feed computeCashRunwayLive; every procedure
   *  turns them into "here's what I assumed" lines). */
  onConfirm: (answers: Record<string, string | string[]>) => void;
  onCancel?: () => void;
  /** Counterparty named in the launching command — overrides the
   *  procedure's static "party" slot so the clicked/typed party shows
   *  instead of the hardcoded default. */
  partyOverride?: string;
  /** Render inline (inside the chat launch card) instead of as a modal. */
  inline?: boolean;
  /** Content shown on the summary step (deliverables, template pick,
   *  column mapping…) — supplied by the chat launch card. */
  summaryExtras?: ReactNode;
  resolvedOverrides?: Record<string, string>;
}

/** Free-text "Other" row — type your own answer for a choice/multi. */
function OtherRow({
  placeholder,
  value,
  onChange,
  onSubmit,
  selected,
}: {
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  onSubmit: (v: string) => void;
  selected?: boolean;
}) {
  return (
    <div
      className="flex items-center gap-2 rounded-md px-3 py-2 mt-0.5"
      style={{
        background: selected
          ? "color-mix(in srgb, var(--green) 12%, transparent)"
          : "var(--bg-primary)",
        border: `1px solid ${
          selected
            ? "color-mix(in srgb, var(--green) 40%, transparent)"
            : "var(--border)"
        }`,
      }}
    >
      <Plus size={12} style={{ color: "var(--text-4)", flexShrink: 0 }} />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="flex-1 text-[12px] bg-transparent outline-none min-w-0"
        style={{ color: "var(--text-1)" }}
        // Keep keystrokes in the field — don't let them bubble to the
        // card's number/Enter handler.
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && value.trim()) {
            e.preventDefault();
            onSubmit(value.trim());
          }
        }}
      />
      {value.trim() && (
        <button
          onClick={() => onSubmit(value.trim())}
          className="text-[10px] font-semibold cursor-pointer flex-shrink-0"
          style={{ color: "var(--green)" }}
        >
          Add
        </button>
      )}
    </div>
  );
}

export function ProcedureIntakeWizard({
  procedure,
  open = false,
  onConfirm,
  onCancel,
  partyOverride,
  inline = false,
  summaryExtras,
  resolvedOverrides,
}: Props) {
  const baseQuestions = procedure ? buildQuestions(procedure, resolvedOverrides) : [];
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [starting, setStarting] = useState(false);
  const [otherText, setOtherText] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const autoAdvanceRef = useRef<number | null>(null);

  // For GST procedures, resolve the REAL company from the live books so the
  // Company / GSTIN rows reflect the actual taxpayer (e.g. Purple Company M)
  // instead of the static mock. The month picker already does this; this
  // keeps the whole card consistent. Falls back to the mock value only when
  // live mode is off (the pure-Vercel demo), never a fabricated live value.
  const isLiveGst = procedure ? LIVE_GST_SLUGS.has(procedure.slug) : false;
  const [liveCompany, setLiveCompany] = useState<{ id: number; name: string } | null>(null);
  const [liveResolved, setLiveResolved] = useState(false);
  // Resolve the REAL selected company from the live books for EVERY
  // procedure (not just GST) so the Company slot names the company the
  // user is actually on — never the procedure's static mock default
  // (e.g. "Bandra Soap" on a Meeting Prep Brief while viewing Purple).
  // The frozen spec.company can be stale if live mode was still probing
  // when the launch message was built; this is the authoritative read.
  useEffect(() => {
    let alive = true;
    resolveLiveCompany()
      .then((c) => {
        if (!alive) return;
        setLiveCompany(c);
        setLiveResolved(true);
      })
      .catch(() => {
        if (alive) setLiveResolved(true);
      });
    return () => {
      alive = false;
    };
  }, [procedure?.slug]);

  const questions: WizardQ[] = baseQuestions.map((q) => {
    if (q.kind !== "confirm") return q;
    // Party named in the launching command beats the slot's static default
    // (so "draft a call script for Buy More" shows Buy More, not the mock).
    if (q.key === "party" && partyOverride) return { ...q, value: partyOverride };
    if (q.key === "company") {
      // Authoritative live-company read for ANY procedure. Falls back to
      // the (overridden or mock) static value only when live mode is off.
      return {
        ...q,
        value: liveCompany
          ? liveCompany.name
          : liveResolved
          ? q.value // live mode off → keep the static company
          : "Resolving from your live books…",
      };
    }
    if (isLiveGst && q.key === "gstin") {
      // The live RDS extract doesn't carry the company GSTIN — show an
      // honest NA rather than a fabricated one once live mode is confirmed.
      return liveCompany ? { ...q, value: "— not in the live extract" } : q;
    }
    return q;
  });
  const total = questions.length;

  const isSummary = step >= total;

  const clearAuto = useCallback(() => {
    if (autoAdvanceRef.current != null) {
      window.clearTimeout(autoAdvanceRef.current);
      autoAdvanceRef.current = null;
    }
  }, []);
  const next = useCallback(() => {
    clearAuto();
    setStep((s) => Math.min(s + 1, total));
  }, [clearAuto, total]);
  const back = useCallback(() => {
    clearAuto();
    setStep((s) => Math.max(s - 1, 0));
  }, [clearAuto]);
  const jumpTo = useCallback(
    (i: number) => {
      clearAuto();
      setStep(Math.max(0, Math.min(i, total)));
    },
    [clearAuto, total],
  );
  // A single-choice pick auto-advances after a short beat so the
  // selection is visible — the snappy Claude/Ramp feel.
  const autoAdvance = useCallback(() => {
    clearAuto();
    autoAdvanceRef.current = window.setTimeout(() => next(), 260);
  }, [clearAuto, next]);

  // Brief "Starting…" beat so confirming doesn't snap straight into the run.
  const confirmRun = useCallback(() => {
    clearAuto();
    setStarting((p) => {
      if (p) return p;
      window.setTimeout(() => onConfirm(answers), 850);
      return true;
    });
  }, [onConfirm, answers, clearAuto]);

  // (Re)open → reset to question 1.
  useEffect(() => {
    if (open || inline) {
      setStep(0);
      setAnswers({});
      setStarting(false);
      setOtherText("");
    }
  }, [open, inline, procedure?.slug]);
  // Clear the "Other" field whenever the step changes.
  useEffect(() => {
    setOtherText("");
  }, [step]);
  // Tidy any pending auto-advance on unmount.
  useEffect(() => () => clearAuto(), [clearAuto]);
  // Keep the keyboard live: focus the card on open and after each step
  // change (a clicked option button unmounts on advance, which would
  // otherwise drop focus to <body> and stop number/Enter from working).
  // preventScroll so re-focusing never yanks the chat thread.
  useEffect(() => {
    if ((open || inline) && !starting) {
      rootRef.current?.focus({ preventScroll: true });
    }
  }, [open, inline, step, starting, procedure?.slug]);

  const q = !isSummary ? questions[step] : null;
  const setChoice = (key: string, val: string) =>
    setAnswers((a) => ({ ...a, [key]: val }));
  const chooseChoice = (key: string, val: string) => {
    setChoice(key, val);
    autoAdvance();
  };
  const toggleMulti = (key: string, val: string) =>
    setAnswers((a) => {
      const cur = (a[key] as string[]) ?? [];
      return {
        ...a,
        [key]: cur.includes(val) ? cur.filter((v) => v !== val) : [...cur, val],
      };
    });

  // Card-scoped key handler — never bound to window, so inline it can't
  // hijack the chat composer. Ignores keystrokes aimed at the "Other"
  // text field.
  const handleKey = (e: React.KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (starting) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (isSummary) confirmRun();
      else next();
    } else if (e.key === "Backspace") {
      if (step > 0) {
        e.preventDefault();
        back();
      }
    } else if (e.key === "Escape") {
      if (!inline) onCancel?.();
    } else if (q && /^[1-9]$/.test(e.key)) {
      const i = Number(e.key) - 1;
      if (q.kind === "choice" && q.options[i]) {
        e.preventDefault();
        chooseChoice(q.key, q.options[i]);
      } else if (q.kind === "multi" && q.options[i]) {
        e.preventDefault();
        toggleMulti(q.key, q.options[i]);
      }
    }
  };

  // A custom (typed) choice answer that isn't one of the presets.
  const customChoice =
    q && q.kind === "choice" && typeof answers[q.key] === "string"
      ? !q.options.includes(answers[q.key] as string)
      : false;

  const hint = starting
    ? ""
    : isSummary
    ? "↵ run · ⌫ back"
    : q?.kind === "choice"
    ? `1–${(q.options.length)} pick · ↵ next${step > 0 ? " · ⌫ back" : ""}`
    : q?.kind === "multi"
    ? `1–${(q.options.length)} toggle · ↵ next${step > 0 ? " · ⌫ back" : ""}`
    : `↵ continue${step > 0 ? " · ⌫ back" : ""}`;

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
              ref={rootRef}
              tabIndex={0}
              onKeyDown={handleKey}
              className={
                inline
                  ? "w-full flex flex-col"
                  : "w-full max-w-lg rounded-lg overflow-hidden pointer-events-auto flex flex-col"
              }
              style={
                inline
                  ? { background: "transparent", outline: "none" }
                  : {
                      background: "var(--bg-surface)",
                      border: "1px solid var(--border)",
                      boxShadow: "0 24px 60px rgba(0,0,0,0.5)",
                      maxHeight: "92vh",
                      outline: "none",
                    }
              }
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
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
                    width: `${(Math.min(step, total) / (total || 1)) * 100}%`,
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
                              onClick={() => chooseChoice(q.key, opt)}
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
                                className="text-[10px] font-bold tabular-nums"
                                style={{ color: "var(--text-4)" }}
                              >
                                {i + 1}
                              </span>
                              {opt}
                            </button>
                          );
                        })}
                        <OtherRow
                          placeholder="Other… (type your own)"
                          value={otherText}
                          onChange={setOtherText}
                          selected={customChoice}
                          onSubmit={(v) => {
                            setChoice(q.key, v);
                            setOtherText("");
                            autoAdvance();
                          }}
                        />
                      </div>
                    )}

                    {q.kind === "multi" && (
                      <div className="flex flex-col gap-2 mt-2">
                        {q.options.map((opt, i) => {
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
                              <span
                                className="text-[10px] font-bold tabular-nums"
                                style={{ color: "var(--text-4)" }}
                              >
                                {i + 1}
                              </span>
                              {opt}
                            </button>
                          );
                        })}
                        <OtherRow
                          placeholder="Add another…"
                          value={otherText}
                          onChange={setOtherText}
                          onSubmit={(v) => {
                            toggleMulti(q.key, v);
                            setOtherText("");
                          }}
                        />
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
                      Confirm and Riko starts. Tap any line to change it. Nothing
                      posts to Tally without your sign-off.
                    </p>
                    <div className="flex flex-col gap-1.5">
                      {questions.map((qq, i) => {
                        const a = answers[qq.key];
                        const display = Array.isArray(a)
                          ? a.length
                            ? a.join(", ")
                            : "Skipped"
                          : a ?? (qq.kind === "confirm" ? qq.value : "Skipped");
                        const editable = qq.kind !== "confirm";
                        return (
                          <button
                            key={qq.key}
                            onClick={() => jumpTo(i)}
                            className="group flex items-start justify-between gap-3 rounded-md px-3 py-2 text-left cursor-pointer w-full"
                            style={{
                              background: "var(--bg-primary)",
                              border: "1px solid var(--border)",
                            }}
                          >
                            <span
                              className="text-[10.5px] flex-shrink-0 flex items-center gap-1"
                              style={{ color: "var(--text-4)" }}
                            >
                              {editable && (
                                <Pencil
                                  size={9}
                                  className="opacity-0 group-hover:opacity-100 transition-opacity"
                                  style={{ color: "var(--text-4)" }}
                                />
                              )}
                              {qq.label}
                            </span>
                            <span
                              className="text-[11.5px] text-right"
                              style={{ color: "var(--text-1)" }}
                            >
                              {display}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {summaryExtras && <div className="mt-3">{summaryExtras}</div>}
                  </div>
                )}
              </div>

              {/* Keyboard hint */}
              {!starting && hint && (
                <div
                  className={inline ? "px-4 pb-1" : "px-5 pb-1"}
                  style={{ color: "var(--text-4)" }}
                >
                  <span className="text-[9.5px] tracking-wide">{hint}</span>
                </div>
              )}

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
