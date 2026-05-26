"use client";

/* ═══════════════════════════════════════════════════════════════
   AgentInResidence — codified header strip for operational screens.

   The pattern: every high-frequency operational screen (Outstanding,
   Inventory, GST, TDS, Bank Recon, Sales, Day Book, Clients) gets a
   three-region strip at the top that says "here's the agent on this
   surface, here's what they're proposing, here's what you can run."

   Three regions stacked top-to-bottom:
     1. Persona band  — avatar + name + role + current state one-liner
     2. Proposal row  — 2-4 in-scope agent proposals, horizontal scroll
     3. Procedure row — 2-3 launchable procedures with Run CTA

   Used first by Inventory (Bhandari). Adopted by Outstanding +
   GST + others later via per-screen config props.

   Per the Outstanding+Items addendum in
   ~/.claude/plans/how-do-you-start-jazzy-diffie.md.
   ═══════════════════════════════════════════════════════════════ */

import { ArrowRight, Sparkles } from "lucide-react";
import { motion } from "framer-motion";
import {
  type AgentPersona,
  type AgentProposal,
  AGENT_PERSONAS,
  AGENT_PROPOSALS,
  sortAgentProposals,
} from "@/lib/data";
import {
  type Procedure,
  PRACTICE_LABELS,
  PRACTICE_COLORS,
  getProcedure,
} from "@/lib/procedures";
import { RikoMark } from "@/components/ui/riko-mark";

export interface AgentInResidenceConfig {
  /** One or more personas on this surface. First is primary. */
  personas: AgentPersona[];
  /** State one-liner per persona — what they're tracking right now. */
  stateLines: Partial<Record<AgentPersona, string>>;
  /** Which procedures to feature on this surface. 2-3 recommended. */
  procedureSlugs: string[];
  /** Optional proposal filter — defaults to "persona ∈ personas" if absent. */
  proposalFilter?: (proposal: AgentProposal) => boolean;
  /** Cap the number of proposals shown in the strip. Default 4. */
  maxProposals?: number;
}

interface AgentInResidenceProps {
  config: AgentInResidenceConfig;
}

export function AgentInResidence({ config }: AgentInResidenceProps) {
  const {
    personas,
    stateLines,
    procedureSlugs,
    proposalFilter,
    maxProposals = 4,
  } = config;

  const defaultFilter = (p: AgentProposal) =>
    !!p.persona && personas.includes(p.persona);
  const filter = proposalFilter ?? defaultFilter;
  const visibleProposals = sortAgentProposals(
    AGENT_PROPOSALS.filter(
      (p) =>
        filter(p) &&
        (p.state === "proposed" ||
          p.state === "shown" ||
          p.state === "approved"),
    ),
  ).slice(0, maxProposals);

  const procedures = procedureSlugs
    .map((s) => getProcedure(s))
    .filter((p): p is Procedure => !!p);

  return (
    <motion.section
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="rounded-lg mb-5 overflow-hidden"
      style={{
        background:
          "color-mix(in srgb, var(--bg-surface) 92%, transparent)",
        border: "1px solid var(--border)",
      }}
    >
      <PersonaBand personas={personas} stateLines={stateLines} />
      {visibleProposals.length > 0 && (
        <ProposalRow proposals={visibleProposals} />
      )}
      {procedures.length > 0 && <ProcedureQuickLaunch procedures={procedures} />}
    </motion.section>
  );
}

/* ─────────────────────────────────────────────────────────────
   PERSONA BAND — avatar + name + role + state
   ─────────────────────────────────────────────────────────── */

function PersonaBand({
  personas,
  stateLines,
}: {
  personas: AgentPersona[];
  stateLines: Partial<Record<AgentPersona, string>>;
}) {
  return (
    <div
      className="flex items-start gap-3 px-4 py-3"
      style={{ borderBottom: "1px solid var(--border)" }}
    >
      {personas.map((p, i) => {
        const cfg = AGENT_PERSONAS[p];
        const isPrimary = i === 0;
        return (
          <div
            key={p}
            className="flex items-center gap-2.5 min-w-0"
            style={{
              opacity: isPrimary ? 1 : 0.7,
              paddingRight: i < personas.length - 1 ? 12 : 0,
              borderRight:
                i < personas.length - 1 ? "1px solid var(--border)" : "none",
            }}
          >
            <span
              className="flex items-center justify-center rounded-full flex-shrink-0"
              style={{
                width: isPrimary ? 36 : 28,
                height: isPrimary ? 36 : 28,
                background: `color-mix(in srgb, ${cfg.color} 16%, transparent)`,
                border: `1px solid color-mix(in srgb, ${cfg.color} 32%, transparent)`,
                fontSize: isPrimary ? 18 : 14,
              }}
              aria-hidden
            >
              {cfg.glyph}
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span
                  className="text-[13px] font-bold leading-tight"
                  style={{
                    color: "var(--text-1)",
                    fontFamily: "'Space Grotesk', sans-serif",
                  }}
                >
                  {cfg.label}
                </span>
                <span
                  className="text-[9.5px] uppercase tracking-wider font-semibold px-1.5 py-0.5 rounded-full flex-shrink-0"
                  style={{
                    color: cfg.color,
                    background: `color-mix(in srgb, ${cfg.color} 12%, transparent)`,
                    border: `1px solid color-mix(in srgb, ${cfg.color} 30%, transparent)`,
                  }}
                >
                  {cfg.role.split(" ")[0]}
                </span>
                {isPrimary && (
                  <span style={{ color: "var(--text-3)" }}>
                    <RikoMark size={12} mode="idle" />
                  </span>
                )}
              </div>
              <p
                className="text-[11px] mt-0.5 leading-snug"
                style={{ color: "var(--text-3)" }}
              >
                {stateLines[p] ?? cfg.role}
              </p>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
   PROPOSAL ROW — horizontal scrollable mini-cards
   ─────────────────────────────────────────────────────────── */

const urgencyColor: Record<AgentProposal["urgency"], string> = {
  urgent: "var(--red)",
  high: "var(--orange)",
  medium: "var(--text-3)",
  low: "var(--text-4)",
};

function ProposalRow({ proposals }: { proposals: AgentProposal[] }) {
  return (
    <div
      className="px-4 py-3 flex flex-col gap-2"
      style={{ borderBottom: "1px solid var(--border)" }}
    >
      <p
        className="text-[10px] uppercase tracking-wider font-bold"
        style={{ color: "var(--text-4)" }}
      >
        Today&apos;s proposals
      </p>
      <div
        className="flex items-stretch gap-2 overflow-x-auto pb-1"
        style={{ scrollbarWidth: "thin" }}
      >
        {proposals.map((p) => (
          <ProposalMiniCard key={p.id} proposal={p} />
        ))}
      </div>
    </div>
  );
}

function ProposalMiniCard({ proposal }: { proposal: AgentProposal }) {
  const pColor = urgencyColor[proposal.urgency];
  const hasProcedure = !!proposal.procedure_slug;

  const handleAction = () => {
    if (hasProcedure) {
      // Run-procedure-via-chat is the preferred path; mirrors the
      // Dashboard secondary CTA we shipped earlier.
      window.dispatchEvent(
        new CustomEvent("riko:ask-riko", {
          detail: `Run ${proposal.procedure_slug!.replace(/-/g, " ")} for ${
            proposal.procedure_period ?? "May 2026"
          }`,
        }),
      );
    } else {
      // Default to opening the proposal's primary action surface.
      // For now we just route to chat with the headline as a question.
      window.dispatchEvent(
        new CustomEvent("riko:ask-riko", {
          detail: proposal.headline,
        }),
      );
    }
  };

  return (
    <button
      onClick={handleAction}
      className="flex flex-col justify-between gap-2 rounded-md p-3 text-left cursor-pointer flex-shrink-0"
      style={{
        background: "var(--bg-primary)",
        border: "1px solid var(--border)",
        minWidth: 240,
        maxWidth: 280,
      }}
    >
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-1.5">
          <span
            className="w-1.5 h-1.5 rounded-full flex-shrink-0"
            style={{ background: pColor }}
          />
          {proposal.icon && (
            <span className="text-[12px]" aria-hidden>
              {proposal.icon}
            </span>
          )}
          <span
            className="text-[9.5px] uppercase tracking-wider font-bold"
            style={{ color: pColor }}
          >
            {proposal.urgency}
          </span>
        </div>
        <p
          className="text-[12px] font-bold leading-snug"
          style={{ color: "var(--text-1)" }}
        >
          {proposal.headline}
        </p>
        <p
          className="text-[10.5px] leading-snug"
          style={{
            color: "var(--text-3)",
            display: "-webkit-box",
            WebkitLineClamp: 2,
            WebkitBoxOrient: "vertical",
            overflow: "hidden",
          }}
        >
          {proposal.subtitle}
        </p>
      </div>
      <div className="flex items-center justify-between gap-2 mt-1">
        {proposal.expectedValue != null && (
          <span
            className="text-[11px] font-bold tabular-nums"
            style={{
              color: proposal.expectedValue >= 0 ? "var(--green)" : "var(--red)",
              fontFamily: "'Space Grotesk', sans-serif",
            }}
          >
            {proposal.expectedValue >= 0 ? "+" : "−"}
            {formatINRShort(Math.abs(proposal.expectedValue))}
          </span>
        )}
        <span
          className="text-[10px] font-semibold flex items-center gap-0.5 ml-auto"
          style={{ color: hasProcedure ? "var(--green)" : "var(--text-3)" }}
        >
          {hasProcedure ? "Run procedure" : "Open"}
          <ArrowRight size={10} />
        </span>
      </div>
    </button>
  );
}

function formatINRShort(amount: number): string {
  if (amount >= 10_000_000) return `₹${(amount / 10_000_000).toFixed(2)}Cr`;
  if (amount >= 100_000) return `₹${(amount / 100_000).toFixed(2)}L`;
  if (amount >= 1000) return `₹${(amount / 1000).toFixed(0)}K`;
  return `₹${amount}`;
}

/* ─────────────────────────────────────────────────────────────
   PROCEDURE QUICK-LAUNCH — 2-3 procedure cards with Run CTA
   ─────────────────────────────────────────────────────────── */

function ProcedureQuickLaunch({ procedures }: { procedures: Procedure[] }) {
  return (
    <div className="px-4 py-3 flex flex-col gap-2">
      <p
        className="text-[10px] uppercase tracking-wider font-bold"
        style={{ color: "var(--text-4)" }}
      >
        Procedures Riko can run
      </p>
      <div
        className="grid gap-2"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}
      >
        {procedures.map((p) => (
          <QuickLaunchCard key={p.slug} procedure={p} />
        ))}
      </div>
    </div>
  );
}

function QuickLaunchCard({ procedure }: { procedure: Procedure }) {
  const handleRun = () => {
    window.dispatchEvent(
      new CustomEvent("riko:ask-riko", {
        detail: `Run ${procedure.slug.replace(/-/g, " ")} for May 2026`,
      }),
    );
  };
  return (
    <div
      className="rounded-md p-3 flex flex-col gap-2"
      style={{
        background: "var(--bg-primary)",
        border: "1px solid var(--border)",
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles
            size={12}
            style={{ color: "var(--text-3)", flexShrink: 0 }}
          />
          <p
            className="text-[12px] font-bold truncate"
            style={{ color: "var(--text-1)" }}
          >
            {procedure.name}
          </p>
        </div>
        <span
          className="text-[9px] font-bold uppercase tracking-wider px-1 py-0.5 rounded-full flex-shrink-0"
          style={{
            color: PRACTICE_COLORS[procedure.practice],
            background: `color-mix(in srgb, ${PRACTICE_COLORS[procedure.practice]} 12%, transparent)`,
            border: `1px solid color-mix(in srgb, ${PRACTICE_COLORS[procedure.practice]} 30%, transparent)`,
          }}
        >
          {PRACTICE_LABELS[procedure.practice]}
        </span>
      </div>
      <p
        className="text-[10.5px] leading-snug"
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
      <div className="flex items-center justify-between gap-2 mt-1">
        <span className="text-[10px]" style={{ color: "var(--text-4)" }}>
          {procedure.last_run ? `Last · ${procedure.last_run}` : "Never run"}
        </span>
        <button
          onClick={handleRun}
          className="flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-md cursor-pointer"
          style={{ background: "var(--green)", color: "white" }}
        >
          Run
          <ArrowRight size={10} />
        </button>
      </div>
    </div>
  );
}
