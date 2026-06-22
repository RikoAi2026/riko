"use client";

import { iso, parseMonthLabel } from "./founder-briefing-live";

export type ReportPeriodKind = "month" | "quarter" | "fy" | "custom";

export interface ReportPeriodRange {
  label: string;
  start: Date;
  end: Date;
  kind: ReportPeriodKind;
}

const MONTH_INDEX: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

function parseIsoDate(value: string): Date | null {
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  const out = new Date(y, mo, d);
  return out.getFullYear() === y && out.getMonth() === mo && out.getDate() === d ? out : null;
}

function parseNamedDate(value: string): Date | null {
  const m = value.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{4})\b/i);
  if (!m) return null;
  const day = Number(m[1]);
  const month = MONTH_INDEX[m[2].slice(0, 3).toLowerCase()];
  const year = Number(m[3]);
  const out = new Date(year, month, day);
  return out.getFullYear() === year && out.getMonth() === month && out.getDate() === day ? out : null;
}

function displayDate(d: Date): string {
  return `${d.getDate()} ${d.toLocaleString("en-IN", { month: "short" })} ${d.getFullYear()}`;
}

export function dateRangeLabel(start: Date, end: Date): string {
  return `${displayDate(start)} to ${displayDate(end)}`;
}

function normalizeYear(value: string): number {
  const y = Number(value);
  return y < 100 ? y + 2000 : y;
}

export function parseReportPeriod(period?: string | null): ReportPeriodRange | null {
  const raw = period?.trim();
  if (!raw) return null;
  const lc = raw.toLowerCase();

  const isoRange = raw.match(/\b(\d{4}-\d{2}-\d{2})\s+(?:to|and)\s+(\d{4}-\d{2}-\d{2})\b/i);
  if (isoRange) {
    const start = parseIsoDate(isoRange[1]);
    const end = parseIsoDate(isoRange[2]);
    if (start && end && start <= end) {
      return { label: `${iso(start)} to ${iso(end)}`, start, end, kind: "custom" };
    }
  }

  const namedRange = raw.match(
    /\b(\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4})\s+(?:to|and|-)\s+(\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4})\b/i,
  );
  if (namedRange) {
    const start = parseNamedDate(namedRange[1]);
    const end = parseNamedDate(namedRange[2]);
    if (start && end && start <= end) {
      return { label: dateRangeLabel(start, end), start, end, kind: "custom" };
    }
  }

  const fiscalQuarterA = lc.match(/\bq([1-4])\s*(?:fy|financial\s+year)\s*'?(\d{4}|\d{2})(?:\s*[-/]\s*'?(\d{4}|\d{2}))?\b/);
  const fiscalQuarterB = lc.match(/\b(?:fy|financial\s+year)\s*'?(\d{4}|\d{2})(?:\s*[-/]\s*'?(\d{4}|\d{2}))?\s*q([1-4])\b/);
  if (fiscalQuarterA || fiscalQuarterB) {
    const q = Number(fiscalQuarterA?.[1] ?? fiscalQuarterB?.[3]);
    const startYear = normalizeYear(fiscalQuarterA?.[2] ?? fiscalQuarterB?.[1] ?? "");
    const month = 3 + (q - 1) * 3;
    const start = new Date(startYear, month, 1);
    const end = new Date(startYear, month + 3, 0);
    return {
      label: `Q${q} FY ${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`,
      start,
      end,
      kind: "quarter",
    };
  }

  const fyPair =
    lc.match(/\b(?:fy|f\.?y\.?|financial\s+year)\s*'?(\d{4}|\d{2})\s*[-/]\s*'?(\d{4}|\d{2})\b/) ||
    lc.match(/\b(20\d{2})\s*[-/]\s*(\d{4}|\d{2})\b/);
  if (fyPair) {
    const startYear = normalizeYear(fyPair[1]);
    const endYear = normalizeYear(fyPair[2]);
    if (endYear === startYear + 1) {
      return {
        label: `FY ${startYear}-${String(endYear % 100).padStart(2, "0")}`,
        start: new Date(startYear, 3, 1),
        end: new Date(endYear, 2, 31),
        kind: "fy",
      };
    }
  }

  const fySingle = lc.match(/\b(?:fy|f\.?y\.?|financial\s+year)\s*'?(\d{4}|\d{2})\b/);
  if (fySingle) {
    const startYear = normalizeYear(fySingle[1]);
    return {
      label: `FY ${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`,
      start: new Date(startYear, 3, 1),
      end: new Date(startYear + 1, 2, 31),
      kind: "fy",
    };
  }

  const calendarQuarter = raw.match(/\bQ([1-4])\s+(\d{4})\b/i);
  if (calendarQuarter) {
    const q = Number(calendarQuarter[1]);
    const year = Number(calendarQuarter[2]);
    const start = new Date(year, (q - 1) * 3, 1);
    const end = new Date(year, q * 3, 0);
    return { label: `Q${q} ${year}`, start, end, kind: "quarter" };
  }

  const month = parseMonthLabel(raw);
  if (month) {
    return { label: month.pretty, start: month.start, end: month.end, kind: "month" };
  }

  return null;
}

const shortMon = (d: Date): string => d.toLocaleString("en-IN", { month: "short" });

/** Slice a period into consecutive month (or quarter) sub-windows. The generic
 *  time-fan-out engine calls a metric's period RPC once per sub-window (flow) or
 *  reads its as-of balance at each sub-window end (snapshot). Bounded for safety. */
export function slicePeriod(period: ReportPeriodRange, by: "month" | "quarter" = "month"): ReportPeriodRange[] {
  const step = by === "quarter" ? 3 : 1;
  const out: ReportPeriodRange[] = [];
  let y = period.start.getFullYear();
  let m = period.start.getMonth();
  while (out.length < 48) {
    const start = new Date(y, m, 1);
    if (start > period.end) break;
    const lastDay = new Date(y, m + step, 0);
    const end = lastDay > period.end ? period.end : lastDay;
    const label =
      by === "quarter"
        ? `${shortMon(start)}–${shortMon(new Date(y, m + step - 1, 1))} ${start.getFullYear()}`
        : `${shortMon(start)} ${start.getFullYear()}`;
    out.push({ label, start, end, kind: by === "quarter" ? "quarter" : "month" });
    m += step;
    while (m > 11) { m -= 12; y += 1; }
  }
  return out;
}

/** Same period one year earlier — for YoY comparison columns. */
export function yoyRange(period: ReportPeriodRange): ReportPeriodRange {
  const start = new Date(period.start.getFullYear() - 1, period.start.getMonth(), period.start.getDate());
  const end = new Date(period.end.getFullYear() - 1, period.end.getMonth(), period.end.getDate());
  return { label: `${period.label} (prior yr)`, start, end, kind: period.kind };
}
