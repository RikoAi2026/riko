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
  const boxTop = y;
  const infoH = 154;
  const sellerH = 86;
  const midX = L + 300;
  doc.rect(L, boxTop, W, infoH);
  doc.line(midX, boxTop, midX, boxTop + infoH);
  doc.line(L, boxTop + sellerH, midX, boxTop + sellerH);

  // Seller
  let sy = boxTop + 14;
  doc.setFont("helvetica", "bold"); doc.setFontSize(9.5); grey(20);
  t(d.seller.name, L + 6, sy); sy += 12;
  doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); grey(70);
  for (const l of d.seller.addr) { t(l, L + 6, sy); sy += 9.5; }
  t(`GSTIN/UIN: ${d.seller.gstin}`, L + 6, sy); sy += 9.5;
  t(`State Name : ${d.seller.stateName}, Code : ${d.seller.stateCode}`, L + 6, sy);

  // Buyer
  let by = boxTop + sellerH + 12;
  doc.setFont("helvetica", "normal"); doc.setFontSize(6.8); grey(120);
  t("Buyer (Bill to)", L + 6, by); by += 11;
  doc.setFont("helvetica", "bold"); doc.setFontSize(9.5); grey(20);
  t(d.buyer.name, L + 6, by); by += 11;
  doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); grey(70);
  for (const l of d.buyer.addr) { t(l, L + 6, by); by += 9.5; }
  t(`GSTIN/UIN : ${d.buyer.gstin}`, L + 6, by); by += 9.5;
  t(`State Name : ${d.buyer.stateName}, Code : ${d.buyer.stateCode}`, L + 6, by);

  // Meta grid (right)
  const metaRows: ([string, string, string, string] | [string, string])[] = [
    ["Invoice No.", d.invoiceNo, "Dated", d.date],
    ["Delivery Note", "", "Mode/Terms of Payment", d.termsOfPayment],
    ["Reference No. & Date", d.reference, "Other References", ""],
    ["Buyer's Order No.", "", "Dated", ""],
    ["Dispatch Doc No.", "", "Delivery Note Date", ""],
    ["Dispatched through", "", "Destination", d.placeOfSupply],
    ["Terms of Delivery", ""],
  ];
  const rowH = infoH / metaRows.length;
  const midX2 = midX + (R - midX) / 2;
  const metaCell = (label: string, val: string, cx: number, cw: number, ry: number) => {
    doc.setFont("helvetica", "normal"); doc.setFontSize(6.2); grey(120);
    t(label, cx + 4, ry + 8);
    if (val) {
      doc.setFont("helvetica", "bold"); doc.setFontSize(8); grey(25);
      t(val, cx + 4, ry + 17, { maxWidth: cw - 8 });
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

  // ── Tax summary ──
  if (d.taxRows.length) {
    const sTaxable = L + 250, sTax = L + 400;
    doc.rect(L, y, W, 20);
    doc.line(sTaxable, y, sTaxable, y + 20);
    doc.line(sTax, y, sTax, y + 20);
    doc.setFont("helvetica", "bold"); doc.setFontSize(6.8); grey(70);
    t("HSN/SAC", L + 6, y + 13);
    t("Taxable Value", sTaxable + 6, y + 13);
    t("Total Tax Amount", R - 6, y + 13, { align: "right" });
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); grey(30);
    doc.rect(L, y + 20, W, 18);
    doc.line(sTaxable, y + 20, sTaxable, y + 38);
    doc.line(sTax, y + 20, sTax, y + 38);
    t("—", L + 6, y + 32);
    t(money(d.taxable), sTaxable + 6, y + 32);
    t(money(d.taxTotal), R - 6, y + 32, { align: "right" });
    y += 38;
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

  return doc;
}
