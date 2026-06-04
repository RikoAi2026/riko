"use client";

/* ═══════════════════════════════════════════════════════════════
   SkillCard — Knowledge-library tile.

   A Skill is a Procedure viewed as an editable SOP. Same visual
   language as ProcedureCard, but the affordance is "open the
   playbook" rather than "start a run", and the chips surface the
   firm-IP framing (Riko default vs Firm custom) + section coverage.
   ═══════════════════════════════════════════════════════════════ */

import { BookText, Pencil, Users, ArrowRight } from "lucide-react";
import { motion } from "framer-motion";
import { PRACTICE_LABELS, PRACTICE_COLORS } from "@/lib/procedures";
import { type ResolvedSkill, sectionCount, sourceLabel } from "@/lib/skills";

interface SkillCardProps {
  skill: ResolvedSkill;
  onOpen: (slug: string) => void;
  isDraft?: boolean;
}

export function SkillCard({ skill, onOpen, isDraft }: SkillCardProps) {
  const sections = sectionCount(skill);
  const variants = skill.client_notes.length;
  const isFirm = skill.source === "firm-custom";

  return (
    <motion.button
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
      whileHover={{ y: -2 }}
      onClick={() => onOpen(skill.slug)}
      className="rounded-lg flex flex-col text-left cursor-pointer group"
      style={{
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
        padding: 18,
        minHeight: 212,
      }}
    >
      {/* Top row — book glyph + practice badge */}
      <div className="flex items-start justify-between gap-2 mb-3">
        <span
          className="flex items-center justify-center rounded-md flex-shrink-0"
          style={{
            width: 30,
            height: 30,
            background: `color-mix(in srgb, ${PRACTICE_COLORS[skill.practice]} 12%, transparent)`,
          }}
        >
          <BookText size={16} style={{ color: PRACTICE_COLORS[skill.practice] }} />
        </span>
        <span
          className="text-[9.5px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full flex-shrink-0"
          style={{
            color: PRACTICE_COLORS[skill.practice],
            background: `color-mix(in srgb, ${PRACTICE_COLORS[skill.practice]} 12%, transparent)`,
            border: `1px solid color-mix(in srgb, ${PRACTICE_COLORS[skill.practice]} 30%, transparent)`,
          }}
        >
          {PRACTICE_LABELS[skill.practice]}
        </span>
      </div>

      {/* Name */}
      <h3 className="text-[14px] font-bold leading-snug mb-1.5" style={{ color: "var(--text-1)" }}>
        {skill.name}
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
        {skill.description}
      </p>

      {/* Provenance + coverage chips */}
      <div className="flex items-center gap-1.5 flex-wrap mb-2">
        {isDraft ? (
          <span
            className="text-[9.5px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded"
            style={{
              color: "var(--orange)",
              background: "color-mix(in srgb, var(--orange) 12%, transparent)",
            }}
          >
            Draft
          </span>
        ) : (
          <span
            className="text-[9.5px] font-semibold px-1.5 py-0.5 rounded inline-flex items-center gap-1"
            style={{
              background: isFirm
                ? "color-mix(in srgb, var(--green) 12%, transparent)"
                : "var(--bg-primary)",
              color: isFirm ? "var(--green)" : "var(--text-3)",
              border: `1px solid ${isFirm ? "color-mix(in srgb, var(--green) 30%, transparent)" : "var(--border)"}`,
            }}
          >
            {isFirm && <Pencil size={9} />}
            {sourceLabel(skill.source)}
          </span>
        )}
        <span className="text-[9.5px] font-medium px-1.5 py-0.5 rounded" style={{ background: "var(--bg-primary)", color: "var(--text-4)", border: "1px solid var(--border)" }}>
          {sections}/9 sections
        </span>
        {variants > 0 && (
          <span className="text-[9.5px] font-medium inline-flex items-center gap-1" style={{ color: "var(--text-4)" }}>
            <Users size={9} />
            {variants} client {variants === 1 ? "variant" : "variants"}
          </span>
        )}
      </div>

      {/* Spacer */}
      <div className="flex-1" />

      {/* Footer — last edited + open affordance */}
      <div className="flex items-center justify-between gap-2 mt-2">
        <span className="text-[10px]" style={{ color: "var(--text-4)" }}>
          {skill.edited_at ? `Edited ${skill.edited_at} · ${skill.edited_by ?? "Riko"}` : "Riko default"}
        </span>
        <span
          className="flex items-center gap-1 text-[11px] font-semibold"
          style={{ color: "var(--text-2)" }}
        >
          Open
          <ArrowRight size={12} className="transition-transform group-hover:translate-x-0.5" />
        </span>
      </div>
    </motion.button>
  );
}
