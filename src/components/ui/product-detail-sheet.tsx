"use client";

/* ═══════════════════════════════════════════════════════════════
   ProductDetailSheet — per-product drill from Sales → Products.

   Products are NAME-keyed in the curated function library
   (get_product_sales_metrics) and there is no per-product trend /
   buyer function. So every figure here is either a direct fn output
   (revenue, units, margin — margin only when the fn flags it accurate)
   or an HONEST derivation from those:
     · avg selling price = revenue ÷ units
     · share of sales    = revenue ÷ window sales total
     · margin %          = margin ÷ revenue (only when margin is accurate)
   Nothing is estimated. The month-by-month trend and the customers who
   bought a product are a flagged gap — pointed at the Inventory item
   view, which DOES carry movement + buyers per stock item.
   ═══════════════════════════════════════════════════════════════ */

import { type ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, IndianRupee, Boxes, Tag, Percent, Trophy, ArrowRight } from "lucide-react";
import type { LiveSales } from "@/lib/sales-live";
import { fnCite } from "@/lib/feature-flags";

const inr = (v: number) => "₹" + Math.round(v).toLocaleString("en-IN");
type Product = LiveSales["products"][number];

function Tile({ label, value, sub, icon, accent }: { label: string; value: string; sub?: string; icon: ReactNode; accent?: string }) {
  return (
    <div className="rounded-md p-3" style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}>
      <div className="flex items-center gap-1.5 mb-1">
        <span style={{ color: accent ?? "var(--text-4)" }}>{icon}</span>
        <span className="text-[12px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-4)" }}>{label}</span>
      </div>
      <p className="text-[15px] font-bold tabular-nums leading-none" style={{ color: accent ?? "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>{value}</p>
      {sub && <p className="text-[12px] mt-1 leading-snug" style={{ color: "var(--text-4)" }}>{sub}</p>}
    </div>
  );
}

export function ProductDetailSheet({
  product,
  rank,
  totalSales,
  topRevenue,
  onClose,
  onOpenInventory,
}: {
  product: Product;
  rank: number;
  totalSales: number;
  topRevenue: number;
  onClose: () => void;
  onOpenInventory: () => void;
}) {
  const marginVal = product.has_accurate_margin && product.margin != null ? product.margin : null;
  const avgPrice = product.units_sold > 0 ? product.revenue / product.units_sold : null;
  const sharePct = totalSales > 0 ? (product.revenue / totalSales) * 100 : null;
  const marginPct = marginVal != null && product.revenue > 0 ? (marginVal / product.revenue) * 100 : null;
  const relBar = topRevenue > 0 ? Math.max(2, Math.min(100, (product.revenue / topRevenue) * 100)) : 0;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.18 }}
        className="fixed inset-0 z-[120]"
        style={{ background: "rgba(0,0,0,0.5)" }}
        onClick={onClose}
      />
      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 12, scale: 0.98 }}
        transition={{ duration: 0.22, ease: "easeOut" }}
        className="fixed inset-0 z-[130] flex items-center justify-center p-4 pointer-events-none"
      >
        <div
          className="w-[calc(100%-2rem)] max-w-lg rounded-2xl overflow-hidden pointer-events-auto"
          style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", boxShadow: "0 24px 60px rgba(0,0,0,0.4)", maxHeight: "90dvh" }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start gap-3 px-5 pt-4 pb-3" style={{ borderBottom: "1px solid var(--border)" }}>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 mb-0.5">
                <Trophy size={12} style={{ color: "var(--green)" }} aria-hidden />
                <span className="text-[12px] font-semibold" style={{ color: "var(--green)" }}>#{rank} by revenue</span>
              </div>
              <p className="text-[14px] font-bold leading-tight" style={{ color: "var(--text-1)" }}>{product.name}</p>
            </div>
            <button onClick={onClose} className="p-1 rounded-md cursor-pointer flex-shrink-0" style={{ color: "var(--text-4)" }} aria-label="Close">
              <X size={16} />
            </button>
          </div>

          <div className="px-5 py-4 overflow-y-auto" style={{ maxHeight: "calc(90dvh - 70px)" }}>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              <Tile label="Revenue" value={inr(product.revenue)} sub={sharePct != null ? `${sharePct.toFixed(1)}% of window sales` : undefined} icon={<IndianRupee size={12} />} accent="var(--green)" />
              <Tile label="Units sold" value={product.units_sold.toLocaleString("en-IN")} icon={<Boxes size={12} />} />
              <Tile label="Avg selling price" value={avgPrice != null ? inr(avgPrice) : "NA"} sub="revenue ÷ units" icon={<Tag size={12} />} />
              <Tile label="Margin" value={marginVal != null ? inr(marginVal) : "NA"} sub={marginVal != null ? undefined : "source can't back it"} icon={<IndianRupee size={12} />} />
              <Tile label="Margin %" value={marginPct != null ? `${marginPct.toFixed(1)}%` : "NA"} icon={<Percent size={12} />} accent={marginPct != null ? "var(--green)" : undefined} />
              <Tile label="Rank" value={`#${rank}`} sub="by window revenue" icon={<Trophy size={12} />} />
            </div>

            <div className="mt-4">
              <p className="text-[12px] mb-1.5" style={{ color: "var(--text-4)" }}>Revenue vs the #1 product</p>
              <div className="h-2 rounded-full overflow-hidden" style={{ background: "var(--bg-secondary)" }}>
                <div className="h-full rounded-full" style={{ width: `${relBar}%`, background: "var(--green)" }} />
              </div>
            </div>

            <div
              className="mt-4 rounded-md p-3 text-[12px] leading-snug"
              style={{ background: "color-mix(in srgb, var(--blue) 7%, transparent)", border: "1px solid color-mix(in srgb, var(--blue) 18%, transparent)", color: "var(--text-3)" }}
            >
              {fnCite("get_product_sales_metrics is name-keyed with no per-product trend/buyer fn. ")}
              This product&apos;s month-by-month trend and the customers who bought it aren&apos;t in the curated function library yet — a flagged gap, never estimated. The same item&apos;s stock, HSN and movement live on the Inventory screen.
            </div>
            <button onClick={onOpenInventory} className="mt-3 flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer" style={{ color: "var(--green)" }}>
              See stock &amp; movement on Inventory <ArrowRight size={14} />
            </button>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
