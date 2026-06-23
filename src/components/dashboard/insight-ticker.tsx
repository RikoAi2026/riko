"use client";

/* InsightTicker — a thin single-line strip that rotates through the
   per-login insight pool (lead order comes pre-rotated from the engine).
   Auto-advances ~6s, pauses on hover (desktop) / touch (mobile), supports
   swipe, position dots, and click-to-drill. 0 items hides it, 1 is
   static, reduced-motion disables the auto-rotate. */

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Sparkles, ChevronRight } from "lucide-react";
import { PROPOSAL_EMOJI_ICON } from "@/components/screens-shared/agent-in-residence";
import type { InsightItem, InsightDrill } from "@/lib/dashboard-wow";

function runDrill(d: InsightDrill) {
  switch (d.kind) {
    case "tab":
      window.dispatchEvent(new CustomEvent("riko:navigate", { detail: d.tab }));
      break;
    case "outstanding":
      window.dispatchEvent(new CustomEvent("riko:navigate", { detail: "outstanding" }));
      window.setTimeout(
        () => window.dispatchEvent(new CustomEvent("riko:outstanding-tab", { detail: d.sub })),
        90,
      );
      break;
    case "chart":
      document.getElementById(d.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
      break;
    case "ask":
      window.dispatchEvent(new CustomEvent("riko:ask-riko", { detail: d.text }));
      break;
    case "none":
      break;
  }
}

const toneColor: Record<string, string> = {
  good: "var(--green)",
  watch: "var(--red)",
  neutral: "var(--text-3)",
};

export function InsightTicker({
  items,
  intervalMs = 6000,
  loading,
}: {
  items: InsightItem[];
  intervalMs?: number;
  loading?: boolean;
}) {
  const reduce = useReducedMotion();
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const touchX = useRef<number | null>(null);
  const len = items.length;

  // Keep idx in range when the pool changes (live data arriving).
  useEffect(() => {
    if (idx >= len && len > 0) setIdx(0);
  }, [len, idx]);

  // Auto-rotate (skip when paused, single item, or reduced-motion).
  useEffect(() => {
    if (reduce || paused || len <= 1) return;
    const id = window.setInterval(() => setIdx((i) => (i + 1) % len), intervalMs);
    return () => window.clearInterval(id);
  }, [reduce, paused, len, intervalMs]);

  // Pause when the tab is backgrounded.
  useEffect(() => {
    const onVis = () => setPaused(document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  if (loading && len === 0) {
    return <div className="h-9 rounded-md riko-skeleton mb-4" />;
  }
  if (len === 0) return null;

  const item = items[Math.min(idx, len - 1)];
  const color = toneColor[item.tone ?? "neutral"] ?? "var(--text-3)";
  const Icon = PROPOSAL_EMOJI_ICON[item.icon.replace(/️/g, "")] ?? Sparkles;
  const clickable = item.drill.kind !== "none";

  return (
    <div
      className="mb-4 rounded-md flex items-center gap-2 px-3 py-2"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={(e) => {
        setPaused(true);
        touchX.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        const start = touchX.current;
        const end = e.changedTouches[0]?.clientX ?? null;
        if (start != null && end != null && Math.abs(end - start) > 40) {
          setIdx((i) => (end < start ? (i + 1) % len : (i - 1 + len) % len));
        }
        touchX.current = null;
        window.setTimeout(() => setPaused(false), 8000);
      }}
      role="region"
      aria-label="Riko insights"
    >
      <span
        className="text-[12px] uppercase tracking-wider font-bold flex-shrink-0 hidden sm:inline"
        style={{ color: "var(--text-4)" }}
      >
        Riko
      </span>
      <div className="flex-1 min-w-0 overflow-hidden">
        <AnimatePresence mode="wait">
          <motion.button
            key={item.id}
            initial={reduce ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: 0.28 }}
            onClick={() => clickable && runDrill(item.drill)}
            disabled={!clickable}
            className={`flex items-center gap-2 w-full text-left ${clickable ? "cursor-pointer" : "cursor-default"}`}
            aria-live="polite"
          >
            <Icon size={13} aria-hidden style={{ color, flexShrink: 0 }} />
            <span className="text-[12px] font-medium truncate" style={{ color: "var(--text-1)" }}>
              {item.headline}
            </span>
            {clickable && (
              <ChevronRight size={13} aria-hidden style={{ color: "var(--text-4)", flexShrink: 0, marginLeft: "auto" }} />
            )}
          </motion.button>
        </AnimatePresence>
      </div>
      {/* Small pools get the dot rail; a rich pool (cash/growth/customers/
          cost/fact can total 20+) would crowd the strip and squeeze the
          headline on mobile, so it falls back to a compact "n/total". */}
      {len > 1 &&
        (len <= 7 ? (
          <div className="flex items-center gap-1 flex-shrink-0">
            {items.map((it, i) => (
              <button
                key={it.id}
                onClick={() => setIdx(i)}
                aria-label={`Insight ${i + 1} of ${len}`}
                className="rounded-full transition-all cursor-pointer"
                style={{
                  width: i === Math.min(idx, len - 1) ? 12 : 5,
                  height: 5,
                  background: i === Math.min(idx, len - 1) ? "var(--green)" : "var(--border)",
                }}
              />
            ))}
          </div>
        ) : (
          <span
            className="flex-shrink-0 text-[12px] font-semibold tabular-nums"
            style={{ color: "var(--text-4)" }}
            aria-label={`Insight ${Math.min(idx, len - 1) + 1} of ${len}`}
          >
            {Math.min(idx, len - 1) + 1}/{len}
          </span>
        ))}
    </div>
  );
}
