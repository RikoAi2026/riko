"use client";

/* ═══════════════════════════════════════════════════════════════
   AgentProposalCard — row, not card.

   Earlier version was a stack of cards-in-cards with too many
   competing badges. User correctly called out that the legacy
   ActionQueue UX was cleaner. This rebuild keeps the proposal
   grammar (agent attribution, state, evidence, supersedes,
   confidence) but folds it into the same row pattern the legacy
   rail used:

     ● URGENT  Headline                              CTA >
        Subtitle / context
        +₹X impact
        Triage · proposed yesterday · Show working · Dismiss

   The 4th meta line is the only place we put proposal-grammar
   metadata. It stays subtle so the headline remains the moment
   the eye lands on.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ChevronRight, ChevronDown, Database } from "lucide-react";
import {
  AGENT_BADGES,
  AGENT_STATE_LABELS,
  formatINR,
  type AgentProposal,
} from "@/lib/data";
import { RikoMark, type RikoMarkMode } from "@/components/ui/riko-mark";

const urgencyColor: Record<AgentProposal["urgency"], string> = {
  urgent: "var(--red)",
  high: "var(--orange)",
  medium: "var(--text-3)",
  low: "var(--text-4)",
};

const urgencyLabel: Record<AgentProposal["urgency"], string> = {
  urgent: "URGENT",
  high: "HIGH",
  medium: "MEDIUM",
  low: "LOW",
};

interface AgentProposalCardProps {
  proposal: AgentProposal;
  /** Hide the top hairline — used for the first row in a list. */
  isFirst?: boolean;
  onApprove?: (proposal: AgentProposal) => void;
  onDismiss?: (proposal: AgentProposal) => void;
  onEdit?: (proposal: AgentProposal) => void;
  /** When set + the proposal has procedure_slug, the card shows a
   *  secondary "Run full Procedure ▸" link that handoffs to chat
   *  with a synthesised command. */
  onRunProcedure?: (slug: string, period: string) => void;
}

/** Pretty-print "today 06:00 IST" / "yesterday 4:32pm" anchored
 *  to the demo's stable today. */
function formatTimestamp(iso: string): string {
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
  if (sameDay) return `today ${time}`;
  if (isYesterday) return `yesterday ${time}`;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

export function AgentProposalCard({
  proposal,
  isFirst,
  onApprove,
  onDismiss,
  onEdit,
  onRunProcedure,
}: AgentProposalCardProps) {
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const pColor = urgencyColor[proposal.urgency];
  const agentBadge = AGENT_BADGES[proposal.agent];

  const isOpen =
    proposal.state === "proposed" || proposal.state === "shown";
  const isApproved = proposal.state === "approved";
  const isResolved =
    proposal.state === "executed" ||
    proposal.state === "dismissed" ||
    proposal.state === "expired" ||
    proposal.state === "superseded" ||
    proposal.state === "rolled_back";

  /* ── Emotional design: "money landed" celebration ──
     When the proposal transitions to "executed", briefly switch the
     RikoMark to celebrating mode and flash a sparkle behind the
     expected-value chip. Duolingo's celebrate-small-wins pattern,
     scoped tightly so it never gets old on repeat. */
  const prevState = useRef(proposal.state);
  const [markMode, setMarkMode] = useState<RikoMarkMode>(
    isApproved ? "thinking" : "idle",
  );
  const [valueBloom, setValueBloom] = useState(false);

  useEffect(() => {
    const wasApproved = prevState.current === "approved";
    const nowExecuted = proposal.state === "executed";
    if (wasApproved && nowExecuted) {
      setMarkMode("celebrating");
      setValueBloom(true);
      const t1 = window.setTimeout(() => setMarkMode("idle"), 1400);
      const t2 = window.setTimeout(() => setValueBloom(false), 1100);
      prevState.current = proposal.state;
      return () => {
        window.clearTimeout(t1);
        window.clearTimeout(t2);
      };
    }
    // Mirror the approved → thinking state so the mark spins while
    // queued for the executor.
    if (isApproved) {
      setMarkMode("thinking");
    } else if (!isResolved) {
      setMarkMode("idle");
    }
    prevState.current = proposal.state;
  }, [proposal.state, isApproved, isResolved]);

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: isResolved ? 0.55 : 1, y: 0 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      className="group flex flex-col"
      style={{
        borderTop: isFirst ? "none" : "1px solid var(--border)",
        background: hover ? "var(--bg-hover)" : "transparent",
        transition: "background 150ms",
      }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {/* ─── Main row ─── */}
      <div className="flex items-start gap-3 px-4 py-3">
        {/* Severity dot */}
        <span
          className="flex-shrink-0 mt-1.5"
          aria-hidden
          style={{
            width: 6,
            height: 6,
            borderRadius: 999,
            background: pColor,
          }}
        />

        {/* Headline + subtitle + impact + meta */}
        <div className="flex-1 min-w-0">
          {/* Line 1: priority label + title */}
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className="text-[10px] font-bold uppercase tracking-wider tabular-nums"
              style={{ color: pColor }}
            >
              {urgencyLabel[proposal.urgency]}
            </span>
            <p
              className="font-semibold text-sm leading-snug"
              style={{ color: "var(--text-1)" }}
            >
              {proposal.headline}
            </p>
          </div>

          {/* Line 2: subtitle */}
          <p
            className="text-xs mt-0.5 leading-snug"
            style={{ color: "var(--text-3)" }}
          >
            {proposal.subtitle}
          </p>

          {/* Line 3: green impact — with a brief sparkle bloom on the
              moment the proposal transitions to executed (money
              landed). Tight scope: 1.1s, then back to baseline. */}
          {proposal.expectedValue != null && (
            <div className="relative inline-block mt-1">
              <motion.p
                className="text-[11px] tabular-nums font-medium relative z-10"
                animate={
                  valueBloom
                    ? {
                        scale: [1, 1.15, 1],
                        color: ["var(--green)", "var(--green-dark)", "var(--green)"],
                      }
                    : {}
                }
                transition={{ duration: 0.9, ease: "easeOut" }}
                style={{
                  color:
                    proposal.expectedValue >= 0
                      ? "var(--green)"
                      : "var(--red)",
                  display: "inline-block",
                }}
              >
                {proposal.expectedValue >= 0 ? "+" : "−"}
                {formatINR(Math.abs(proposal.expectedValue))}
              </motion.p>
              <AnimatePresence>
                {valueBloom && (
                  <motion.span
                    initial={{ opacity: 0, scale: 0.6 }}
                    animate={{ opacity: [0, 1, 0], scale: [0.6, 1.8, 2.4] }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 1.1, ease: "easeOut" }}
                    className="absolute inset-0 rounded-full"
                    style={{
                      background:
                        "radial-gradient(circle, color-mix(in srgb, var(--green) 50%, transparent) 0%, transparent 70%)",
                      pointerEvents: "none",
                      zIndex: 0,
                    }}
                  />
                )}
              </AnimatePresence>
            </div>
          )}

          {/* Line 4: meta — agent · state (when not default) · supersedes · confidence (when not high) · evidence link · dismiss */}
          <div
            className="text-[10.5px] mt-1.5 flex items-center gap-1.5 flex-wrap"
            style={{ color: "var(--text-4)" }}
          >
            {/* Animated brand mark — present at every Riko-attributed
                action so the brand has a living signature, not just a
                colored label. Mode mirrors the proposal's lifecycle
                (idle / thinking when queued / celebrating on landing). */}
            <RikoMark size={12} mode={markMode} ariaLabel={`${agentBadge.label} agent`} />
            <span style={{ color: agentBadge.color, fontWeight: 600 }}>
              {agentBadge.label}
            </span>

            {/* State — only show when not the default open state */}
            {!isOpen && (
              <>
                <span>·</span>
                <span
                  style={{
                    color:
                      proposal.state === "executed"
                        ? "var(--green)"
                        : proposal.state === "approved"
                        ? "var(--green)"
                        : "var(--text-4)",
                    fontWeight: 500,
                  }}
                >
                  {AGENT_STATE_LABELS[proposal.state].toLowerCase()}
                  {proposal.resolvedAt && ` ${formatTimestamp(proposal.resolvedAt)}`}
                </span>
              </>
            )}

            {/* Supersedes note — "proposed yesterday too" */}
            {proposal.supersedesId && (
              <>
                <span>·</span>
                <span
                  className="italic"
                  title="Riko proposed this yesterday too — still open"
                >
                  proposed yesterday too
                </span>
              </>
            )}

            {/* Confidence — only show if not high (high is the default expectation) */}
            {proposal.confidence !== "high" && (
              <>
                <span>·</span>
                <span
                  style={{
                    color:
                      proposal.confidence === "medium"
                        ? "var(--yellow)"
                        : "var(--orange)",
                  }}
                >
                  {proposal.confidence} confidence
                </span>
              </>
            )}

            {/* Show working — text link, not a button */}
            <span>·</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setEvidenceOpen((v) => !v);
              }}
              className="inline-flex items-center gap-0.5 cursor-pointer hover:underline"
              style={{ color: "var(--text-3)" }}
              aria-expanded={evidenceOpen}
            >
              <Database size={9} />
              {evidenceOpen ? "Hide working" : "Show working"}
            </button>

            {/* Write-back edit link */}
            {isOpen && proposal.agent === "writeback" && (
              <>
                <span>·</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEdit?.(proposal);
                  }}
                  className="cursor-pointer hover:underline"
                  style={{ color: "var(--text-3)" }}
                >
                  Edit mapping
                </button>
              </>
            )}

            {/* Run full Procedure — secondary launcher when the proposal
                maps to a Library Procedure. The primary CTA above is the
                one-shot action (post voucher / send reminder); this link
                opens the equivalent full workpaper Procedure via chat. */}
            {isOpen && proposal.procedure_slug && (
              <>
                <span>·</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRunProcedure?.(
                      proposal.procedure_slug!,
                      proposal.procedure_period ?? "May 2026",
                    );
                  }}
                  className="inline-flex items-center gap-0.5 cursor-pointer hover:underline font-semibold"
                  style={{ color: "var(--green)" }}
                  title="Launch the full Procedure via chat"
                >
                  ▶ Run full Procedure
                </button>
              </>
            )}

            {/* Dismiss link — only when open */}
            {isOpen && (
              <>
                <span>·</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDismiss?.(proposal);
                  }}
                  className="cursor-pointer hover:underline"
                  style={{ color: "var(--text-4)" }}
                >
                  Dismiss
                </button>
              </>
            )}
          </div>
        </div>

        {/* Right-side CTA — text button with chevron, matches legacy */}
        {isOpen && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onApprove?.(proposal);
            }}
            className="flex items-center gap-0.5 text-xs font-medium px-1 py-1 transition-colors flex-shrink-0 self-start cursor-pointer"
            style={{ color: "var(--text-2)", background: "transparent" }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = "var(--text-1)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = "var(--text-2)";
            }}
          >
            {proposal.action.cta}
            <ChevronRight
              size={12}
              className="opacity-60 group-hover:opacity-100 transition-opacity"
            />
          </button>
        )}

        {isApproved && (
          <span
            className="flex items-center gap-1 text-[11px] font-semibold flex-shrink-0 self-start"
            style={{ color: "var(--green)" }}
          >
            Queued…
          </span>
        )}
      </div>

      {/* ─── Evidence drill-down (inline, when expanded) ─── */}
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
              className="mx-4 mb-3 rounded-md px-3 py-2.5"
              style={{
                background: "var(--bg-primary)",
                border: "1px solid var(--border)",
              }}
            >
              <p
                className="text-[9.5px] uppercase tracking-wider font-semibold font-mono mb-1.5"
                style={{ color: "var(--text-4)" }}
              >
                {proposal.evidence.tool}
              </p>
              <div className="flex flex-col">
                {proposal.evidence.sampleRows?.map((row, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between gap-3 py-1 text-[11px]"
                    style={{
                      borderTop: i > 0 ? "1px solid var(--border)" : "none",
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
                Every number traces to this tool result — the LLM writes
                the prose, never the arithmetic.
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
