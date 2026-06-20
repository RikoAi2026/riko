"use client";

/* ═══════════════════════════════════════════════════════════════
   mis-spec — the MIS report GRAMMAR.

   An MIS is no longer a fixed report; it's a MisSpec — an ordered
   list of sections, each a {metric, dimension, period?, filter?,
   comparison?, viz?} tuple. Any request the gateway can back is just
   a sentence in this grammar. The engine (mis-live.runMisSpec) reads
   the capability map (mis-capability.ts) to execute each section and
   refuses honestly when a cut isn't backable.
   ═══════════════════════════════════════════════════════════════ */

import type { ReportPeriodRange } from "./period-utils";

export type Metric =
  | "revenue"
  | "profit"
  | "expenses"
  | "top_customers"
  | "top_products"
  | "tds"
  | "cash"
  | "receivables"
  | "payables"
  | "working_capital";

export type Dimension = "total" | "by_month" | "by_quarter" | "by_party" | "by_product" | "by_ledger";
export type Comparison = "none" | "prior" | "yoy";
export type Viz = "kpi" | "table" | "pivot" | "line" | "bars" | "donut" | "waterfall";

export interface Filter {
  party?: string;
  item?: string;
  stockGroup?: string;
  ledger?: string;
}

export interface Section {
  id: string;
  title: string;
  metric: Metric;
  dimension: Dimension;
  /** Overrides the report-level period for this section only. */
  period?: ReportPeriodRange;
  filter?: Filter;
  comparison?: Comparison;
  viz?: Viz;
}

export interface MisSpec {
  period: ReportPeriodRange;
  sections: Section[];
}

/** A cut the user asked for that the gateway can't back — surfaced honestly. */
export interface UnsupportedCut {
  request: string;
  reason: string;
  alternative?: string;
}

/* ---------- results (render-agnostic; Phase 2 renders these) ---------- */

export interface SectionResult {
  id: string;
  title: string;
  metric: Metric;
  dimension: Dimension;
  viz: Viz;
  /** Headline KPI cards (e.g. SUMMARY / a scalar total). */
  kpis?: { label: string; value: string; tone?: "good" | "warn" | "bad" | "neutral" }[];
  /** Generic table/pivot: column headers + rows of pre-formatted cells. */
  columns: string[];
  rows: (string | number)[][];
  /** True when rows are a metric×time matrix (months as columns). */
  pivot?: boolean;
  /** Code-computed, data-only flag sentences (no editorial). */
  flags: string[];
  /** Snapshot sections are as-of, never summed. */
  asOfLabel?: string;
  /** Honest empty-state / caveat. */
  note?: string;
  error?: string;
}

export interface LiveMisReport {
  companyId: number;
  companyName: string;
  generatedAt: string;
  spec: MisSpec;
  sections: SectionResult[];
  unsupported: UnsupportedCut[];
  commentary: { text: string; model: string; ms: number } | null;
  errors: string[];
}

/* ---------- the default preset (today's MIS = a spec) ---------- */

/** When the user just says "MIS" with no tailoring, build these. Mirrors the
 *  current 7-tab MIS: P&L (vs prior), revenue trend, working capital (snapshot),
 *  top customers. INDEX/SUMMARY/ASSUMPTIONS are added by the renderer, not data
 *  sections. */
export function defaultMisSections(): Section[] {
  return [
    { id: "pnl", title: "P&L", metric: "profit", dimension: "total", comparison: "prior", viz: "waterfall" },
    { id: "revenue-trend", title: "Revenue trend", metric: "revenue", dimension: "by_month", viz: "line" },
    { id: "working-capital", title: "Working capital", metric: "working_capital", dimension: "total", viz: "table" },
    { id: "top-customers", title: "Top customers", metric: "top_customers", dimension: "total", viz: "bars" },
  ];
}
