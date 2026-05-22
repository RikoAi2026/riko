"use client";

/* ═══════════════════════════════════════════════════════════════
   AgentProposalsSection — the Today screen header for the four-
   agent proposal feed. Renders the queue with filter chips +
   agent attribution + the underlying card list.

   This sits at the top of the Dashboard. It replaces the older
   "This week's actions" surface with a richer grammar that's
   load-bearing for the eval/audit/rollback story.
   ═══════════════════════════════════════════════════════════════ */

import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Activity, Sparkles } from "lucide-react";
import {
  AGENT_PROPOSALS,
  sortAgentProposals,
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

const isOpen = (s: AgentProposalState) =>
  s === "proposed" || s === "shown";
const isResolved = (s: AgentProposalState) =>
  s === "executed" ||
  s === "dismissed" ||
  s === "expired" ||
  s === "superseded" ||
  s === "rolled_back";

export function AgentProposalsSection({
  onApprove,
  onDismiss,
  onEdit,
}: {
  onApprove?: (p: AgentProposal) => void;
  onDismiss?: (p: AgentProposal) => void;
  onEdit?: (p: AgentProposal) => void;
}) {
  const [filter, setFilter] = useState<FilterId>("open");
  const [localState, setLocalState] = useState<Record<string, AgentProposalState>>({});

  // Apply local state overrides on top of the static seed so the
  // demo feels alive — user approves a card, it animates to
  // "approved" then "executed" without leaving the page.
  const proposals = useMemo(() => {
    return AGENT_PROPOSALS.map((p) =>
      localState[p.id] ? { ...p, state: localState[p.id] } : p,
    );
  }, [localState]);

  const filtered = useMemo(() => {
    const sorted = sortAgentProposals(proposals);
    if (filter === "all") return sorted;
    if (filter === "open") return sorted.filter((p) => isOpen(p.state));
    if (filter === "approved") return sorted.filter((p) => p.state === "approved");
    return sorted.filter((p) => isResolved(p.state));
  }, [proposals, filter]);

  // Stats for the header chips
  const counts = useMemo(() => {
    const open = proposals.filter((p) => isOpen(p.state)).length;
    const approved = proposals.filter((p) => p.state === "approved").length;
    const resolved = proposals.filter((p) => isResolved(p.state)).length;
    return { open, approved, resolved, all: proposals.length };
  }, [proposals]);

  // Expected value sum across open proposals — "the money on the table"
  const openValueSum = useMemo(() => {
    return proposals
      .filter((p) => isOpen(p.state) && p.expectedValue != null)
      .reduce((sum, p) => sum + (p.expectedValue ?? 0), 0);
  }, [proposals]);

  const handleApprove = (p: AgentProposal) => {
    setLocalState((prev) => ({ ...prev, [p.id]: "approved" }));
    onApprove?.(p);
    // Simulate executor pickup — write-back / sender completes in 1.6s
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
      {/* ─── Header · agent attribution + run timestamp ─── */}
      <div
        className="px-4 py-3 flex items-start justify-between gap-3 flex-wrap"
        style={{ borderBottom: "1px solid var(--border)" }}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <Sparkles size={14} style={{ color: "var(--green)" }} />
            <h3
              className="text-sm font-bold leading-tight"
              style={{ color: "var(--text-1)" }}
            >
              Riko proposed {counts.open + counts.approved} for you today
            </h3>
            <span
              className="text-[10px] uppercase tracking-wider font-bold px-1.5 py-0.5 rounded"
              style={{
                background: "color-mix(in srgb, var(--blue) 14%, transparent)",
                color: "var(--blue)",
              }}
            >
              Beta
            </span>
          </div>
          <p
            className="text-[11.5px] mt-1 flex items-center gap-1.5 flex-wrap"
            style={{ color: "var(--text-4)" }}
          >
            <Activity size={10} />
            <span>
              Triage agent · last run{" "}
              <strong style={{ color: "var(--text-3)" }}>06:00 IST</strong>
            </span>
            <span>·</span>
            <span>
              Monitor agent ·{" "}
              <strong style={{ color: "var(--text-3)" }}>3 events overnight</strong>
            </span>
            <span>·</span>
            <span>
              Every number traces to a SQL row — no model arithmetic.
            </span>
          </p>
        </div>
        {openValueSum > 0 && (
          <div
            className="rounded-md px-3 py-1.5 flex-shrink-0"
            style={{
              background: "color-mix(in srgb, var(--green) 8%, transparent)",
              border: "1px solid color-mix(in srgb, var(--green) 25%, transparent)",
            }}
          >
            <p
              className="text-[9.5px] uppercase tracking-wider font-semibold"
              style={{ color: "var(--text-4)" }}
            >
              Money on the table
            </p>
            <p
              className="text-[14px] font-bold tabular-nums"
              style={{
                color: "var(--green)",
                fontFamily: "'Space Grotesk', sans-serif",
              }}
            >
              +
              {new Intl.NumberFormat("en-IN", {
                style: "currency",
                currency: "INR",
                maximumFractionDigits: 0,
              })
                .format(openValueSum)
                .replace("₹", "₹")}
            </p>
          </div>
        )}
      </div>

      {/* ─── Filter chips ─── */}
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
              className="text-[11px] font-semibold px-2.5 py-1 rounded-full cursor-pointer flex items-center gap-1.5 flex-shrink-0"
              style={{
                background: active
                  ? "color-mix(in srgb, var(--green) 12%, transparent)"
                  : "transparent",
                color: active ? "var(--green)" : "var(--text-3)",
                border: `1px solid ${active ? "color-mix(in srgb, var(--green) 35%, transparent)" : "var(--border)"}`,
              }}
            >
              {f.label}
              <span
                className="tabular-nums font-bold"
                style={{ opacity: 0.8 }}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* ─── Card list ─── */}
      <div className="flex flex-col gap-2 p-3">
        {filtered.length === 0 ? (
          <p
            className="text-[11px] text-center py-8 italic"
            style={{ color: "var(--text-4)" }}
          >
            Nothing in this bucket. Try a different filter.
          </p>
        ) : (
          filtered.map((p) => (
            <AgentProposalCard
              key={p.id}
              proposal={p}
              onApprove={handleApprove}
              onDismiss={handleDismiss}
              onEdit={onEdit}
            />
          ))
        )}
      </div>

      {/* ─── Footer · audit attribution ─── */}
      <div
        className="px-4 py-2 text-[10px] flex items-center justify-between flex-wrap gap-2"
        style={{
          background: "color-mix(in srgb, var(--bg-hover) 40%, transparent)",
          borderTop: "1px solid var(--border)",
          color: "var(--text-4)",
        }}
      >
        <span>
          Every proposal is audit-logged. Approvals double as eval ground truth.
        </span>
        <span className="italic">Read-only over Tally · by design.</span>
      </div>
    </motion.div>
  );
}
