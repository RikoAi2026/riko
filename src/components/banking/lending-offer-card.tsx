"use client";

/* ═══════════════════════════════════════════════════════════════
   LendingOfferCard — a reusable, instrument-agnostic financing offer.

   NOT an ad. It's Riko proposing a specific instrument against a
   specific signal in the founder's own books, with the indicative
   number computed deterministically and the eligibility basis stated
   plainly. Reuse for other instruments (CC/OD enhancement, term loan)
   by passing a different `offer`.
   ═══════════════════════════════════════════════════════════════ */

import { Banknote, ArrowRight, ShieldCheck, Sparkles, Calculator } from "lucide-react";
import { motion } from "framer-motion";

export interface LendingOffer {
  /** What Riko spotted, e.g. "₹18L receivable from Amazon · 60-day terms". */
  signal: string;
  /** Instrument name, e.g. "ICICI Bill Discounting". */
  instrument: string;
  /** Big headline, e.g. "Unlock ~₹15.3L now". */
  indicativeHeadline: string;
  /** Sub-line, e.g. "~10.5% p.a. · 60 days · subject to ICICI review". */
  indicativeSub: string;
  /** The credit nuance — why this clears even for a cash-tight seller. */
  eligibilityNote: string;
  /** Determinism note — computed from their own books. */
  computedNote: string;
  /** CTA label, e.g. "Check eligibility with ICICI". */
  ctaLabel: string;
}

interface LendingOfferCardProps {
  offer: LendingOffer;
  onCta: () => void;
}

export function LendingOfferCard({ offer, onCta }: LendingOfferCardProps) {
  const accent = "var(--banking)";
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="rounded-xl overflow-hidden"
      style={{ background: "var(--bg-surface)", border: `1px solid color-mix(in srgb, ${accent} 35%, var(--border))` }}
    >
      {/* Header — instrument + "Riko proposal" framing */}
      <div
        className="flex items-center justify-between gap-2 px-4 py-2.5"
        style={{ background: "var(--banking-bg)", borderBottom: `1px solid color-mix(in srgb, ${accent} 25%, transparent)` }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Banknote size={15} style={{ color: accent, flexShrink: 0 }} />
          <span className="text-[12.5px] font-bold truncate" style={{ color: accent }}>
            {offer.instrument}
          </span>
        </div>
        <span className="flex items-center gap-1 text-[9.5px] font-bold uppercase tracking-wider flex-shrink-0" style={{ color: accent }}>
          <Sparkles size={10} />
          Riko proposal
        </span>
      </div>

      <div className="px-4 py-3 flex flex-col gap-3">
        {/* Signal */}
        <div>
          <p className="text-[9.5px] font-bold uppercase tracking-wider mb-0.5" style={{ color: "var(--text-4)" }}>
            What Riko spotted
          </p>
          <p className="text-[12.5px] font-medium" style={{ color: "var(--text-1)" }}>
            {offer.signal}
          </p>
        </div>

        {/* Indicative headline */}
        <div className="rounded-lg px-3 py-2.5" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}>
          <p
            className="text-[20px] font-bold leading-tight tabular-nums"
            style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
          >
            {offer.indicativeHeadline}
          </p>
          <p className="text-[11px] mt-0.5" style={{ color: "var(--text-3)" }}>
            {offer.indicativeSub}
          </p>
        </div>

        {/* Eligibility nuance — buyer-backed */}
        <div className="flex items-start gap-2 rounded-md px-2.5 py-2" style={{ background: "color-mix(in srgb, var(--banking) 8%, transparent)" }}>
          <ShieldCheck size={13} style={{ color: accent, flexShrink: 0, marginTop: 1 }} />
          <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>
            {offer.eligibilityNote}
          </p>
        </div>

        {/* Determinism note */}
        <div className="flex items-start gap-2">
          <Calculator size={12} style={{ color: "var(--text-4)", flexShrink: 0, marginTop: 1 }} />
          <p className="text-[10.5px] leading-relaxed" style={{ color: "var(--text-3)" }}>
            {offer.computedNote}
          </p>
        </div>

        {/* CTA */}
        <button
          onClick={onCta}
          className="flex items-center justify-center gap-1.5 text-[12.5px] font-semibold py-2.5 rounded-md cursor-pointer w-full"
          style={{ background: accent, color: "#fff" }}
        >
          {offer.ctaLabel}
          <ArrowRight size={14} />
        </button>

        <p className="text-[9.5px] italic text-center" style={{ color: "var(--text-4)" }}>
          Indicative only, subject to ICICI review. Riko proposes — you approve.
        </p>
      </div>
    </motion.div>
  );
}
