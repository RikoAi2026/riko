"use client";

/* ═══════════════════════════════════════════════════════════════
   Chat chart primitives
   Library of small, inline SVG charts used inside chat responses.
   All pieces follow the same conventions:
     • pure SVG (no chart lib dep)
     • CSS variables for theming (var(--green), var(--red), ...)
     • responsive: set width 100%, viewBox fixed
     • tabular-num-friendly labels, Space Grotesk for numbers
   ═══════════════════════════════════════════════════════════════ */

import { motion } from "framer-motion";

/* ── Utility: format number → compact L/Cr ── */
function fmt(v: number, withSymbol = true): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  const s = withSymbol ? "₹" : "";
  if (abs >= 1e7) return `${sign}${s}${(abs / 1e7).toFixed(2)}Cr`;
  if (abs >= 1e5) return `${sign}${s}${(abs / 1e5).toFixed(1)}L`;
  if (abs >= 1e3) return `${sign}${s}${(abs / 1e3).toFixed(0)}K`;
  return `${sign}${s}${abs}`;
}

/* ── Utility: "nice" axis ticks (round to 1/2/5×10ⁿ) so a Y-axis reads
   0, 5L, 10L, 15L, 20L instead of 21.1L, 17.7L, 14.2L. ── */
function niceNum(range: number, round: boolean): number {
  if (range <= 0) return 1;
  const exp = Math.floor(Math.log10(range));
  const frac = range / Math.pow(10, exp);
  const nice = round
    ? (frac < 1.5 ? 1 : frac < 3 ? 2 : frac < 7 ? 5 : 10)
    : (frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 5 ? 5 : 10);
  return nice * Math.pow(10, exp);
}
function niceTicks(min: number, max: number, count = 5): { ticks: number[]; min: number; max: number } {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min === max) {
    const m = Number.isFinite(max) ? max : 0;
    return { ticks: [Math.min(0, m), Math.max(0, m || 1)], min: Math.min(0, m), max: Math.max(0, m || 1) };
  }
  const step = niceNum(niceNum(max - min, false) / Math.max(count - 1, 1), true);
  const niceMin = Math.floor(min / step) * step;
  const niceMax = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = niceMin; v <= niceMax + step * 0.5; v += step) ticks.push(v);
  return { ticks, min: niceMin, max: niceMax };
}

/* ═══════════════════════════════════════════════════════════════
   1. BarChart — horizontal bars, ranked (top-N style)
   Used for: top customers, top receivables, dead stock
   ═══════════════════════════════════════════════════════════════ */
export interface BarDatum {
  label: string;
  value: number;
  color?: string;
  caption?: string;
}

export function ChatBarChart({
  data,
  title,
  subtitle,
  showValues = true,
  currency = true,
  bare = false,
}: {
  data: BarDatum[];
  title?: string;
  /** Optional one-line caption under the title (e.g. an S1.1 "why this matters"). */
  subtitle?: string;
  showValues?: boolean;
  currency?: boolean;
  /** Skip outer card/title when parent provides them (e.g. ChartRenderer). */
  bare?: boolean;
}) {
  const max = Math.max(...data.map((d) => Math.abs(d.value)), 1);

  const rows = (
    <div className="space-y-2.5">
      {data.map((d, i) => {
        const pct = (Math.abs(d.value) / max) * 100;
        const color = d.color || "var(--green)";
        return (
          <div key={d.label + i}>
            <div className="flex justify-between items-baseline text-[12px] mb-1">
              <span className="truncate max-w-[65%]" style={{ color: "var(--text-2)" }}>
                {d.label}
              </span>
              {showValues && (
                <span
                  className="font-bold tabular-nums"
                  style={{
                    color: "var(--text-1)",
                    fontFamily: "'Space Grotesk', sans-serif",
                  }}
                >
                  {currency ? fmt(d.value) : d.value.toLocaleString("en-IN")}
                </span>
              )}
            </div>
            <div
              className="h-2 rounded-full overflow-hidden"
              style={{ background: "var(--bg-hover)" }}
            >
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${pct}%` }}
                transition={{ duration: 0.6, delay: i * 0.05, ease: "easeOut" }}
                className="h-full rounded-full"
                style={{ background: color }}
              />
            </div>
            {d.caption && (
              <p className="text-[12px] mt-0.5" style={{ color: "var(--text-3)" }}>
                {d.caption}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );

  if (bare) return rows;

  return (
    <div
      className="rounded-md p-4"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      {title && (
        <p className="text-xs font-bold mb-3" style={{ color: "var(--text-1)" }}>
          {title}
        </p>
      )}
      {subtitle && (
        <p className="text-[12px] mb-2.5 -mt-2" style={{ color: "var(--text-4)" }}>
          {subtitle}
        </p>
      )}
      {rows}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   2. LineChart — trend over time with optional area fill
   Used for: revenue trend, cash forecast, health over time
   ═══════════════════════════════════════════════════════════════ */
export interface LinePoint {
  x: string;
  y: number;
}

export function ChatLineChart({
  data,
  title,
  subtitle,
  color = "var(--green)",
  height = 140,
  showArea = true,
  zeroLine = false,
  highlight,
  bare = false,
}: {
  data: LinePoint[];
  title?: string;
  /** Optional one-line caption under the title (e.g. an S1.1 "why this matters"). */
  subtitle?: string;
  color?: string;
  height?: number;
  showArea?: boolean;
  zeroLine?: boolean;
  highlight?: { index: number; label: string };
  /** When true, render only the SVG without the outer card/title.
   *  Use when the parent (e.g. ChartRenderer) already provides the card. */
  bare?: boolean;
}) {
  const W = 360;
  const pad = { top: 16, right: 12, bottom: 24, left: 44 };
  const chartW = W - pad.left - pad.right;
  const chartH = height - pad.top - pad.bottom;

  const values = data.map((d) => d.y);
  const rawMin = Math.min(...values, zeroLine ? 0 : Math.min(...values));
  const rawMax = Math.max(...values, 0);
  // round the axis to nice ticks (0/5L/10L/15L/20L) instead of raw data min/max.
  const { ticks: yTicks, min, max } = niceTicks(rawMin, rawMax, 5);
  const range = max - min || 1;

  const xScale = (i: number) => pad.left + (i / Math.max(data.length - 1, 1)) * chartW;
  const yScale = (v: number) => pad.top + chartH - ((v - min) / range) * chartH;

  const linePath = data
    .map((d, i) => `${i === 0 ? "M" : "L"}${xScale(i)},${yScale(d.y)}`)
    .join(" ");
  const areaPath = `${linePath} L${xScale(data.length - 1)},${pad.top + chartH} L${xScale(0)},${pad.top + chartH} Z`;

  const zeroY = yScale(0);

  const svgContent = (
    <svg
      viewBox={`0 0 ${W} ${height}`}
      preserveAspectRatio="xMidYMid meet"
      style={{ width: "100%", height: "auto" }}
    >
      {/* Gridlines at nice tick values */}
        {yTicks.map((val, i) => {
          const y = pad.top + chartH - ((val - min) / range) * chartH;
          const isEdge = i === 0 || i === yTicks.length - 1;
          return (
            <g key={i}>
              <line
                x1={pad.left}
                y1={y}
                x2={W - pad.right}
                y2={y}
                stroke="var(--border)"
                strokeWidth={1}
                strokeDasharray={isEdge ? "0" : "2 3"}
                opacity={isEdge ? 0.8 : 0.4}
              />
              <text
                x={pad.left - 6}
                y={y + 3}
                textAnchor="end"
                fontSize="9"
                fill="var(--text-3)"
                fontFamily="'Space Grotesk', sans-serif"
              >
                {fmt(val, false)}
              </text>
            </g>
          );
        })}

        {/* Zero line */}
        {zeroLine && zeroY > pad.top && zeroY < pad.top + chartH && (
          <line
            x1={pad.left}
            y1={zeroY}
            x2={W - pad.right}
            y2={zeroY}
            stroke="var(--red)"
            strokeWidth={1}
            strokeDasharray="4 2"
            opacity={0.5}
          />
        )}

        {/* Area */}
        {showArea && (
          <motion.path
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.12 }}
            transition={{ duration: 0.6 }}
            d={areaPath}
            fill={color}
          />
        )}

        {/* Line */}
        <motion.path
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.8, ease: "easeInOut" }}
          d={linePath}
          stroke={color}
          strokeWidth={2}
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Dots */}
        {data.map((d, i) => (
          <motion.circle
            key={i}
            initial={{ r: 0 }}
            animate={{ r: i === highlight?.index ? 4 : 2.5 }}
            transition={{ duration: 0.3, delay: 0.5 + i * 0.03 }}
            cx={xScale(i)}
            cy={yScale(d.y)}
            fill={i === highlight?.index ? "var(--yellow)" : color}
            stroke="var(--bg-surface)"
            strokeWidth={1.5}
          />
        ))}

        {/* X-axis labels */}
        {data.map((d, i) => {
          const skip = data.length > 8 && i % 2 !== 0 && i !== data.length - 1;
          if (skip) return null;
          return (
            <text
              key={i}
              x={xScale(i)}
              y={height - 6}
              textAnchor="middle"
              fontSize="9"
              fill="var(--text-3)"
            >
              {d.x}
            </text>
          );
        })}

        {/* Highlight callout — clamps to chart area so it doesn't
            overlap the Y-axis labels at the left edge or overflow
            on the right edge. */}
        {highlight && (() => {
          const cx = xScale(highlight.index);
          const dy = yScale(data[highlight.index].y);
          const rectW = 68;
          const rectH = 16;
          // Clamp rect x so the callout stays within the plot area
          const rectX = Math.max(
            pad.left + 2,
            Math.min(cx - rectW / 2, W - pad.right - rectW - 2)
          );
          // If callout would push into the top padding, place it BELOW
          // the dot instead of above
          const aboveY = dy - rectH - 6;
          const belowY = dy + 6;
          const rectY = aboveY < pad.top + 2 ? belowY : aboveY;
          const textY = rectY + rectH / 2 + 3;
          // Text anchor centered on rect, not on dot
          const textX = rectX + rectW / 2;
          return (
            <g>
              <rect
                x={rectX}
                y={rectY}
                width={rectW}
                height={rectH}
                rx={3}
                fill="var(--yellow)"
                opacity={0.95}
              />
              <text
                x={textX}
                y={textY}
                textAnchor="middle"
                fontSize="9"
                fontWeight="700"
                fill="#000"
                fontFamily="'Space Grotesk', sans-serif"
              >
                {highlight.label}
              </text>
            </g>
          );
        })()}
    </svg>
  );

  if (bare) return svgContent;

  return (
    <div
      className="rounded-md p-4"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      {title && (
        <p className="text-xs font-bold mb-2" style={{ color: "var(--text-1)" }}>
          {title}
        </p>
      )}
      {subtitle && (
        <p className="text-[12px] mb-2 -mt-1" style={{ color: "var(--text-4)" }}>
          {subtitle}
        </p>
      )}
      {svgContent}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   3. DonutChart — composition by category
   Used for: expense breakdown, channel mix, recon status
   ═══════════════════════════════════════════════════════════════ */
export interface DonutSlice {
  label: string;
  value: number;
  color: string;
}

export function ChatDonut({
  data,
  title,
  subtitle,
  centerValue,
  centerLabel,
  size = 140,
  bare = false,
}: {
  data: DonutSlice[];
  title?: string;
  /** Optional one-line caption under the title (e.g. an S1.1 "why this matters"). */
  subtitle?: string;
  centerValue?: string;
  centerLabel?: string;
  size?: number;
  /** Skip outer card/title when parent provides them. */
  bare?: boolean;
}) {
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 4;
  const inner = r * 0.62;
  const gap = 0.012; // tiny gap between slices

  // Compute running angles in a single reduce — keeps the render pure
  // (React 19 disallows mutable accumulators during render)
  const startAngle = -Math.PI / 2;
  const arcs = data.reduce<
    ({ label: string; value: number; color: string; path: string; frac: number })[]
  >((acc, d) => {
    const prevEnd = acc.length === 0 ? startAngle : startAngle + (acc.reduce((s, a) => s + a.frac, 0)) * 2 * Math.PI;
    const frac = d.value / total;
    const ang = frac * 2 * Math.PI;
    const a1 = prevEnd + gap;
    const a2 = prevEnd + ang - gap;

    const x1 = cx + r * Math.cos(a1);
    const y1 = cy + r * Math.sin(a1);
    const x2 = cx + r * Math.cos(a2);
    const y2 = cy + r * Math.sin(a2);
    const xi1 = cx + inner * Math.cos(a2);
    const yi1 = cy + inner * Math.sin(a2);
    const xi2 = cx + inner * Math.cos(a1);
    const yi2 = cy + inner * Math.sin(a1);
    const large = ang > Math.PI ? 1 : 0;

    const path = `M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} L ${xi1} ${yi1} A ${inner} ${inner} 0 ${large} 0 ${xi2} ${yi2} Z`;
    return [...acc, { ...d, path, frac }];
  }, []);

  const body = (
    <div className="flex items-center gap-4">
      <div className="relative flex-shrink-0">
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          {arcs.map((a, i) => (
            <motion.path
              key={i}
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.4, delay: i * 0.06 }}
              d={a.path}
              fill={a.color}
              style={{ transformOrigin: `${cx}px ${cy}px` }}
            />
          ))}
        </svg>
        {(centerValue || centerLabel) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
            {centerValue && (
              <span
                className="text-base font-bold tabular-nums"
                style={{
                  color: "var(--text-1)",
                  fontFamily: "'Space Grotesk', sans-serif",
                }}
              >
                {centerValue}
              </span>
            )}
            {centerLabel && (
              <span
                className="text-[12px] uppercase tracking-wider"
                style={{ color: "var(--text-3)" }}
              >
                {centerLabel}
              </span>
            )}
          </div>
        )}
      </div>
      <div className="flex-1 min-w-0 space-y-1.5">
        {arcs.map((a, i) => (
          <div key={i} className="flex items-center gap-2 text-[12px]">
            <span
              className="w-2.5 h-2.5 rounded-sm flex-shrink-0"
              style={{ background: a.color }}
            />
            {/* min-w-0 lets this flex item shrink so `truncate` clips a long
                label instead of forcing the % past the card edge. */}
            <span className="flex-1 min-w-0 truncate" style={{ color: "var(--text-2)" }}>
              {a.label}
            </span>
            <span
              className="font-semibold tabular-nums"
              style={{
                color: "var(--text-1)",
                fontFamily: "'Space Grotesk', sans-serif",
              }}
            >
              {(a.frac * 100).toFixed(0)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );

  if (bare) return body;

  return (
    <div
      className="rounded-md p-4"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      {title && (
        <p className="text-xs font-bold mb-3" style={{ color: "var(--text-1)" }}>
          {title}
        </p>
      )}
      {subtitle && (
        <p className="text-[12px] mb-2.5 -mt-2" style={{ color: "var(--text-4)" }}>
          {subtitle}
        </p>
      )}
      {body}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   4. StackedBar — single stacked horizontal bar
   Used for: aging buckets, build phase progress, recon status
   ═══════════════════════════════════════════════════════════════ */
export interface StackSegment {
  label: string;
  value: number;
  color: string;
}

export function ChatStackedBar({
  segments,
  title,
  subtitle,
  showLegend = true,
  currency = true,
}: {
  segments: StackSegment[];
  title?: string;
  subtitle?: string;
  showLegend?: boolean;
  currency?: boolean;
}) {
  const total = segments.reduce((s, d) => s + Math.abs(d.value), 0) || 1;

  return (
    <div
      className="rounded-md p-4"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      {title && (
        <p className="text-xs font-bold mb-1" style={{ color: "var(--text-1)" }}>
          {title}
        </p>
      )}
      {subtitle && (
        <p className="text-[12px] mb-2.5" style={{ color: "var(--text-4)" }}>
          {subtitle}
        </p>
      )}
      <div
        className="h-6 rounded-md overflow-hidden flex"
        style={{ background: "var(--bg-hover)" }}
      >
        {segments.map((s, i) => {
          const pct = (Math.abs(s.value) / total) * 100;
          return (
            <motion.div
              key={i}
              initial={{ width: 0 }}
              animate={{ width: `${pct}%` }}
              transition={{ duration: 0.6, delay: i * 0.08 }}
              className="h-full flex items-center justify-center"
              style={{ background: s.color }}
              title={`${s.label}: ${currency ? fmt(s.value) : s.value}`}
            >
              {pct > 10 && (
                <span
                  className="text-[12px] font-bold text-white mix-blend-difference"
                  style={{ fontFamily: "'Space Grotesk', sans-serif" }}
                >
                  {pct.toFixed(0)}%
                </span>
              )}
            </motion.div>
          );
        })}
      </div>
      {showLegend && (
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 mt-2.5">
          {segments.map((s, i) => (
            <div key={i} className="flex items-center gap-1.5 text-[12px]">
              <span
                className="w-2 h-2 rounded-sm flex-shrink-0"
                style={{ background: s.color }}
              />
              <span className="flex-1 truncate" style={{ color: "var(--text-3)" }}>
                {s.label}
              </span>
              <span
                className="font-semibold tabular-nums"
                style={{
                  color: "var(--text-1)",
                  fontFamily: "'Space Grotesk', sans-serif",
                }}
              >
                {currency ? fmt(s.value) : s.value}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   5. WaterfallChart — P&L waterfall
   Used for: revenue → EBITDA breakdown
   ═══════════════════════════════════════════════════════════════ */
export function ChatWaterfall({
  data,
  title,
}: {
  data: { label: string; value: number; color?: string; bold?: boolean }[];
  title?: string;
}) {
  // Accumulate running total for positioning.
  // Use reduce to keep render pure (no mutable accumulator during render).
  const segments = data.reduce<
    { label: string; value: number; color?: string; bold?: boolean; start: number; end: number }[]
  >((acc, d) => {
    const prev = acc.length ? acc[acc.length - 1] : null;
    const runningTotal = prev ? prev.end : 0;
    const isMarker = d.bold;
    const start = isMarker ? 0 : runningTotal;
    const end = isMarker ? d.value : runningTotal + d.value;
    return [...acc, { ...d, start, end }];
  }, []);

  const allVals = segments.flatMap((s) => [s.start, s.end]);
  const max = Math.max(...allVals, 0);
  const min = Math.min(...allVals, 0);
  const range = max - min || 1;

  return (
    <div
      className="rounded-md p-4"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      {title && (
        <p className="text-xs font-bold mb-3" style={{ color: "var(--text-1)" }}>
          {title}
        </p>
      )}
      <div className="space-y-1.5">
        {segments.map((s, i) => {
          const startPct = ((s.start - min) / range) * 100;
          const endPct = ((s.end - min) / range) * 100;
          const left = Math.min(startPct, endPct);
          const width = Math.abs(endPct - startPct);
          const color = s.color || (s.value >= 0 ? "var(--green)" : "var(--red)");
          return (
            <div key={i} className="grid grid-cols-[120px_1fr_90px] items-center gap-2">
              <span
                className={`text-[12px] ${s.bold ? "font-bold" : ""}`}
                style={{ color: s.bold ? "var(--text-1)" : "var(--text-3)" }}
              >
                {s.label}
              </span>
              <div
                className="h-5 rounded-sm relative"
                style={{ background: "var(--bg-hover)" }}
              >
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${width}%`, left: `${left}%` }}
                  transition={{ duration: 0.5, delay: i * 0.05 }}
                  className="absolute top-0 bottom-0 rounded-sm"
                  style={{ background: color }}
                />
              </div>
              <span
                className={`text-[12px] tabular-nums text-right ${s.bold ? "font-bold" : ""}`}
                style={{
                  color: s.value < 0 ? "var(--red)" : s.bold ? "var(--text-1)" : "var(--text-3)",
                  fontFamily: "'Space Grotesk', sans-serif",
                }}
              >
                {fmt(s.value)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   6. ForecastChart — dual line inflow/outflow + running cash
   Used for: cash flow forecast
   ═══════════════════════════════════════════════════════════════ */
export function ChatForecastChart({
  weeks,
  title,
}: {
  weeks: { week: string; inflow: number; outflow: number; endBalance: number; alert?: string }[];
  title?: string;
}) {
  const W = 380;
  const H = 180; // a bit taller to fit y-axis scale labels
  const pad = { top: 16, right: 12, bottom: 40, left: 50 };
  const chartW = W - pad.left - pad.right;
  const chartH = H - pad.top - pad.bottom;

  // Include `-w.outflow` so the Y-axis range covers the bottom of the
  // outflow bars (bars extend DOWN from zero). Previous version only
  // included +w.outflow which let the bars overflow the viewBox when
  // outflow magnitude exceeded abs(minEndBalance).
  const allVals = weeks.flatMap((w) => [
    w.inflow,
    -w.outflow,
    w.endBalance,
    0,
  ]);
  const min = Math.min(...allVals);
  const max = Math.max(...allVals);
  const range = max - min || 1;

  const xScale = (i: number) =>
    pad.left + (i / Math.max(weeks.length - 1, 1)) * chartW;
  const yScale = (v: number) =>
    pad.top + chartH - ((v - min) / range) * chartH;

  const balancePath = weeks
    .map((w, i) => `${i === 0 ? "M" : "L"}${xScale(i)},${yScale(w.endBalance)}`)
    .join(" ");

  const zeroY = yScale(0);

  // Y-axis ticks: pick 4 round values across the range
  const fmtAxis = (v: number): string => {
    const abs = Math.abs(v);
    const sign = v < 0 ? "-" : "";
    if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(1)}Cr`;
    if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(1)}L`;
    if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(0)}K`;
    return `${sign}${abs}`;
  };
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => ({
    v: min + range * frac,
    y: pad.top + chartH * (1 - frac),
  }));

  return (
    <div
      className="rounded-md p-4"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      {title && (
        <p className="text-xs font-bold mb-2" style={{ color: "var(--text-1)" }}>
          {title}
        </p>
      )}
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="xMidYMid meet"
        style={{ width: "100%", height: "auto" }}
      >
        {/* Y-axis gridlines + scale labels */}
        {yTicks.map((t, i) => (
          <g key={`tick-${i}`}>
            <line
              x1={pad.left}
              y1={t.y}
              x2={W - pad.right}
              y2={t.y}
              stroke="var(--border)"
              strokeWidth={1}
              strokeDasharray={i === 0 || i === yTicks.length - 1 ? "0" : "2 3"}
              opacity={i === 0 || i === yTicks.length - 1 ? 0.8 : 0.35}
            />
            <text
              x={pad.left - 6}
              y={t.y + 3}
              textAnchor="end"
              fontSize="9"
              fill="var(--text-3)"
              fontFamily="'Space Grotesk', sans-serif"
            >
              {fmtAxis(t.v)}
            </text>
          </g>
        ))}

        {/* Zero line — stronger red dashed overlay when not at the edge */}
        {zeroY > pad.top + 4 && zeroY < pad.top + chartH - 4 && (
          <line
            x1={pad.left}
            y1={zeroY}
            x2={W - pad.right}
            y2={zeroY}
            stroke="var(--red)"
            strokeDasharray="3 3"
            strokeWidth={1}
            opacity={0.55}
          />
        )}

        {/* Inflow/outflow bars per week */}
        {weeks.map((w, i) => {
          const barW = Math.min(10, chartW / weeks.length / 2.5);
          const cx = xScale(i);
          return (
            <g key={i}>
              {/* inflow */}
              <motion.rect
                initial={{ height: 0, y: zeroY }}
                animate={{ height: Math.abs(zeroY - yScale(w.inflow)), y: yScale(w.inflow) }}
                transition={{ duration: 0.5, delay: i * 0.04 }}
                x={cx - barW - 1}
                width={barW}
                fill="var(--green)"
                opacity={0.7}
                rx={1}
              />
              {/* outflow */}
              <motion.rect
                initial={{ height: 0, y: zeroY }}
                animate={{ height: Math.abs(zeroY - yScale(-w.outflow)), y: zeroY }}
                transition={{ duration: 0.5, delay: i * 0.04 + 0.1 }}
                x={cx + 1}
                width={barW}
                fill="var(--red)"
                opacity={0.7}
                rx={1}
              />
              {/* week label — 2 lines, stronger contrast */}
              <text
                x={cx}
                y={H - 22}
                textAnchor="middle"
                fontSize="9"
                fontWeight="600"
                fill="var(--text-2)"
              >
                {w.week.split(" ")[0]}
              </text>
              <text
                x={cx}
                y={H - 10}
                textAnchor="middle"
                fontSize="8"
                fill="var(--text-4)"
              >
                {w.week.split(" ").slice(1).join(" ").replace(/[()]/g, "")}
              </text>
            </g>
          );
        })}

        {/* Running balance line */}
        <motion.path
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 1, delay: 0.3, ease: "easeInOut" }}
          d={balancePath}
          stroke="var(--blue)"
          strokeWidth={2.5}
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Balance dots */}
        {weeks.map((w, i) => {
          const danger = w.endBalance < 0;
          return (
            <motion.circle
              key={i}
              initial={{ r: 0 }}
              animate={{ r: danger ? 4 : 3 }}
              transition={{ duration: 0.3, delay: 0.6 + i * 0.03 }}
              cx={xScale(i)}
              cy={yScale(w.endBalance)}
              fill={danger ? "var(--red)" : "var(--blue)"}
              stroke="var(--bg-surface)"
              strokeWidth={1.5}
            />
          );
        })}
      </svg>

      {/* Legend */}
      <div className="flex items-center gap-3 mt-1 text-[12px]">
        <span className="flex items-center gap-1" style={{ color: "var(--text-3)" }}>
          <span
            className="w-2.5 h-2.5 rounded-sm"
            style={{ background: "var(--green)", opacity: 0.7 }}
          />
          Inflow
        </span>
        <span className="flex items-center gap-1" style={{ color: "var(--text-3)" }}>
          <span
            className="w-2.5 h-2.5 rounded-sm"
            style={{ background: "var(--red)", opacity: 0.7 }}
          />
          Outflow
        </span>
        <span className="flex items-center gap-1" style={{ color: "var(--text-3)" }}>
          <span
            className="w-3 h-0.5 rounded-full"
            style={{ background: "var(--blue)" }}
          />
          Running cash
        </span>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   7. Sparkline KPI card (reused pattern)
   Compact KPI with delta + mini trend
   ═══════════════════════════════════════════════════════════════ */
export function ChatKpi({
  label,
  value,
  delta,
  deltaColor = "var(--green)",
  trend,
  trendColor = "var(--green)",
}: {
  label: string;
  value: string;
  delta?: string;
  deltaColor?: string;
  trend?: number[];
  trendColor?: string;
}) {
  const min = trend ? Math.min(...trend) : 0;
  const max = trend ? Math.max(...trend) : 1;
  const range = max - min || 1;
  const w = 58;
  const h = 20;

  return (
    <div
      className="rounded-lg p-3"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      <p className="text-[12px] uppercase tracking-wider" style={{ color: "var(--text-4)" }}>
        {label}
      </p>
      <div className="flex items-end justify-between mt-1 gap-2">
        <p
          className="text-lg font-bold tabular-nums leading-none"
          style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
        >
          {value}
        </p>
        {trend && (
          <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="flex-shrink-0">
            <path
              d={trend
                .map((v, i) => {
                  const x = (i / (trend.length - 1)) * w;
                  const y = h - ((v - min) / range) * h;
                  return `${i === 0 ? "M" : "L"}${x},${y}`;
                })
                .join(" ")}
              stroke={trendColor}
              strokeWidth={1.5}
              fill="none"
              strokeLinecap="round"
            />
          </svg>
        )}
      </div>
      {delta && (
        <p className="text-[12px] font-semibold mt-0.5" style={{ color: deltaColor }}>
          {delta}
        </p>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   8. GroupedBars — each category compared across TWO series
   Used for: period-over-period comparison (FY-A vs FY-B per line item)
   ═══════════════════════════════════════════════════════════════ */
export function ChatGroupedBars({
  groups,
  seriesLabels,
  title,
  currency = true,
  bare = false,
}: {
  groups: { label: string; a: number; b: number }[];
  seriesLabels: [string, string];
  title?: string;
  currency?: boolean;
  bare?: boolean;
}) {
  const maxAbs = Math.max(1, ...groups.flatMap((g) => [Math.abs(g.a), Math.abs(g.b)]));
  const colorA = "var(--text-3)"; // prior period — muted
  const f = (v: number) => (currency ? fmt(v) : v.toLocaleString("en-IN"));
  const body = (
    <div className="space-y-2.5">
      <div className="flex items-center gap-3 text-[10px]" style={{ color: "var(--text-3)" }}>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-sm" style={{ background: colorA }} />
          {seriesLabels[0]}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-sm" style={{ background: "var(--green)" }} />
          {seriesLabels[1]}
        </span>
      </div>
      {groups.map((g, i) => (
        <div key={i} className="space-y-0.5">
          <span className="text-[11px]" style={{ color: "var(--text-2)" }}>{g.label}</span>
          {[
            { v: g.a, c: colorA },
            { v: g.b, c: g.b < 0 ? "var(--red)" : "var(--green)" },
          ].map((row, j) => (
            <div key={j} className="flex items-center gap-2">
              <div className="flex-1 h-3.5 rounded-sm relative" style={{ background: "var(--bg-hover)" }}>
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${(Math.abs(row.v) / maxAbs) * 100}%` }}
                  transition={{ duration: 0.5, delay: i * 0.05 + j * 0.03 }}
                  className="absolute top-0 bottom-0 left-0 rounded-sm"
                  style={{ background: row.c }}
                />
              </div>
              <span
                className="text-[10px] tabular-nums text-right w-16"
                style={{ color: "var(--text-3)", fontFamily: "'Space Grotesk', sans-serif" }}
              >
                {f(row.v)}
              </span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
  if (bare) return body;
  return (
    <div className="rounded-md p-4" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      {title && <p className="text-xs font-bold mb-3" style={{ color: "var(--text-1)" }}>{title}</p>}
      {body}
    </div>
  );
}
