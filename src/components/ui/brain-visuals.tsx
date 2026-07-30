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
import type { BrainVisual, BrainInsight, BrainTable } from "@/lib/riko-brain";
import type { ReportDoc } from "@/lib/report-export";

/* The brain card publishes its resolved result on this event; the
 *  desktop canvas (BrainResultPanel) + chat.tsx canvas-gating listen. */
export const BRAIN_RESULT_EVENT = "riko:brain-result";
/* Fired when the user clicks the "in the side panel" pill on a chat card.
 *  chat.tsx TOGGLES the canvas: if it's already showing this card's result it
 *  closes; otherwise it opens and re-publishes THAT card's result, so an older
 *  card in a long thread can restore (or dismiss) its own charts + table. */
export const BRAIN_OPEN_PANEL_EVENT = "riko:open-brain-panel";
export interface BrainResultDetail {
  question: string;
  answer: string;
  insights: BrainInsight[];
  visuals: BrainVisual[];
  /** Full untruncated tables — rendered below the charts in the side panel. */
  tables: BrainTable[];
  /** Statements the agent built this turn (ReportDoc). Rendered ABOVE the charts, because a
   *  statement is the answer when one was asked for, not a supporting visual — and it is the
   *  thing the user downloads. Same shape src/lib/report-export.ts already exports. */
  reports?: ReportDoc[];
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

/** Full, untruncated table — every row/column the tool returned, rendered as a
 *  scrollable HTML table. Cells arrive pre-formatted (₹ / dates / counts) from
 *  the brain, so this only lays them out. Used in the side panel below the
 *  charts, and inline (mobile) when the user expands "View full table". */
export function BrainTableView({ table }: { table: BrainTable }) {
  if (!table.columns.length || !table.rows.length) return null;
  // Right-align numeric-looking cells (currency, counts) for a ledger feel.
  const isNum = (s: string) => /^[-₹]?[\d,.]+/.test(s.trim()) && /\d/.test(s);
  return (
    <div className="rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)" }}>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[12px]" style={{ color: "var(--text-1)" }}>
          <thead>
            <tr style={{ background: "var(--bg-primary)" }}>
              {table.columns.map((c, j) => (
                <th
                  key={j}
                  className="text-left font-bold uppercase tracking-wide px-2.5 py-2 whitespace-nowrap"
                  style={{ color: "var(--text-3)", borderBottom: "1px solid var(--border)", fontSize: 10.5 }}
                >
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, i) => (
              <tr key={i} style={{ background: i % 2 ? "var(--bg-surface)" : "transparent" }}>
                {row.map((cell, j) => (
                  <td
                    key={j}
                    className="px-2.5 py-1.5 align-top"
                    style={{
                      borderBottom: "1px solid var(--border)",
                      textAlign: isNum(cell) ? "right" : "left",
                      fontVariantNumeric: isNum(cell) ? "tabular-nums" : undefined,
                      whiteSpace: cell.length > 28 ? "normal" : "nowrap",
                      maxWidth: 260,
                    }}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Stack of full tables (one per tool run), each with a caption. */
export function BrainTableStack({ tables }: { tables: BrainTable[] }) {
  const nonEmpty = tables.filter((t) => t.columns.length && t.rows.length);
  if (!nonEmpty.length) return null;
  return (
    <div className="space-y-4">
      {nonEmpty.map((t, i) => (
        <div key={i} className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>
              {t.title}
            </p>
            <span className="text-[11px] flex-shrink-0" style={{ color: "var(--text-4)" }}>
              {t.rows.length} row{t.rows.length === 1 ? "" : "s"}
            </span>
          </div>
          <BrainTableView table={t} />
        </div>
      ))}
    </div>
  );
}

/** Stack of visuals with a small gap — used by both the canvas panel
 *  and the mobile inline fallback in the brain card. */
export function BrainVisualStack({ visuals }: { visuals: BrainVisual[] }) {
  if (!visuals.length) return null;
  return (
    <div className="space-y-3">
      {visuals.map((v, i) => (
        // data-chart-export marks each chart's DOM node so the PDF exporter can
        // rasterize it with html2canvas — works for HTML bar charts, SVG line/
        // donut charts and echarts canvases alike (findChartNodes' svg/canvas
        // scan missed the HTML-only bar chart entirely).
        <div key={`${v.kind}-${i}`} data-chart-export data-chart-title={v.title ?? `Chart ${i + 1}`}>
          <BrainVisualRenderer visual={v} />
        </div>
      ))}
    </div>
  );
}
