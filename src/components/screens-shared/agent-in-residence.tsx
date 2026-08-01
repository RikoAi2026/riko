"use client";

/* ═══════════════════════════════════════════════════════════════
   AgentInResidence — codified header strip for operational screens.

   The pattern: every high-frequency operational screen (Outstanding,
   Inventory, GST, TDS, Bank Recon, Sales, Day Book, Clients) gets a
   three-region strip at the top that says "here's the agent on this
   surface, here's what they're proposing, here's what you can run."

   Three regions stacked top-to-bottom:
     1. Header     — title + subtitle + small Riko mark, generic icon
     2. Proposals  — 2-4 in-scope agent proposals, horizontal scroll
     3. Procedures — 2-3 launchable procedures with Run CTA

   Adopted first by Inventory. Other operational screens adopt later
   via per-screen config props.

   This version uses a generic-header config (no named characters).
   The persona layer from Addendum 2 was reverted in Addendum 3 — see
   ~/.claude/plans/how-do-you-start-jazzy-diffie.md.
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import { IS_CLIENT_MODE } from "@/lib/feature-flags";
import {
  ArrowRight,
  ChevronDown,
  Sparkles,
  Phone,
  Landmark,
  Smartphone,
  Package,
  PenLine,
  MessageCircle,
  BarChart3,
  Flame,
  TrendingUp,
  Gift,
  PackagePlus,
  Search,
  Turtle,
  HeartCrack,
  Banknote,
  TrendingDown,
  Shuffle,
  Undo2,
  Target,
  AlertTriangle,
  Send,
  Scale,
  FileText,
  Siren,
  Repeat,
  RefreshCw,
  AlarmClock,
  User,
  Microscope,
  Copy,
  CheckCircle2,
  type LucideIcon,
} from "lucide-react";
import { motion } from "framer-motion";
import {
  type AgentProposal,
  type LiveStripProposal,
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

/** Proposal emoji → Lucide (per the app-wide icon rule (CLAUDE.md) — no emoji as icons). The emoji
 *  authored in AGENT_PROPOSALS act as semantic keys; we render the Lucide
 *  equivalent. FE0F variation selectors are stripped before lookup, and
 *  anything unmapped falls back to Sparkles — so no emoji ever renders. */
export const PROPOSAL_EMOJI_ICON: Record<string, LucideIcon> = {
  "📞": Phone,
  "🏛": Landmark,
  "📲": Smartphone,
  "📦": Package,
  "✍": PenLine,
  "💬": MessageCircle,
  "📊": BarChart3,
  "🔥": Flame,
  "📈": TrendingUp,
  "🎁": Gift,
  "🪵": PackagePlus,
  "🔍": Search,
  "🐢": Turtle,
  "💔": HeartCrack,
  "💰": Banknote,
  "📉": TrendingDown,
  "🔀": Shuffle,
  "↩": Undo2,
  "🎯": Target,
  "⚠": AlertTriangle,
  "📤": Send,
  "⚖": Scale,
  "📄": FileText,
  "🚨": Siren,
  "🔁": Repeat,
  "🔄": RefreshCw,
  "⏰": AlarmClock,
  "👤": User,
  "🔬": Microscope,
  "🪢": Copy,
  "✅": CheckCircle2,
};

export interface AgentInResidenceConfig {
  /** Generic header — title + subtitle one-liner, no character name.
   *  icon is a Lucide component (per the app-wide icon rule (CLAUDE.md) — no emoji for icons). */
  header: { title: string; subtitle: string; icon?: LucideIcon };
  /** Optional custom body region rendered between the header and the
   *  proposals row. Used by Outstanding to host the reminder ON/OFF +
   *  bucket-count + cadence body that previously lived inside
   *  AutoReminderHero. Inventory and Sales pass nothing here. */
  bodySlot?: React.ReactNode;
  /** Explicit list of proposal IDs this screen surfaces. No magic
   *  filtering — honest about which proposals belong where. */
  proposalIds: string[];
  /** Proposals DERIVED from live data at render time. When non-empty
   *  these replace the proposalIds lookup entirely — a live screen
   *  must not mix real cards with hand-authored sample ones. */
  liveProposals?: LiveStripProposal[];
  /** Procedure slugs to feature in the quick-launch row. */
  procedureSlugs: string[];
  /** Cap proposals shown in the strip. Default 4. */
  maxProposals?: number;
}

interface AgentInResidenceProps {
  config: AgentInResidenceConfig;
}

export function AgentInResidence({ config }: AgentInResidenceProps) {
  // Hidden on the client build (new.rikoai.in): the agent strips
  // (proposals + procedure quick-launch) are still WIP. Kept on the dev
  // box, where we iterate, then release. IS_CLIENT_MODE is a build-time
  // constant, so this early return is stable across renders.
  if (IS_CLIENT_MODE) return null;
  const {
    header,
    bodySlot,
    proposalIds,
    liveProposals,
    procedureSlugs,
    maxProposals = 2,
  } = config;

  // Live-derived cards replace the static lookup wholesale — a live
  // screen must not mix real proposals with hand-authored samples.
  const liveCards = (liveProposals ?? []).slice(0, maxProposals);

  // Look up proposals by explicit ID list, preserve sort order from
  // sortAgentProposals (open states first, then by urgency).
  const idSet = new Set(proposalIds);
  const visibleProposals = liveCards.length
    ? []
    : sortAgentProposals(AGENT_PROPOSALS.filter((p) => idSet.has(p.id)))
        .filter(
          (p) =>
            p.state === "proposed" ||
            p.state === "shown" ||
            p.state === "approved",
        )
        .slice(0, maxProposals);

  const cardCount = liveCards.length || visibleProposals.length;

  const procedures = procedureSlugs
    .map((s) => getProcedure(s))
    .filter((p): p is Procedure => !!p)
    .slice(0, 2);

  // The suggestion cards (proposals + quick-launch) collapse behind a
  // one-line summary by default. The strip used to stack a header + 4
  // proposal cards + 3 launch cards on every operational screen, which
  // read as clutter. A stateful bodySlot (e.g. Outstanding's
  // auto-reminder controls) is NOT a suggestion, so it stays visible.
  const expandable = cardCount > 0 || procedures.length > 0;
  const [expanded, setExpanded] = useState(false);
  const summary = expandable
    ? `${cardCount} ${
        cardCount === 1 ? "suggestion" : "suggestions"
      }${procedures.length ? ` · ${procedures.length} can run` : ""}`
    : undefined;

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
      <Header
        header={header}
        summary={summary}
        expanded={expanded}
        onToggle={expandable ? () => setExpanded((v) => !v) : undefined}
      />
      {bodySlot && (
        <div style={{ borderBottom: "1px solid var(--border)" }}>
          {bodySlot}
        </div>
      )}
      {expanded && cardCount > 0 && (
        <ProposalRow proposals={visibleProposals} live={liveCards} />
      )}
      {expanded && procedures.length > 0 && (
        <ProcedureQuickLaunch procedures={procedures} />
      )}
    </motion.section>
  );
}

/* ─────────────────────────────────────────────────────────────
   HEADER — generic icon + title + subtitle + Riko mark
   ─────────────────────────────────────────────────────────── */

function Header({
  header,
  summary,
  expanded,
  onToggle,
}: {
  header: { title: string; subtitle: string; icon?: LucideIcon };
  /** One-line "N suggestions · M can run" shown when collapsed. */
  summary?: string;
  expanded?: boolean;
  /** When set, the whole header toggles the suggestion cards. */
  onToggle?: () => void;
}) {
  const Icon = header.icon;
  const clickable = !!onToggle;
  return (
    <div
      className={`flex items-center gap-3 px-4 py-3 ${
        clickable ? "cursor-pointer" : ""
      }`}
      style={{ borderBottom: "1px solid var(--border)" }}
      onClick={onToggle}
      role={clickable ? "button" : undefined}
      aria-expanded={clickable ? expanded : undefined}
    >
      {Icon && (
        <span
          className="flex items-center justify-center rounded-full flex-shrink-0"
          style={{
            width: 36,
            height: 36,
            background: "color-mix(in srgb, var(--green) 10%, transparent)",
            border: "1px solid color-mix(in srgb, var(--green) 22%, transparent)",
          }}
          aria-hidden
        >
          <Icon size={18} style={{ color: "var(--green)" }} />
        </span>
      )}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <h3
            className="text-[13px] font-bold leading-tight"
            style={{
              color: "var(--text-1)",
              fontFamily: "'Space Grotesk', sans-serif",
            }}
          >
            {header.title}
          </h3>
          <span style={{ color: "var(--text-3)" }}>
            <RikoMark size={12} mode="idle" />
          </span>
        </div>
        <p
          className="text-[12px] mt-0.5 leading-snug"
          style={{ color: "var(--text-3)" }}
        >
          {header.subtitle}
        </p>
      </div>
      {clickable && (
        <div className="flex items-center gap-2 flex-shrink-0">
          {!expanded && summary && (
            <span
              className="hidden sm:inline text-[12px] font-semibold px-2 py-1 rounded-full whitespace-nowrap"
              style={{
                background: "color-mix(in srgb, var(--green) 10%, transparent)",
                color: "var(--green)",
              }}
            >
              {summary}
            </span>
          )}
          <span
            className="flex items-center gap-1 text-[12px] font-semibold"
            style={{ color: "var(--text-3)" }}
          >
            <span className="hidden sm:inline">{expanded ? "Hide" : "Show"}</span>
            <ChevronDown
              size={15}
              style={{
                transform: expanded ? "rotate(180deg)" : "none",
                transition: "transform 150ms",
              }}
            />
          </span>
        </div>
      )}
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

function ProposalRow({
  proposals,
  live,
}: {
  proposals: AgentProposal[];
  live?: LiveStripProposal[];
}) {
  return (
    <div
      className="px-4 py-3 flex flex-col gap-2"
      style={{ borderBottom: "1px solid var(--border)" }}
    >
      <p
        className="text-[12px] uppercase tracking-wider font-bold"
        style={{ color: "var(--text-4)" }}
      >
        Today&apos;s proposals
      </p>
      <div
        className="flex items-stretch gap-2 overflow-x-auto pb-1"
        style={{ scrollbarWidth: "thin" }}
      >
        {live && live.length > 0
          ? live.map((p) => <LiveProposalMiniCard key={p.id} p={p} />)
          : proposals.map((p) => <ProposalMiniCard key={p.id} proposal={p} />)}
      </div>
    </div>
  );
}

/** Shared presentational shell for both static and live proposal cards. */
function MiniCardView({
  urgency,
  icon,
  headline,
  subtitle,
  expectedValue,
  cta,
  ctaLive,
  onAction,
}: {
  urgency: AgentProposal["urgency"];
  icon?: string;
  headline: string;
  subtitle: string;
  expectedValue?: number | null;
  cta: string;
  /** Green CTA styling (a runnable skill) vs muted (open-only). */
  ctaLive: boolean;
  onAction: () => void;
}) {
  const pColor = urgencyColor[urgency];
  const PIcon = icon
    ? PROPOSAL_EMOJI_ICON[icon.replace(/️/g, "")] ?? Sparkles
    : null;
  return (
    <button
      onClick={onAction}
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
          {PIcon && <PIcon size={12} aria-hidden style={{ color: pColor }} />}
          <span
            className="text-[12px] uppercase tracking-wider font-bold"
            style={{ color: pColor }}
          >
            {urgency}
          </span>
        </div>
        <p
          className="text-[12px] font-bold leading-snug"
          style={{ color: "var(--text-1)" }}
        >
          {headline}
        </p>
        <p
          className="text-[12px] leading-snug"
          style={{
            color: "var(--text-3)",
            display: "-webkit-box",
            WebkitLineClamp: 2,
            WebkitBoxOrient: "vertical",
            overflow: "hidden",
          }}
        >
          {subtitle}
        </p>
      </div>
      <div className="flex items-center justify-between gap-2 mt-1">
        {expectedValue != null && (
          <span
            className="text-[12px] font-bold tabular-nums"
            style={{
              color: expectedValue >= 0 ? "var(--green)" : "var(--red)",
              fontFamily: "'Space Grotesk', sans-serif",
            }}
          >
            {expectedValue >= 0 ? "+" : "−"}
            {formatINRShort(Math.abs(expectedValue))}
          </span>
        )}
        <span
          className="text-[12px] font-semibold flex items-center gap-0.5 ml-auto"
          style={{ color: ctaLive ? "var(--green)" : "var(--text-3)" }}
        >
          {cta}
          <ArrowRight size={10} />
        </span>
      </div>
    </button>
  );
}

/** Live-derived card: the ask is precise and pre-phrased for the chat
 *  launch gate, so the click always lands on a skill. */
function LiveProposalMiniCard({ p }: { p: LiveStripProposal }) {
  return (
    <MiniCardView
      urgency={p.urgency}
      icon={p.icon}
      headline={p.headline}
      subtitle={p.subtitle}
      expectedValue={p.expectedValue}
      cta="Run skill"
      ctaLive
      onAction={() =>
        window.dispatchEvent(
          new CustomEvent("riko:ask-riko", { detail: p.ask }),
        )
      }
    />
  );
}

function ProposalMiniCard({ proposal }: { proposal: AgentProposal }) {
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
    <MiniCardView
      urgency={proposal.urgency}
      icon={proposal.icon}
      headline={proposal.headline}
      subtitle={proposal.subtitle}
      expectedValue={proposal.expectedValue}
      cta={hasProcedure ? "Run skill" : "Open"}
      ctaLive={hasProcedure}
      onAction={handleAction}
    />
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
        className="text-[12px] uppercase tracking-wider font-bold"
        style={{ color: "var(--text-4)" }}
      >
        Skills Riko can run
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
          className="text-[12px] font-bold uppercase tracking-wider px-1 py-0.5 rounded-full flex-shrink-0"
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
        className="text-[12px] leading-snug"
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
        <span className="text-[12px]" style={{ color: "var(--text-4)" }}>
          {procedure.last_run ? `Last · ${procedure.last_run}` : "Never run"}
        </span>
        <button
          onClick={handleRun}
          className="flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1 rounded-md cursor-pointer"
          style={{ background: "var(--green)", color: "white" }}
        >
          Run
          <ArrowRight size={10} />
        </button>
      </div>
    </div>
  );
}
