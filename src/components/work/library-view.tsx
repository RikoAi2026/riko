"use client";

/* ═══════════════════════════════════════════════════════════════
   LibraryView — the single Procedures library.

   Skills and Procedures are merged here (they were always the same
   ~67 items). One card per procedure with two actions:
   - Run  → confirm-first intake, then a job runs to a reviewed output
   - Open → the run-first detail, with the editable "how Riko runs
            this" playbook tucked behind a disclosure

   Firm-custom drafts (authored via "New procedure") sit in their own
   section at the top. Filter chips + search + the tier split are
   retained from the old Library.
   ═══════════════════════════════════════════════════════════════ */

import { useMemo, useState } from "react";
import { Search, Plus } from "lucide-react";
import { ProcedureCard, type LibraryItem } from "./procedure-card";
import { SkillDetail } from "@/components/knowledge/skill-detail";
import { SkillCreator } from "@/components/knowledge/skill-creator";
import {
  PROCEDURES,
  getProcedure,
  PRACTICE_LABELS,
  type Procedure,
  type Practice,
} from "@/lib/procedures";
import { getSkill, type ResolvedSkill } from "@/lib/skills";

interface LibraryViewProps {
  /** Opens the confirm-first intake for a real procedure (work.tsx). */
  onStartProcedure: (slug: string) => void;
}

const PRACTICE_FILTERS: ("all" | Practice)[] = ["all", "cas", "fpa", "banking", "compliance", "audit", "tax"];

/** A Procedure (+ its resolved Skill) → the card's normalised shape. */
function procedureToItem(p: Procedure): LibraryItem {
  const sk = getSkill(p.slug);
  return {
    slug: p.slug,
    name: p.name,
    practice: p.practice,
    description: p.description,
    tags: p.tags,
    lastRun: p.last_run,
    source: sk?.source ?? "riko-default",
    variants: sk?.client_notes.length ?? 0,
  };
}

/** A firm-custom draft → the card's normalised shape. */
function draftToItem(s: ResolvedSkill): LibraryItem {
  return {
    slug: s.slug,
    name: s.name,
    practice: s.practice,
    description: s.description,
    tags: s.tags,
    source: "firm-custom",
    isDraft: true,
    variants: s.client_notes.length,
  };
}

/** Practice + free-text match. */
function itemMatches(it: LibraryItem, filter: "all" | Practice, query: string): boolean {
  if (filter !== "all" && it.practice !== filter) return false;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    it.name.toLowerCase().includes(q) ||
    it.description.toLowerCase().includes(q) ||
    it.tags.some((t) => t.toLowerCase().includes(q))
  );
}

export function LibraryView({ onStartProcedure }: LibraryViewProps) {
  const [filter, setFilter] = useState<"all" | Practice>("all");
  const [query, setQuery] = useState("");
  const [openSlug, setOpenSlug] = useState<string | null>(null);
  const [creatorOpen, setCreatorOpen] = useState(false);
  const [drafts, setDrafts] = useState<ResolvedSkill[]>([]);

  const draftItems = useMemo(
    () => drafts.map(draftToItem).filter((it) => itemMatches(it, filter, query)),
    [drafts, filter, query],
  );

  const { tier1, tier2 } = useMemo(() => {
    const t1: LibraryItem[] = [];
    const t2: LibraryItem[] = [];
    for (const p of PROCEDURES) {
      const item = procedureToItem(p);
      if (!itemMatches(item, filter, query)) continue;
      (p.tier === 1 ? t1 : t2).push(item);
    }
    return { tier1: t1, tier2: t2 };
  }, [filter, query]);

  const empty = draftItems.length === 0 && tier1.length === 0 && tier2.length === 0;

  // Resolve the open item: a draft first, else the catalogue skill.
  const openSkill: ResolvedSkill | null = openSlug
    ? drafts.find((d) => d.slug === openSlug) ?? getSkill(openSlug)
    : null;

  // Run: real procedures go through the confirm-first intake; drafts
  // (no backing Procedure) degrade gracefully to a chat launch.
  const handleRun = (slug: string) => {
    setOpenSlug(null);
    // Post to Tally is a runnable BATCH in chat (group by type →
    // pre-flight → stage to the Entries queue), not a deliverable-
    // producing Job. Route it to the ChatPostToTally widget.
    if (slug === "post-to-tally") {
      window.dispatchEvent(
        new CustomEvent("riko:ask-riko", {
          detail: "post the approved vouchers to Tally",
        }),
      );
      return;
    }
    if (getProcedure(slug)) {
      onStartProcedure(slug);
      return;
    }
    const sk = drafts.find((d) => d.slug === slug);
    const name = sk?.name ?? slug.replace(/^draft-/, "").replace(/-/g, " ");
    window.dispatchEvent(new CustomEvent("riko:ask-riko", { detail: `run ${name}` }));
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Hero copy */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            className="text-[20px] font-bold leading-tight"
            style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
          >
            Skills Riko runs. With the working shown.
          </h2>
          <p className="text-[12.5px] mt-1.5" style={{ color: "var(--text-3)" }}>
            Reusable workflows that produce real workpapers — live-formula workbooks, memos, voucher proposals. <strong>Run</strong> one to get a reviewed output. <strong>Open</strong> one to see how Riko runs it — the questions it asks, the rules it enforces — and edit that playbook so Riko runs it your way, every time.
          </p>
          <p className="text-[10.5px] mt-2 italic" style={{ color: "var(--text-4)" }}>
            Tip — you can also just type{" "}
            <code
              style={{
                background: "var(--bg-surface)",
                padding: "1px 5px",
                borderRadius: 4,
                fontFamily: "monospace",
                color: "var(--text-2)",
              }}
            >
              run MIS for May
            </code>{" "}
            (or any skill name) into chat and Riko will kick it off.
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

        {/* Search */}
        <div
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md flex-shrink-0"
          style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", minWidth: 200 }}
        >
          <Search size={12} style={{ color: "var(--text-4)" }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search skills"
            className="text-[11.5px] bg-transparent outline-none flex-1 min-w-0"
            style={{ color: "var(--text-1)" }}
          />
        </div>
      </div>

      {/* Your drafts (firm-custom, newly authored) */}
      {draftItems.length > 0 && (
        <div>
          <p className="text-[10px] uppercase tracking-wider font-bold mb-2" style={{ color: "var(--text-4)" }}>
            Your drafts
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {draftItems.map((it) => (
              <ProcedureCard key={it.slug} item={it} onRun={handleRun} onOpen={setOpenSlug} />
            ))}
          </div>
        </div>
      )}

      {/* Tier 1 grid */}
      {tier1.length > 0 && (
        <div>
          <p className="text-[10px] uppercase tracking-wider font-bold mb-2" style={{ color: "var(--text-4)" }}>
            Core monthly engine
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {tier1.map((it) => (
              <ProcedureCard key={it.slug} item={it} onRun={handleRun} onOpen={setOpenSlug} />
            ))}
          </div>
        </div>
      )}

      {/* Tier 2 grid */}
      {tier2.length > 0 && (
        <div className="mt-2">
          <p className="text-[10px] uppercase tracking-wider font-bold mb-2" style={{ color: "var(--text-4)" }}>
            Specialist skills
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {tier2.map((it) => (
              <ProcedureCard key={it.slug} item={it} onRun={handleRun} onOpen={setOpenSlug} />
            ))}
          </div>
        </div>
      )}

      {/* Empty state */}
      {empty && (
        <div
          className="rounded-md p-8 text-center"
          style={{ background: "var(--bg-surface)", border: "1px dashed var(--border)" }}
        >
          <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
            No skills match — try a different filter or search.
          </p>
        </div>
      )}

      {/* Run-first detail (with the editable playbook tucked inside) */}
      <SkillDetail skill={openSkill} open={openSlug !== null} onClose={() => setOpenSlug(null)} onRun={handleRun} />

      {/* New-procedure creator */}
      <SkillCreator
        open={creatorOpen}
        onClose={() => setCreatorOpen(false)}
        onCreate={(skill) => {
          setDrafts((d) => [skill, ...d]);
          setOpenSlug(skill.slug);
        }}
      />
    </div>
  );
}
