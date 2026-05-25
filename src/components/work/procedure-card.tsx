"use client";

/* ═══════════════════════════════════════════════════════════════
   ProcedureCard — Library tile.

   Basis convention: ✦ glyph at top-left, bold name, 2-line
   description, tag pills, practice badge, last-run timestamp,
   primary Start button right-aligned.
   ═══════════════════════════════════════════════════════════════ */

import { Sparkles, ArrowRight } from "lucide-react";
import { motion } from "framer-motion";
import {
  type Procedure,
  PRACTICE_LABELS,
  PRACTICE_COLORS,
} from "@/lib/procedures";

interface ProcedureCardProps {
  procedure: Procedure;
  onStart: (slug: string) => void;
}

export function ProcedureCard({ procedure, onStart }: ProcedureCardProps) {
  const visibleTags = procedure.tags.slice(0, 3);
  const overflow = procedure.tags.length - visibleTags.length;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
      whileHover={{ y: -2 }}
      className="rounded-lg flex flex-col"
      style={{
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
        padding: 20,
        minHeight: 220,
      }}
    >
      {/* Top row — sparkle + practice badge */}
      <div className="flex items-start justify-between gap-2 mb-3">
        <Sparkles size={16} style={{ color: "var(--text-2)", flexShrink: 0, marginTop: 2 }} />
        <span
          className="text-[9.5px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full flex-shrink-0"
          style={{
            color: PRACTICE_COLORS[procedure.practice],
            background: `color-mix(in srgb, ${PRACTICE_COLORS[procedure.practice]} 12%, transparent)`,
            border: `1px solid color-mix(in srgb, ${PRACTICE_COLORS[procedure.practice]} 30%, transparent)`,
          }}
        >
          {PRACTICE_LABELS[procedure.practice]}
        </span>
      </div>

      {/* Name */}
      <h3
        className="text-[14px] font-bold leading-snug mb-2"
        style={{ color: "var(--text-1)" }}
      >
        {procedure.name}
      </h3>

      {/* Description — clamped to 2 lines */}
      <p
        className="text-[11.5px] leading-relaxed mb-3"
        style={{
          color: "var(--text-3)",
          display: "-webkit-box",
          WebkitLineClamp: 2,
          WebkitBoxOrient: "vertical",
          overflow: "hidden",
        }}
      >
        {procedure.description}
      </p>

      {/* Tag chips */}
      <div className="flex items-center gap-1 flex-wrap mb-4">
        {visibleTags.map((tag) => (
          <span
            key={tag}
            className="text-[9.5px] font-semibold px-1.5 py-0.5 rounded"
            style={{
              background: "var(--bg-primary)",
              color: "var(--text-3)",
              border: "1px solid var(--border)",
            }}
          >
            {tag}
          </span>
        ))}
        {overflow > 0 && (
          <span
            className="text-[9.5px] font-medium"
            style={{ color: "var(--text-4)" }}
          >
            +{overflow} more
          </span>
        )}
      </div>

      {/* Spacer */}
      <div className="flex-1" />

      {/* Footer row — last-run timestamp + Start button */}
      <div className="flex items-center justify-between gap-2 mt-2">
        <span className="text-[10px]" style={{ color: "var(--text-4)" }}>
          {procedure.last_run ? `Last run · ${procedure.last_run}` : "Never run"}
        </span>
        <button
          onClick={() => onStart(procedure.slug)}
          className="flex items-center gap-1.5 text-[11.5px] font-semibold px-3 py-1.5 rounded-md cursor-pointer"
          style={{
            background: "var(--text-1)",
            color: "var(--bg-surface)",
          }}
        >
          Start
          <ArrowRight size={12} />
        </button>
      </div>
    </motion.div>
  );
}
