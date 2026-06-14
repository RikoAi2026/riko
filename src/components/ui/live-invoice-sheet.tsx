"use client";

/* ═══════════════════════════════════════════════════════════════
   LiveInvoiceSheet — a REAL sales invoice from the migrated books,
   rendered as a tax-invoice document (the end of the Sales drill
   chain: customer → ledger → voucher → this).

   Every number is a function output — nothing is computed here:
   - Header + grand total → get_sales_bills_data_paginated
     (invoice_number, invoice_date, party_name, total_amount —
     total_amount INCLUDES GST, per Tally's voucher amount)
   - Taxable value / COGS / GP / margin → get_order_gross_profit
     (total_sales_amount is NET of GST — the fn's own basis)

   Honest gaps (stated in the document, never improvised):
   - Line items: the catalog has NO sales-voucher line-items fn
     (purchase side has get_purchase_with_inventory_details; the
     sales mirror is missing) → a flagged placeholder, not fake rows.
   - GST split: CGST/SGST/IGST per rate needs a voucher tax fn —
     the GST portion is total − taxable, which we DESCRIBE but do
     not compute into a line.
   - Seller GSTIN/address: not in any fn output → omitted.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { X, FileText, Info, RefreshCw } from "lucide-react";
import { amountInWords } from "@/components/work/invoice-document";
import { fetchVoucherGP, type SalesInvoiceRow, type VoucherGP } from "@/lib/sales-live";
import { fnCite, clientSafe } from "@/lib/feature-flags";

const inr2 = (n: number) =>
  "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function LiveInvoiceSheet({
  cid,
  companyName,
  invoice,
  onClose,
}: {
  cid: number;
  companyName: string;
  invoice: SalesInvoiceRow;
  onClose: () => void;
}) {
  const [gp, setGp] = useState<VoucherGP | null>(null);
  const [gpLoading, setGpLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setGpLoading(true);
    void fetchVoucherGP(cid, invoice.tally_id).then((row) => {
      if (!alive) return;
      setGp(row);
      setGpLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [cid, invoice.tally_id]);

  return (
    <div
      className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center p-0 sm:p-6"
      style={{ background: "rgba(15, 23, 42, 0.45)" }}
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl max-h-[92dvh] overflow-y-auto rounded-t-xl sm:rounded-xl"
        style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sheet bar */}
        <div
          className="sticky top-0 z-10 flex items-center justify-between px-4 py-3"
          style={{ background: "var(--bg-primary)", borderBottom: "1px solid var(--border)" }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <FileText size={14} style={{ color: "var(--green)" }} />
            <p className="text-[12px] font-semibold truncate" style={{ color: "var(--text-1)" }}>
              Invoice {invoice.invoice_number} · voucher #{invoice.tally_id}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md cursor-pointer flex-shrink-0"
            style={{ color: "var(--text-3)" }}
            aria-label="Close invoice"
          >
            <X size={15} />
          </button>
        </div>

        {/* Document */}
        <article className="p-5 sm:p-7">
          <div
            className="flex items-start gap-2 rounded-md px-3 py-2 mb-5"
            style={{
              background: "color-mix(in srgb, var(--green) 7%, transparent)",
              border: "1px solid color-mix(in srgb, var(--green) 24%, transparent)",
            }}
          >
            <Info size={12} style={{ color: "var(--green)", flexShrink: 0, marginTop: 1 }} />
            <p className="text-[10.5px] leading-snug" style={{ color: "var(--text-2)" }}>
              {clientSafe(
                "Rendered from the live books (read-only) — header and total from get_sales_bills_data_paginated, economics from get_order_gross_profit. This is the voucher as recorded in Tally, not a newly issued document.",
                "Rendered from the live books (read-only) — header and total from the invoice trail, economics from voucher gross-profit. This is the voucher as recorded in Tally, not a newly issued document.",
              )}
            </p>
          </div>

          {/* Header */}
          <div className="flex items-start justify-between gap-4 mb-5">
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wider font-bold mb-1" style={{ color: "var(--green)" }}>
                Tax invoice (recorded)
              </p>
              <h1
                className="text-[17px] font-bold leading-tight"
                style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
              >
                {companyName}
              </h1>
              <p className="text-[10px] mt-0.5" style={{ color: "var(--text-4)" }}>
                Seller GSTIN / address are not in the fn outputs — omitted, not invented.
              </p>
            </div>
            <div className="text-right flex-shrink-0">
              <p className="text-[10px] uppercase tracking-wider" style={{ color: "var(--text-4)" }}>
                Invoice no
              </p>
              <p
                className="text-[13px] font-bold tabular-nums"
                style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
              >
                {invoice.invoice_number || "(unnumbered)"}
              </p>
              <p className="text-[10.5px] mt-1 tabular-nums" style={{ color: "var(--text-3)" }}>
                {invoice.invoice_date}
              </p>
            </div>
          </div>

          {/* Bill-to */}
          <div
            className="rounded-md p-3 mb-4"
            style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}
          >
            <p className="text-[9.5px] uppercase tracking-wider font-semibold mb-1" style={{ color: "var(--text-4)" }}>
              Bill to
            </p>
            <p className="text-[12.5px] font-semibold" style={{ color: "var(--text-1)" }}>
              {invoice.party_name}
            </p>
            {invoice.party_id && (
              <p className="text-[10px] mt-0.5 tabular-nums" style={{ color: "var(--text-4)" }}>
                Party ledger id {invoice.party_id} (Tally master)
              </p>
            )}
          </div>

          {/* Line items — honest gap, never fake rows */}
          <div
            className="rounded-md px-3 py-3 mb-4 text-center"
            style={{ border: "1px dashed var(--border)" }}
          >
            <p className="text-[11px] font-medium" style={{ color: "var(--text-3)" }}>
              Line items not shown
            </p>
            <p className="text-[10px] mt-1 leading-snug" style={{ color: "var(--text-4)" }}>
              {clientSafe(
                "The voucher's item lines live in Tally's inventory entries, but the curated catalog has no sales line-items function (the purchase side has get_purchase_with_inventory_details — the sales mirror is the flagged backend gap).",
                "The voucher's item lines live in Tally's inventory entries, but the sales line-items view is a flagged backend gap.",
              )}
            </p>
          </div>

          {/* Totals — fn outputs only */}
          <div className="flex justify-end">
            <div className="w-full sm:w-80">
              <Row
                label="Taxable value (net of GST)"
                value={gpLoading ? "…" : gp ? inr2(gp.total_sales_amount) : "NA"}
                sub={fnCite("get_order_gross_profit.total_sales_amount")}
              />
              <Row
                label="GST portion"
                value="see note"
                sub="= invoice total − taxable value; itemising CGST/SGST needs a voucher tax fn (not computed here)"
              />
              <div
                className="flex items-center justify-between py-2 mt-1"
                style={{ borderTop: "2px solid var(--border)" }}
              >
                <span className="text-[12px] font-bold" style={{ color: "var(--text-1)" }}>
                  Invoice total (incl. GST)
                </span>
                <span
                  className="text-[15px] font-bold tabular-nums"
                  style={{ color: "var(--green)", fontFamily: "'Space Grotesk', sans-serif" }}
                >
                  {inr2(invoice.total_amount)}
                </span>
              </div>
              <p className="text-[9px] text-right" style={{ color: "var(--text-4)" }}>
                {fnCite("get_sales_bills_data_paginated.total_amount")}
              </p>
            </div>
          </div>

          <p className="text-[10.5px] mt-2 italic" style={{ color: "var(--text-3)" }}>
            {amountInWords(invoice.total_amount)}
          </p>

          {/* Economics strip — the voucher's P&L, from the GP fn */}
          <div className="mt-5 pt-4" style={{ borderTop: "1px solid var(--border)" }}>
            <p className="text-[9.5px] uppercase tracking-wider font-semibold mb-2" style={{ color: "var(--text-4)" }}>
              Voucher economics{fnCite(" · get_order_gross_profit")}
            </p>
            {gpLoading ? (
              <p className="text-[11px] flex items-center gap-1.5" style={{ color: "var(--text-3)" }}>
                <RefreshCw size={11} className="animate-spin" /> Reading the voucher's cost
                allocations…
              </p>
            ) : gp ? (
              <div className="grid grid-cols-3 gap-2">
                {[
                  { label: "COGS", val: inr2(gp.total_cogs), color: "var(--orange)" },
                  { label: "Gross profit", val: inr2(gp.gross_profit), color: "var(--green)" },
                  { label: "Margin", val: `${gp.gross_margin_percent}%`, color: "var(--blue)" },
                ].map((t) => (
                  <div
                    key={t.label}
                    className="rounded-md p-2 text-center"
                    style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}
                  >
                    <p className="text-[9px] uppercase tracking-wider" style={{ color: "var(--text-4)" }}>
                      {t.label}
                    </p>
                    <p className="text-[13px] font-bold tabular-nums" style={{ color: t.color }}>
                      {t.val}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[10.5px]" style={{ color: "var(--text-4)" }}>
                The fn returned no economics row for this voucher (no inventory/cost allocations on
                it) — shown as NA, not estimated.
              </p>
            )}
          </div>

          <p className="text-[9.5px] mt-5 text-center" style={{ color: "var(--text-4)" }}>
            Live voucher #{invoice.tally_id} · {companyName} · read from the migrated books by Riko
          </p>
        </article>
      </div>
    </div>
  );
}

function Row({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="py-1">
      <div className="flex items-center justify-between">
        <span className="text-[11px]" style={{ color: "var(--text-3)" }}>
          {label}
        </span>
        <span className="text-[11.5px] tabular-nums" style={{ color: "var(--text-2)" }}>
          {value}
        </span>
      </div>
      {sub && (
        <p className="text-[8.5px] text-right leading-snug" style={{ color: "var(--text-4)" }}>
          {sub}
        </p>
      )}
    </div>
  );
}
