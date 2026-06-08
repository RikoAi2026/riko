"use client";

/* ═══════════════════════════════════════════════════════════════
   LibraryView — /work/library equivalent.

   Grid of Procedure cards with filter chips (All / CAS / Tax / etc)
   and a search bar at the top. Tier 1 procedures appear first; Tier
   2 appear under a "Specialist" subheading.
   ═══════════════════════════════════════════════════════════════ */

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { ProcedureCard } from "./procedure-card";
import {
  PROCEDURES,
  PRACTICE_LABELS,
  type Practice,
} from "@/lib/procedures";

interface LibraryViewProps {
  onStartProcedure: (slug: string) => void;
}

const PRACTICE_FILTERS: ("all" | Practice)[] = ["all", "cas", "fpa", "compliance", "audit", "tax"];

export function LibraryView({ onStartProcedure }: LibraryViewProps) {
  const [filter, setFilter] = useState<"all" | Practice>("all");
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return PROCEDURES.filter((p) => {
      if (filter !== "all" && p.practice !== filter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [filter, query]);

  const tier1 = filtered.filter((p) => p.tier === 1);
  const tier2 = filtered.filter((p) => p.tier === 2);

  return (
    <div className="flex flex-col gap-5">
      {/* Hero copy */}
      <div>
        <h2
          className="text-[20px] font-bold leading-tight"
          style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
        >
          Procedures Riko runs. With the working shown.
        </h2>
        <p
          className="text-[12.5px] mt-1.5"
          style={{ color: "var(--text-3)" }}
        >
          Reusable workflows that produce real workpapers — live-formula workbooks, memos, voucher proposals. <strong>Start one to run it</strong> and get a reviewed output, with the working shown.
        </p>
        {/* Crisp Procedure ↔ Skill distinction + cross-link */}
        <p className="text-[11px] mt-2" style={{ color: "var(--text-4)" }}>
          Each procedure is powered by a <strong style={{ color: "var(--text-3)" }}>Skill</strong> — the editable playbook (when it runs, the questions it asks, the rules it enforces). Run it here; change how Riko runs it in{" "}
          <button
            onClick={() => window.dispatchEvent(new CustomEvent("riko:open-skills"))}
            className="font-semibold cursor-pointer hover:underline"
            style={{ color: "var(--green)" }}
          >
            Skills →
          </button>
        </p>
        <p
          className="text-[10.5px] mt-2 italic"
          style={{ color: "var(--text-4)" }}
        >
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
          (or any procedure name) into chat and Riko will kick it off.
        </p>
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
                background:
                  filter === f
                    ? "var(--text-1)"
                    : "var(--bg-surface)",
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
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border)",
            minWidth: 200,
          }}
        >
          <Search size={12} style={{ color: "var(--text-4)" }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search procedures"
            className="text-[11.5px] bg-transparent outline-none flex-1 min-w-0"
            style={{ color: "var(--text-1)" }}
          />
        </div>
      </div>

      {/* Tier 1 grid */}
      {tier1.length > 0 && (
        <div>
          <p
            className="text-[10px] uppercase tracking-wider font-bold mb-2"
            style={{ color: "var(--text-4)" }}
          >
            Core monthly engine
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {tier1.map((p) => (
              <ProcedureCard key={p.slug} procedure={p} onStart={onStartProcedure} />
            ))}
          </div>
        </div>
      )}

      {/* Tier 2 grid */}
      {tier2.length > 0 && (
        <div className="mt-2">
          <p
            className="text-[10px] uppercase tracking-wider font-bold mb-2"
            style={{ color: "var(--text-4)" }}
          >
            Specialist procedures
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {tier2.map((p) => (
              <ProcedureCard key={p.slug} procedure={p} onStart={onStartProcedure} />
            ))}
          </div>
        </div>
      )}

      {/* Empty state */}
      {filtered.length === 0 && (
        <div
          className="rounded-md p-8 text-center"
          style={{ background: "var(--bg-surface)", border: "1px dashed var(--border)" }}
        >
          <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
            No procedures match — try a different filter or search.
          </p>
        </div>
      )}
    </div>
  );
}
