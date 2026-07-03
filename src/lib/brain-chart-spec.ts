/* ═══════════════════════════════════════════════════════════════════════════
   S1.1 — LLM chart-engine contract + deterministic binder (§5.3, phase C0)

   PURE leaf: no network, no riko-brain runtime import (only the BrainVisual TYPE,
   which erases at compile time — so there is no import cycle when riko-brain later
   imports this module for the C1 wiring). Mirrors the `brain-planner.ts` precedent.

   The division of labour that keeps provenance intact:
   • the LLM chooses only NAMES — a chart `kind`, the `dimension` + `measure` COLUMNS,
     and a `title` label. It never supplies a value.
   • `bindChartSpec` VALIDATES those names against the actual table and AGGREGATES the
     rendered numbers straight from the row cells. A figure the model can't have
     invented is the invariant.

   Tri-state return (the fallback ladder the caller — riko-brain — relies on):
   • `[visual]` — the spec validated and bound.
   • `[]`       — a deliberate `kind:"none"` suppression (respect it; do NOT fall back).
   • `null`     — the spec is invalid/unbindable → caller falls back to `chartsFromTable`.
   ═══════════════════════════════════════════════════════════════════════════ */

import type { BrainVisual } from "@/lib/riko-brain";
import { extractJsonObject } from "@/lib/brain-planner";

/** primary = answers the question; supporting = an earned extra cut (insight-gated in C1.5). */
export type ChartRole = "primary" | "supporting";

/** The chart kinds the generic gate may emit. `grouped-bars`/`waterfall` need
 *  comparison/bridge semantics the generic path can't infer — they unlock in C3
 *  (curated tables + the computed-canonical substrate). `none` = suppress. */
export const CHART_SPEC_KINDS = ["bars", "line", "donut", "stacked", "none"] as const;
export type ChartSpecKind = (typeof CHART_SPEC_KINDS)[number];

/** One chart the LLM proposes for a table — NAMES + kind + label, never a value. */
export interface ChartSpec {
  /** The tool `fn` whose table this spec charts (matched to the run's rows by the caller). */
  table: string;
  role: ChartRole;
  kind: ChartSpecKind;
  /** Column name for the category / period axis. */
  dimension: string;
  /** Column name for the numeric measure. */
  measure: string;
  /** A label — never a number. Figure-shaped tokens are stripped by the binder. */
  title: string;
  /** Supporting-chart "why this matters" caption (also figure-stripped). */
  reason?: string;
}

/** Forward-compatible binder options. `scope` appends a period label to a derived
 *  title (e.g. "(FY 2023-24)"). The options bag is where C3 injects the computed
 *  canonical substrate so a name can resolve to a derived value, not just a column. */
export interface BindOptions {
  scope?: string;
}

export type ChartSpecParse =
  | { ok: true; value: ChartSpec[] }
  | { ok: false; reason: "no-json" | "invalid-json" | "not-object" };

/* ─────────────────────────── local pure helpers ───────────────────────────
   Deliberately duplicated (tiny, stable) rather than imported from riko-brain, to
   keep this a leaf with no runtime dependency on the ~4,500-line orchestrator. */

const asString = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

const asRows = (rows: unknown[]): Record<string, unknown>[] =>
  rows.filter((r): r is Record<string, unknown> => typeof r === "object" && r !== null);

/** Parse a cell to a finite number, or null. A bare ISO date is NOT a measure. */
function numericCell(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v !== "string") return null;
  const s = v.trim().replace(/,/g, "");
  if (!s || /^\d{4}-\d{1,2}(-\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Chronological sort key for a period label ("2025-02", "Mar'23", "Jan 2024"). */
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

/** "p_total_sales_amount" → "Total Sales Amount". */
function labelizeColumn(key: string): string {
  return key
    .replace(/^p_/, "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

// A money measure → render with ₹. Percents/counts render plain. Mirrors the
// generic digest classifier; percent is tested first so "gross_margin_percentage"
// isn't mistaken for currency.
const CURRENCY_COL = /(total_(?:amount|value)|sales_value|revenue|amount|balance|outstanding|profit|gross_margin|cogs|value|sales|payable|receivable|income|turnover|inflow|outflow|spend)/i;
const PERCENT_COL = /(margin_percent|percent|pct|rate)/i;
function isCurrencyMeasure(key: string): boolean {
  if (PERCENT_COL.test(key)) return false;
  return CURRENCY_COL.test(key);
}

/** Strip figure-shaped tokens (₹ amounts, percentages, magnitude-suffixed or
 *  thousands-separated numbers) from a model-written title, so a title stays a
 *  LABEL and never smuggles an unverified number past the guard. 4-digit years and
 *  small ordinals survive. Returns the cleaned string (may be empty → use fallback). */
function stripFigures(title: string): string {
  return title
    .replace(/₹\s*[\d,.]+/g, " ")                                     // ₹1,23,456
    .replace(/(?:rs\.?|inr)\s*[\d,.]+/gi, " ")                        // Rs 1234
    .replace(/[\d,.]+\s*%/g, " ")                                     // 71 %
    .replace(/\b\d[\d,.]*\s*(?:cr|crore|lakhs?|lacs?|lac|k|bn|mn|m)\b/gi, " ") // 1.9 Cr
    .replace(/\b\d{1,3}(?:,\d{2,3})+\b/g, " ")                        // 1,00,000
    .replace(/\s{2,}/g, " ")
    .replace(/\s*[([{]\s*[)\]}]\s*/g, " ")                            // emptied brackets
    .replace(/[\s:—–-]+$/g, "")
    .replace(/^[\s:—–-]+/g, "")
    .trim();
}

/* ─────────────────────────── contract extraction ───────────────────────────
   Tolerant parse of a `{charts:[…]}` reply into VALIDATED ChartSpec[]. Shape +
   kind + known-table validation only — COLUMN validation needs the rows and is the
   binder's job. A malformed entry is DROPPED (that table falls back to the deriver);
   only a non-object / unparseable reply is a hard `ok:false`. */

/** Coerce one raw chart entry into a ChartSpec, or null to drop it. */
function normSpec(v: unknown, knownTables: Set<string>): ChartSpec | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  const table = asString(r.table) || asString(r.fn);
  if (!table || !knownTables.has(table)) return null; // unknown table → drop (deriver covers it)

  const kindRaw = asString(r.kind).toLowerCase();
  if (!CHART_SPEC_KINDS.includes(kindRaw as ChartSpecKind)) return null; // unknown kind → drop
  const kind = kindRaw as ChartSpecKind;

  const roleRaw = asString(r.role).toLowerCase();
  const role: ChartRole = roleRaw === "supporting" ? "supporting" : "primary";

  // A "none" suppression needs no columns; every other kind needs both names.
  const dimension = asString(r.dimension) || asString(r.dim) || asString(r.x);
  const measure = asString(r.measure) || asString(r.value) || asString(r.y);
  if (kind !== "none" && (!dimension || !measure)) return null;

  return {
    table,
    role,
    kind,
    dimension,
    measure,
    title: asString(r.title),
    ...(asString(r.reason) ? { reason: asString(r.reason) } : {}),
  };
}

/** Extract + validate a raw model reply into ChartSpec[]. `knownTables` = the `fn`
 *  names offered to the model this turn; a spec for anything else is dropped. */
export function extractChartSpecs(raw: string, knownTables: string[]): ChartSpecParse {
  const extracted = extractJsonObject(raw);
  if (!extracted.ok) return { ok: false, reason: extracted.reason };
  const obj = extracted.value;
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { ok: false, reason: "not-object" };
  const rawCharts = (obj as Record<string, unknown>).charts;
  const known = new Set(knownTables);
  const value = (Array.isArray(rawCharts) ? rawCharts : [])
    .map((c) => normSpec(c, known))
    .filter((s): s is ChartSpec => s !== null);
  return { ok: true, value };
}

/* ─────────────────────────── deterministic binder ───────────────────────────
   One spec + the table rows → a BrainVisual whose every value comes from the cells.
   The tri-state return is the contract the caller's fallback ladder depends on. */

const TOP_N = 8;
const MAX_POINTS = 24;

/** Aggregate the measure per distinct dimension value, straight from the cells. */
function aggregate(rows: Record<string, unknown>[], dimKey: string, measureKey: string): Map<string, number> {
  const by = new Map<string, number>();
  for (const row of rows) {
    const d = String(row[dimKey] ?? "").trim();
    if (!d || d === "—") continue;
    by.set(d, (by.get(d) ?? 0) + (numericCell(row[measureKey]) ?? 0));
  }
  return by;
}

/** Bind ONE validated spec against a table's rows. Returns `[visual]`, `[]`
 *  (kind:"none" suppression) or `null` (invalid → caller falls back to the deriver). */
export function bindChartSpec(
  spec: ChartSpec,
  rows: unknown[],
  opts?: BindOptions,
): BrainVisual[] | null {
  if (spec.kind === "none") return []; // deliberate suppression — respected, no fallback

  const rs = asRows(rows);
  if (rs.length < 2) return null; // a lone row is a stat, not a chart

  const keys = new Set(rs.flatMap((r) => Object.keys(r)));
  if (!keys.has(spec.dimension) || !keys.has(spec.measure)) return null; // hallucinated column
  if (!rs.some((r) => numericCell(r[spec.measure]) !== null)) return null; // measure has no numbers

  const distinctDims = new Set(rs.map((r) => String(r[spec.dimension] ?? "").trim()).filter((d) => d && d !== "—"));
  if (distinctDims.size < 2) return null; // single-category → nothing to compare

  const isCur = isCurrencyMeasure(spec.measure);
  const title = buildTitle(spec, opts?.scope);

  if (spec.kind === "line") {
    const by = aggregate(rs, spec.dimension, spec.measure);
    const series = [...by.entries()]
      .sort((a, b) => monthKey(a[0]) - monthKey(b[0]))
      .map(([label, value]) => ({ label, value }))
      .slice(-MAX_POINTS);
    if (series.length < 2 || !series.some((p) => p.value !== 0)) return null;
    return [{ kind: "line", title, currency: isCur, series }];
  }

  if (spec.kind === "bars") {
    const series = [...aggregate(rs, spec.dimension, spec.measure).entries()]
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
      .slice(0, TOP_N);
    if (series.length < 2 || !series.some((p) => p.value !== 0)) return null;
    return [{ kind: "bars", title, currency: isCur, series }];
  }

  // donut / stacked — parts of a whole: positive contributions only, ranked, top-N.
  const parts = [...aggregate(rs, spec.dimension, spec.measure).entries()]
    .map(([label, value]) => ({ label, value }))
    .filter((p) => p.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, TOP_N);
  if (parts.length < 2) return null; // composition needs ≥2 positive parts
  return [{ kind: spec.kind, title, currency: isCur, series: parts }];
}

/* ───────────────── supporting-chart insight gate (C1.5) ─────────────────
   A supporting ("wow") chart earns its slot ONLY when the data actually shows
   something a CFO would flag — the LLM merely PROPOSES the extra cut; this
   deterministic gate reads the BOUND (cell-grounded) series and decides. The
   caption + strength are computed here from the grounded numbers (never the LLM),
   so the "why this matters" line is truthful by construction. */

export interface SupportingVerdict {
  earned: boolean;
  /** A deterministic "why this matters" caption (grounded — computed from cells). */
  caption?: string;
  /** Signal strength (0–1) for ranking when >2 supporting charts compete for slots. */
  strength?: number;
}

const round = (n: number): number => Math.round(n);

/** Parts-of-a-whole is worth showing when a few items dominate the total — i.e. the
 *  top-k share both clears an absolute floor AND meaningfully beats the EVEN baseline
 *  (k/n), so an evenly-spread table (top-3 of 5 = 60%, but that's just even) doesn't
 *  masquerade as a finding. */
function concentrationVerdict(series: { label: string; value: number }[], total: number): SupportingVerdict {
  const n = series.length;
  const sorted = [...series].sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const k = Math.min(3, n - 1);
  const topShare = sorted.slice(0, k).reduce((s, p) => s + Math.abs(p.value), 0) / total;
  if (n >= 4 && topShare >= 0.6 && topShare >= k / n + 0.15) {
    return { earned: true, caption: `Top ${k} make up ${round(topShare * 100)}% of the total.`, strength: topShare };
  }
  return { earned: false };
}

/** A ranking/series is worth a second look when one point towers over the rest. */
function outlierVerdict(series: { label: string; value: number }[]): SupportingVerdict {
  const sorted = [...series].sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const top = Math.abs(sorted[0].value);
  const rest = sorted.slice(1).map((p) => Math.abs(p.value)).sort((a, b) => a - b);
  const mid = rest.length ? rest[Math.floor(rest.length / 2)] : 0;
  if (mid > 0 && top >= 3 * mid) {
    return { earned: true, caption: `${sorted[0].label} stands out — about ${round(top / mid)}× the typical.`, strength: Math.min(1, top / mid / 10) };
  }
  return { earned: false };
}

/** Decide whether a bound supporting visual earns a slot, kind-aware. */
export function earnsSupportingChart(visual: BrainVisual): SupportingVerdict {
  const series = (visual.series ?? []).filter((s) => Number.isFinite(s.value));
  if (series.length < 3) return { earned: false }; // too few points to be a "finding"
  const total = series.reduce((s, p) => s + Math.abs(p.value), 0);
  if (total <= 0) return { earned: false };

  if (visual.kind === "line") {
    const vals = series.map((s) => s.value);
    const max = Math.max(...vals);
    const min = Math.min(...vals);
    const range = max - min;
    if (max !== 0 && range / Math.abs(max) >= 0.3) {
      const net = vals[vals.length - 1] - vals[0];
      return { earned: true, caption: `Overall ${net >= 0 ? "upward" : "downward"} trend across the period.`, strength: Math.min(1, range / Math.abs(max)) };
    }
    return outlierVerdict(series);
  }

  if (visual.kind === "donut" || visual.kind === "stacked") {
    return concentrationVerdict(series, total);
  }

  // bars — concentration first, else a standout outlier.
  const conc = concentrationVerdict(series, total);
  return conc.earned ? conc : outlierVerdict(series);
}

/** Title = the model's label (figure-stripped) if it survives, else a derived
 *  "⟨Measure⟩ by ⟨Dimension⟩". The period scope is appended only to the derived
 *  fallback (a model title may already state its own period). */
function buildTitle(spec: ChartSpec, scope?: string): string {
  const stripped = stripFigures(spec.title);
  if (stripped.length >= 3) return stripped;
  const derived = `${labelizeColumn(spec.measure)} by ${labelizeColumn(spec.dimension)}`;
  return scope ? `${derived} (${scope})` : derived;
}
