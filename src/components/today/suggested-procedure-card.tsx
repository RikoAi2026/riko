"use client";

/* ═══════════════════════════════════════════════════════════════
   SuggestedProcedureCard — Today screen suggestion tile.

   Compact horizontal variant of the Library ProcedureCard. Shows
   a "Why now" reason in addition to the standard procedure
   metadata. Run button dispatches through askRiko() → chat
   launches the same confirmation card the chat-command flow uses.
   Single launch grammar across entry points.
   ═══════════════════════════════════════════════════════════════ */

import { Sparkles, ArrowRight } from "lucide-react";
import { motion } from "framer-motion";
import {
  type Procedure,
  PRACTICE_LABELS,
  PRACTICE_COLORS,
} from "@/lib/procedures";

interface SuggestedProcedureCardProps {
  procedure: Procedure;
  /** One-line "why this, why now" — drives the Today suggestion grammar. */
  reason: string;
  /** Period to suggest (e.g. "May 2026"). */
  period: string;
  onRun: (slug: string, period: string) => void;
}

export function SuggestedProcedureCard({
  procedure,
  reason,
  period,
  onRun,
}: SuggestedProcedureCardProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
      whileHover={{ y: -1 }}
      className="rounded-lg flex flex-col"
      style={{
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
        padding: 16,
      }}
    >
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles size={13} style={{ color: "var(--text-2)", flexShrink: 0 }} />
          <p
            className="text-[12.5px] font-bold truncate"
            style={{ color: "var(--text-1)" }}
          >
            {procedure.name}
          </p>
        </div>
        <span
          className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full flex-shrink-0"
          style={{
            color: PRACTICE_COLORS[procedure.practice],
            background: `color-mix(in srgb, ${PRACTICE_COLORS[procedure.practice]} 12%, transparent)`,
            border: `1px solid color-mix(in srgb, ${PRACTICE_COLORS[procedure.practice]} 30%, transparent)`,
          }}
        >
          {PRACTICE_LABELS[procedure.practice]}
        </span>
      </div>

      <p
        className="text-[11px] mb-3 leading-relaxed"
        style={{ color: "var(--text-3)" }}
      >
        {reason}
      </p>

      <div className="flex-1" />

      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px]" style={{ color: "var(--text-4)" }}>
          For {period}
        </span>
        <button
          onClick={() => onRun(procedure.slug, period)}
          className="flex items-center gap-1.5 text-[11.5px] font-semibold px-3 py-1.5 rounded-md cursor-pointer"
          style={{
            background: "var(--green)",
            color: "white",
          }}
        >
          Run
          <ArrowRight size={11} />
        </button>
      </div>
    </motion.div>
  );
}
