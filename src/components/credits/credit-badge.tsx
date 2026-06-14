"use client";

/* CreditBadge — the header/sidebar balance pill. Shows the live wallet
   total, turns amber/red when low, and opens the Credits page on click.
   Ported from the old app's CreditBalanceBadge + SidebarCreditsWidget. */

import { Coins } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useCredits, fmtCredits } from "@/lib/credits";

const LOW = 3;

export function CreditBadge({ compact = false }: { compact?: boolean }) {
  const { user } = useAuth();
  const { balance, loading } = useCredits(user?.id ?? null);
  const tone = loading
    ? "var(--text-4)"
    : balance.total <= 0
      ? "var(--red)"
      : balance.total <= LOW
        ? "var(--orange)"
        : "var(--green)";

  const go = () => window.dispatchEvent(new CustomEvent("riko:navigate", { detail: "credits" }));

  return (
    <button
      onClick={go}
      className="inline-flex items-center gap-1.5 rounded-full cursor-pointer transition-opacity hover:opacity-90"
      style={{
        padding: compact ? "3px 8px" : "4px 10px",
        background: `color-mix(in srgb, ${tone} 12%, var(--bg-surface))`,
        border: `1px solid color-mix(in srgb, ${tone} 32%, transparent)`,
      }}
      title="Credits — click to top up"
    >
      <Coins size={compact ? 12 : 13} style={{ color: tone }} />
      <span className="text-[12px] font-bold tabular-nums" style={{ color: tone }}>
        {loading ? "—" : fmtCredits(balance.total)}
      </span>
      {!compact && (
        <span className="text-[10px] font-medium" style={{ color: "var(--text-4)" }}>
          credits
        </span>
      )}
    </button>
  );
}
