"use client";

/* ═══════════════════════════════════════════════════════════════
   Chart / table export helpers — charts + full tables to PDF, share
   ═══════════════════════════════════════════════════════════════
   Used by ResultPanel's header icons. Charts (HTML bar charts, SVG
   line/donut charts, and echarts canvases) are rasterized uniformly
   with html2canvas; tables are drawn as a jsPDF grid. Both libs are
   dynamically imported so they only load when the user exports.
   ═══════════════════════════════════════════════════════════════ */

import { blockIfLocked } from "@/lib/subscription-lock";

/** Resolve a CSS custom property to a concrete color off the document root. */
function resolveCssVar(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/** Rasterize a DOM element (HTML, SVG or canvas — any mix) to a PNG via
 *  html2canvas. Unlike the svg-only path, this captures our HTML bar charts too
 *  and resolves CSS variables through getComputedStyle, so theme colors are
 *  correct. */
async function elementToPng(
  el: HTMLElement,
  bg: string
): Promise<{ dataUrl: string; w: number; h: number } | null> {
  try {
    const html2canvas = (await import("html2canvas")).default;
    const canvas = await html2canvas(el, {
      backgroundColor: bg,
      scale: 2,
      logging: false,
      useCORS: true,
      // html2canvas crops the tails of descenders (g/p/y/q/j) on any element
      // that clips overflow. Our chart labels use `truncate` (overflow:hidden),
      // so their bottoms get cut. overflow clips to the PADDING edge, so adding a
      // little bottom padding to each clipped text node reveals the descenders
      // while keeping the horizontal ellipsis intact. Done in the CLONE only —
      // the on-screen chart is untouched. (line-height doesn't help: the labels
      // already inherit 1.5, and html2canvas still crops at that.)
      onclone: (_doc: Document, clone: HTMLElement) => {
        clone.querySelectorAll<HTMLElement>("*").forEach((n) => {
          if (n.children.length === 0 && n.textContent && n.textContent.trim()) {
            if (getComputedStyle(n).overflowY !== "visible") n.style.paddingBottom = "0.2em";
          }
        });
      },
    });
    if (!canvas.width || !canvas.height) return null;
    return { dataUrl: canvas.toDataURL("image/png"), w: canvas.width, h: canvas.height };
  } catch {
    return null;
  }
}

/** Download EVERY chart inside `container` as a single multi-page PDF — one
 *  chart per page, scaled to fit an A4 page. Returns false if no chart found.
 *  Each chart is wrapped in `[data-chart-export]` (see BrainVisualStack) and
 *  rasterized with html2canvas so HTML bar charts, SVG charts and echarts
 *  canvases all export uniformly. Falls back to rasterizing the whole container
 *  when it holds a chart but no per-chart markers (legacy demo renderers).
 *  jsPDF is dynamically imported so it only loads when the user exports. */
export async function downloadChartsAsPdf(
  container: Element | null,
  filename: string,
  title?: string
): Promise<boolean> {
  if (!container) return false;
  let targets = Array.from(container.querySelectorAll<HTMLElement>("[data-chart-export]"));
  if (!targets.length) {
    // Legacy renderers have no markers — rasterize the whole view if it has any
    // chart-like node at all, so those exports still work.
    if (container.querySelector("canvas, svg")) targets = [container as HTMLElement];
  }
  if (!targets.length) return false;

  const bg = resolveCssVar("--bg-surface", "#ffffff");
  const imgs: { dataUrl: string; w: number; h: number; title?: string }[] = [];
  for (const el of targets) {
    const img = await elementToPng(el, bg);
    if (img) imgs.push({ ...img, title: el.getAttribute("data-chart-title") ?? undefined });
  }
  if (!imgs.length) return false;

  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "a4", orientation: "portrait" });
  const PW = doc.internal.pageSize.getWidth();
  const PH = doc.internal.pageSize.getHeight();
  const M = 32;
  const availW = PW - M * 2;

  imgs.forEach((img, i) => {
    if (i > 0) doc.addPage();
    let y = M;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(30);
    if (title) { doc.text(pdfSafe(title), M, y); y += 12; }
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(110);
    const caption = img.title ? `${pdfSafe(img.title)} · ${i + 1} of ${imgs.length}` : `Chart ${i + 1} of ${imgs.length}`;
    doc.text(caption, M, y + 6);
    y += 18;

    // Fit the chart within the remaining page box, preserving aspect ratio.
    const maxH = PH - y - M;
    const ratio = img.h / img.w;
    let w = availW;
    let h = w * ratio;
    if (h > maxH) { h = maxH; w = h / ratio; }
    const x = M + (availW - w) / 2;
    doc.addImage(img.dataUrl, "PNG", x, y, w, h);
  });

  if (blockIfLocked()) return false;
  doc.save(filename);
  return true;
}

/** jsPDF's standard Helvetica is WinAnsi-encoded and has NO rupee glyph (₹,
 *  U+20B9) — it renders as a blank/garbage box. Swap it for "Rs " (the same
 *  choice invoice-pdf.ts makes), and drop any other non-latin1 char that the
 *  base font can't draw so amounts and text stay legible. */
function pdfSafe(s: string): string {
  return String(s ?? "")
    .replace(/₹\s?/g, "Rs ")
    .replace(/[^\x00-\xff]/g, "");
}

/** True for a cell that reads as a number/amount, so it can be right-aligned. */
function looksNumeric(s: string): boolean {
  return /\d/.test(s) && /^(rs\.?\s*)?[-–—]?[\d,.\s]+[a-z%]{0,3}$/i.test(s.trim());
}

/** Render a jsPDF grid for one table (header + rows) with wrapping and page
 *  breaks. Returns the y-offset after the table. `doc` and layout constants are
 *  supplied by the caller so several tables share one document.
 *
 *  Column widths: each column gets an EQUAL share of the page width, except a
 *  column whose content is narrower than its share keeps only what it needs and
 *  donates the surplus to the columns that need more (which split it evenly).
 *  Anything still too wide wraps onto multiple lines. */
function drawTablePdf(
  doc: import("jspdf").jsPDF,
  table: { title: string; columns: string[]; rows: string[][] },
  layout: { M: number; availW: number; PH: number; startY: number }
): number {
  const { M, availW, PH } = layout;
  const FS = 7.5;
  const LH = 10; // line height
  const PAD = 4;
  // Sanitize once so widths, wrapping and drawing all agree on the text.
  const columns = table.columns.map(pdfSafe);
  const rows = table.rows.map((r) => r.map(pdfSafe));
  const numericCol = columns.map((_, j) => rows.length > 0 && rows.every((r) => !r[j] || looksNumeric(r[j])));
  const cols = columns.length || 1;

  // Equal share, then let narrow columns shrink and hand their surplus to the
  // columns that overflow their share (split evenly among them).
  doc.setFontSize(FS);
  const equalW = availW / cols;
  const contentW = columns.map((c, j) => {
    let max = doc.getTextWidth(c);
    for (const r of rows) max = Math.max(max, doc.getTextWidth(r[j] ?? ""));
    return max + PAD * 2;
  });
  const isNarrow = contentW.map((w) => w <= equalW);
  const usedByNarrow = contentW.reduce((s, w, j) => s + (isNarrow[j] ? w : 0), 0);
  const wideCount = isNarrow.filter((n) => !n).length;
  const wideW = wideCount ? (availW - usedByNarrow) / wideCount : 0;
  const widths = contentW.map((w, j) => (isNarrow[j] ? w : wideW));
  const totalW = widths.reduce((s, w) => s + w, 0);

  const wrap = (s: string, w: number): string[] => doc.splitTextToSize(String(s ?? ""), Math.max(8, w - PAD * 2));

  let y = layout.startY;
  const drawRow = (cells: string[], bold: boolean, fill?: boolean) => {
    const wrapped = cells.map((c, j) => wrap(c, widths[j]));
    const lines = Math.max(1, ...wrapped.map((w) => w.length));
    const rowH = lines * LH + PAD * 2;
    // Page break — reprint the header on the new page.
    if (y + rowH > PH - M) {
      doc.addPage();
      y = M;
      drawRow(columns, true, true);
    }
    if (fill) {
      doc.setFillColor(238, 240, 243);
      doc.rect(M, y, totalW, rowH, "F");
    }
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setTextColor(bold ? 30 : 60);
    let x = M;
    wrapped.forEach((wl, j) => {
      // Right-align numeric columns (amounts read better flush-right); headers
      // of numeric columns align right too so they sit over their figures.
      const alignRight = numericCol[j];
      wl.forEach((line, li) => {
        const ty = y + PAD + LH * (li + 1) - 2;
        if (alignRight) doc.text(line, x + widths[j] - PAD, ty, { align: "right" });
        else doc.text(line, x + PAD, ty);
      });
      x += widths[j];
    });
    // Bottom border for the row.
    doc.setDrawColor(222);
    doc.setLineWidth(0.4);
    doc.line(M, y + rowH, M + totalW, y + rowH);
    y += rowH;
  };

  // Title above the grid.
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(30);
  if (y + 24 > PH - M) {
    doc.addPage();
    y = M;
  }
  doc.text(pdfSafe(table.title), M, y + 4);
  y += 16;
  doc.setFontSize(7.5);
  doc.setTextColor(130);
  doc.text(`${rows.length} row${rows.length === 1 ? "" : "s"}`, M, y);
  y += 8;

  drawRow(columns, true, true);
  doc.setFontSize(FS);
  for (const r of rows) drawRow(r, false);
  return y;
}

/** Download the FULL (untruncated) tables as a single multi-page PDF. Returns
 *  false when there are no tables. Used by the side panel's "Table PDF" button. */
export async function downloadTableAsPdf(
  tables: { title: string; columns: string[]; rows: string[][] }[],
  filename: string
): Promise<boolean> {
  const nonEmpty = tables.filter((t) => t.columns.length && t.rows.length);
  if (!nonEmpty.length) return false;

  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "a4", orientation: "portrait" });
  const PW = doc.internal.pageSize.getWidth();
  const PH = doc.internal.pageSize.getHeight();
  const M = 32;
  const availW = PW - M * 2;

  let y = M;
  nonEmpty.forEach((table, i) => {
    if (i > 0) y += 18; // gap between tables
    y = drawTablePdf(doc, table, { M, availW, PH, startY: y });
  });

  if (blockIfLocked()) return false;
  doc.save(filename);
  return true;
}

/** Open WhatsApp web/native with a prepared greeting. In a real
 *  product this would attach an image; WhatsApp's URL scheme doesn't
 *  support direct image attachment, so we open with text. The user can
 *  paste the downloaded PNG after. */
export function shareToWhatsApp(message: string) {
  if (blockIfLocked()) return;
  const encoded = encodeURIComponent(message);
  // wa.me works on both web and native (deeplinks into the app on mobile)
  const url = `https://wa.me/?text=${encoded}`;
  window.open(url, "_blank", "noopener,noreferrer");
}

/** Compose a filename-safe slug from an intent label. */
export function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
