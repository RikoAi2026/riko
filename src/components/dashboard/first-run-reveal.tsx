"use client";

/* FirstRunReveal — the one-time "Riko just read your books" moment.
   Shown once per identity on the first Dashboard view (the engine owns
   the seen-gate via shouldShowReveal/markRevealSeen; this component is
   pure presentation: open + onClose). Balanced tone — a short count-up
   of real book facts, one RikoMark celebrate pulse, honest framing,
   skippable from frame one (X / Esc / backdrop). Reduced-motion shows
   the same facts in a single fade. */

import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { X, ArrowRight, BookOpen } from "lucide-react";
import { RikoMark, useCelebratingPulse } from "@/components/ui/riko-mark";
import type { WowReveal } from "@/lib/dashboard-wow";

/** Stepped count-up (no perf.now / rAF — interval-based, SSR-safe). */
function useCountUp(target: number, active: boolean, instant: boolean, durationMs = 900): number {
  const [val, setVal] = useState(0);
  useEffect(() => {
    if (!active) {
      setVal(0);
      return;
    }
    if (instant || target <= 0) {
      setVal(target);
      return;
    }
    const steps = 28;
    let i = 0;
    const id = window.setInterval(() => {
      i += 1;
      setVal(Math.round((target * i) / steps));
      if (i >= steps) {
        setVal(target);
        window.clearInterval(id);
      }
    }, durationMs / steps);
    return () => window.clearInterval(id);
  }, [target, active, instant, durationMs]);
  return val;
}

function FactRow({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <span
        className="text-[22px] font-bold tabular-nums leading-none"
        style={{ color: "var(--green)", fontFamily: "'Space Grotesk', sans-serif" }}
      >
        {value}
      </span>
      <span className="text-[12px]" style={{ color: "var(--text-2)" }}>
        {label}
      </span>
    </div>
  );
}

export function FirstRunReveal({
  reveal,
  open,
  onClose,
}: {
  reveal: WowReveal | null;
  open: boolean;
  onClose: () => void;
}) {
  const reduce = !!useReducedMotion();
  const [mode, celebrate] = useCelebratingPulse(1400);

  // Esc closes.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Fire the single celebrate pulse a beat after the facts land.
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => celebrate(), reduce ? 100 : 1600);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reduce]);

  const months = useCountUp(reveal?.months ?? 0, open, reduce, 900);
  const vouchers = useCountUp(reveal?.vouchers ?? 0, open, reduce, 1000);
  const skus = useCountUp(reveal?.skus ?? 0, open, reduce, 900);

  if (!reveal) return null;

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-[120]"
            style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(2px)" }}
            onClick={onClose}
          />
          <motion.div
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 20, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.98 }}
            transition={{ duration: 0.24, ease: "easeOut" }}
            className="fixed inset-0 z-[130] flex items-center justify-center p-4 pointer-events-none"
          >
            <div
              className="w-[calc(100%-2rem)] max-w-md rounded-2xl overflow-hidden pointer-events-auto"
              style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", boxShadow: "0 24px 60px rgba(0,0,0,0.5)", maxHeight: "90dvh" }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* close */}
              <div className="flex justify-end px-3 pt-3">
                <button onClick={onClose} className="p-1 rounded-md cursor-pointer" style={{ color: "var(--text-4)" }} aria-label="Skip">
                  <X size={16} />
                </button>
              </div>

              <div className="px-6 pb-6 -mt-2 flex flex-col items-center text-center gap-4">
                <RikoMark size={56} mode={mode === "celebrating" ? "celebrating" : "thinking"} />
                <div>
                  <p className="text-[15px] font-bold" style={{ color: "var(--text-1)" }}>
                    Riko just read the books.
                  </p>
                  <p className="text-[11px] mt-1 flex items-center justify-center gap-1" style={{ color: "var(--text-4)" }}>
                    <BookOpen size={11} aria-hidden /> {reveal.companyName} · live from Tally
                  </p>
                </div>

                <div className="flex flex-col items-start gap-2.5 w-full max-w-[260px] mx-auto">
                  {reveal.months != null && <FactRow value={months.toLocaleString("en-IN")} label="months of books read" />}
                  {reveal.vouchers != null && <FactRow value={vouchers.toLocaleString("en-IN")} label="sales vouchers" />}
                  {reveal.lifetimeSalesDisplay && (
                    <FactRow value={reveal.lifetimeSalesDisplay} label="in lifetime sales" />
                  )}
                  {reveal.skus != null && <FactRow value={skus.toLocaleString("en-IN")} label="stock items tracked" />}
                </div>

                <p
                  className="text-[10.5px] leading-snug rounded-md px-3 py-2"
                  style={{ background: "color-mix(in srgb, var(--blue) 8%, transparent)", color: "var(--text-3)", border: "1px solid color-mix(in srgb, var(--blue) 18%, transparent)" }}
                >
                  Real Tally books, shown as sample data
                  {reveal.anchorLabel ? ` (frozen at ${reveal.anchorLabel})` : ""}. Your own numbers
                  appear once you connect your Tally.
                </p>

                <button
                  onClick={onClose}
                  className="flex items-center gap-2 text-[13px] font-semibold px-5 py-2.5 rounded-lg cursor-pointer w-full justify-center"
                  style={{ background: "var(--green)", color: "#fff" }}
                >
                  See your dashboard <ArrowRight size={15} />
                </button>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
