"use client";

/* ═══════════════════════════════════════════════════════════════
   ProcedureCard — the merged Library tile.

   One card per procedure. Two actions:
   - Run  → confirm-first intake, then a job runs to a reviewed output
   - Open → the run-first detail + the editable "how Riko runs this"
            playbook (the old Skills surface, folded in)

   Carries the firm-IP provenance chip (Firm custom / Draft) retained
   from the Skills merge, so the firm's own playbooks read as theirs.
   ═══════════════════════════════════════════════════════════════ */

import { Sparkles, ArrowRight, Pencil, BookOpen } from "lucide-react";
import { motion } from "framer-motion";
import {
  PRACTICE_LABELS,
  PRACTICE_COLORS,
  type Practice,
} from "@/lib/procedures";

/** Normalised shape the library renders — built from a Procedure
 *  (+ its resolved Skill) or from a firm-custom draft. */
export interface LibraryItem {
  slug: string;
  name: string;
  practice: Practice;
  description: string;
  tags: string[];
  lastRun?: string;
  source: "riko-default" | "firm-custom";
  isDraft?: boolean;
  variants: number;
}

interface ProcedureCardProps {
  item: LibraryItem;
  onRun: (slug: string) => void;
  onOpen: (slug: string) => void;
}

export function ProcedureCard({ item, onRun, onOpen }: ProcedureCardProps) {
  const visibleTags = item.tags.slice(0, 3);
  const overflow = item.tags.length - visibleTags.length;
  const accent = PRACTICE_COLORS[item.practice];
  const isFirm = item.source === "firm-custom";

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
      {/* Top row — sparkle + provenance + practice badge */}
      <div className="flex items-start justify-between gap-2 mb-3">
        <Sparkles size={16} style={{ color: "var(--text-2)", flexShrink: 0, marginTop: 2 }} />
        <div className="flex items-center gap-1.5 flex-wrap justify-end">
          {item.isDraft ? (
            <span
              className="text-[9.5px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded flex-shrink-0"
              style={{
                color: "var(--orange)",
                background: "color-mix(in srgb, var(--orange) 12%, transparent)",
              }}
            >
              Draft
            </span>
          ) : isFirm ? (
            <span
              className="text-[9.5px] font-semibold px-1.5 py-0.5 rounded inline-flex items-center gap-1 flex-shrink-0"
              style={{
                color: "var(--green)",
                background: "color-mix(in srgb, var(--green) 12%, transparent)",
                border: "1px solid color-mix(in srgb, var(--green) 30%, transparent)",
              }}
            >
              <Pencil size={9} />
              Firm custom
            </span>
          ) : null}
          <span
            className="text-[9.5px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full flex-shrink-0"
            style={{
              color: accent,
              background: `color-mix(in srgb, ${accent} 12%, transparent)`,
              border: `1px solid color-mix(in srgb, ${accent} 30%, transparent)`,
            }}
          >
            {PRACTICE_LABELS[item.practice]}
          </span>
        </div>
      </div>

      {/* Name */}
      <h3 className="text-[14px] font-bold leading-snug mb-2" style={{ color: "var(--text-1)" }}>
        {item.name}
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
        {item.description}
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
          <span className="text-[9.5px] font-medium" style={{ color: "var(--text-4)" }}>
            +{overflow} more
          </span>
        )}
      </div>

      {/* Spacer */}
      <div className="flex-1" />

      {/* Footer — last-run/provenance + Open + Run */}
      <div className="flex items-end justify-between gap-2 mt-2">
        <span className="text-[10px] leading-tight" style={{ color: "var(--text-4)" }}>
          {item.isDraft
            ? "Draft · just now"
            : item.lastRun
              ? `Last run · ${item.lastRun}`
              : "Never run"}
          {item.variants > 0 && (
            <>
              {" · "}
              {item.variants} client {item.variants === 1 ? "variant" : "variants"}
            </>
          )}
        </span>
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <button
            onClick={() => onOpen(item.slug)}
            className="flex items-center gap-1 text-[11.5px] font-medium px-2.5 py-1.5 rounded-md cursor-pointer"
            style={{ color: "var(--text-2)", border: "1px solid var(--border)", background: "var(--bg-primary)" }}
          >
            <BookOpen size={12} />
            Open
          </button>
          <button
            onClick={() => onRun(item.slug)}
            className="flex items-center gap-1.5 text-[11.5px] font-semibold px-3 py-1.5 rounded-md cursor-pointer"
            style={{ background: "var(--text-1)", color: "var(--bg-surface)" }}
          >
            Run
            <ArrowRight size={12} />
          </button>
        </div>
      </div>
    </motion.div>
  );
}
