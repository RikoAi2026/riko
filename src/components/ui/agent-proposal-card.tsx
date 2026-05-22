"use client";

/* ═══════════════════════════════════════════════════════════════
   AgentProposalCard — renders one proposal with the full grammar.

   The proposal model is the load-bearing primitive for the four-
   agent architecture. Every card shows:
   - Agent attribution (Triage / Chat / Write-back / Monitor)
   - State pill (proposed / approved / executed / dismissed / ...)
   - Confidence (calibration cue for the operator)
   - Expected ₹ value where calculable
   - Headline + subtitle (LLM-phrased)
   - Evidence drill-down (tap "Show working" → SQL tool + rows)
   - Supersedes badge ("we proposed this yesterday, still relevant")
   - Action affordance keyed to state + agent kind

   Visual grammar mirrors Ramp's "every number traces to a row"
   discipline — the LLM writes the prose; the numbers come from
   the evidence object, never the model.
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ChevronDown,
  ChevronRight,
  Check,
  X,
  Edit3,
  Database,
  Clock,
  ArrowUpRight,
  AlertCircle,
} from "lucide-react";
import {
  AGENT_BADGES,
  AGENT_STATE_LABELS,
  formatINR,
  type AgentProposal,
} from "@/lib/data";

interface AgentProposalCardProps {
  proposal: AgentProposal;
  /** Called when the user taps the primary CTA. */
  onApprove?: (proposal: AgentProposal) => void;
  /** Called when the user dismisses the proposal. */
  onDismiss?: (proposal: AgentProposal) => void;
  /** Called when the user edits the proposal (mostly write-back). */
  onEdit?: (proposal: AgentProposal) => void;
}

const urgencyAccent: Record<AgentProposal["urgency"], string> = {
  urgent: "var(--red)",
  high: "var(--orange)",
  medium: "var(--text-3)",
  low: "var(--text-4)",
};

const confidenceLabel: Record<AgentProposal["confidence"], string> = {
  high: "High confidence",
  medium: "Medium confidence",
  low: "Low confidence · review carefully",
};

const stateColor: Record<AgentProposal["state"], string> = {
  proposed: "var(--blue)",
  shown: "var(--text-3)",
  approved: "var(--green)",
  executed: "var(--green)",
  dismissed: "var(--text-4)",
  corrected: "var(--blue)",
  expired: "var(--text-4)",
  superseded: "var(--text-4)",
  rolled_back: "var(--red)",
};

/** Pretty-print a proposedAt timestamp as "today 06:00 IST" or
 *  "yesterday 4:32pm" depending on how recent it is. Anchored to
 *  the demo's stable "today" so output is predictable. */
function formatProposedAt(iso: string): string {
  const d = new Date(iso);
  const today = new Date("2026-05-22T00:00:00+05:30");
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const sameDay = d.toDateString() === today.toDateString();
  const isYesterday = d.toDateString() === yesterday.toDateString();
  const time = d.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  if (sameDay) return `today ${time} IST`;
  if (isYesterday) return `yesterday ${time} IST`;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) + ` ${time}`;
}

export function AgentProposalCard({
  proposal,
  onApprove,
  onDismiss,
  onEdit,
}: AgentProposalCardProps) {
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const badge = AGENT_BADGES[proposal.agent];
  const accent = urgencyAccent[proposal.urgency];
  const isOpen =
    proposal.state === "proposed" ||
    proposal.state === "shown" ||
    proposal.state === "approved";
  const isResolved = !isOpen;

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      className="rounded-md overflow-hidden"
      style={{
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
        borderLeft: `3px solid ${accent}`,
        opacity: isResolved ? 0.72 : 1,
      }}
    >
      {/* ─── Header row · agent badge + state + meta ─── */}
      <div
        className="flex items-center gap-2 px-4 py-2 flex-wrap"
        style={{
          background: "color-mix(in srgb, var(--bg-hover) 40%, transparent)",
          borderBottom: "1px solid var(--border)",
        }}
      >
        <span
          className="text-[9.5px] uppercase tracking-wider font-bold px-1.5 py-0.5 rounded"
          style={{
            background: `color-mix(in srgb, ${badge.color} 14%, transparent)`,
            color: badge.color,
          }}
        >
          {badge.label}
        </span>
        <span
          className="text-[9.5px] uppercase tracking-wider font-semibold"
          style={{ color: stateColor[proposal.state] }}
        >
          · {AGENT_STATE_LABELS[proposal.state]}
        </span>
        <span
          className="text-[10px] flex items-center gap-1 tabular-nums"
          style={{ color: "var(--text-4)" }}
        >
          <Clock size={10} />
          {formatProposedAt(proposal.proposedAt)}
        </span>
        {proposal.supersedesId && (
          <span
            className="text-[9.5px] italic"
            style={{ color: "var(--text-3)" }}
            title="We proposed this yesterday — Riko remembers it's still open"
          >
            · proposed yesterday too
          </span>
        )}
        <span className="flex-1" />
        {proposal.expectedValue != null && (
          <span
            className="text-[11px] font-bold tabular-nums"
            style={{
              color: proposal.expectedValue >= 0 ? "var(--green)" : "var(--red)",
              fontFamily: "'Space Grotesk', sans-serif",
            }}
            title="Expected cash impact"
          >
            {proposal.expectedValue >= 0 ? "+" : "−"}
            {formatINR(Math.abs(proposal.expectedValue))}
          </span>
        )}
      </div>

      {/* ─── Body · headline + subtitle ─── */}
      <div className="px-4 py-3">
        <div className="flex items-start gap-3">
          {proposal.icon && (
            <span
              className="text-2xl leading-none flex-shrink-0"
              aria-hidden
            >
              {proposal.icon}
            </span>
          )}
          <div className="flex-1 min-w-0">
            <p
              className="text-[14px] font-bold leading-snug"
              style={{ color: "var(--text-1)" }}
            >
              {proposal.headline}
            </p>
            <p
              className="text-[11.5px] mt-0.5 leading-snug"
              style={{ color: "var(--text-3)" }}
            >
              {proposal.subtitle}
            </p>
          </div>
        </div>

        {/* ─── Evidence drawer · tap-to-drill ─── */}
        <button
          type="button"
          onClick={() => setEvidenceOpen((v) => !v)}
          className="mt-3 w-full flex items-center justify-between gap-2 text-left rounded-md px-2.5 py-1.5 cursor-pointer transition-colors"
          style={{
            background: evidenceOpen
              ? "var(--bg-hover)"
              : "color-mix(in srgb, var(--bg-hover) 40%, transparent)",
            border: "1px solid var(--border)",
          }}
          aria-expanded={evidenceOpen}
        >
          <span className="flex items-center gap-1.5 min-w-0 flex-1">
            {evidenceOpen ? (
              <ChevronDown size={11} style={{ color: "var(--text-3)" }} />
            ) : (
              <ChevronRight size={11} style={{ color: "var(--text-3)" }} />
            )}
            <Database size={11} style={{ color: "var(--text-3)" }} />
            <span
              className="text-[11px] font-semibold truncate"
              style={{ color: "var(--text-2)" }}
            >
              {evidenceOpen ? "Hide working" : "Show working"}
            </span>
            <span
              className="text-[10.5px] truncate"
              style={{ color: "var(--text-4)" }}
            >
              · {proposal.evidence.summary}
            </span>
          </span>
          <span
            className="text-[9.5px] font-medium px-1.5 py-0.5 rounded flex-shrink-0"
            style={{
              background: `color-mix(in srgb, ${
                proposal.confidence === "high"
                  ? "var(--green)"
                  : proposal.confidence === "medium"
                  ? "var(--yellow)"
                  : "var(--orange)"
              } 14%, transparent)`,
              color:
                proposal.confidence === "high"
                  ? "var(--green)"
                  : proposal.confidence === "medium"
                  ? "var(--yellow)"
                  : "var(--orange)",
            }}
            title={confidenceLabel[proposal.confidence]}
          >
            {proposal.confidence}
          </span>
        </button>

        <AnimatePresence initial={false}>
          {evidenceOpen && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.18 }}
              style={{ overflow: "hidden" }}
            >
              <div
                className="mt-2 rounded-md px-3 py-2.5"
                style={{
                  background: "var(--bg-primary)",
                  border: "1px solid var(--border)",
                }}
              >
                <p
                  className="text-[9.5px] uppercase tracking-wider font-semibold font-mono mb-1.5"
                  style={{ color: "var(--text-4)" }}
                >
                  Tool · {proposal.evidence.tool}
                </p>
                <div className="flex flex-col">
                  {proposal.evidence.sampleRows?.map((row, i) => (
                    <div
                      key={i}
                      className="flex items-center justify-between gap-3 py-1 text-[11px]"
                      style={{
                        borderTop:
                          i > 0 ? "1px solid var(--border)" : "none",
                      }}
                    >
                      <span
                        className="truncate"
                        style={{ color: "var(--text-2)" }}
                      >
                        {row.label}
                      </span>
                      <span
                        className="tabular-nums font-semibold flex-shrink-0"
                        style={{ color: "var(--text-1)" }}
                      >
                        {row.value}
                      </span>
                    </div>
                  ))}
                </div>
                <p
                  className="text-[9.5px] mt-2 italic"
                  style={{ color: "var(--text-4)" }}
                >
                  Every number above comes from this tool result. The
                  LLM writes the prose — never the arithmetic.
                </p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ─── Action row · keyed to state ─── */}
        <div className="mt-3 flex items-center gap-2 flex-wrap">
          {isOpen && (
            <>
              <button
                type="button"
                onClick={() => onApprove?.(proposal)}
                disabled={proposal.state === "approved"}
                className="flex items-center gap-1.5 text-[11.5px] font-semibold px-3 py-1.5 rounded-md cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                style={{
                  background:
                    proposal.state === "approved"
                      ? "color-mix(in srgb, var(--green) 14%, transparent)"
                      : "var(--green)",
                  color:
                    proposal.state === "approved" ? "var(--green)" : "#fff",
                }}
              >
                {proposal.state === "approved" ? (
                  <>
                    <Check size={11} />
                    Queued
                  </>
                ) : (
                  <>
                    {proposal.action.cta}
                    <ArrowUpRight size={11} />
                  </>
                )}
              </button>

              {/* Write-back gets an Edit affordance — operator can
                  tweak the voucher mapping before approving. */}
              {proposal.agent === "writeback" && proposal.state !== "approved" && (
                <button
                  type="button"
                  onClick={() => onEdit?.(proposal)}
                  className="flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1.5 rounded-md cursor-pointer"
                  style={{
                    background: "transparent",
                    color: "var(--text-3)",
                    border: "1px solid var(--border)",
                  }}
                  title="Edit mapping before approving"
                >
                  <Edit3 size={10} />
                  Edit mapping
                </button>
              )}

              {proposal.state !== "approved" && (
                <button
                  type="button"
                  onClick={() => onDismiss?.(proposal)}
                  className="flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1.5 rounded-md cursor-pointer"
                  style={{
                    background: "transparent",
                    color: "var(--text-4)",
                  }}
                  title="Dismiss this proposal. We won't propose it again today."
                >
                  <X size={10} />
                  Dismiss
                </button>
              )}
            </>
          )}

          {proposal.state === "executed" && (
            <span
              className="flex items-center gap-1.5 text-[11px] font-semibold"
              style={{ color: "var(--green)" }}
            >
              <Check size={11} />
              Done {proposal.resolvedAt && `· ${formatProposedAt(proposal.resolvedAt)}`}
            </span>
          )}
          {proposal.state === "dismissed" && (
            <span
              className="flex items-center gap-1.5 text-[11px]"
              style={{ color: "var(--text-4)" }}
            >
              <X size={11} />
              Dismissed {proposal.resolvedAt && `· ${formatProposedAt(proposal.resolvedAt)}`}
            </span>
          )}
          {proposal.state === "expired" && (
            <span
              className="flex items-center gap-1.5 text-[11px]"
              style={{ color: "var(--text-4)" }}
            >
              <AlertCircle size={11} />
              Expired — Triage will re-evaluate tomorrow
            </span>
          )}
        </div>
      </div>
    </motion.div>
  );
}
