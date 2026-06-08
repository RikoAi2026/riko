"use client";

/* ═══════════════════════════════════════════════════════════════
   Knowledge — Skills library (Addendum J, Ramp Slice C).

   Procedures, viewed as editable SOPs. Browse the catalogue, open
   any skill to read its 9-section playbook, switch to a per-client
   variant, edit it (inline or conversationally), run it, or draft a
   brand-new firm-custom skill.

   Firm-IP framing: these are the firm's editable playbooks. Edits are
   local to this demo.
   ═══════════════════════════════════════════════════════════════ */

import { useMemo, useState } from "react";
import { Search, Plus, GraduationCap, Workflow } from "lucide-react";
import { PRACTICE_LABELS, type Practice } from "@/lib/procedures";
import { ALL_SKILLS, getSkill, type ResolvedSkill } from "@/lib/skills";
import { SkillCard } from "@/components/knowledge/skill-card";
import { SkillDetail } from "@/components/knowledge/skill-detail";
import { SkillCreator } from "@/components/knowledge/skill-creator";

interface KnowledgeScreenProps {
  onAskRiko?: (q: string) => void;
}

const PRACTICE_FILTERS: ("all" | Practice)[] = ["all", "cas", "fpa", "compliance", "audit", "tax"];

/** Build the same launch command Today/Library use. */
function runCommand(skill: ResolvedSkill): string {
  const words = skill.slug.replace(/^draft-/, "").replace(/-/g, " ");
  const periodQ = skill.questions.find((q) => /period|quarter|as.?of/i.test(q.label));
  const period = periodQ?.value?.replace(/\s*\(.*\)\s*/, "").trim();
  return period && !/you (confirm|provide)/i.test(period) ? `Run ${words} for ${period}` : `Run ${words}`;
}

export function KnowledgeScreen({ onAskRiko }: KnowledgeScreenProps) {
  const [filter, setFilter] = useState<"all" | Practice>("all");
  const [query, setQuery] = useState("");
  const [openSlug, setOpenSlug] = useState<string | null>(null);
  const [creatorOpen, setCreatorOpen] = useState(false);
  const [drafts, setDrafts] = useState<ResolvedSkill[]>([]);

  const all = useMemo(() => [...drafts, ...ALL_SKILLS], [drafts]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((s) => {
      if (filter !== "all" && s.practice !== filter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.tags.some((t) => t.toLowerCase().includes(q)) ||
        s.key_rules.some((r) => r.toLowerCase().includes(q))
      );
    });
  }, [all, filter, query]);

  const draftSlugs = useMemo(() => new Set(drafts.map((d) => d.slug)), [drafts]);
  const filteredDrafts = filtered.filter((s) => draftSlugs.has(s.slug));
  const filteredLibrary = filtered.filter((s) => !draftSlugs.has(s.slug));

  // Resolve the open skill from drafts first, then the catalogue.
  const openSkill: ResolvedSkill | null = openSlug
    ? drafts.find((d) => d.slug === openSlug) ?? getSkill(openSlug)
    : null;

  const handleRun = (slug: string) => {
    const skill = drafts.find((d) => d.slug === slug) ?? getSkill(slug);
    if (skill && onAskRiko) onAskRiko(runCommand(skill));
    setOpenSlug(null);
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Hero */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <GraduationCap size={20} style={{ color: "var(--gold, #D4A853)" }} />
            <h2 className="text-[20px] font-bold leading-tight" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>
              Skills
            </h2>
          </div>
          <p className="text-[12.5px] mt-1.5" style={{ color: "var(--text-3)" }}>
            The editable playbook behind every Procedure — when it runs, the questions it asks first, the rules it enforces, where it stops. <strong>Edit a skill here to change how Riko runs it.</strong> Do it once and Riko runs it that way every time — your firm&apos;s IP.
          </p>
          {/* Crisp Skill ↔ Procedure distinction + cross-link */}
          <p className="text-[11px] mt-2" style={{ color: "var(--text-4)" }}>
            To <strong style={{ color: "var(--text-3)" }}>run</strong> one and get the workpaper, hit Run on any skill, type{" "}
            <code style={{ background: "var(--bg-surface)", padding: "1px 5px", borderRadius: 4, fontFamily: "monospace", color: "var(--text-2)" }}>run GSTR-2B recon</code>{" "}
            in chat, or open{" "}
            <button
              onClick={() => window.dispatchEvent(new CustomEvent("riko:open-procedures"))}
              className="font-semibold cursor-pointer hover:underline"
              style={{ color: "var(--green)" }}
            >
              Procedures →
            </button>
          </p>
        </div>
        <button
          onClick={() => setCreatorOpen(true)}
          className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-2 rounded-md cursor-pointer flex-shrink-0"
          style={{ background: "var(--text-1)", color: "var(--bg-surface)" }}
        >
          <Plus size={14} />
          New skill
        </button>
      </div>

      {/* Filter chips + search */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap flex-1 min-w-0">
          {PRACTICE_FILTERS.map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className="text-[11px] font-semibold px-2.5 py-1 rounded-full cursor-pointer transition-colors"
              style={{
                background: filter === f ? "var(--text-1)" : "var(--bg-surface)",
                color: filter === f ? "var(--bg-surface)" : "var(--text-2)",
                border: `1px solid ${filter === f ? "var(--text-1)" : "var(--border)"}`,
              }}
            >
              {f === "all" ? "All" : PRACTICE_LABELS[f as Practice]}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md flex-shrink-0" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", minWidth: 200 }}>
          <Search size={12} style={{ color: "var(--text-4)" }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search skills + rules"
            className="text-[11.5px] bg-transparent outline-none flex-1 min-w-0"
            style={{ color: "var(--text-1)" }}
          />
        </div>
      </div>

      {/* Drafts (firm-custom, newly created) */}
      {filteredDrafts.length > 0 && (
        <div>
          <p className="text-[10px] uppercase tracking-wider font-bold mb-2" style={{ color: "var(--text-4)" }}>Your drafts</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredDrafts.map((s) => (
              <SkillCard key={s.slug} skill={s} onOpen={setOpenSlug} isDraft />
            ))}
          </div>
        </div>
      )}

      {/* Riko's library */}
      {filteredLibrary.length > 0 && (
        <div>
          <p className="text-[10px] uppercase tracking-wider font-bold mb-2" style={{ color: "var(--text-4)" }}>
            Riko&apos;s skill library
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredLibrary.map((s) => (
              <SkillCard key={s.slug} skill={s} onOpen={setOpenSlug} />
            ))}
          </div>
        </div>
      )}

      {/* Empty state */}
      {filtered.length === 0 && (
        <div className="rounded-md p-8 text-center" style={{ background: "var(--bg-surface)", border: "1px dashed var(--border)" }}>
          <p className="text-[12px]" style={{ color: "var(--text-3)" }}>No skills match — try a different filter or search.</p>
        </div>
      )}

      {/* Cross-link to Work */}
      <div className="flex items-center gap-2 rounded-md px-3 py-2.5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
        <Workflow size={14} style={{ color: "var(--text-4)", flexShrink: 0 }} />
        <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
          Want to see a skill&apos;s past runs and deliverables? Those live under{" "}
          <button onClick={() => window.dispatchEvent(new CustomEvent("riko:navigate", { detail: "work" }))} className="font-semibold cursor-pointer" style={{ color: "var(--text-1)" }}>
            Work
          </button>
          .
        </p>
      </div>

      {/* Detail slide-over */}
      <SkillDetail skill={openSkill} open={openSlug !== null} onClose={() => setOpenSlug(null)} onRun={handleRun} />

      {/* New-skill creator */}
      <SkillCreator
        open={creatorOpen}
        onClose={() => setCreatorOpen(false)}
        onCreate={(skill) => { setDrafts((d) => [skill, ...d]); setOpenSlug(skill.slug); }}
      />
    </div>
  );
}
