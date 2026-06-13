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

/** The workbook: tables (verbatim from the answer) + a "What this means"
 *  block from the code-computed insights. Falls back to the prose when
 *  the answer carried no table. */
export function buildBrainWorkbookHtml(r: BrainResultDetail): string {
  const tables = parseMarkdownTables(r.answer);
  const insightsBlock = r.insights.length
    ? `<h2 style="font-size:12pt">What this means</h2><table border="1" cellpadding="5" style="border-collapse:collapse;font-size:10pt">${r.insights
        .map((i) => `<tr><td>${esc(i.text)}</td></tr>`)
        .join("")}</table>`
    : "";
  const body = tables.length
    ? tablesHtml(tables)
    : `<p style="font-size:10.5pt">${esc(stripMd(r.answer)).replace(/\n+/g, "<br/>").slice(0, 4000)}</p>`;
  return `<html><head><meta charset="utf-8"></head><body style="font-family:Calibri,Arial,sans-serif">
<h1 style="font-size:15pt">${esc(r.question)}</h1>
<p style="color:#666;font-size:9pt">Exported from Riko · live read-only figures from your Tally books · ${r.deterministic ? "straight from your data" : "AI summary, figures verified"} · reviewer required.</p>
${body}
${insightsBlock}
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
  body { font-family: Georgia, 'Times New Roman', serif; color:#222; line-height:1.5; }
  h1 { font-size:17pt; } h2 { font-size:12.5pt; margin-top:16px; }
  table { border-collapse:collapse; width:100%; font-size:10pt; margin:8px 0; }
  th,td { border:1px solid #bbb; padding:5px 8px; } th { background:#f0f0f0; text-align:left; }
</style></head><body>
<h1>${esc(r.question)}</h1>
<p style="color:#555;font-size:9.5pt">Prepared by Riko from your live read-only Tally books · ${r.deterministic ? "straight from your data" : "AI summary, figures verified"} · reviewer required.</p>
${prose}
${tables.length ? `<h2>Detail</h2>${tablesHtml(tables)}` : ""}
</body></html>`;
}

function downloadHtmlBlob(html: string, filename: string, mime: string): string {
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
