"use client";

/* ═══════════════════════════════════════════════════════════════
   RikoThinking — reusable loading primitive.

   Wraps RikoMark in thinking mode with a label slot. Use anywhere
   Riko is processing async work: chat loading, sync indicators,
   bulk-import uploads, bank-recon match-in-flight, evidence
   resolution.

   One component, one motion language, applied everywhere — so
   "Riko is doing something" looks the same across the product.

   Per the Emotional Design Roadmap, Phase 2 (mode activation):
   the mascot should track the system's actual state, not be
   decorative.
   ═══════════════════════════════════════════════════════════════ */

import { motion } from "framer-motion";
import { RikoMark } from "@/components/ui/riko-mark";

interface RikoThinkingProps {
  /** Label shown next to the spinning mark. Default copy is brand-voice. */
  label?: string;
  /** Mark size. Match the surrounding type scale. */
  size?: number;
  /** Optional live elapsed-time string ("0.7s") rendered to the right
   *  in monospace. Use when there's a real wait the user is tracking. */
  elapsed?: string;
  /** Compact layout — for inline use (e.g., in a button or chip). */
  compact?: boolean;
}

export function RikoThinking({
  label = "Riko is reading your books…",
  size = 18,
  elapsed,
  compact = false,
}: RikoThinkingProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="inline-flex items-center gap-2"
      style={
        compact
          ? undefined
          : {
              padding: "8px 12px",
              background: "var(--bg-surface)",
              border: "1px solid var(--border)",
              borderRadius: 10,
            }
      }
    >
      <RikoMark size={size} mode="thinking" ariaLabel="Riko is processing" />
      <span
        className="text-[12px] font-medium"
        style={{ color: "var(--text-2)" }}
      >
        {label}
      </span>
      {elapsed && (
        <span
          className="text-[10.5px] font-mono tabular-nums"
          style={{ color: "var(--text-4)" }}
        >
          {elapsed}
        </span>
      )}
    </motion.div>
  );
}
