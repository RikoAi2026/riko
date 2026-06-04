"use client";

/* ═══════════════════════════════════════════════════════════════
   ProcedureIntakeWizard — confirm-first paginated intake.

   Ramp-informed (Addendum I, item 2). Instead of a single
   Required|Value table, Riko asks one question per screen, confirms
   the auto-resolved inputs, then echoes a summary before running.
   Keyboard-navigable (Enter = next/start, Esc = cancel).

   Mockup-only: onConfirm just starts the (mock) job. The India-
   specific choice questions (single-vs-multi GSTIN, which registers)
   are appended for the demo so the wizard has real confirm-first
   questions to show without churning every procedure's input_schema.
   ═══════════════════════════════════════════════════════════════ */

import { useState, useEffect, useCallback } from "react";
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
  qs.push({
    kind: "choice",
    key: "scope",
    label: "Single GSTIN or multiple?",
    options: ["Single GSTIN", "Multiple GSTINs · consolidated"],
    hint: "Drives whether Riko consolidates across registrations.",
  });
  qs.push({
    kind: "multi",
    key: "registers",
    label: "Which sources feed this?",
    options: ["Sales register", "Purchase register", "Bank feed", "GSTR-2B"],
    hint: "Click to toggle. Riko confirms the sources before it pulls anything.",
  });
  return qs;
}

interface Props {
  procedure: Procedure | null;
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ProcedureIntakeWizard({
  procedure,
  open,
  onConfirm,
  onCancel,
}: Props) {
  const questions = procedure ? buildQuestions(procedure) : [];
  const total = questions.length;
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (open) {
      setStep(0);
      setAnswers({});
      setStarting(false);
    }
  }, [open, procedure?.slug]);

  const isSummary = step >= total;
  const next = useCallback(() => setStep((s) => Math.min(s + 1, total)), [total]);
  const back = useCallback(() => setStep((s) => Math.max(s - 1, 0)), []);
  // Brief "Starting…" beat so confirming doesn't snap straight into the run.
  const confirmRun = useCallback(() => {
    setStarting((p) => {
      if (p) return p;
      window.setTimeout(() => onConfirm(), 850);
      return true;
    });
  }, [onConfirm]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
      else if (e.key === "Enter") {
        if (isSummary) confirmRun();
        else next();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, isSummary, next, confirmRun, onCancel]);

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
      {open && procedure && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-[80]"
            style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(2px)" }}
            onClick={onCancel}
          />
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="fixed inset-0 z-[90] flex items-center justify-center p-4 pointer-events-none"
          >
            <div
              className="w-full max-w-lg rounded-lg overflow-hidden pointer-events-auto flex flex-col"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border)",
                boxShadow: "0 24px 60px rgba(0,0,0,0.5)",
                maxHeight: "92vh",
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div
                className="px-5 py-3 flex items-center justify-between gap-3"
                style={{ borderBottom: "1px solid var(--border)" }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles size={14} style={{ color: "var(--green)", flexShrink: 0 }} />
                  <p
                    className="text-[12px] font-bold truncate"
                    style={{ color: "var(--text-1)" }}
                  >
                    {procedure.name}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className="text-[10px] tabular-nums"
                    style={{ color: "var(--text-4)" }}
                  >
                    {isSummary ? "Review" : `${step + 1} of ${total}`}
                  </span>
                  <button
                    onClick={onCancel}
                    className="cursor-pointer"
                    style={{ color: "var(--text-4)" }}
                    aria-label="Close"
                  >
                    <X size={15} />
                  </button>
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
              <div className="px-5 py-5 overflow-y-auto">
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
                  </div>
                )}
              </div>

              {/* Footer nav — hidden during the Starting… beat */}
              {!starting && (
              <div
                className="px-5 py-3 flex items-center justify-between gap-2"
                style={{
                  borderTop: "1px solid var(--border)",
                  background: "var(--bg-secondary)",
                }}
              >
                <button
                  onClick={step === 0 ? onCancel : back}
                  className="flex items-center gap-1 text-[11px] font-medium px-2.5 py-1.5 rounded-md cursor-pointer"
                  style={{ color: "var(--text-3)" }}
                >
                  <ChevronLeft size={13} />
                  {step === 0 ? "Cancel" : "Back"}
                </button>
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
