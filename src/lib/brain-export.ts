"use client";

/* ═══════════════════════════════════════════════════════════════
   brain-export — turn a live chat answer into a REAL downloadable
   file. "make a spreadsheet of this" → .xls; "create a document of
   this" → .doc. Built from the answer Riko already gave (its tables +
   insights), so the file carries the same verified live figures —
   nothing re-computed, nothing invented. Same HTML-blob technique as
   mis-live / cash-runway-live, so no extra dependency and the files
   open in Excel / Word.
   ═══════════════════════════════════════════════════════════════ */

import type { BrainResultDetail } from "@/components/ui/brain-visuals";
import { blockIfLocked } from "./subscription-lock";

/** Did the user ask to export the PRIOR answer, and in which format?
 *  Needs an export verb + a format noun. "create a sales invoice" / "make a
 *  journal entry" carry no format noun, so they never match. The format noun
 *  fires the export when the user either references the prior answer ("of
 *  this / the table") OR just issues a short bare command ("make a
 *  spreadsheet"). A longer request that names a fresh subject ("make a
 *  spreadsheet of last year's sales by region") is a NEW question — it falls
 *  through to the brain instead of re-exporting the last answer.
 *
 *  The send handler runs this AFTER the procedure / post / voucher gates, so
 *  an explicit "generate MIS report" still launches the procedure. */
export function detectExportIntent(text: string): "xlsx" | "docx" | null {
  const q = text.toLowerCase().trim();
  const verb =
    /\b(create|make|build|generate|export|download|give me|turn|save|convert|prepare|put)\b/.test(q) ||
    /\bcan you (create|make|export|generate|build|turn|give|prepare|save)\b/.test(q);
  if (!verb) return null;
  const fmt: "xlsx" | "docx" | null = /\b(spreadsheet|excel|xlsx?|sheet|workbook|csv)\b/.test(q)
    ? "xlsx"
    : /\b(document|docx?|word|memo|write[- ]?up|letter|pdf)\b/.test(q)
      ? "docx"
      : null;
  if (!fmt) return null;
  const ref = /\b(this|that|it|above|these|those|the (data|numbers?|table|list|result|answer|report|chart|breakdown|figures?))\b/.test(q);
  const words = q.split(/\s+/).filter(Boolean).length;
  return ref || words <= 6 ? fmt : null;
}

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Strip the small markdown subset the brain emits from a cell/line. */
const stripMd = (s: string): string =>
  s.replace(/\*\*/g, "").replace(/\[KB:[^\]]+\]/g, "").replace(/_([^_]+)_/g, "$1").trim();

interface MdTable {
  headers: string[];
  rows: string[][];
}

/** Pull every pipe-table out of the answer markdown, formatted values
 *  intact (the brain already formatted ₹ as ₹1.53Cr etc.). */
function parseMarkdownTables(md: string): MdTable[] {
  const lines = md.split("\n");
  const out: MdTable[] = [];
  const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => stripMd(c.trim()));
  let i = 0;
  while (i < lines.length) {
    if (lines[i].trim().startsWith("|")) {
      const block: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        block.push(lines[i]);
        i++;
      }
      if (block.length >= 2) {
        const headers = cells(block[0]);
        const rows = block
          .slice(1)
          .filter((l) => !/^\s*\|?[\s:|\-]+\|?\s*$/.test(l)) // drop the |---| separator
          .map(cells);
        out.push({ headers, rows });
      }
    } else {
      i++;
    }
  }
  return out;
}

function tablesHtml(tables: MdTable[]): string {
  return tables
    .map(
      (t) =>
        `<table border="1" cellpadding="5" style="border-collapse:collapse;font-size:10pt;margin:6px 0"><tr>${t.headers
          .map((h) => `<th style="background:#f0f0f0;text-align:left">${esc(h)}</th>`)
          .join("")}</tr>${t.rows
          .map(
            (row) =>
              `<tr>${row
                .map((c, ci) => `<td${ci > 0 ? ' style="text-align:right"' : ""}>${esc(c)}</td>`)
                .join("")}</tr>`,
          )
          .join("")}</table>`,
    )
    .join("<br/>");
}

interface AnswerRow {
  kind: "section" | "metric" | "note";
  a: string;
  b?: string;
}

/** Structure an answer that carries NO pipe-table into spreadsheet rows:
 *  section titles → full-width bold rows, short "Label: value" bullets →
 *  Metric|Value rows (the number lands in its own cell), longer prose →
 *  note rows. Turns a bulleted answer into a real spreadsheet instead of
 *  one cell of text. */
function answerToRows(md: string): AnswerRow[] {
  const rows: AnswerRow[] = [];
  for (const raw of md.split("\n")) {
    const l = raw.trim();
    if (!l || l.startsWith("|") || /^-{3,}$/.test(l)) continue;
    const isBullet = /^[-*•]\s+/.test(l);
    const body = stripMd(l.replace(/^[-*•]\s+/, "").replace(/^#{1,6}\s+/, ""));
    if (!body) continue;
    // Short "Label: value" carrying a number → a metric row.
    const kv = body.match(/^([^:]{1,44}):\s*(.{1,52})$/);
    if (kv && body.length <= 90 && /[\d₹%]/.test(kv[2])) {
      rows.push({ kind: "metric", a: kv[1].trim(), b: kv[2].trim() });
      continue;
    }
    // A short non-bullet line with no sentence punctuation → section header.
    if (!isBullet && body.length <= 56 && !/[.!?]$/.test(body)) {
      rows.push({ kind: "section", a: body });
      continue;
    }
    rows.push({ kind: "note", a: body });
  }
  return rows;
}

function answerRowsHtml(rows: AnswerRow[]): string {
  const hasMetric = rows.some((r) => r.kind === "metric");
  const cols = hasMetric ? 2 : 1;
  const header = hasMetric
    ? `<tr><th style="background:#f0f0f0;text-align:left">Metric</th><th style="background:#f0f0f0;text-align:left">Value</th></tr>`
    : "";
  const body = rows
    .map((r) =>
      r.kind === "metric"
        ? `<tr><td>${esc(r.a)}</td><td style="text-align:right">${esc(r.b ?? "")}</td></tr>`
        : r.kind === "section"
          ? `<tr><td colspan="${cols}" style="font-weight:bold;background:#f0f0f0">${esc(r.a)}</td></tr>`
          : `<tr><td colspan="${cols}" style="color:#444">${esc(r.a)}</td></tr>`,
    )
    .join("");
  return `<table border="1" cellpadding="5" style="border-collapse:collapse;font-size:10pt;margin:6px 0">${header}${body}</table>`;
}

/** The workbook: tables (verbatim from the answer) when present, otherwise
 *  the answer structured into Metric/Value rows, plus a "What this means"
 *  block from the code-computed insights. */
export function buildBrainWorkbookHtml(r: BrainResultDetail): string {
  const tables = parseMarkdownTables(r.answer);
  // Append the code-computed insights only for TABLE answers — a prose
  // answer's structured rows already carry its "what this means" notes, so
  // adding the insights block there would duplicate them.
  const insightsBlock =
    tables.length && r.insights.length
      ? `<h2 style="font-size:12pt">What this means</h2><table border="1" cellpadding="5" style="border-collapse:collapse;font-size:10pt">${r.insights
          .map((i) => `<tr><td>${esc(i.text)}</td></tr>`)
          .join("")}</table>`
      : "";
  const body = tables.length ? tablesHtml(tables) : answerRowsHtml(answerToRows(r.answer));
  return `<html><head><meta charset="utf-8"></head><body style="font-family:Calibri,Arial,sans-serif;color:#111827;padding:16px">
<div style="text-align:center;border-bottom:1px solid #e5e7eb;padding-bottom:12px;margin-bottom:14px">
  <div style="font-size:8.5pt;letter-spacing:2px;text-transform:uppercase;color:#9ca3af">Riko · Spreadsheet</div>
  <div style="font-size:15pt;font-weight:bold;color:#111827;margin-top:2px">${esc(r.question)}</div>
  <span style="display:inline-block;font-size:8pt;font-weight:bold;padding:2px 9px;border-radius:999px;color:#15803d;background:#dcfce7;margin-top:6px">Live from your Tally · read-only · ${r.deterministic ? "straight from your data" : "figures verified"}</span>
</div>
${body}
${insightsBlock}
<p style="color:#9ca3af;font-size:8.5pt;margin-top:14px">Exported from Riko · reviewer required before you rely on it.</p>
</body></html>`;
}

/** The document: the answer rendered as a Word-openable memo (headings,
 *  paragraphs, the insight bullets the answer already carries) + its
 *  tables. */
export function buildBrainDocHtml(r: BrainResultDetail): string {
  const tables = parseMarkdownTables(r.answer);
  const prose = r.answer
    .split("\n")
    .filter((l) => !l.trim().startsWith("|")) // tables rendered separately
    .map((raw) => {
      const l = raw.trim();
      if (!l) return "";
      if (/^#{2,4}\s/.test(l)) return `<h2>${esc(stripMd(l.replace(/^#{2,4}\s/, "")))}</h2>`;
      if (/^[-*•]\s/.test(l)) return `<p style="margin:2px 0 2px 16px">• ${esc(stripMd(l.replace(/^[-*•]\s/, "")))}</p>`;
      if (/^_.*_$/.test(l)) return `<p style="color:#666;font-style:italic;font-size:9.5pt">${esc(stripMd(l))}</p>`;
      if (/^-{3,}$/.test(l)) return "<hr/>";
      return `<p>${esc(stripMd(l))}</p>`;
    })
    .filter(Boolean)
    .join("\n");
  return `<html><head><meta charset="utf-8"><style>
  body { font-family: Georgia, 'Times New Roman', serif; color:#222; line-height:1.65; padding:24px; max-width:760px; margin:0 auto; }
  h1 { font-size:18pt; font-family:'DM Sans',Arial,sans-serif; margin:2px 0 0; } h2 { font-size:12.5pt; margin-top:16px; font-family:'DM Sans',Arial,sans-serif; }
  table { border-collapse:collapse; width:100%; font-size:10pt; margin:8px 0; }
  th,td { border:1px solid #bbb; padding:5px 8px; } th { background:#f0f0f0; text-align:left; }
  .riko-eyebrow { font-size:8.5pt; letter-spacing:2px; text-transform:uppercase; color:#9ca3af; font-family:'DM Sans',Arial,sans-serif; }
  .riko-badge { display:inline-block; font-size:8pt; font-weight:bold; padding:2px 9px; border-radius:999px; color:#15803d; background:#dcfce7; font-family:'DM Sans',Arial,sans-serif; }
  .riko-rule { border:none; border-top:1px solid #e5e7eb; margin:14px 0; }
</style></head><body>
<div class="riko-eyebrow">Riko · Document</div>
<h1>${esc(r.question)}</h1>
<p style="margin-top:6px"><span class="riko-badge">Live from your Tally · read-only · ${r.deterministic ? "straight from your data" : "figures verified"}</span></p>
<hr class="riko-rule"/>
${prose}
${tables.length ? `<h2>Detail</h2>${tablesHtml(tables)}` : ""}
<hr class="riko-rule"/>
<p style="font-size:11pt">— Riko</p>
<p style="color:#9ca3af;font-size:9pt">Prepared from your live read-only Tally books · reviewer required before you rely on it.</p>
</body></html>`;
}

function downloadHtmlBlob(html: string, filename: string, mime: string): string {
  if (blockIfLocked()) return "";
  const blob = new Blob(["﻿", html], { type: mime });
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

const fnamePart = (s: string): string =>
  s.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "riko-answer";

/** Generate + download the prior answer as a real .xls / .doc. Returns
 *  the filename for the chat confirmation. */
export function downloadBrainExport(r: BrainResultDetail, format: "xlsx" | "docx"): string {
  return format === "xlsx"
    ? downloadHtmlBlob(buildBrainWorkbookHtml(r), `${fnamePart(r.question)}.xls`, "application/vnd.ms-excel")
    : downloadHtmlBlob(buildBrainDocHtml(r), `${fnamePart(r.question)}.doc`, "application/msword");
}
