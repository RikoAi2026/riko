"use client";

/* ═══════════════════════════════════════════════════════════════
   AgentProposalsSection — Today screen header for the four-agent
   proposal feed. Tightened to match the legacy ActionQueue's
   hairline-row visual grammar.

   The proposal grammar (agent attribution, state, evidence,
   supersedes, confidence) lives inside each row's 4th meta line —
   never as a competing header strip. Same content as before, a
   lot less chrome.
   ═══════════════════════════════════════════════════════════════ */

import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  AGENT_PROPOSALS,
  sortAgentProposals,
  formatINR,
  type AgentProposal,
  type AgentProposalState,
} from "@/lib/data";
import { AgentProposalCard } from "@/components/ui/agent-proposal-card";

type FilterId = "open" | "approved" | "resolved" | "all";

const FILTERS: Array<{ id: FilterId; label: string }> = [
  { id: "open", label: "Open" },
  { id: "approved", label: "Approved" },
  { id: "resolved", label: "Resolved" },
  { id: "all", label: "All" },
];

const isOpenState = (s: AgentProposalState) =>
  s === "proposed" || s === "shown";
const isResolvedState = (s: AgentProposalState) =>
  s === "executed" ||
  s === "dismissed" ||
  s === "expired" ||
  s === "superseded" ||
  s === "rolled_back";

export function AgentProposalsSection({
  onApprove,
  onDismiss,
  onEdit,
  onRunProcedure,
}: {
  onApprove?: (p: AgentProposal) => void;
  onDismiss?: (p: AgentProposal) => void;
  onEdit?: (p: AgentProposal) => void;
  onRunProcedure?: (slug: string, period: string) => void;
}) {
  const [filter, setFilter] = useState<FilterId>("open");
  const [localState, setLocalState] = useState<Record<string, AgentProposalState>>({});

  // Apply local state overrides on top of the static seed so the demo
  // feels alive — user approves a card, it animates through the state
  // machine without leaving the page.
  const proposals = useMemo(() => {
    return AGENT_PROPOSALS.map((p) =>
      localState[p.id] ? { ...p, state: localState[p.id] } : p,
    );
  }, [localState]);

  const filtered = useMemo(() => {
    const sorted = sortAgentProposals(proposals);
    if (filter === "all") return sorted;
    if (filter === "open") return sorted.filter((p) => isOpenState(p.state));
    if (filter === "approved")
      return sorted.filter((p) => p.state === "approved");
    return sorted.filter((p) => isResolvedState(p.state));
  }, [proposals, filter]);

  const counts = useMemo(() => {
    const open = proposals.filter((p) => isOpenState(p.state)).length;
    const approved = proposals.filter((p) => p.state === "approved").length;
    const resolved = proposals.filter((p) => isResolvedState(p.state)).length;
    return { open, approved, resolved, all: proposals.length };
  }, [proposals]);

  // Total expected ₹ across currently-visible open proposals.
  const openValueSum = useMemo(() => {
    return proposals
      .filter((p) => isOpenState(p.state) && p.expectedValue != null)
      .reduce((sum, p) => sum + (p.expectedValue ?? 0), 0);
  }, [proposals]);

  const handleApprove = (p: AgentProposal) => {
    setLocalState((prev) => ({ ...prev, [p.id]: "approved" }));
    onApprove?.(p);
    window.setTimeout(() => {
      setLocalState((prev) => ({ ...prev, [p.id]: "executed" }));
    }, 1600);
  };

  const handleDismiss = (p: AgentProposal) => {
    setLocalState((prev) => ({ ...prev, [p.id]: "dismissed" }));
    onDismiss?.(p);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.15 }}
      transition={{ duration: 0.45, ease: "easeOut" }}
      className="rounded-md overflow-hidden"
      style={{
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
      }}
    >
      {/* ─── Header (legacy cadence: title left, meta right) ─── */}
      <div
        className="flex items-baseline justify-between gap-3 px-4 py-3 flex-wrap"
        style={{ borderBottom: "1px solid var(--border)" }}
      >
        <div className="flex items-baseline gap-2 min-w-0 flex-wrap">
          <h3
            className="text-sm font-semibold leading-tight tracking-tight"
            style={{ color: "var(--text-1)" }}
          >
            Riko proposed
          </h3>
          <p className="text-xs" style={{ color: "var(--text-4)" }}>
            Triage 06:00 IST · Monitor 3 events overnight · every number
            traces to SQL
          </p>
        </div>
        <span
          className="text-[10px] uppercase tracking-wider font-medium tabular-nums flex-shrink-0 flex items-center gap-2"
          style={{ color: "var(--text-4)" }}
        >
          <span>{counts.open + counts.approved} open</span>
          {openValueSum > 0 && (
            <>
              <span>·</span>
              <span style={{ color: "var(--green)" }}>
                +{formatINR(openValueSum)} on the table
              </span>
            </>
          )}
        </span>
      </div>

      {/* ─── Filter chips (compact, hairline below) ─── */}
      <div
        className="px-4 py-2 flex items-center gap-1.5 overflow-x-auto"
        style={{ borderBottom: "1px solid var(--border)" }}
      >
        {FILTERS.map((f) => {
          const active = filter === f.id;
          const count = counts[f.id];
          return (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className="text-[11px] font-medium px-2 py-0.5 rounded cursor-pointer flex items-center gap-1.5 flex-shrink-0"
              style={{
                background: active ? "var(--bg-hover)" : "transparent",
                color: active ? "var(--text-1)" : "var(--text-4)",
              }}
            >
              {f.label}
              <span className="tabular-nums" style={{ opacity: 0.7 }}>
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* ─── Row list (hairline-separated, no gap, no chrome) ─── */}
      <div>
        {filtered.length === 0 ? (
          <p
            className="text-[11px] text-center py-8 italic"
            style={{ color: "var(--text-4)" }}
          >
            Nothing in this bucket.
          </p>
        ) : (
          filtered.map((p, i) => (
            <AgentProposalCard
              key={p.id}
              proposal={p}
              isFirst={i === 0}
              onApprove={handleApprove}
              onDismiss={handleDismiss}
              onEdit={onEdit}
              onRunProcedure={(slug, period) => {
                // Mark the proposal as superseded by the chat-launched Job.
                setLocalState((prev) => ({ ...prev, [p.id]: "superseded" }));
                onRunProcedure?.(slug, period);
              }}
            />
          ))
        )}
      </div>

      {/* ─── Footer trust line (legacy chrome, minimal) ─── */}
      <div
        className="px-4 py-2 text-[10px] flex items-center justify-between flex-wrap gap-2"
        style={{
          borderTop: "1px solid var(--border)",
          color: "var(--text-4)",
        }}
      >
        <span>
          Every proposal is audit-logged · approvals double as eval ground truth
        </span>
        <span className="italic">Read-only over Tally · by design</span>
      </div>
    </motion.div>
  );
}
