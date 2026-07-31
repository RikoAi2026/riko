"use client";

import { useAuth } from "@/lib/auth-context";
import { useSubscriptionStatus } from "@/lib/credits";

function tonePalette(days: number, ended: boolean) {
  if (ended) return { bg: "var(--red)", text: "#fff", border: "var(--red)", dateColor: "#fff", btnBg: "#fff", btnText: "var(--red)", btnBorder: "rgba(255,255,255,0.3)" };
  if (days <= 1) return { bg: "var(--red)", text: "#fff", border: "var(--red)", dateColor: "#fff", btnBg: "#fff", btnText: "var(--red)", btnBorder: "rgba(255,255,255,0.3)" };
  if (days <= 3) return { bg: "color-mix(in srgb, var(--red) 10%, var(--bg-surface))", text: "var(--red)", border: "color-mix(in srgb, var(--red) 30%, transparent)", dateColor: "var(--red)", btnBg: "var(--bg-surface)", btnText: "var(--red)", btnBorder: "color-mix(in srgb, var(--red) 30%, transparent)" };
  if (days <= 5) return { bg: "color-mix(in srgb, var(--orange) 10%, var(--bg-surface))", text: "var(--orange)", border: "color-mix(in srgb, var(--orange) 30%, transparent)", dateColor: "var(--orange)", btnBg: "var(--bg-surface)", btnText: "var(--orange)", btnBorder: "color-mix(in srgb, var(--orange) 30%, transparent)" };
  return { bg: "color-mix(in srgb, var(--green) 8%, var(--bg-surface))", text: "var(--text-2)", border: "color-mix(in srgb, var(--green) 25%, transparent)", dateColor: "var(--green)", btnBg: "var(--bg-surface)", btnText: "var(--text-1)", btnBorder: "var(--border)" };
}

function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  } catch {
    return iso;
  }
}

export function TrialBanner() {
  const { user } = useAuth();
  const { status, loading } = useSubscriptionStatus(user?.id ?? null);
  if (loading || !status || status.planType !== "trial") return null;

  const days = status.daysRemaining;
  const ended = status.isLocked || days <= 0;
  const palette = tonePalette(days, ended);

  const message = ended
    ? <>Your Riko AI trial has <strong>ended</strong>. Subscribe to continue using all features.</>
    : <>Your Riko AI trial ends on{" "}<strong style={{ color: palette.dateColor }}>{status.endDate ? fmtDate(status.endDate) : `${days} day${days === 1 ? "" : "s"}`}</strong>. Subscribe to avoid interruption.</>;

  const go = () => window.dispatchEvent(new CustomEvent("riko:navigate", { detail: "credits" }));

  return (
    <div
      style={{
        background: palette.bg,
        borderBottom: `1px solid ${palette.border}`,
        color: palette.text,
      }}
      className="flex items-center justify-between gap-3 px-4 py-1.5 text-[13px]"
    >
      <p className="m-0 flex-1 min-w-0">{message}</p>
      <div className="flex items-center gap-2 flex-shrink-0">
        <button
          onClick={go}
          className="text-[12px] font-semibold px-3 py-1 rounded-md cursor-pointer"
          style={{
            background: palette.btnBg,
            color: palette.btnText,
            border: `1px solid ${palette.btnBorder}`,
          }}
        >
          Subscribe
        </button>
      </div>
    </div>
  );
}
