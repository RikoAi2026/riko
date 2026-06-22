"use client";

/* ═══════════════════════════════════════════════════════════════
   live-insights — shared UI for the live-insight blocks.

   InsightCard (ranked next-action + "How Riko got this" audit trail),
   AdvisoryCard (data-quality / risk flag, severity-accented), and
   RiskMatrixGrid (the 2×2 quadrant grid). Used by the Outstanding
   (receivables + payables) and Sales screens. The Plot view of the
   matrix keeps using the screens' dynamic ChartRenderer.
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import { ChevronDown, Database, Sparkles, AlertTriangle, Activity } from "lucide-react";
import type { LiveInsight, Advisory, RiskMatrix } from "@/lib/insights-types";

/* ------------------------------------------------------------------ */
/*  InsightCard — a ranked insight with its audit trail and the skill  */
/*  that acts on it. Headline → "How Riko got this" disclosure (rule,  */
/*  records, arithmetic + source citation) → action button that fires  */
/*  riko:ask-riko so chat launches the matching skill/answer.          */
/* ------------------------------------------------------------------ */
export function InsightCard({ item }: { item: LiveInsight }) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className="rounded-lg px-3 py-2.5"
      style={{
        background: "color-mix(in srgb, var(--green) 5%, var(--bg-secondary))",
        borderLeft: "3px solid var(--green)",
      }}
    >
      <div className="flex items-start gap-3">
        <span
          className="flex-shrink-0 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold mt-0.5"
          style={{
            background: "color-mix(in srgb, var(--green) 20%, transparent)",
            color: "var(--green)",
          }}
        >
          {item.num}
        </span>
        <p className="text-xs leading-relaxed flex-1" style={{ color: "var(--text-2)" }}>
          {item.text}
        </p>
        {item.action && (
          <button
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent("riko:ask-riko", { detail: item.action!.ask }),
              )
            }
            className="flex-shrink-0 flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-md cursor-pointer whitespace-nowrap"
            style={{
              color: "var(--green)",
              background: "color-mix(in srgb, var(--green) 12%, transparent)",
              border: "1px solid color-mix(in srgb, var(--green) 25%, transparent)",
            }}
            title={item.action.ask}
          >
            <Sparkles size={11} />
            {item.action.label}
          </button>
        )}
      </div>
      <div className="mt-1.5 pl-8">
        <button
          onClick={() => setOpen((o) => !o)}
          className="flex items-center gap-1.5 text-[10px] cursor-pointer"
          style={{ color: "var(--text-4)" }}
        >
          <ChevronDown
            size={11}
            style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform .15s" }}
          />
          How Riko got this
          <span
            className="flex items-center gap-1 px-1.5 py-0.5 rounded font-medium"
            style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}
          >
            <Database size={9} />
            {item.source}
          </span>
        </button>
        {open && (
          <ul className="mt-1.5 flex flex-col gap-1">
            {item.detail.map((d, i) => (
              <li
                key={i}
                className="flex items-start gap-2 text-[11px] leading-relaxed"
                style={{ color: "var(--text-3)" }}
              >
                <span
                  className="w-1 h-1 rounded-full mt-1.5 flex-shrink-0"
                  style={{ background: "var(--text-4)" }}
                />
                {d}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  AdvisoryCard — a data-quality / risk flag with the same "How Riko  */
/*  got this" disclosure as InsightCard. Severity drives the accent:   */
/*  warning → red, info → blue. Every figure is derived from live rows.*/
/* ------------------------------------------------------------------ */
export function AdvisoryCard({ item }: { item: Advisory }) {
  const [open, setOpen] = useState(false);
  const accent = item.severity === "warning" ? "var(--red)" : "var(--blue)";
  const Icon = item.severity === "warning" ? AlertTriangle : Activity;
  return (
    <div
      className="rounded-md px-4 py-3"
      style={{
        background: `color-mix(in srgb, ${accent} 8%, transparent)`,
        border: `1px solid color-mix(in srgb, ${accent} 22%, transparent)`,
      }}
    >
      <div className="flex items-start gap-2.5">
        <Icon size={14} style={{ color: accent, marginTop: 2, flexShrink: 0 }} aria-hidden />
        <div className="flex-1 min-w-0">
          <p className="text-xs leading-relaxed" style={{ color: "var(--text-2)" }}>
            <span className="font-bold" style={{ color: accent }}>{item.title}:</span>{" "}
            {item.text}
          </p>
          <button
            onClick={() => setOpen((o) => !o)}
            className="mt-1.5 flex items-center gap-1.5 text-[10px] cursor-pointer"
            style={{ color: "var(--text-4)" }}
          >
            <ChevronDown
              size={11}
              style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform .15s" }}
            />
            How Riko got this
            <span
              className="flex items-center gap-1 px-1.5 py-0.5 rounded font-medium"
              style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}
            >
              <Database size={9} />
              {item.source}
            </span>
          </button>
          {open && (
            <ul className="mt-1.5 flex flex-col gap-1">
              {item.detail.map((d, i) => (
                <li
                  key={i}
                  className="flex items-start gap-2 text-[11px] leading-relaxed"
                  style={{ color: "var(--text-3)" }}
                >
                  <span
                    className="w-1 h-1 rounded-full mt-1.5 flex-shrink-0"
                    style={{ background: "var(--text-4)" }}
                  />
                  {d}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  RiskMatrixGrid — the 2×2 amount × ageing/recency quadrant grid.    */
/*  Each quadrant carries its own label + accent colour + party list,  */
/*  so the same grid renders receivables, payables and sales matrices. */
/*  (The "Plot" view stays on each screen's dynamic ChartRenderer.)    */
/* ------------------------------------------------------------------ */
export function RiskMatrixGrid({ matrix, method }: { matrix: RiskMatrix; method: string }) {
  const cells = [matrix.topLeft, matrix.topRight, matrix.bottomLeft, matrix.bottomRight];
  return (
    <>
      <p className="text-[10px] mb-3" style={{ color: "var(--text-4)" }}>
        {method}
      </p>
      <div className="grid grid-cols-2 gap-2">
        {cells.map((cell, i) => (
          <div
            key={i}
            className="rounded-lg p-3"
            style={{
              background: `color-mix(in srgb, ${cell.color} 8%, var(--bg-secondary))`,
              border: `1px solid color-mix(in srgb, ${cell.color} 20%, transparent)`,
            }}
          >
            <p className="text-[10px] font-semibold mb-1.5" style={{ color: cell.color }}>
              {cell.label}
            </p>
            {cell.parties.map((p) => (
              <p key={p} className="text-xs" style={{ color: "var(--text-2)" }}>
                {p}
              </p>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}
