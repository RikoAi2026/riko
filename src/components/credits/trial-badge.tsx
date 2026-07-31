"use client";

/* TrialBadge — the header pill showing how much of the 7-day free trial is
   left. Sibling of CreditBadge: same pill shape, same click-through to the
   Credits screen where the upgrade lives.

   Renders NOTHING when:
   - the account is on a paid plan (nothing to count down),
   - the status hasn't loaded, or the RPC is unreachable (null = unknown).
   Silence is the right failure here — a wrong day count is worse than none,
   and a backend blip must never imply the trial has ended.

   The day count is computed server-side by get_subscription_status
   (CEIL of end_subscription_date - now()), so every client agrees and there
   is no timezone arithmetic in the browser. */

import { CalendarClock } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useSubscriptionStatus } from "@/lib/credits";

/** Below this many days left, the pill warns. */
const URGENT = 3;

export function TrialBadge({ compact = false }: { compact?: boolean }) {
  const { user } = useAuth();
  const { status, loading } = useSubscriptionStatus(user?.id ?? null);

  // Unknown, still loading, or already paying → no pill.
  if (loading || !status || status.planType !== "trial") return null;

  const days = status.daysRemaining;
  const ended = status.isLocked || days <= 0;
  const tone = ended ? "var(--red)" : days <= URGENT ? "var(--orange)" : "var(--green)";

  const label = ended ? "Trial ended" : `${days} ${days === 1 ? "day" : "days"} left`;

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
      title={
        ended
          ? "Your free trial has ended — click to subscribe"
          : `Free trial — ${label}. Click to see plans.`
      }
    >
      <CalendarClock size={compact ? 12 : 13} style={{ color: tone }} />
      <span className="text-[12px] font-bold tabular-nums" style={{ color: tone }}>
        {ended ? "Trial ended" : days}
      </span>
      {!ended && !compact && (
        <span className="text-[12px] font-medium" style={{ color: "var(--text-4)" }}>
          {days === 1 ? "day left" : "days left"}
        </span>
      )}
    </button>
  );
}
