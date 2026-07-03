"use client";

/* ═══════════════════════════════════════════════════════════════
   BrainVisualRenderer — renders a riko-brain BrainVisual spec using
   the EXISTING animated chat-chart primitives (no new chart code).
   The brain builds the spec deterministically from tool rows; this
   only maps kind → component. Every figure is already grounded.
   ═══════════════════════════════════════════════════════════════ */

import {
  ChatBarChart,
  ChatLineChart,
  ChatDonut,
  ChatWaterfall,
  ChatStackedBar,
  ChatGroupedBars,
} from "@/components/ui/chat-charts";
import type { BrainVisual, BrainInsight } from "@/lib/riko-brain";

/* The brain card publishes its resolved result on this event; the
 *  desktop canvas (BrainResultPanel) + chat.tsx canvas-gating listen. */
export const BRAIN_RESULT_EVENT = "riko:brain-result";
export interface BrainResultDetail {
  question: string;
  answer: string;
  insights: BrainInsight[];
  visuals: BrainVisual[];
  deterministic: boolean;
}

/* The canvas panel mounts ONLY after chat.tsx opens it in response to
 *  this event — so the panel's own listener misses the very event that
 *  triggered its mount. This module-level cache lets the panel seed its
 *  initial state from the last result, then subscribe for the next one. */
let _lastBrainResult: BrainResultDetail | null = null;
export function publishBrainResult(d: BrainResultDetail): void {
  _lastBrainResult = d;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(BRAIN_RESULT_EVENT, { detail: { ...d, hasVisuals: d.visuals.length > 0 } }));
  }
}
export function getLastBrainResult(): BrainResultDetail | null {
  return _lastBrainResult;
}

const PALETTE = [
  "var(--green)", "var(--blue)", "var(--purple)", "var(--orange)",
  "var(--teal)", "var(--pink)", "var(--yellow)", "var(--red)",
];

export function BrainVisualRenderer({ visual }: { visual: BrainVisual }) {
  const series = visual.series ?? [];
  const currency = visual.currency ?? true;

  switch (visual.kind) {
    case "bars":
      return (
        <ChatBarChart
          title={visual.title}
          subtitle={visual.subtitle}
          currency={currency}
          data={series.map((s) => ({
            label: s.label,
            value: s.value,
            color: s.color,
            caption: s.caption,
          }))}
        />
      );

    case "line":
      return (
        <ChatLineChart
          title={visual.title}
          subtitle={visual.subtitle}
          data={series.map((s) => ({ x: s.label, y: s.value }))}
        />
      );

    case "donut":
      return (
        <ChatDonut
          title={visual.title}
          subtitle={visual.subtitle}
          centerValue={visual.centerValue}
          centerLabel={visual.centerLabel}
          data={series.map((s, i) => ({
            label: s.label,
            value: s.value,
            color: s.color ?? PALETTE[i % PALETTE.length],
          }))}
        />
      );

    case "stacked":
      return (
        <ChatStackedBar
          title={visual.title}
          subtitle={visual.subtitle}
          currency={currency}
          segments={series.map((s, i) => ({
            label: s.label,
            value: s.value,
            color: s.color ?? PALETTE[i % PALETTE.length],
          }))}
        />
      );

    case "waterfall":
      return (
        <ChatWaterfall
          title={visual.title}
          data={(visual.stages ?? []).map((s) => ({
            label: s.label,
            value: s.value,
            color: s.color,
            bold: s.bold,
          }))}
        />
      );

    case "grouped-bars":
      return (
        <ChatGroupedBars
          title={visual.title}
          currency={currency}
          groups={visual.groups ?? []}
          seriesLabels={visual.seriesLabels ?? ["A", "B"]}
        />
      );

    default:
      return null;
  }
}

/** Stack of visuals with a small gap — used by both the canvas panel
 *  and the mobile inline fallback in the brain card. */
export function BrainVisualStack({ visuals }: { visuals: BrainVisual[] }) {
  if (!visuals.length) return null;
  return (
    <div className="space-y-3">
      {visuals.map((v, i) => (
        <BrainVisualRenderer key={`${v.kind}-${i}`} visual={v} />
      ))}
    </div>
  );
}
