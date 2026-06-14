"use client";

/* ═══════════════════════════════════════════════════════════════
   ItemDetailSheet — the per-product drill-in (parity with the real
   rikoai.in Items page). Opens when an Inventory row is clicked.

   Every figure is a function output (no client-side math):
   - Stat cards     → get_item_overview (stock SIGNED, value, HSN,
                      GST = the fn's cgst/sgst/igst rates)
   - Transactions   → get_item_transactions (voucher lines)
   - Top parties    → get_item_top_parties (customer/vendor badges)
   - Monthly move   → get_item_monthly_movement (in/out/net qty)
   Loading and honest-empty states per tab; nothing simulated.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, Package, TrendingUp, Hash, Percent, RefreshCw, CalendarDays, Users } from "lucide-react";
import {
  fetchItemDetail,
  type ItemDetail,
  type LiveStockItem,
} from "@/lib/inventory-live";
import { fnCite } from "@/lib/feature-flags";

const inr = (v: number) => "₹" + Math.round(v).toLocaleString("en-IN");
const inrSigned = (v: number) => (v < 0 ? `−${inr(Math.abs(v))}` : inr(v));
const qtyFmt = (v: number) => (v < 0 ? "−" : "") + Math.abs(v).toLocaleString("en-IN");

const TABS = ["Recent transactions", "Top parties", "Monthly movement"] as const;
type Tab = (typeof TABS)[number];

export function ItemDetailSheet({
  cid,
  item,
  onClose,
}: {
  cid: number;
  item: LiveStockItem;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<ItemDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("Recent transactions");

  useEffect(() => {
    let mounted = true;
    setDetail(null);
    setError(null);
    fetchItemDetail(cid, item.tallyId)
      .then((d) => {
        if (mounted) setDetail(d);
      })
      .catch((e) => {
        if (mounted) setError(e instanceof Error ? e.message : "Item fetch failed");
      });
    return () => {
      mounted = false;
    };
  }, [cid, item.tallyId]);

  const ov = detail?.overview ?? null;
  const gst =
    ov && ov.igst_rate != null && ov.igst_rate > 0
      ? `${ov.igst_rate}%`
      : ov && (ov.cgst_rate ?? 0) + (ov.sgst_rate ?? 0) > 0
        ? `${(ov.cgst_rate ?? 0) + (ov.sgst_rate ?? 0)}%`
        : "—";
  const stockQty = ov ? ov.closing_balance : item.qty;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-6"
        style={{ background: "rgba(15, 23, 42, 0.45)" }}
        onClick={onClose}
      >
        <motion.div
          initial={{ y: 28, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 28, opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="w-full md:max-w-3xl max-h-[92dvh] md:max-h-[85dvh] overflow-y-auto rounded-t-2xl md:rounded-2xl"
          style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div
            className="sticky top-0 z-10 flex items-start justify-between gap-3 px-4 py-3"
            style={{ background: "var(--bg-primary)", borderBottom: "1px solid var(--border)" }}
          >
            <div className="min-w-0">
              <p className="text-[13px] font-bold leading-tight" style={{ color: "var(--text-1)" }}>
                {item.name}
              </p>
              <p className="text-[10px] mt-0.5" style={{ color: "var(--text-4)" }}>
                {fnCite("get_item_overview · ")}live books · read-only
              </p>
            </div>
            <button
              onClick={onClose}
              aria-label="Close"
              className="p-1.5 rounded-md cursor-pointer flex-shrink-0"
              style={{ border: "1px solid var(--border)", color: "var(--text-3)" }}
            >
              <X size={13} />
            </button>
          </div>

          <div className="p-4">
            {/* Stat cards — all fields from get_item_overview. */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <StatTile
                icon={<Package size={12} />}
                label="Stock"
                value={`${qtyFmt(stockQty)} ${ov?.unit_name ?? item.unit}`}
                sub={stockQty > 0 ? "In stock" : stockQty < 0 ? "Negative — sold without booked purchases" : "Out of stock"}
                subColor={stockQty > 0 ? "var(--green)" : "var(--red)"}
              />
              <StatTile
                icon={<TrendingUp size={12} />}
                label="Value"
                value={ov ? inrSigned(ov.closing_value) : inr(item.value)}
                sub={ov ? `Rate ${inr(ov.closing_rate)}` : "item table value"}
              />
              <StatTile icon={<Hash size={12} />} label="HSN code" value={ov?.hsn_code || item.hsn || "—"} sub="Classification" />
              <StatTile icon={<Percent size={12} />} label="GST rate" value={gst} sub={ov && gst !== "—" ? `CGST ${ov.cgst_rate ?? 0}% + SGST ${ov.sgst_rate ?? 0}%` : "not on the master"} />
            </div>

            {/* Lifetime line — also from the overview fn. */}
            {ov && (
              <p className="text-[10.5px] mb-4 flex flex-wrap gap-x-4 gap-y-1" style={{ color: "var(--text-3)" }}>
                <span>Sold {qtyFmt(ov.total_sold_qty)} · {inr(ov.total_sold_amount)} (avg {inr(ov.avg_sale_rate)})</span>
                <span>Purchased {qtyFmt(ov.total_purchased_qty)} · {inr(ov.total_purchased_amount)} (avg {inr(ov.avg_purchase_rate)})</span>
                <span>Last sale {ov.last_sale_date ?? "—"}{ov.last_sale_rate ? ` @ ${inr(ov.last_sale_rate)}` : ""}</span>
                <span>Last purchase {ov.last_purchase_date ?? "—"}</span>
              </p>
            )}

            {/* Tabs */}
            <div className="flex gap-1.5 mb-3 flex-wrap">
              {TABS.map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className="text-[11px] font-medium px-3 py-1.5 rounded-md cursor-pointer"
                  style={{
                    background: tab === t ? "var(--bg-surface)" : "transparent",
                    color: tab === t ? "var(--text-1)" : "var(--text-3)",
                    border: `1px solid ${tab === t ? "var(--text-3)" : "var(--border)"}`,
                  }}
                >
                  {t}
                </button>
              ))}
            </div>

            {!detail && !error && (
              <p className="flex items-center gap-2 text-[11px] py-6 justify-center" style={{ color: "var(--text-4)" }}>
                <RefreshCw size={12} className="animate-spin" style={{ color: "var(--green)" }} />
                Reading this item&apos;s books…
              </p>
            )}
            {error && (
              <p className="text-[11px] py-4" style={{ color: "var(--red)" }}>
                Item fetch failed: {error}
              </p>
            )}

            {detail && tab === "Recent transactions" && (
              <div className="rounded-md overflow-hidden" style={{ border: "1px solid var(--border)" }}>
                <p className="text-[10px] px-3 py-2 flex items-center gap-1.5" style={{ color: "var(--text-4)", background: "var(--bg-surface)" }}>
                  <CalendarDays size={11} /> {fnCite("get_item_transactions · ")}latest {detail.transactions.length} voucher lines
                </p>
                {detail.transactions.length === 0 ? (
                  <p className="px-3 py-3 text-[11px]" style={{ color: "var(--text-4)" }}>No transactions on the books for this item.</p>
                ) : (
                  detail.transactions.map((t) => (
                    <div key={`${t.voucher_id}-${t.invoice_date}-${t.amount}`} className="flex items-center justify-between gap-3 px-3 py-2" style={{ borderTop: "1px solid var(--border)" }}>
                      <div className="min-w-0">
                        <p className="text-[11.5px] truncate" style={{ color: "var(--text-1)" }}>{t.party_name ?? "(no party)"}</p>
                        <p className="text-[10px]" style={{ color: "var(--text-4)" }}>
                          {t.invoice_date ?? "?"} · {t.voucher_type ?? "voucher"} #{t.voucher_id}
                        </p>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <p className="text-[11.5px] font-semibold tabular-nums" style={{ color: "var(--text-1)" }}>{inr(t.amount)}</p>
                        <p className="text-[10px] tabular-nums" style={{ color: "var(--text-4)" }}>
                          Qty {qtyFmt(t.qty)} @ {inr(t.rate)}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {detail && tab === "Top parties" && (
              <div className="rounded-md overflow-hidden" style={{ border: "1px solid var(--border)" }}>
                <p className="text-[10px] px-3 py-2 flex items-center gap-1.5" style={{ color: "var(--text-4)", background: "var(--bg-surface)" }}>
                  <Users size={11} /> {fnCite("get_item_top_parties · ")}by lifetime value
                </p>
                {detail.parties.length === 0 ? (
                  <p className="px-3 py-3 text-[11px]" style={{ color: "var(--text-4)" }}>No parties on the books for this item.</p>
                ) : (
                  detail.parties.map((p) => (
                    <div key={`${p.party_name}-${p.party_kind}`} className="flex items-center justify-between gap-3 px-3 py-2" style={{ borderTop: "1px solid var(--border)" }}>
                      <div className="min-w-0 flex items-center gap-2">
                        <span
                          className="text-[9px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-full flex-shrink-0"
                          style={{
                            background: p.party_kind === "customer" ? "color-mix(in srgb, var(--green) 12%, transparent)" : "color-mix(in srgb, var(--orange) 12%, transparent)",
                            color: p.party_kind === "customer" ? "var(--green)" : "var(--orange)",
                          }}
                        >
                          {p.party_kind ?? "party"}
                        </span>
                        <div className="min-w-0">
                          <p className="text-[11.5px] truncate" style={{ color: "var(--text-1)" }}>{p.party_name ?? "(no name)"}</p>
                          <p className="text-[10px]" style={{ color: "var(--text-4)" }}>Last: {p.last_transaction_date ?? "—"}</p>
                        </div>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <p className="text-[11.5px] font-semibold tabular-nums" style={{ color: "var(--text-1)" }}>{inr(p.total_amount)}</p>
                        <p className="text-[10px] tabular-nums" style={{ color: "var(--text-4)" }}>Qty {qtyFmt(p.total_qty)}</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {detail && tab === "Monthly movement" && (
              <div className="rounded-md overflow-hidden" style={{ border: "1px solid var(--border)" }}>
                <p className="text-[10px] px-3 py-2 flex items-center gap-1.5" style={{ color: "var(--text-4)", background: "var(--bg-surface)" }}>
                  <TrendingUp size={11} /> {fnCite("get_item_monthly_movement · ")}months with activity
                </p>
                {detail.movement.length === 0 ? (
                  <p className="px-3 py-3 text-[11px]" style={{ color: "var(--text-4)" }}>No stock movement on the books for this item.</p>
                ) : (
                  detail.movement.map((m) => (
                    <div key={m.month} className="flex items-center justify-between gap-3 px-3 py-2" style={{ borderTop: "1px solid var(--border)" }}>
                      <p className="text-[11.5px] font-medium" style={{ color: "var(--text-1)" }}>{m.month}</p>
                      <div className="flex gap-4 text-right tabular-nums">
                        <span className="text-[11px]" style={{ color: "var(--green)" }} title={`In value ${inr(m.in_amount)}`}>
                          +{qtyFmt(m.in_qty)} <span className="text-[9px]" style={{ color: "var(--text-4)" }}>in</span>
                        </span>
                        <span className="text-[11px]" style={{ color: "var(--red)" }} title={`Out value ${inr(m.out_amount)}`}>
                          −{qtyFmt(m.out_qty)} <span className="text-[9px]" style={{ color: "var(--text-4)" }}>out</span>
                        </span>
                        <span className="text-[11px] font-semibold w-16" style={{ color: m.net_qty >= 0 ? "var(--green)" : "var(--red)" }}>
                          {m.net_qty >= 0 ? "+" : "−"}{qtyFmt(Math.abs(m.net_qty))} <span className="text-[9px] font-normal" style={{ color: "var(--text-4)" }}>net</span>
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

function StatTile({
  icon,
  label,
  value,
  sub,
  subColor,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
  subColor?: string;
}) {
  return (
    <div className="rounded-md p-3" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider font-medium mb-1" style={{ color: "var(--text-4)" }}>
        {icon} {label}
      </p>
      <p className="text-[15px] font-semibold tabular-nums truncate" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }} title={value}>
        {value}
      </p>
      {sub && (
        <p className="text-[9.5px] mt-0.5 truncate" style={{ color: subColor ?? "var(--text-4)" }} title={sub}>
          {sub}
        </p>
      )}
    </div>
  );
}
