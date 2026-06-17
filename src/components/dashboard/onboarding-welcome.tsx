"use client";

/* OnboardingWelcome — the first-login gate on the client box. The whole
   wow layer (hero band + insight ticker + "Riko noticed") holds behind
   this until the founder taps "Get started", which marks onboarding done
   (engine owns the seen-gate via shouldShowWelcome / markOnboarded) and
   lets the one-time reveal fire. So a brand-new prospect gets a warm,
   honest intro before a wall of (demo) numbers — not after.

   Deliberately NOT dismissible by backdrop/Esc: "Get started" is the one
   way through, so onboarding is a real step. Reduced-motion shows the
   same card in a single fade. Brand green, Lucide, honest sample-data
   framing. */

import { useEffect } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowRight, BookOpen, ShieldCheck, MessageSquareText } from "lucide-react";
import { RikoMark, useCelebratingPulse } from "@/components/ui/riko-mark";

function ValueRow({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 text-left">
      <span
        className="flex-shrink-0 mt-0.5 grid place-items-center rounded-md"
        style={{ width: 26, height: 26, background: "color-mix(in srgb, var(--green) 12%, transparent)", color: "var(--green)" }}
        aria-hidden
      >
        {icon}
      </span>
      <p className="text-[12.5px] leading-snug" style={{ color: "var(--text-2)" }}>
        {children}
      </p>
    </div>
  );
}

export function OnboardingWelcome({
  open,
  companyName,
  onGetStarted,
}: {
  open: boolean;
  companyName?: string;
  onGetStarted: () => void;
}) {
  const reduce = !!useReducedMotion();
  const [mode, celebrate] = useCelebratingPulse(1200);

  // One gentle pulse a beat after the card lands.
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => celebrate(), reduce ? 50 : 700);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reduce]);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 z-[120]"
            style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(3px)" }}
          />
          <motion.div
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 20, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.98 }}
            transition={{ duration: 0.26, ease: "easeOut" }}
            className="fixed inset-0 z-[130] flex items-center justify-center p-4 pointer-events-none"
          >
            <div
              className="w-[calc(100%-2rem)] max-w-md rounded-2xl overflow-hidden pointer-events-auto"
              style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", boxShadow: "0 24px 60px rgba(0,0,0,0.5)", maxHeight: "90dvh" }}
            >
              <div className="px-6 pt-7 pb-6 flex flex-col items-center text-center gap-4">
                <RikoMark size={56} mode={mode === "celebrating" ? "celebrating" : "idle"} />
                <div>
                  <p className="text-[17px] font-bold" style={{ color: "var(--text-1)" }}>
                    Welcome to Riko
                  </p>
                  <p className="text-[12.5px] mt-1" style={{ color: "var(--text-3)" }}>
                    Your books, read and explained.
                  </p>
                </div>

                <div className="flex flex-col gap-2.5 w-full max-w-[320px] mx-auto mt-1">
                  <ValueRow icon={<MessageSquareText size={14} aria-hidden />}>
                    Ask in plain English (cash, sales, who owes you, GST) and Riko answers from the books.
                  </ValueRow>
                  <ValueRow icon={<BookOpen size={14} aria-hidden />}>
                    Every figure is read live from Tally and traced to its source.
                  </ValueRow>
                  <ValueRow icon={<ShieldCheck size={14} aria-hidden />}>
                    Read-only: Riko drafts, you approve. Nothing posts without your say-so.
                  </ValueRow>
                </div>

                <p
                  className="text-[10.5px] leading-snug rounded-md px-3 py-2"
                  style={{ background: "color-mix(in srgb, var(--blue) 8%, transparent)", color: "var(--text-3)", border: "1px solid color-mix(in srgb, var(--blue) 18%, transparent)" }}
                >
                  You will explore {companyName ? companyName : "a real company"}&apos;s books: real Tally
                  data, shown as a sample. Your own numbers appear once you connect your Tally.
                </p>

                <button
                  onClick={onGetStarted}
                  className="flex items-center gap-2 text-[13px] font-semibold px-5 py-2.5 rounded-lg cursor-pointer w-full justify-center mt-0.5"
                  style={{ background: "var(--green)", color: "#fff" }}
                >
                  Get started <ArrowRight size={15} />
                </button>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
