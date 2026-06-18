"use client";

/* InsightStrip — the client-safe, always-visible "Riko noticed" layer.
   Replaces the AgentInResidence proposals block on the Dashboard (that
   one returns null in client mode, so a prospect never saw it). Renders
   the same live `liveProposals` — up to N calm cards, each with one
   "Ask Riko" action that routes through the existing chat launch gate. */

import { Sparkles } from "lucide-react";
import { RikoMark } from "@/components/ui/riko-mark";
import { PROPOSAL_EMOJI_ICON } from "@/components/screens-shared/agent-in-residence";
import { formatINR, type LiveStripProposal } from "@/lib/data";
import { WIP_TABS_HIDDEN } from "@/lib/feature-flags";

const urgencyColor: Record<string, string> = {
  urgent: "var(--red)",
  high: "var(--orange)",
  medium: "var(--blue)",
  low: "var(--text-3)",
};

function NoticedCard({ p }: { p: LiveStripProposal }) {
  const color = urgencyColor[p.urgency] ?? "var(--text-3)";
  const Icon = p.icon ? (PROPOSAL_EMOJI_ICON[p.icon.replace(/️/g, "")] ?? Sparkles) : Sparkles;
  /* The "Ask Riko" action is gated off while the WIP set is frozen (it isn't
     wired up properly yet). The insight itself still shows — the card just
     stops being a button and drops the CTA. Returns automatically when the dev
     box is unfrozen (HIDE_WIP_TABS_ON_DEV=false in feature-flags.ts). */
  const body = (
    <>
      <div className="flex items-center gap-1.5">
        <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: color }} />
        <Icon size={12} aria-hidden style={{ color }} />
        <span className="text-[9.5px] uppercase tracking-wider font-bold" style={{ color }}>
          {p.urgency}
        </span>
        {p.expectedValue != null && (
          <span className="ml-auto text-[11px] font-bold tabular-nums" style={{ color: "var(--text-2)", fontFamily: "'Space Grotesk', sans-serif" }}>
            {formatINR(p.expectedValue)}
          </span>
        )}
      </div>
      <p className="text-[12px] font-bold leading-snug" style={{ color: "var(--text-1)" }}>
        {p.headline}
      </p>
      <p className="text-[10.5px] leading-snug" style={{ color: "var(--text-4)" }}>
        {p.subtitle}
      </p>
      {!WIP_TABS_HIDDEN && (
        <span className="text-[10.5px] font-semibold mt-0.5" style={{ color: "var(--green)" }}>
          Ask Riko →
        </span>
      )}
    </>
  );

  if (WIP_TABS_HIDDEN) {
    return (
      <div
        className="flex flex-col gap-1.5 rounded-md p-3 text-left"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        {body}
      </div>
    );
  }

  return (
    <button
      onClick={() =>
        window.dispatchEvent(
          new CustomEvent("riko:ask-riko", { detail: { ask: p.ask, mode: p.askMode ?? "brain" } }),
        )
      }
      className="flex flex-col gap-1.5 rounded-md p-3 text-left cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      {body}
    </button>
  );
}

export function InsightStrip({ proposals, max = 3 }: { proposals: LiveStripProposal[]; max?: number }) {
  const cards = proposals.slice(0, max);
  if (cards.length === 0) return null;
  return (
    <div className="mb-5">
      <div className="flex items-center gap-1.5 mb-2">
        <RikoMark size={14} mode="idle" />
        <span className="text-[12px] font-bold" style={{ color: "var(--text-1)" }}>
          Riko noticed
        </span>
        <span className="text-[10.5px]" style={{ color: "var(--text-4)" }}>
          · from the figures on this page
        </span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {cards.map((p) => (
          <NoticedCard key={p.id} p={p} />
        ))}
      </div>
    </div>
  );
}
