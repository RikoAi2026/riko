"use client";

/* ═══════════════════════════════════════════════════════════════
   PartySalesDrawer — the customer ledger drill on the Sales screen
   (rikoai.in's party popup, live). Click a customer anywhere on
   Sales → this drawer → click an invoice → voucher economics →
   open the invoice document. Origin reachable by clicking deeper.

   Sources (every figure is a fn output):
   - Lifetime ledger line → get_party_wise_sales_paginated
     (sales_amount / credit_note_amount / net_amount, server-side
     party search over the FULL books)
   - Invoice trail → get_sales_bills_data_paginated (p_search=party;
     tally_id is the voucher identity)
   - Monthly relationship → get_party_sales_by_month
   - Open-bill overlay → get_billwise_receivables rows kept by the
     Outstanding screen's sweep (chip appears only when that data
     is in memory — never recomputed here)
   - Per-voucher economics → get_order_gross_profit (lazy, on expand)

   Honest gap: individual credit notes are NOT listable (no CN-list
   fn in the catalog) — the party's CN total is shown with the gap
   stated. rikoai's popup lists CNs; ours flags the missing fn.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import {
  X,
  RefreshCw,
  FileText,
  ChevronDown,
  ChevronRight,
  Info,
} from "lucide-react";
import {
  fetchPartyTrail,
  fetchVoucherGP,
  type PartyTrail,
  type SalesInvoiceRow,
  type VoucherGP,
} from "@/lib/sales-live";
import {
  fetchPartyMonthlySales,
  fetchPartyBills,
  type PartyMonthlyRow,
  type BillRow,
} from "@/lib/outstanding-live";
import { VoucherInvoice } from "@/components/screens/daybook";
import { fnCite, clientSafe } from "@/lib/feature-flags";

const inr = (v: number) => "₹" + Math.round(v).toLocaleString("en-IN");
const lakh = (v: number) =>
  v >= 10000000
    ? `₹${(v / 10000000).toFixed(2)}Cr`
    : v >= 100000
      ? `₹${(v / 100000).toFixed(1)}L`
      : inr(v);

const MONTH_ABBR = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function PartySalesDrawer({
  cid,
  party,
  onClose,
}: {
  cid: number;
  /** Accepted for call-site compatibility; the invoice reads the live company name itself. */
  companyName?: string;
  party: string;
  onClose: () => void;
}) {
  const [trail, setTrail] = useState<PartyTrail | null>(null);
  const [monthly, setMonthly] = useState<PartyMonthlyRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [invoiceFor, setInvoiceFor] = useState<SalesInvoiceRow | null>(null);
  const [openBills, setOpenBills] = useState<BillRow[]>([]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setTrail(null);
    setMonthly(null);
    setExpanded(null);
    setOpenBills([]);
    void fetchPartyBills(cid, party).then((b) => {
      if (alive) setOpenBills(b);
    });
    void Promise.all([fetchPartyTrail(cid, party), fetchPartyMonthlySales(cid, party)]).then(
      ([t, m]) => {
        if (!alive) return;
        setTrail(t);
        setMonthly(m);
        setLoading(false);
      },
    );
    return () => {
      alive = false;
    };
  }, [cid, party]);

  /* Open-bill overlay — fetched per party (lazy), not from a full sweep. */
  const openByInvoice = new Map<string, BillRow>();
  for (const b of openBills) {
    const k = (b.invoice_number || b.bill_name || "").trim();
    if (k) openByInvoice.set(k, b);
  }

  const monthsWithSales = (monthly ?? []).filter((m) => m.sales_amount > 0);
  const last18 = monthsWithSales.slice(-18);
  const maxM = Math.max(1, ...last18.map((m) => m.sales_amount));
  const serverCount = trail?.invoices[0]?.total_count ?? null;
  /* get_party_sales_by_month pattern-matches the name (verified:
     "Amazon" sweeps "Amazon - Debtors" too). When its Σ disagrees with
     the exact ledger row, flag it rather than letting the chart imply
     this ledger alone. */
  const monthlySum = (monthly ?? []).reduce((s, m) => s + (Number(m.sales_amount) || 0), 0);
  const exactSales = trail?.lifetime ? Number(trail.lifetime.sales_amount) || 0 : null;
  const siblingDelta = exactSales !== null && monthly ? monthlySum - exactSales : 0;
  const hasSiblings = Math.abs(siblingDelta) > 1;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center p-0 sm:p-6"
      style={{ background: "rgba(15, 23, 42, 0.45)" }}
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl max-h-[92dvh] overflow-y-auto rounded-t-xl sm:rounded-xl"
        style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="sticky top-0 z-10 px-4 py-3"
          style={{ background: "var(--bg-primary)", borderBottom: "1px solid var(--border)" }}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-[14px] font-bold truncate" style={{ color: "var(--text-1)" }}>
                {party}
              </h3>
              <p className="text-[12px] mt-0.5" style={{ color: "var(--text-4)" }}>
                Customer ledger · lifetime, from the migrated books · click an invoice to drill to
                the voucher
              </p>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 rounded-md cursor-pointer flex-shrink-0"
              style={{ color: "var(--text-3)" }}
              aria-label="Close ledger"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="p-4 space-y-4">
          {loading && (
            <p className="text-[12px] flex items-center gap-1.5 py-6 justify-center" style={{ color: "var(--text-3)" }}>
              <RefreshCw size={12} className="animate-spin" />
              Reading the party's ledger + invoice trail…
            </p>
          )}

          {!loading && trail && (
            <>
              {/* Lifetime tiles — get_party_wise_sales_paginated */}
              <div>
                <div className="grid grid-cols-3 gap-2">
                  <Tile
                    label="Lifetime sales"
                    value={trail.lifetime ? lakh(trail.lifetime.sales_amount) : "NA"}
                    color="var(--green)"
                  />
                  <Tile
                    label="Credit notes"
                    value={
                      trail.lifetime
                        ? trail.lifetime.credit_note_amount > 0
                          ? `−${lakh(trail.lifetime.credit_note_amount)}`
                          : "₹0"
                        : "NA"
                    }
                    color="var(--orange)"
                  />
                  <Tile
                    label="Net (fn-netted)"
                    value={trail.lifetime ? lakh(trail.lifetime.net_amount) : "NA"}
                    color="var(--blue)"
                  />
                </div>
                <p className="text-[12px] mt-1" style={{ color: "var(--text-4)" }}>
                  {fnCite("get_party_wise_sales_paginated (lifetime range) · ")}netting done by the source, not here
                </p>
              </div>

              {/* Monthly relationship — get_party_sales_by_month */}
              {last18.length > 0 && (
                <div
                  className="rounded-md p-3"
                  style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
                >
                  <p className="text-[12px] font-semibold mb-0.5" style={{ color: "var(--text-2)" }}>
                    Monthly sales to this party
                  </p>
                  <p className="text-[12px] mb-2" style={{ color: "var(--text-4)" }}>
                    {fnCite("get_party_sales_by_month · ")}last {last18.length} months with sales ·{" "}
                    {monthsWithSales.length} active months lifetime
                  </p>
                  <div className="flex items-end gap-1 h-16">
                    {last18.map((m) => (
                      <div
                        key={`${m.year}-${m.month_number}`}
                        className="flex-1 rounded-t"
                        style={{
                          height: `${Math.max(4, (m.sales_amount / maxM) * 100)}%`,
                          background: "color-mix(in srgb, var(--green) 75%, transparent)",
                        }}
                        title={`${MONTH_ABBR[m.month_number]} ${m.year}: ${inr(m.sales_amount)} · ${m.invoice_count} inv`}
                      />
                    ))}
                  </div>
                  <div className="flex justify-between mt-1">
                    <span className="text-[12px]" style={{ color: "var(--text-4)" }}>
                      {MONTH_ABBR[last18[0].month_number]} {last18[0].year}
                    </span>
                    <span className="text-[12px]" style={{ color: "var(--text-4)" }}>
                      {MONTH_ABBR[last18[last18.length - 1].month_number]}{" "}
                      {last18[last18.length - 1].year}
                    </span>
                  </div>
                  {hasSiblings && (
                    <p className="text-[12px] mt-1 leading-snug" style={{ color: "var(--orange)" }}>
                      Flag:{fnCite(" get_party_sales_by_month")} this monthly trend pattern-matches the name, so it also
                      sweeps sibling ledgers (Σ {inr(monthlySum)} vs this ledger's own{" "}
                      {inr(exactSales ?? 0)}). The tiles above are the exact ledger only.
                    </p>
                  )}
                </div>
              )}

              {/* Invoice trail — get_sales_bills_data_paginated */}
              <div
                className="rounded-md overflow-hidden"
                style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
              >
                <div className="px-3 pt-2.5 pb-1.5">
                  <p className="text-[12px] font-semibold" style={{ color: "var(--text-2)" }}>
                    Invoice trail{" "}
                    <span style={{ color: "var(--text-4)" }}>
                      · {serverCount !== null ? `${serverCount} on the books` : `${trail.invoices.length} fetched`}
                      {serverCount !== null && serverCount > trail.invoices.length
                        ? ` · showing latest ${trail.invoices.length}`
                        : ""}
                    </span>
                  </p>
                  <p className="text-[12px] mt-0.5" style={{ color: "var(--text-4)" }}>
                    {fnCite("get_sales_bills_data_paginated · ")}newest first · counts every Sales voucher
                    incl. zero/negative adjustment vouchers (so it can exceed the invoice count
                    on History). Tap a bill for its voucher economics + the invoice document.
                    Open-amount chips come from {fnCite("get_billwise_receivables") || "your live Tally bills"} (loaded with the
                    Outstanding screen).
                  </p>
                </div>
                {trail.invoices.length === 0 ? (
                  <p className="px-3 pb-3 text-[12px]" style={{ color: "var(--text-4)" }}>
                    No sales invoices found for this exact party name.
                  </p>
                ) : (
                  <div>
                    {trail.invoices.slice(0, 60).map((inv) => {
                      const open = openByInvoice.get((inv.invoice_number || "").trim());
                      const isOpen = expanded === inv.tally_id;
                      return (
                        <div key={inv.tally_id} style={{ borderTop: "1px solid var(--border)" }}>
                          <button
                            onClick={() => setExpanded(isOpen ? null : inv.tally_id)}
                            className="w-full flex items-center gap-2 px-3 py-2 cursor-pointer text-left"
                            style={{ background: isOpen ? "var(--bg-secondary)" : "transparent" }}
                          >
                            {isOpen ? (
                              <ChevronDown size={12} style={{ color: "var(--text-4)", flexShrink: 0 }} />
                            ) : (
                              <ChevronRight size={12} style={{ color: "var(--text-4)", flexShrink: 0 }} />
                            )}
                            <FileText size={12} style={{ color: "var(--green)", flexShrink: 0 }} />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[12px] font-semibold truncate" style={{ color: "var(--text-1)" }}>
                                  {inv.invoice_number || "(unnumbered)"}
                                </span>
                                <span
                                  className="text-[12px] font-semibold px-1 py-px rounded flex-shrink-0"
                                  style={{
                                    color: "var(--green)",
                                    background: "color-mix(in srgb, var(--green) 12%, transparent)",
                                  }}
                                >
                                  Sales
                                </span>
                              </div>
                              <p className="text-[12px] tabular-nums" style={{ color: "var(--text-4)" }}>
                                {inv.invoice_date} · voucher #{inv.tally_id}
                              </p>
                            </div>
                            <div className="text-right flex-shrink-0">
                              <p className="text-[12px] font-semibold tabular-nums" style={{ color: "var(--text-1)" }}>
                                {inr(inv.total_amount)}
                              </p>
                              {open && (
                                <p className="text-[12px] tabular-nums" style={{ color: "var(--red)" }}>
                                  Outstanding {inr(open.outstanding_amount)}
                                  {open.days_overdue > 0 ? ` · ${open.days_overdue}d` : ""}
                                </p>
                              )}
                            </div>
                          </button>
                          {isOpen && (
                            <VoucherEconomics
                              cid={cid}
                              invoice={inv}
                              onOpenInvoice={() => setInvoiceFor(inv)}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Credit-note gap — stated, not improvised */}
              <div
                className="rounded-md px-3 py-2 flex items-start gap-2"
                style={{ border: "1px dashed var(--border)" }}
              >
                <Info size={11} style={{ color: "var(--text-4)", flexShrink: 0, marginTop: 1 }} />
                <p className="text-[12px] leading-snug" style={{ color: "var(--text-4)" }}>
                  Credit notes against this party total{" "}
                  <span style={{ color: "var(--orange)" }}>
                    {trail.lifetime ? inr(trail.lifetime.credit_note_amount) : "NA"}
                  </span>{fnCite(" (get_party_wise_sales_paginated)")}, but individual credit notes can't be listed —
                  the catalog has no credit-note list fn. Flagged backend gap (the same
                  voucher_ledger_entries join specced for the Day Book unlocks it).
                </p>
              </div>
            </>
          )}
        </div>
      </div>

      {invoiceFor && (
        <VoucherInvoice
          v={{
            date: invoiceFor.invoice_date,
            invoice: invoiceFor.invoice_number,
            type: "Sales",
            party: invoiceFor.party_name || party,
            amount: invoiceFor.total_amount,
            tallyId: invoiceFor.tally_id,
          }}
          onClose={() => setInvoiceFor(null)}
        />
      )}
    </div>
  );
}

/* Lazy per-voucher economics — get_order_gross_profit on expand. */
function VoucherEconomics({
  cid,
  invoice,
  onOpenInvoice,
}: {
  cid: number;
  invoice: SalesInvoiceRow;
  onOpenInvoice: () => void;
}) {
  const [gp, setGp] = useState<VoucherGP | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    void fetchVoucherGP(cid, invoice.tally_id).then((row) => {
      if (!alive) return;
      setGp(row);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [cid, invoice.tally_id]);

  return (
    <div className="px-3 pb-3 pt-1" style={{ background: "var(--bg-secondary)" }}>
      {loading ? (
        <p className="text-[12px] flex items-center gap-1.5 py-1" style={{ color: "var(--text-3)" }}>
          <RefreshCw size={10} className="animate-spin" /> {clientSafe("get_order_gross_profit", "Reading voucher economics")}…
        </p>
      ) : gp ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 py-1">
          <Econ label="Taxable (net of GST)" value={inr(gp.total_sales_amount)} color="var(--text-1)" />
          <Econ label="COGS" value={inr(gp.total_cogs)} color="var(--orange)" />
          <Econ label="Gross profit" value={inr(gp.gross_profit)} color="var(--green)" />
          <Econ label="Margin" value={`${gp.gross_margin_percent}%`} color="var(--blue)" />
        </div>
      ) : (
        <p className="text-[12px] py-1" style={{ color: "var(--text-4)" }}>
          No economics row for this voucher (fn returned none — no cost allocations on it).
        </p>
      )}
      <button
        onClick={onOpenInvoice}
        className="mt-1 flex items-center gap-1.5 text-[12px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer"
        style={{ background: "var(--green)", color: "#fff" }}
      >
        <FileText size={11} /> Open invoice document
      </button>
    </div>
  );
}

function Econ({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div>
      <p className="text-[12px] uppercase tracking-wider" style={{ color: "var(--text-4)" }}>
        {label}
      </p>
      <p className="text-[12px] font-bold tabular-nums" style={{ color }}>
        {value}
      </p>
    </div>
  );
}

function Tile({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div
      className="rounded-md p-2.5 text-center"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      <p className="text-[12px] uppercase tracking-wider mb-0.5" style={{ color: "var(--text-4)" }}>
        {label}
      </p>
      <p className="text-[14px] font-bold tabular-nums" style={{ color }}>
        {value}
      </p>
    </div>
  );
}
