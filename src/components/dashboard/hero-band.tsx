"use client";

/* HeroBand — the persistent "your business at a glance" band that sits
   under the Dashboard header. RikoMark + greeting + 3-4 preformatted
   stat chips, on the brand green-tinted surface. One-shot mount
   animation (it is above the fold, so not whileInView). NA-safe: renders
   only the chips the engine supplied; a skeleton while loading. */

import { motion } from "framer-motion";
import { RikoMark } from "@/components/ui/riko-mark";
import type { WowHero, WowStat } from "@/lib/dashboard-wow";

const GREEN_BG = "color-mix(in srgb, var(--green) 8%, transparent)";
const GREEN_BORDER = "1px solid color-mix(in srgb, var(--green) 25%, transparent)";

function StatChip({ stat }: { stat: WowStat }) {
  const color =
    stat.tone === "good" ? "var(--green)" : stat.tone === "watch" ? "var(--red)" : "var(--text-1)";
  return (
    <div
      className="flex flex-col gap-0.5 rounded-md px-3 py-1.5"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      <span className="text-[9.5px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-4)" }}>
        {stat.label}
      </span>
      <span className="text-[14px] font-bold tabular-nums leading-none" style={{ color, fontFamily: "'Space Grotesk', sans-serif" }}>
        {stat.valueDisplay}
      </span>
    </div>
  );
}

export function HeroBand({ hero, loading }: { hero: WowHero | null; loading?: boolean }) {
  if (!hero) {
    if (!loading) return null;
    // Skeleton — keeps the final layout so there is no jump.
    return (
      <div className="rounded-lg px-4 py-3 mb-4 flex items-center gap-3" style={{ background: GREEN_BG, border: GREEN_BORDER }}>
        <RikoMark size={36} mode="thinking" />
        <div className="flex-1 min-w-0">
          <div className="h-3 w-48 rounded riko-skeleton mb-2" />
          <div className="flex gap-2 flex-wrap">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-9 w-24 rounded-md riko-skeleton" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: "easeOut" }}
      className="rounded-lg px-4 py-3 mb-4 flex flex-col sm:flex-row sm:items-center gap-3"
      style={{ background: GREEN_BG, border: GREEN_BORDER }}
    >
      <div className="flex items-center gap-2.5 flex-shrink-0">
        <RikoMark size={36} mode="idle" />
        <div className="min-w-0">
          <p className="text-[13px] font-bold leading-tight truncate" style={{ color: "var(--text-1)" }}>
            {hero.headline}
          </p>
          {hero.anchorLabel && (
            <p className="text-[10px] mt-0.5" style={{ color: "var(--text-4)" }}>
              Live from the books, as of {hero.anchorLabel}
            </p>
          )}
        </div>
      </div>
      <div className="flex gap-2 flex-wrap sm:ml-auto">
        {hero.stats.map((s) => (
          <StatChip key={s.key} stat={s} />
        ))}
      </div>
    </motion.div>
  );
}
