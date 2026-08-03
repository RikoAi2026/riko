"use client";

import { formatINR } from "./data";
import { blockIfLocked } from "./subscription-lock";
import {
  addDays,
  iso,
  num,
  parseMonthLabel,
  rpc,
} from "./founder-briefing-live";
import { parseReportPeriod } from "./period-utils";

export interface LiveTable {
  name: string;
  columns: string[];
  rows: (string | number)[][];
  note?: string;
}

export interface LiveProcedureResult {
  procedureSlug: string;
  procedureName: string;
  companyId: number;
  companyName: string;
  generatedAt: string;
  anchorLabel: string | null;
  keyResults: { label: string; value: string }[];
  summary: string;
  assumptions: string[];
  tables: LiveTable[];
}

export interface LivePeriod {
  label: string;
  start: Date;
  end: Date;
  usedFallback: boolean;
  requestedLabel: string | null;
}

interface MonthlyRow {
  month_label: string;
  total_sales: number;
}

const REGISTRY = new Map<string, LiveProcedureResult>();

export function registerLiveProcedure(jobId: string, result: LiveProcedureResult): void {
  REGISTRY.set(jobId, result);
}

export function getLiveProcedure(jobId: string): LiveProcedureResult | undefined {
  return REGISTRY.get(jobId);
}

export const liveProcedureSummary = (r: LiveProcedureResult): string => r.summary;
export const liveProcedureKeyResults = (r: LiveProcedureResult): { label: string; value: string }[] => r.keyResults;
export const liveProcedureAssumptions = (r: LiveProcedureResult): string[] => r.assumptions;

export async function resolveLiveProcedurePeriod(
  companyId: number,
  period?: string,
  opts: { trailingDays?: number; fallbackWhenAfterLatest?: boolean } = {},
): Promise<LivePeriod | null> {
  const requested = parseReportPeriod(period);
  const monthly = await rpc<MonthlyRow>("get_monthly_sales_data", { p_company_id: companyId });
  const parsed = monthly
    .map((m) => ({ p: parseMonthLabel(m.month_label), total: num(m.total_sales) }))
    .filter((x): x is { p: NonNullable<ReturnType<typeof parseMonthLabel>>; total: number } => x.p !== null)
    .sort((a, b) => a.p.end.getTime() - b.p.end.getTime());
  const withSales = parsed.filter((x) => x.total > 0);
  const latest = withSales[withSales.length - 1] ?? parsed[parsed.length - 1] ?? null;

  if (requested && (!opts.fallbackWhenAfterLatest || !latest || requested.start <= latest.p.end)) {
    return { ...requested, usedFallback: false, requestedLabel: requested.label };
  }

  if (!latest) {
    return requested ? { ...requested, usedFallback: false, requestedLabel: requested.label } : null;
  }

  const end = latest.p.end;
  const start = opts.trailingDays ? addDays(end, -(opts.trailingDays - 1)) : latest.p.start;
  const label = opts.trailingDays ? `${opts.trailingDays} days to ${latest.p.pretty}` : latest.p.pretty;
  return {
    label,
    start,
    end,
    usedFallback: Boolean(requested),
    requestedLabel: requested?.label ?? null,
  };
}

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const safeName = (s: string): string =>
  s.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "") || "report";

const rowHtml = (cells: (string | number)[]): string =>
  `<tr>${cells.map((c, i) => `<td${i > 0 ? ' style="text-align:right"' : ""}>${esc(String(c))}</td>`).join("")}</tr>`;

const headHtml = (cells: string[]): string =>
  `<tr>${cells.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>`;

export function buildLiveProcedureWorkbookHtml(r: LiveProcedureResult): string {
  const indexRows = [
    ["SUMMARY", r.summary],
    ...r.tables.map((t) => [t.name, t.note ?? `${t.rows.length} rows`]),
    ["ASSUMPTIONS", "Data source and limitations"],
  ];
  return `<!doctype html><html><head><meta charset="utf-8" />
<style>body{font-family:Arial,sans-serif;color:#111}h1{font-size:18px}h2{font-size:14px;margin-top:22px}table{border-collapse:collapse;margin:8px 0 18px;width:100%}th,td{border:1px solid #ccc;padding:6px;font-size:12px}th{background:#eef7f0;text-align:left}.muted{color:#666;font-size:11px}.n{text-align:right}</style>
</head><body>
<h1>${esc(r.procedureName)} — ${esc(r.companyName)}</h1>
<p class="muted">Generated ${esc(r.generatedAt)}${r.anchorLabel ? ` · ${esc(r.anchorLabel)}` : ""}</p>
<h2>INDEX</h2><table>${headHtml(["Sheet", "What it carries"])}${indexRows.map(rowHtml).join("")}</table>
<h2>SUMMARY</h2>
<p>${esc(r.summary)}</p>
<table>${headHtml(["Metric", "Value"])}${r.keyResults.map((k) => rowHtml([k.label, k.value])).join("")}</table>
${r.tables.map((t) => `<h2>${esc(t.name)}</h2>${t.note ? `<p class="muted">${esc(t.note)}</p>` : ""}<table>${headHtml(t.columns)}${t.rows.map(rowHtml).join("")}</table>`).join("\n")}
<h2>ASSUMPTIONS</h2><table>${r.assumptions.map((a) => rowHtml([a])).join("")}</table>
</body></html>`;
}

export function buildLiveProcedureMemoHtml(r: LiveProcedureResult): string {
  const first = r.tables[0];
  return `<!doctype html><html><head><meta charset="utf-8" />
<style>body{font-family:Georgia,serif;color:#111;line-height:1.55}h1{font-family:Arial,sans-serif;font-size:22px}h2{font-family:Arial,sans-serif;font-size:13px;text-transform:uppercase;margin-top:20px}table{border-collapse:collapse;width:100%;margin:8px 0 16px}th,td{border:1px solid #ccc;padding:6px;font-size:12px}th{background:#f3f4f6;text-align:left}.muted{color:#666;font-size:11px}</style>
</head><body>
<p class="muted">Prepared by Riko · live from Tally books, read-only</p>
<h1>${esc(r.procedureName)} — ${esc(r.companyName)}</h1>
<p>${esc(r.summary)}</p>
<h2>Key results</h2><table>${r.keyResults.map((k) => rowHtml([k.label, k.value])).join("")}</table>
${first ? `<h2>${esc(first.name)}</h2><table>${headHtml(first.columns)}${first.rows.slice(0, 25).map(rowHtml).join("")}</table>` : ""}
<h2>Assumptions</h2><ul>${r.assumptions.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>
</body></html>`;
}

function downloadBlob(html: string, filename: string, mime: string): string {
  if (blockIfLocked()) return "";
  const blob = new Blob(["\ufeff", html], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  return filename;
}

export function downloadLiveProcedureWorkbook(r: LiveProcedureResult): string {
  const suffix = r.anchorLabel ? `-${safeName(r.anchorLabel)}` : "";
  return downloadBlob(
    buildLiveProcedureWorkbookHtml(r),
    `${safeName(r.companyName)}-${safeName(r.procedureName)}${suffix}.xls`,
    "application/vnd.ms-excel",
  );
}

export function downloadLiveProcedureMemo(r: LiveProcedureResult): string {
  const suffix = r.anchorLabel ? `-${safeName(r.anchorLabel)}` : "";
  return downloadBlob(
    buildLiveProcedureMemoHtml(r),
    `${safeName(r.companyName)}-${safeName(r.procedureName)}${suffix}.doc`,
    "application/msword",
  );
}

export const money = (v: number): string => formatINR(v);
export const percent = (v: number): string => `${Math.round(v)}%`;
export { iso };
