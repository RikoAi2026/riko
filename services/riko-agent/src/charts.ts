/* Chart binder — ported from brain-chart-spec.ts `bindChartSpec`. The model supplies
   only NAMES (kind + dimension/measure columns + a table id); this binder validates
   them against the registered table and AGGREGATES every rendered value straight from
   the row cells. A figure the model could have invented is impossible by construction.

   Tri-state: [visual] bound · [] deliberate suppression (kind:'none') · null invalid
   (caller drops the chart). Pure — unit-tested. */

import type { PrimitiveRow } from "./tools/types";
import type { TableRegistry } from "./tables";

export const CHART_KINDS = ["bars", "line", "donut", "stacked", "none"] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

export interface ChartSpec {
  table: string;
  kind: string;
  dimension: string;
  measure: string;
  title?: string;
}

export interface Visual {
  kind: Exclude<ChartKind, "none">;
  title: string;
  currency: boolean;
  series: { label: string; value: number }[];
}

const TOP_N = 8;
const MAX_POINTS = 24;

function numericCell(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v !== "string") return null;
  const s = v.trim().replace(/,/g, "");
  if (!s || /^\d{4}-\d{1,2}(-\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function monthKey(v: unknown): number {
  const s = String(v ?? "").trim();
  const ym = s.match(/^(\d{4})-(\d{1,2})/);
  if (ym) return Date.parse(`${ym[1]}-${String(ym[2]).padStart(2, "0")}-01`) || 0;
  const named = s.match(/([A-Za-z]{3,})\.?\s*'?(\d{2,4})/);
  if (named) {
    const yr = named[2].length === 2 ? `20${named[2]}` : named[2];
    const d = Date.parse(`${named[1]} 1, ${yr}`);
    if (!isNaN(d)) return d;
  }
  const d = Date.parse(s);
  return isNaN(d) ? 0 : d;
}

function labelize(key: string): string {
  return key.replace(/^p_/, "").replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
}

const CURRENCY_COL = /(total_(?:amount|value)|sales_value|revenue|amount|balance|outstanding|profit|gross_margin|cogs|value|sales|payable|receivable|income|turnover|inflow|outflow|spend|closing|opening|debit|credit)/i;
const PERCENT_COL = /(margin_percent|percent|pct|rate)/i;
function isCurrencyMeasure(key: string): boolean {
  if (PERCENT_COL.test(key)) return false;
  return CURRENCY_COL.test(key);
}

function stripFigures(title: string): string {
  return title
    .replace(/₹\s*[\d,.]+/g, " ")
    .replace(/(?:rs\.?|inr)\s*[\d,.]+/gi, " ")
    .replace(/[\d,.]+\s*%/g, " ")
    .replace(/\b\d[\d,.]*\s*(?:cr|crore|lakhs?|lacs?|lac|k|bn|mn|m)\b/gi, " ")
    .replace(/\b\d{1,3}(?:,\d{2,3})+\b/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/\s*[([{]\s*[)\]}]\s*/g, " ")
    .replace(/[\s:—–-]+$/g, "")
    .replace(/^[\s:—–-]+/g, "")
    .trim();
}

function aggregate(rows: PrimitiveRow[], dimKey: string, measureKey: string): Map<string, number> {
  const by = new Map<string, number>();
  for (const row of rows) {
    const d = String(row[dimKey] ?? "").trim();
    if (!d || d === "—") continue;
    by.set(d, (by.get(d) ?? 0) + (numericCell(row[measureKey]) ?? 0));
  }
  return by;
}

/** A dimension is temporal when most of its labels parse as a month/quarter/year/date. */
function isTemporalDim(labels: string[]): boolean {
  const vals = labels.filter((l) => l && l !== "—");
  if (vals.length < 2) return false;
  const dated = vals.filter((l) => monthKey(l) > 0 || /^(q[1-4]|fy)\b/i.test(l) || /^\d{4}(-\d{1,2})?$/.test(l)).length;
  return dated >= Math.ceil(vals.length * 0.6);
}

/** Generic/opaque dimension column names that shouldn't appear in a title. */
const GENERIC_DIM = /^(grp|group|dim|category|name|label|key|x)$/i;

function buildTitle(spec: ChartSpec, temporal = false): string {
  const stripped = stripFigures(spec.title ?? "");
  if (stripped.length >= 3) return stripped; // the model's own title wins
  const measure = labelize(spec.measure);
  if (temporal) return `${measure} by month`;
  if (GENERIC_DIM.test(spec.dimension)) return measure; // "Total Value by Grp" → "Total Value"
  return `${measure} by ${labelize(spec.dimension)}`;
}

/** Bind ONE spec against the registered tables. [visual] | [] (none) | null (invalid). */
export function bindChartSpec(spec: ChartSpec, tables: TableRegistry): Visual[] | null {
  const kind = String(spec.kind).toLowerCase();
  if (kind === "none") return [];
  if (!CHART_KINDS.includes(kind as ChartKind)) return null;

  const table = tables.get(spec.table);
  if (!table) return null;
  const rows = table.rows;
  if (rows.length < 2) return null;

  const keys = new Set(rows.flatMap((r) => Object.keys(r)));
  if (!keys.has(spec.dimension) || !keys.has(spec.measure)) return null;
  if (!rows.some((r) => numericCell(r[spec.measure]) !== null)) return null;

  const distinctDims = new Set(rows.map((r) => String(r[spec.dimension] ?? "").trim()).filter((d) => d && d !== "—"));
  if (distinctDims.size < 2) return null;

  const currency = isCurrencyMeasure(spec.measure);
  const dimLabels = [...distinctDims];
  const temporal = isTemporalDim(dimLabels);
  const title = buildTitle(spec, temporal);

  if (kind === "line") {
    const series = [...aggregate(rows, spec.dimension, spec.measure).entries()]
      .sort((a, b) => monthKey(a[0]) - monthKey(b[0]))
      .map(([label, value]) => ({ label, value }))
      .slice(-MAX_POINTS);
    if (series.length < 2 || !series.some((p) => p.value !== 0)) return null;
    return [{ kind: "line", title, currency, series }];
  }
  if (kind === "bars") {
    // a period dimension (months/quarters/years) reads as a TREND — order it
    // chronologically, not by magnitude; categorical bars stay ranked by value.
    const entries = [...aggregate(rows, spec.dimension, spec.measure).entries()];
    const series = (temporal
      ? entries.sort((a, b) => monthKey(a[0]) - monthKey(b[0])).slice(-MAX_POINTS)
      : entries.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, TOP_N)
    ).map(([label, value]) => ({ label, value }));
    if (series.length < 2 || !series.some((p) => p.value !== 0)) return null;
    return [{ kind: "bars", title, currency, series }];
  }
  // donut / stacked — positive parts of a whole, ranked, top-N
  const parts = [...aggregate(rows, spec.dimension, spec.measure).entries()]
    .map(([label, value]) => ({ label, value }))
    .filter((p) => p.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, TOP_N);
  if (parts.length < 2) return null;
  return [{ kind: kind as "donut" | "stacked", title, currency, series: parts }];
}

/** Bind all specs from a final_answer; drops invalid/suppressed ones. */
export function bindCharts(specs: ChartSpec[], tables: TableRegistry): Visual[] {
  const out: Visual[] = [];
  for (const s of specs) {
    const bound = bindChartSpec(s, tables);
    if (bound && bound.length) out.push(...bound);
  }
  return out;
}
