"use client";

/* ═══════════════════════════════════════════════════════════════
   invoice-pdf — render the daybook voucher as a TallyPrime-style
   printable "Tax Invoice" (via jsPDF, A4).

   Layout mirrors Tally's printed invoice: title, a bordered header
   box (seller + buyer on the left, the invoice-meta grid on the
   right), the 7-column line table (Sl · Description · HSN/SAC ·
   Quantity · Rate · per · Amount) with the tax rows and a Total,
   Amount-in-words, a tax summary, and the declaration / signatory
   block.

   Line rows are the REAL posted ledger legs (Description = ledger
   name, Amount = leg amount; the goods-only columns HSN/Qty/Rate/per
   are left blank because the app exposes no per-voucher goods feed).
   Imported dynamically so jsPDF only loads on Download / Share.
   ═══════════════════════════════════════════════════════════════ */

import { jsPDF } from "jspdf";

export interface InvoicePdfParty {
  name: string;
  addr: string[];
  gstin: string;
  stateName: string;
  stateCode: string;
  pan?: string;
}
export interface InvoicePdfItem {
  description: string;
  hsn: string;
  qty: string;
  rate: string;
  per: string;
  amount: number;
}
export interface InvoicePdfTaxRow {
  label: string;
  amount: number;
}
export interface InvoicePdfData {
  title: string;
  invoiceNo: string;
  date: string;
  /** Meta-grid label/value pairs — only cells with data (no blank rows). */
  metaPairs: { label: string; value: string }[];
  termsOfPayment: string;
  reference: string;
  placeOfSupply: string;
  seller: InvoicePdfParty;
  buyer: InvoicePdfParty;
  items: InvoicePdfItem[];
  taxRows: InvoicePdfTaxRow[];
  total: number;
  amountWords: string;
  taxable: number;
  taxTotal: number;
  taxWords: string;
  /** HSN/SAC tax summary: Integrated Tax (igst) OR Central+State Tax (cgst/sgst). */
  taxSummary: {
    hsn: string;
    taxable: number;
    igst: { rate: number; amount: number } | null;
    cgst: { rate: number; amount: number } | null;
    sgst: { rate: number; amount: number } | null;
    totalTax: number;
  };
  bank: { name: string; ac: string; ifsc: string; branch: string };
  note: string;
}

const money = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function buildInvoicePdf(d: InvoicePdfData): jsPDF {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const PW = doc.internal.pageSize.getWidth();
  const M = 26;
  const L = M;
  const R = PW - M;
  const W = R - L;
  doc.setLineWidth(0.6);
  doc.setDrawColor(80);
  const grey = (v: number) => doc.setTextColor(v);
  const t = (s: string | string[], x: number, y: number, opts?: { align?: "left" | "center" | "right"; maxWidth?: number }) =>
    doc.text(s, x, y, opts);

  // ── Title ──
  let y = 32;
  doc.setFont("helvetica", "bold"); doc.setFontSize(11); grey(20);
  t(d.title, PW / 2, y, { align: "center" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(6.5); grey(120);
  t("(ORIGINAL FOR RECIPIENT)", R, y, { align: "right" });
  y += 10;

  // ── Header box: left = seller + buyer, right = meta grid ──
  // Chunk the meta fields 2-per-row FIRST so the box can grow to give the grid
  // comfortable, evenly-spaced rows when many fields are shown (avoids clutter).
  const metaRows: ([string, string, string, string] | [string, string])[] = [];
  for (let i = 0; i < d.metaPairs.length; i += 2) {
    const a = d.metaPairs[i];
    const bb = d.metaPairs[i + 1];
    metaRows.push(bb ? [a.label, a.value, bb.label, bb.value] : [a.label, a.value]);
  }
  const boxTop = y;
  const midX = L + 300;
  // Left column text width. Every seller/buyer line wraps to this, so a long or
  // multi-line Tally address can't spill past the divider or draw on top of the
  // next row. splitTextToSize also breaks embedded newlines into real lines.
  const colW = midX - L - 12;
  const LH = 9.5; // body line height
  const wrap = (s: string): string[] => doc.splitTextToSize(String(s ?? ""), colW);

  // Pre-wrap the variable-length text (measured in the font it renders in) so we
  // can grow the box to fit however many lines it actually takes.
  doc.setFont("helvetica", "normal"); doc.setFontSize(7.5);
  const sellerAddr = d.seller.addr.flatMap(wrap);
  const buyerAddr = d.buyer.addr.flatMap(wrap);
  doc.setFont("helvetica", "bold"); doc.setFontSize(9.5);
  const sellerNameLines = wrap(d.seller.name);
  const buyerNameLines = wrap(d.buyer.name);

  // Block heights from the ACTUAL rendered line counts (name lines are taller).
  const sellerBodyLines = sellerAddr.length + 1 /*gstin*/ + (d.seller.pan ? 1 : 0) + 1 /*state*/;
  const sellerH = Math.max(86, 14 + sellerNameLines.length * 12 + sellerBodyLines * LH + 6);
  const buyerBodyLines = buyerAddr.length + 1 /*gstin*/ + 1 /*state*/;
  const buyerBlockH = 12 + 11 /*label*/ + buyerNameLines.length * 11 + buyerBodyLines * LH + 8;

  // Grow the box so each meta row is ≥27pt AND the (possibly tall) left column
  // fits without overflow.
  const infoH = Math.max(154, metaRows.length * 27, sellerH + buyerBlockH);
  doc.rect(L, boxTop, W, infoH);
  doc.line(midX, boxTop, midX, boxTop + infoH);
  doc.line(L, boxTop + sellerH, midX, boxTop + sellerH);

  // Seller
  let sy = boxTop + 14;
  doc.setFont("helvetica", "bold"); doc.setFontSize(9.5); grey(20);
  for (const nl of sellerNameLines) { t(nl, L + 6, sy); sy += 12; }
  doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); grey(70);
  for (const l of sellerAddr) { t(l, L + 6, sy); sy += LH; }
  t(`GSTIN/UIN: ${d.seller.gstin}`, L + 6, sy); sy += LH;
  if (d.seller.pan) { t(`PAN: ${d.seller.pan}`, L + 6, sy); sy += LH; }
  t(`State Name : ${d.seller.stateName}, Code : ${d.seller.stateCode}`, L + 6, sy);

  // Buyer
  let by = boxTop + sellerH + 12;
  doc.setFont("helvetica", "normal"); doc.setFontSize(6.8); grey(120);
  t("Buyer (Bill to)", L + 6, by); by += 11;
  doc.setFont("helvetica", "bold"); doc.setFontSize(9.5); grey(20);
  for (const nl of buyerNameLines) { t(nl, L + 6, by); by += 11; }
  doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); grey(70);
  for (const l of buyerAddr) { t(l, L + 6, by); by += LH; }
  t(`GSTIN/UIN : ${d.buyer.gstin}`, L + 6, by); by += LH;
  t(`State Name : ${d.buyer.stateName}, Code : ${d.buyer.stateCode}`, L + 6, by);

  // Meta grid (right) — rows fill the (now comfortably-tall) box, evenly spaced,
  // each cell's label + value vertically centered within its row.
  const rowH = infoH / metaRows.length;
  const midX2 = midX + (R - midX) / 2;
  const metaCell = (label: string, val: string, cx: number, cw: number, ry: number) => {
    const midY = ry + rowH / 2;
    doc.setFont("helvetica", "normal"); doc.setFontSize(6.2); grey(120);
    t(label, cx + 4, midY - 4);
    if (val) {
      doc.setFont("helvetica", "bold"); doc.setFontSize(8); grey(25);
      t(val, cx + 4, midY + 6, { maxWidth: cw - 8 });
    }
  };
  metaRows.forEach((row, i) => {
    const ry = boxTop + i * rowH;
    if (i > 0) doc.line(midX, ry, R, ry);
    if (row.length === 4) {
      doc.line(midX2, ry, midX2, ry + rowH);
      metaCell(row[0], row[1], midX, midX2 - midX, ry);
      metaCell(row[2], row[3], midX2, R - midX2, ry);
    } else {
      metaCell(row[0], row[1], midX, R - midX, ry);
    }
  });
  y = boxTop + infoH;

  // ── Line-item table ──
  const cDesc = L + 22, cHsn = L + 232, cQty = L + 300, cRate = L + 372, cPer = L + 432, cAmt = L + 462;
  const headerH = 22;
  doc.setFont("helvetica", "bold"); doc.setFontSize(7); grey(45);
  t("Sl", L + 4, y + 14);
  t("Description of Goods / Services", cDesc + 4, y + 14);
  t("HSN/SAC", cHsn + 4, y + 14);
  t("Quantity", cQty + 4, y + 14);
  t("Rate", cRate + 4, y + 14);
  t("per", cPer + 4, y + 14);
  t("Amount", R - 4, y + 14, { align: "right" });
  const bodyTop = y + headerH;

  // body — real ledger legs as line rows
  let iy = bodyTop + 14;
  doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); grey(25);
  d.items.forEach((it, i) => {
    t(String(i + 1), L + 4, iy);
    const dl = doc.splitTextToSize(it.description, cHsn - cDesc - 8) as string[];
    t(dl, cDesc + 4, iy);
    if (it.hsn) t(it.hsn, cHsn + 4, iy);
    if (it.qty) t(it.qty, cQty + 4, iy);
    if (it.rate) t(it.rate, cRate + 4, iy);
    if (it.per) t(it.per, cPer + 4, iy);
    t(money(it.amount), R - 4, iy, { align: "right" });
    iy += Math.max(1, dl.length) * 11 + 4;
  });
  // sub-total + tax rows (as posted)
  if (d.taxRows.length) {
    iy += 4;
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); grey(40);
    t(money(d.taxable), R - 4, iy, { align: "right" });
    iy += 14;
    doc.setFont("helvetica", "italic"); grey(60);
    for (const tr of d.taxRows) {
      t(tr.label, cRate - 6, iy, { align: "right" });
      t(money(tr.amount), R - 4, iy, { align: "right" });
      iy += 13;
    }
    doc.setFont("helvetica", "normal");
  }
  const bodyBottom = Math.max(iy + 8, bodyTop + 150);

  // borders
  doc.line(L, bodyTop, R, bodyTop);
  for (const cx of [cDesc, cHsn, cQty, cRate, cPer, cAmt]) doc.line(cx, y, cx, bodyBottom);
  doc.rect(L, y, W, bodyBottom - y);

  // Total row
  const totH = 20;
  doc.rect(L, bodyBottom, W, totH);
  doc.line(cAmt, bodyBottom, cAmt, bodyBottom + totH);
  doc.setFont("helvetica", "bold"); doc.setFontSize(9); grey(20);
  t("Total", cDesc + 4, bodyBottom + 14);
  t(`Rs. ${money(d.total)}`, R - 4, bodyBottom + 14, { align: "right" });
  y = bodyBottom + totH;

  // ── Amount chargeable (in words) ──
  const awH = 28;
  doc.rect(L, y, W, awH);
  doc.setFont("helvetica", "normal"); doc.setFontSize(6.8); grey(120);
  t("Amount Chargeable (in words)", L + 6, y + 10);
  t("E. & O.E", R - 6, y + 10, { align: "right" });
  doc.setFont("helvetica", "bold"); doc.setFontSize(8.5); grey(25);
  t(d.amountWords, L + 6, y + 22, { maxWidth: W - 12 });
  y += awH;

  // ── Tax summary: one "Integrated Tax" column for IGST, or separate "Central
  //    Tax" + "State Tax" columns for CGST/SGST — a standard GST invoice. (No
  //    HSN/SAC column.)
  const ts = d.taxSummary;
  if (ts && ts.totalTax > 0) {
    const isIgst = !!ts.igst;
    // leaf-column right edges as fractions of the table width (Taxable | tax… | Total)
    const fr = isIgst ? [0.34, 0.54, 0.74, 1.0] : [0.26, 0.4, 0.56, 0.7, 0.86, 1.0];
    const X = [L, ...fr.map((f) => L + f * W)];
    const n = fr.length; // number of leaf columns
    const headH = 24, rowH = 16, totH = 16;
    const bottom = y + headH + rowH + totH;
    doc.rect(L, y, W, headH + rowH + totH);
    // Internal Rate|Amount separators (inside a tax group) start BELOW the group
    // header split so they don't slice the group label; others run full height.
    const innerSep = isIgst ? new Set([2]) : new Set([2, 4]);
    for (let i = 1; i < n; i++) doc.line(X[i], innerSep.has(i) ? y + headH / 2 : y, X[i], bottom);
    doc.line(L, y + headH, R, y + headH);
    doc.line(L, y + headH + rowH, R, y + headH + rowH);
    // split the header only across the tax-group columns (after Taxable … before Total)
    doc.line(X[1], y + headH / 2, X[n - 1], y + headH / 2);
    const ctr = (s: string, x0: number, x1: number, yy: number) => t(s, (x0 + x1) / 2, yy, { align: "center" });

    doc.setFont("helvetica", "bold"); doc.setFontSize(6.6); grey(70);
    ctr("Taxable Value", X[0], X[1], y + headH / 2 + 2);
    ctr("Total Tax Amount", X[n - 1], X[n], y + headH / 2 + 2);
    if (isIgst) {
      ctr("Integrated Tax", X[1], X[3], y + 9);
      ctr("Rate", X[1], X[2], y + headH - 4);
      ctr("Amount", X[2], X[3], y + headH - 4);
    } else {
      ctr("Central Tax", X[1], X[3], y + 9);
      ctr("State Tax", X[3], X[5], y + 9);
      ctr("Rate", X[1], X[2], y + headH - 4);
      ctr("Amount", X[2], X[3], y + headH - 4);
      ctr("Rate", X[3], X[4], y + headH - 4);
      ctr("Amount", X[4], X[5], y + headH - 4);
    }

    // data row
    const dY = y + headH + 11;
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); grey(30);
    t(money(ts.taxable), X[1] - 4, dY, { align: "right" });
    if (isIgst && ts.igst) {
      t(`${ts.igst.rate}%`, X[2] - 4, dY, { align: "right" });
      t(money(ts.igst.amount), X[3] - 4, dY, { align: "right" });
    } else {
      if (ts.cgst) { t(`${ts.cgst.rate}%`, X[2] - 4, dY, { align: "right" }); t(money(ts.cgst.amount), X[3] - 4, dY, { align: "right" }); }
      if (ts.sgst) { t(`${ts.sgst.rate}%`, X[4] - 4, dY, { align: "right" }); t(money(ts.sgst.amount), X[5] - 4, dY, { align: "right" }); }
    }
    t(money(ts.totalTax), R - 4, dY, { align: "right" });

    // total row
    const tY = y + headH + rowH + 11;
    doc.setFont("helvetica", "bold"); doc.setFontSize(8); grey(25);
    t("Total", L + 4, tY);
    t(money(ts.totalTax), R - 4, tY, { align: "right" });
    y = bottom;

    doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); grey(90);
    t(`Tax Amount (in words): ${d.taxWords}`, L + 6, y + 12);
    y += 20;
  }

  // ── Declaration + bank + signatory ──
  const decH = 74;
  doc.rect(L, y, W, decH);
  doc.line(midX, y, midX, y + decH);
  doc.setFont("helvetica", "bold"); doc.setFontSize(6.8); grey(120);
  t("Declaration", L + 6, y + 12);
  doc.setFont("helvetica", "normal"); doc.setFontSize(7.3); grey(70);
  const decl = doc.splitTextToSize(
    "We declare that this invoice shows the actual price of the goods/services described and that all particulars are true and correct.",
    midX - L - 12,
  ) as string[];
  t(decl, L + 6, y + 23);
  doc.setFontSize(6.8); grey(120);
  t("Company's Bank Details", L + 6, y + 54);
  doc.setFontSize(7.3); grey(70);
  t(`Bank: ${d.bank.name}  ·  A/c: ${d.bank.ac}`, L + 6, y + 64);
  t(`IFSC: ${d.bank.ifsc}  ·  ${d.bank.branch}`, L + 6, y + 72);

  doc.setFont("helvetica", "bold"); doc.setFontSize(8.5); grey(25);
  t(`for ${d.seller.name}`, R - 6, y + 14, { align: "right" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); grey(120);
  t("Authorised Signatory", R - 6, y + decH - 8, { align: "right" });
  y += decH;

  // Footer note
  doc.setFont("helvetica", "normal"); doc.setFontSize(6.8); grey(150);
  const noteLines = doc.splitTextToSize(d.note, W) as string[];
  t(noteLines, L, y + 10);
  y += 10 + noteLines.length * 8.5 + 6;
  doc.setFontSize(7); grey(120);
  t("This is a Computer Generated Invoice", PW / 2, y, { align: "center" });

  // Branding watermark
  y += 14;
  doc.setFont("helvetica", "bold"); doc.setFontSize(8.5); doc.setTextColor(22, 163, 74);
  t("Created by RikoAI", PW / 2, y, { align: "center" });

  return doc;
}
