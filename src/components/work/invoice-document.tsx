"use client";

/* ═══════════════════════════════════════════════════════════════
   InvoiceDocument — a GST tax-invoice rendered as a document (the
   "output like an invoice will be a PDF" half of Addendum M). Sales
   and Purchase vouchers produce this; receipt / payment / journal /
   contra produce a ledger entry card instead.

   Honesty: this is a PREVIEW of a draft tax invoice. Nothing is filed
   or issued, and Riko reads Tally today (write-back is a labelled
   preview). The "Post to Tally" path stages the matching voucher into
   the Entries review queue for the correct approver.
   ═══════════════════════════════════════════════════════════════ */

import type { Job } from "@/lib/procedures";
import type { LedgerImpact } from "@/lib/data";
import { FileText, Landmark, ShieldCheck } from "lucide-react";

interface InvoiceLine {
  description: string;
  hsn: string;
  qty: number;
  rate: number; // per unit, exclusive of GST
}

export interface InvoiceData {
  kind: "sales" | "purchase";
  invoiceNo: string;
  date: string; // display string
  seller: { name: string; gstin: string; address: string; state: string };
  buyer: { name: string; gstin: string; address: string; state: string };
  placeOfSupply: string;
  lines: InvoiceLine[];
  gstRate: number; // e.g. 18 (split CGST/SGST when intra-state)
  intraState: boolean;
  bank?: { name: string; account: string; ifsc: string };
  terms?: string;
}

/* A realistic Bandra Soap → Nykaa intra-state sales invoice. Used as
   the default when the pane opens a pdf deliverable without bespoke
   data plumbed through. */
const DEFAULT_INVOICE: InvoiceData = {
  kind: "sales",
  invoiceNo: "SV/26-27/0042",
  date: "5 Jun 2026",
  seller: {
    name: "Bandra Soap Pvt Ltd",
    gstin: "27AABCS1234L1Z5",
    address: "Plot 14, Linking Road, Bandra West, Mumbai 400050",
    state: "Maharashtra (27)",
  },
  buyer: {
    name: "Nykaa E-Retail Pvt Ltd",
    gstin: "27AAACN6153K1Z5",
    address: "104 Vesna Udyog Bhavan, Lower Parel, Mumbai 400013",
    state: "Maharashtra (27)",
  },
  placeOfSupply: "Maharashtra (27)",
  gstRate: 18,
  intraState: true,
  lines: [
    { description: "Sandalwood Glow Soap 100g", hsn: "340111", qty: 1200, rate: 150 },
    { description: "Vetiver Body Bar 125g", hsn: "340111", qty: 800, rate: 175 },
    { description: "Rose Attar Face Wash 100ml", hsn: "330499", qty: 600, rate: 220 },
  ],
  bank: {
    name: "HDFC Bank · Bandra West",
    account: "50200012345678",
    ifsc: "HDFC0000123",
  },
  terms: "Payment due in 30 days. Goods once sold are taken back only per return policy.",
};

const inr = (n: number) =>
  "₹" + Math.round(n).toLocaleString("en-IN");
const inr2 = (n: number) =>
  "₹" +
  n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* Number → Indian-system words (lakh/crore), for the invoice total.
   Exported — the LIVE invoice sheet (sales drill chain) reuses it. */
export function amountInWords(n: number): string {
  const rupees = Math.floor(n);
  const ones = [
    "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
    "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
    "Seventeen", "Eighteen", "Nineteen",
  ];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (x: number): string =>
    x < 20 ? ones[x] : `${tens[Math.floor(x / 10)]}${x % 10 ? " " + ones[x % 10] : ""}`;
  const three = (x: number): string =>
    x >= 100
      ? `${ones[Math.floor(x / 100)]} Hundred${x % 100 ? " " + two(x % 100) : ""}`
      : two(x);
  if (rupees === 0) return "Zero Rupees";
  const crore = Math.floor(rupees / 10000000);
  const lakh = Math.floor((rupees % 10000000) / 100000);
  const thousand = Math.floor((rupees % 100000) / 1000);
  const rest = rupees % 1000;
  const parts: string[] = [];
  if (crore) parts.push(`${three(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (rest) parts.push(three(rest));
  return parts.join(" ") + " Rupees only";
}

/* Build the balanced ledger fields for the Sales/Purchase voucher this
   invoice represents, so the pane's "Post to Tally" can stage it into
   the Entries review queue (Addendum M Part A loop). */
export function invoiceEntryFields(data: InvoiceData = DEFAULT_INVOICE) {
  const taxable = data.lines.reduce((s, l) => s + l.qty * l.rate, 0);
  const gst = (taxable * data.gstRate) / 100;
  const half = gst / 2;
  const grand = taxable + gst;
  const isSales = data.kind === "sales";
  const taxLines: LedgerImpact[] = data.intraState
    ? isSales
      ? [
          { ledger: `Output CGST ${data.gstRate / 2}%`, credit: half },
          { ledger: `Output SGST ${data.gstRate / 2}%`, credit: half },
        ]
      : [
          { ledger: `Input CGST ${data.gstRate / 2}%`, debit: half },
          { ledger: `Input SGST ${data.gstRate / 2}%`, debit: half },
        ]
    : [
        isSales
          ? { ledger: `Output IGST ${data.gstRate}%`, credit: gst }
          : { ledger: `Input IGST ${data.gstRate}%`, debit: gst },
      ];
  const ledgerImpact: LedgerImpact[] = isSales
    ? [
        { ledger: `${data.buyer.name} (Debtors)`, debit: grand },
        { ledger: "Sales — D2C", credit: taxable },
        ...taxLines,
      ]
    : [
        { ledger: "Purchases — Raw Material", debit: taxable },
        ...taxLines,
        { ledger: `${data.buyer.name} (Creditors)`, credit: grand },
      ];
  return {
    type: data.kind as "sales" | "purchase",
    amount: grand,
    partyName: data.buyer.name,
    voucherNo: data.invoiceNo,
    particulars: `${isSales ? "Sales" : "Purchase"} invoice ${data.invoiceNo} · ${data.lines.length} line items · place of supply ${data.placeOfSupply}`,
    ledgerImpact,
  };
}

export function InvoiceDocument({
  job,
  data,
}: {
  job?: Job;
  data?: InvoiceData;
}) {
  const inv = data ?? DEFAULT_INVOICE;
  const taxable = inv.lines.reduce((s, l) => s + l.qty * l.rate, 0);
  const gst = (taxable * inv.gstRate) / 100;
  const half = gst / 2;
  const grand = taxable + gst;
  const docLabel = inv.kind === "purchase" ? "PURCHASE BILL" : "TAX INVOICE";

  return (
    <article
      className="max-w-2xl mx-auto p-6 sm:p-8 my-6 rounded"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      {/* Honesty banner */}
      <div
        className="flex items-start gap-2 rounded-md px-3 py-2 mb-5"
        style={{
          background: "color-mix(in srgb, var(--orange) 8%, transparent)",
          border: "1px solid color-mix(in srgb, var(--orange) 26%, transparent)",
        }}
      >
        <ShieldCheck size={13} style={{ color: "var(--orange)", flexShrink: 0, marginTop: 1 }} />
        <p className="text-[10.5px] leading-snug" style={{ color: "var(--text-2)" }}>
          Preview · draft {inv.kind} invoice, not yet filed or issued. Riko reads
          Tally today; <strong>Post to Tally</strong> stages the matching voucher in
          Entries for the right approver.
        </p>
      </div>

      {/* Header: seller + doc title */}
      <div className="flex items-start justify-between gap-4 mb-5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 mb-1">
            <FileText size={15} style={{ color: "var(--green)" }} />
            <span
              className="text-[10px] uppercase tracking-wider font-bold"
              style={{ color: "var(--green)" }}
            >
              {docLabel}
            </span>
          </div>
          <h1
            className="text-[17px] font-bold leading-tight"
            style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
          >
            {inv.seller.name}
          </h1>
          <p className="text-[10.5px] mt-0.5 leading-snug" style={{ color: "var(--text-3)" }}>
            {inv.seller.address}
          </p>
          <p className="text-[10.5px] mt-0.5 tabular-nums" style={{ color: "var(--text-2)" }}>
            GSTIN {inv.seller.gstin} · {inv.seller.state}
          </p>
        </div>
        <div className="text-right flex-shrink-0">
          <p className="text-[10px] uppercase tracking-wider" style={{ color: "var(--text-4)" }}>
            Invoice No
          </p>
          <p
            className="text-[13px] font-bold tabular-nums"
            style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
          >
            {inv.invoiceNo}
          </p>
          <p className="text-[10.5px] mt-1.5 tabular-nums" style={{ color: "var(--text-3)" }}>
            {inv.date}
          </p>
        </div>
      </div>

      {/* Bill-to */}
      <div
        className="rounded-md p-3 mb-4"
        style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}
      >
        <p className="text-[9.5px] uppercase tracking-wider font-semibold mb-1" style={{ color: "var(--text-4)" }}>
          {inv.kind === "purchase" ? "Bill from" : "Bill to"}
        </p>
        <p className="text-[12.5px] font-semibold" style={{ color: "var(--text-1)" }}>
          {inv.buyer.name}
        </p>
        <p className="text-[10.5px] mt-0.5" style={{ color: "var(--text-3)" }}>
          {inv.buyer.address}
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-0.5 mt-1">
          <span className="text-[10.5px] tabular-nums" style={{ color: "var(--text-2)" }}>
            GSTIN {inv.buyer.gstin}
          </span>
          <span className="text-[10.5px]" style={{ color: "var(--text-2)" }}>
            Place of supply: {inv.placeOfSupply}
          </span>
        </div>
      </div>

      {/* Line items */}
      <table className="w-full text-[11px]" style={{ borderCollapse: "collapse" }}>
        <thead>
          <tr style={{ color: "var(--text-4)", borderBottom: "1px solid var(--border)" }}>
            <th className="text-left font-medium py-1.5 pr-2">#</th>
            <th className="text-left font-medium py-1.5 pr-2">Description</th>
            <th className="text-right font-medium py-1.5 px-2">HSN</th>
            <th className="text-right font-medium py-1.5 px-2">Qty</th>
            <th className="text-right font-medium py-1.5 px-2">Rate</th>
            <th className="text-right font-medium py-1.5 pl-2">Taxable</th>
          </tr>
        </thead>
        <tbody>
          {inv.lines.map((l, i) => (
            <tr key={i} style={{ borderBottom: "1px solid var(--border)", color: "var(--text-2)" }}>
              <td className="py-1.5 pr-2 tabular-nums">{i + 1}</td>
              <td className="py-1.5 pr-2" style={{ color: "var(--text-1)" }}>{l.description}</td>
              <td className="py-1.5 px-2 text-right tabular-nums">{l.hsn}</td>
              <td className="py-1.5 px-2 text-right tabular-nums">{l.qty.toLocaleString("en-IN")}</td>
              <td className="py-1.5 px-2 text-right tabular-nums">{inr(l.rate)}</td>
              <td className="py-1.5 pl-2 text-right tabular-nums" style={{ color: "var(--text-1)" }}>
                {inr(l.qty * l.rate)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Tax summary */}
      <div className="flex justify-end mt-3">
        <div className="w-full sm:w-72">
          {[
            { label: "Taxable value", value: inr2(taxable) },
            ...(inv.intraState
              ? [
                  { label: `CGST @ ${inv.gstRate / 2}%`, value: inr2(half) },
                  { label: `SGST @ ${inv.gstRate / 2}%`, value: inr2(half) },
                ]
              : [{ label: `IGST @ ${inv.gstRate}%`, value: inr2(gst) }]),
          ].map((row) => (
            <div key={row.label} className="flex items-center justify-between py-1">
              <span className="text-[11px]" style={{ color: "var(--text-3)" }}>{row.label}</span>
              <span className="text-[11.5px] tabular-nums" style={{ color: "var(--text-2)" }}>
                {row.value}
              </span>
            </div>
          ))}
          <div
            className="flex items-center justify-between py-2 mt-1"
            style={{ borderTop: "2px solid var(--border)" }}
          >
            <span className="text-[12px] font-bold" style={{ color: "var(--text-1)" }}>
              Grand total
            </span>
            <span
              className="text-[15px] font-bold tabular-nums"
              style={{ color: "var(--green)", fontFamily: "'Space Grotesk', sans-serif" }}
            >
              {inr2(grand)}
            </span>
          </div>
        </div>
      </div>

      <p className="text-[10.5px] mt-2 italic" style={{ color: "var(--text-3)" }}>
        {amountInWords(grand)}
      </p>

      {/* Footer: bank + terms */}
      <div
        className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-5 pt-4"
        style={{ borderTop: "1px solid var(--border)" }}
      >
        {inv.bank && (
          <div>
            <p className="text-[9.5px] uppercase tracking-wider font-semibold mb-1 flex items-center gap-1" style={{ color: "var(--text-4)" }}>
              <Landmark size={11} /> Bank details
            </p>
            <p className="text-[10.5px]" style={{ color: "var(--text-2)" }}>{inv.bank.name}</p>
            <p className="text-[10.5px] tabular-nums" style={{ color: "var(--text-3)" }}>
              A/C {inv.bank.account} · IFSC {inv.bank.ifsc}
            </p>
          </div>
        )}
        {inv.terms && (
          <div>
            <p className="text-[9.5px] uppercase tracking-wider font-semibold mb-1" style={{ color: "var(--text-4)" }}>
              Terms
            </p>
            <p className="text-[10.5px] leading-snug" style={{ color: "var(--text-3)" }}>
              {inv.terms}
            </p>
          </div>
        )}
      </div>

      <p className="text-[9.5px] mt-4 text-center" style={{ color: "var(--text-4)" }}>
        Computer-generated draft · {job?.client_name ?? inv.seller.name} · prepared by Riko
      </p>
    </article>
  );
}
