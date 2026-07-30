/* ═══════════════════════════════════════════════════════════════
   The interpreter: (spec + chosen columns + primitive rows) → ReportDoc.

   THE INVARIANT THIS FILE EXISTS TO HOLD (docs/REPORTS-ARCHITECTURE.md R1/R4): the model chooses
   the SHAPE — which columns, in what order, over what period — and this code fills every VALUE.
   Nothing here reads model output except a list of field names that has already been checked
   against the catalogue. There is no path by which a model-supplied string becomes a cell.

   The consequence worth stating: adding a column CANNOT change a total. Totals are computed from
   the rows, not from the projection, so `columns:[…, "running_balance"]` produces the same summary
   band as without it. reports/__tests__/interpret.test.ts asserts exactly that, because it is the
   property that makes column choice safe to hand to a model.
   ═══════════════════════════════════════════════════════════════ */

import type { PrimitiveRow } from "../tools/types";
import type { ReportDoc, ReportSpec } from "./types";
import { columnDef, type ColumnFormat } from "./columns";
import { fyStartYear } from "./labels";

/** Coerce whatever the RPC gave us to a number. Numerics arrive as strings over pg. */
function num(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "string") {
    const n = Number(v.replace(/,/g, ""));
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

const inr = (n: number): string =>
  n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "1,23,456.78 Dr" / "… Cr" / "0.00" — mirrors fmtDrCr in src/lib/ledger-report-live.ts so a
 *  report built here reads identically to the one the ledger screen already produces. */
export function fmtDrCr(n: number): string {
  if (Math.round(n * 100) === 0) return "0.00";
  return `${inr(Math.abs(n))} ${n > 0 ? "Dr" : "Cr"}`;
}

/**
 * A DATE column as YYYY-MM-DD.
 *
 * node-pg parses a Postgres `date` into a JS Date at LOCAL midnight, so two naive approaches are
 * both wrong and both were tried against real books before this comment existed:
 *   • String(v).slice(0,10)  → "Thu Aug 31"  (Date's toString is a human string, not ISO)
 *   • v.toISOString()        → shifts 2023-08-31 to 2023-08-30 in +05:30, an off-by-one DAY on
 *                              every row of a financial statement
 * So read the local components. A string value is passed through (already ISO from JSON replay).
 */
function isoDate(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

/** Render one cell. An empty money cell becomes an em-dash, matching the reference statement. */
export function formatCell(value: unknown, format: ColumnFormat): string | number {
  switch (format) {
    case "date":
      return isoDate(value);
    case "inr": {
      const n = num(value);
      return value === null || value === undefined || n === 0 ? "—" : inr(n);
    }
    case "drcr":
      return value === null || value === undefined ? "" : fmtDrCr(num(value));
    case "int":
      return value === null || value === undefined ? "" : Math.round(num(value));
    case "text":
    default:
      return value === null || value === undefined ? "" : String(value);
  }
}

/**
 * Resolve the columns to show, from what the model asked for.
 *
 * Three shapes, because they are how requests actually arrive (confirmed with the product owner
 * 2026-07-30) and collapsing them onto one `columns` list makes the common case fragile:
 *
 *   • nothing asked        → the spec's default. For a ledger that is the conventional five-column
 *                            statement, matching the PDF a CA expects.
 *   • "also show me X"     → `add` — defaults PLUS the extras, order preserved. This is the common
 *                            case, and it must not require the model to re-list the defaults: doing
 *                            so invites it to silently drop one, which reads as missing DATA rather
 *                            than a missing column.
 *   • "just show me X, Y"  → `replace` — an explicit full list, used when the user wants a
 *                            different view rather than an augmented one.
 *
 * Unofferable fields are REJECTED by the caller, not filtered here: a quietly-dropped column looks
 * like the books have nothing to say.
 */
export function resolveColumns(
  spec: Pick<ReportSpec, "columns">,
  asked: { replace?: string[]; add?: string[] },
): string[] {
  if (asked.replace?.length) return dedupe(asked.replace);
  if (asked.add?.length) return dedupe([...spec.columns.default, ...asked.add]);
  return dedupe(spec.columns.default);
}

const dedupe = (xs: string[]): string[] => [...new Set(xs)];

/**
 * What period a report covers, from what the caller stated and the spec's own policy.
 *
 * Extracted because it was duplicated: the executor honoured `defaultPeriod` while the admin preview
 * had its own trailing-twelve-months fallback, so the same spec produced a DIFFERENT statement in
 * the console than the model would get — which defeats the point of a preview. One copy now.
 *
 * `stated` wins whenever the caller named any date; otherwise the spec decides:
 *   "all" → the whole account
 *   else  → the CURRENT financial year, snapped to 1 Apr – 31 Mar. Not "today minus a year": a
 *           trailing window straddles two FYs by a day, which is both the wrong intent and
 *           unlabelable as a financial year.
 */
export function resolveReportPeriod(
  spec: Pick<ReportSpec, "defaultPeriod">,
  stated: { from?: string; to?: string; asOf?: string },
  today: string,
): { period: { from: string; to: string }; wholeAccount: boolean; stated: boolean } {
  const named = stated.from ?? stated.to ?? stated.asOf;
  if (named) {
    const to = stated.to ?? stated.asOf ?? today;
    const from = stated.from ?? stated.asOf ?? to;
    return { period: { from, to }, wholeAccount: false, stated: true };
  }
  if (spec.defaultPeriod === "all") {
    return { period: { from: "1900-01-01", to: today }, wholeAccount: true, stated: false };
  }
  const fyStart = fyStartYear(today);
  return { period: { from: `${fyStart}-04-01`, to: `${fyStart + 1}-03-31` }, wholeAccount: false, stated: false };
}

export interface BuildReportInput {
  spec: ReportSpec;
  rows: PrimitiveRow[];
  /** Already validated against spec.columns.offerable by the caller. */
  columns: string[];
  company: string;
  periodLabel: string;
  /** Model-supplied title, or the spec's label. Text only — never a value. */
  title?: string;
  /** Injected, not derived from a clock inside the interpreter (keeps it pure/testable). */
  generatedAt: string;
  id: string;
}

export interface BuiltReport {
  doc: ReportDoc;
  /** Every numeric cell, for the figure-guard pool: the narrative may cite a report figure, and
   *  a fabricated one must still fail. Harvested from the ROWS, not the formatted strings. */
  figures: number[];
  /** The summary band as NUMBERS alongside its rendered string. The doc carries only the formatted
   *  value (that is what the exporters need), but the live-figures strip and the `figure` journal
   *  events need the numeric — emitting a formatted string as a value would put "5,72,376.72 Dr"
   *  where a number belongs. */
  summaryFigures: Array<{ label: string; value: number; display: string; format: ColumnFormat }>;
}

export function buildReport(input: BuildReportInput): BuiltReport {
  const { spec, rows, columns, company, periodLabel, generatedAt, id } = input;
  const tool = spec.source.tool;
  const figures: number[] = [];

  /* ── 1. split the opening pseudo-row off the movement rows ────────────────
     The primitive returns the opening balance as a row with its own row_kind, not as a separate
     field. Everything downstream (totals, closing, the summary band) must see ONLY movement rows,
     or the opening balance gets counted as a transaction. */
  const openKind = spec.openingRow?.whenRowKind;
  const openingRow = openKind
    ? rows.find((r) => String((r as Record<string, unknown>).row_kind ?? "") === openKind)
    : undefined;
  const movement = openKind
    ? rows.filter((r) => String((r as Record<string, unknown>).row_kind ?? "") !== openKind)
    : rows;

  const openingValue = openingRow && spec.openingRow
    ? num((openingRow as Record<string, unknown>)[spec.openingRow.valueFrom])
    : 0;
  if (openingRow) figures.push(openingValue);

  /* ── 2. totals, from the rows actually shown ──────────────────────────────
     NOT from the primitive's own closing/last running_balance. A filtered statement has to total
     what it displays — src/components/screens/ledger-report.tsx documents the same thing: when
     purchase orders are dropped, the server's last running_balance still counts them, so the
     outstanding shown would not match the rows above it. */
  const sums = new Map<string, number>();
  for (const f of new Set([...(spec.totalsRow?.sum ?? []), ...summedFields(spec)])) {
    let t = 0;
    for (const row of movement) t += num((row as Record<string, unknown>)[f]);
    sums.set(f, t);
  }

  /* ── 3. closing ───────────────────────────────────────────────────────────
     Read from the last movement row when the spec asks for it. If rows were filtered out, this is
     the closing of the shown set — which is the point. */
  let closingValue = openingValue;
  if (spec.closingRow) {
    const field = spec.closingRow.valueFrom.replace(/^last:/, "");
    const last = movement.length ? movement[movement.length - 1] : undefined;
    closingValue = last ? num((last as Record<string, unknown>)[field]) : openingValue;
    figures.push(closingValue);
  }

  /* ── 4. project the chosen columns ────────────────────────────────────────
     This is the only place model input is used, and only as a field name that was already checked
     against the catalogue. Unknown names are skipped rather than rendered blank. */
  const chosen = columns.map((f) => ({ field: f, def: columnDef(tool, f) })).filter((c) => c.def);
  const headers = chosen.map((c) => c.def!.label);

  const body: (string | number)[][] = movement.map((row) => {
    const r = row as Record<string, unknown>;
    return chosen.map((c) => {
      const raw = r[c.field];
      if (c.def!.format === "inr" || c.def!.format === "drcr" || c.def!.format === "int") {
        const n = num(raw);
        if (raw !== null && raw !== undefined && n !== 0) figures.push(n);
      }
      return formatCell(raw, c.def!.format);
    });
  });

  /* ── 5. the pseudo-rows, aligned to the chosen columns ────────────────────
     A label in the first cell and the figure in the last, which is how the reference statement
     reads regardless of how many columns sit between them. */
  const pad = (label: string, tail: string | number): (string | number)[] => {
    const out: (string | number)[] = new Array(Math.max(chosen.length, 1)).fill("");
    out[0] = label;
    if (chosen.length > 1) out[chosen.length - 1] = tail;
    else if (chosen.length === 1) out[0] = `${label}: ${tail}`;
    return out;
  };

  const sectionRows: (string | number)[][] = [];
  if (openingRow && spec.openingRow) {
    sectionRows.push(pad(spec.openingRow.label, formatCell(openingValue, spec.openingRow.format)));
  }
  sectionRows.push(...body);
  if (spec.totalsRow) {
    // Totals land under their own columns when those columns are shown; otherwise the row is
    // omitted rather than shown against an unrelated column, which would misattribute a figure.
    const shown = spec.totalsRow.sum.filter((f) => chosen.some((c) => c.field === f));
    if (shown.length) {
      const row: (string | number)[] = new Array(chosen.length).fill("");
      row[0] = spec.totalsRow.label;
      for (const f of shown) {
        const i = chosen.findIndex((c) => c.field === f);
        row[i] = inr(sums.get(f) ?? 0);
      }
      sectionRows.push(row);
    }
  }
  if (spec.closingRow) {
    sectionRows.push(pad(spec.closingRow.label, formatCell(closingValue, spec.closingRow.format)));
  }

  /* ── 6. the summary band ──────────────────────────────────────────────────
     Independent of the projection: these come from the rows, so the band is identical whichever
     columns were chosen. */
  const summaryFigures: BuiltReport["summaryFigures"] = spec.summary.map((s) => {
    let v = 0;
    if (s.from === "opening") v = openingValue;
    else if (s.from === "closing") v = closingValue;
    else if (s.from === "count:rows") v = movement.length;
    else if (s.from.startsWith("sum:")) v = sums.get(s.from.slice(4)) ?? 0;
    figures.push(v);
    return { label: s.label, value: v, display: String(formatCell(v, s.format)), format: s.format };
  });
  const summary = summaryFigures.map((s) => ({ label: s.label, value: s.display }));

  const doc: ReportDoc = {
    id,
    title: (input.title ?? spec.label).trim() || spec.label,
    company,
    periodLabel,
    generatedAt,
    summary,
    sections: [{
      name: spec.sectionName,
      columns: headers,
      rows: sectionRows,
      note: spec.note,
    }],
  };

  return { doc, figures: figures.filter((n) => Number.isFinite(n)), summaryFigures };
}

/** Fields any summary entry sums — so the band works even without a totals row. */
function summedFields(spec: ReportSpec): string[] {
  return spec.summary
    .map((s) => (typeof s.from === "string" && s.from.startsWith("sum:") ? s.from.slice(4) : null))
    .filter((f): f is string => Boolean(f));
}
