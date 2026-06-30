"use client";

/* ═══════════════════════════════════════════════════════════════
   Inventory — LIVE screen. Every number traces to a curated DB
   function via src/lib/inventory-live.ts (see that file's header
   for the function list and the flagged catalog gaps). There is
   NO mock fallback on this screen: live mode off → "not
   configured" state; fetch failure → error state with retry.
   ═══════════════════════════════════════════════════════════════ */

import { useState, useMemo, useEffect } from "react";
import { motion } from "framer-motion";
import {
  Search,
  Upload,
  AlertTriangle,
  ArrowRight,
  Info,
  Package,
  RefreshCw,
} from "lucide-react";
import { fLC, formatINR } from "@/lib/data";
import { Pill } from "@/components/ui/pill";
import { PhysicalStockModal } from "@/components/ui/physical-stock-modal";
import {
  AgentInResidence,
  type AgentInResidenceConfig,
} from "@/components/screens-shared/agent-in-residence";
import {
  useInventoryData,
  retryLiveInventory,
  type LiveStockItem,
} from "@/lib/inventory-live";
import { useLiveCompany } from "@/lib/live-data";
import { ItemDetailSheet } from "@/components/ui/item-detail-sheet";
import { fnCite, clientSafe, IS_CLIENT_MODE } from "@/lib/feature-flags";

const INVENTORY_AGENT_CONFIG: AgentInResidenceConfig = {
  header: {
    icon: Package,
    title: "Inventory agent",
    subtitle:
      "Tracks every SKU's velocity · flags reorder triggers + dead stock before it locks up cash.",
  },
  proposalIds: [
    "p-bhd-001",
    "p-bhd-002",
    "p-bhd-003",
    "p-bhd-004",
    "p-mon-001",
    "p-tri-006",
  ],
  procedureSlugs: ["reorder-recommendations", "dead-stock-liquidation"],
};

const STATUS_CFG: Record<string, { label: string; color: string }> = {
  ok: { label: "In Stock", color: "var(--green)" },
  low: { label: "Low Stock", color: "var(--yellow)" },
  out: { label: "Out of Stock", color: "var(--red)" },
};

/** Indian-grouped rupee display (1,23,45,678 — never 12,345,678). */
function fmtAmt(v: number) {
  return "₹" + v.toLocaleString("en-IN", { maximumFractionDigits: 0 });
}

/** Signed books value — credit (negative) balances stay negative. */
function fmtSigned(v: number) {
  const a = "₹" + Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: 0 });
  return v < 0 ? `−${a}` : a;
}

export function InventoryScreen() {
  const { data, loading, error, isLive } = useInventoryData();
  const liveCid = useLiveCompany();
  const [searchQuery, setSearchQuery] = useState("");
  const [reconOpen, setReconOpen] = useState(false);
  const [justReconciled, setJustReconciled] = useState<{ minor: number; major: number; counted: number } | null>(null);
  /** Clicked item → the rikoai-style drill-in sheet (live only). */
  const [selectedItem, setSelectedItem] = useState<LiveStockItem | null>(null);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (detail === "inventory:reconcile") setReconOpen(true);
    };
    window.addEventListener("riko:navigate", handler as EventListener);
    return () => window.removeEventListener("riko:navigate", handler as EventListener);
  }, []);

  const items = useMemo(() => data?.items ?? [], [data]);
  const filtered = useMemo(() => {
    if (!searchQuery.trim()) return items;
    const q = searchQuery.toLowerCase();
    return items.filter(
      (item) => item.name.toLowerCase().includes(q) || item.hsn.toLowerCase().includes(q),
    );
  }, [searchQuery, items]);

  const handleReconConfirm = (summary: { minor: number; major: number; counted: number }) => {
    // Preview-only: surface the review outcome; nothing is posted to Tally.
    setJustReconciled(summary);
  };

  return (
    <>
      <motion.div
        // The screen is already on-screen when you switch to the Inventory tab, so
        // animate it in on MOUNT. whileInView's IntersectionObserver could miss the
        // initial intersection here, leaving the page blank until a scroll re-fired it.
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="px-4 py-4 max-w-6xl w-full"
      >
        {/* Header row */}
        <div className="flex items-start justify-between gap-3 mb-4 flex-wrap">
          <div>
            <h2 className="text-lg font-bold" style={{ color: "var(--text-1)" }}>
              Inventory
            </h2>
            {/* Window label: anchored to the latest month with sales —
                get_monthly_sales_data picks the anchor (frozen snapshot). */}
            <p className="text-[12px] mt-0.5" style={{ color: "var(--text-4)" }}>
              {data
                ? `Books window ${data.windowFrom} → ${data.windowTo} · ${data.totalSkus} SKUs on the item master`
                : "Live stock from the migrated books"}
            </p>
          </div>
          {/* Reconcile is WIP for clients — dev only (hidden on new.rikoai.in). */}
          {!IS_CLIENT_MODE && (
            <button
              onClick={() => setReconOpen(true)}
              className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-2 rounded-lg cursor-pointer"
              style={{ background: "var(--green)", color: "#fff" }}
              title="Download a count sheet of live book qtys → upload your physical count → review variances (read-only)"
            >
              <Upload size={12} />
              Reconcile physical stock
            </button>
          )}
        </div>

        <AgentInResidence config={INVENTORY_AGENT_CONFIG} />

        {/* ── Live-state gates: not-configured / loading / error ── */}
        {isLive === false && (
          <StateCard
            icon={<Info size={14} style={{ color: "var(--text-3)" }} />}
            title="Live data not configured"
            body="This screen reads only the migrated books (RDS dev copy). Set RIKO_API_BASE + RIKO_DEV_USER_ID on the server to enable it — there is no simulated fallback here."
          />
        )}
        {loading && (
          <StateCard
            icon={<RefreshCw size={14} className="animate-spin" style={{ color: "var(--green)" }} />}
            title="Reading the item master…"
            body={clientSafe("get_stock_items_paginated + get_inventory_forecasting_data + get_stock_in_hand_balances", "Reading your live Tally stock books · read-only")}
          />
        )}
        {error && (
          <StateCard
            icon={<AlertTriangle size={14} style={{ color: "var(--red)" }} />}
            title="Live inventory fetch failed"
            body={error}
            action={
              <button
                onClick={retryLiveInventory}
                className="flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer"
                style={{ background: "var(--red)", color: "#fff" }}
              >
                Retry <ArrowRight size={11} />
              </button>
            }
          />
        )}

        {justReconciled && (
          <div
            className="mb-4 rounded-lg p-3 flex items-start gap-3"
            style={{
              background: "color-mix(in srgb, var(--green) 10%, transparent)",
              border: "1px solid color-mix(in srgb, var(--green) 30%, transparent)",
            }}
          >
            <div
              className="w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0"
              style={{ background: "var(--green)" }}
            >
              <span className="text-white text-[12px] font-bold">✓</span>
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>
                Variance reviewed · {justReconciled.major + justReconciled.minor} variance
                {justReconciled.major + justReconciled.minor !== 1 ? "s" : ""} across {justReconciled.counted} counted SKUs
              </p>
              <p className="text-[12px] mt-0.5" style={{ color: "var(--text-3)" }}>
                Report exported. Read-only — nothing was posted to Tally.
              </p>
            </div>
            <button
              onClick={() => setJustReconciled(null)}
              className="p-1 cursor-pointer"
              style={{ color: "var(--text-4)" }}
              aria-label="Dismiss"
            >
              <span className="text-lg leading-none">×</span>
            </button>
          </div>
        )}

        {data && (
          <>
            {/* Catalog gap, stated honestly: no function exposes
                stock_item_batch_allocations → no godown/batch split.
                Dev-only — this is an internal backend-gap note (and names an
                RPC), so it's hidden from clients (new.rikoai.in). */}
            {!IS_CLIENT_MODE && (
              <div
                className="mb-4 rounded-lg px-3 py-2 flex items-center gap-2 text-[12px]"
                style={{
                  background: "var(--bg-surface)",
                  border: "1px dashed var(--border)",
                  color: "var(--text-4)",
                }}
              >
                <Info size={11} />
                Godown / batch split is not available — the curated function library has no
                batch-allocations function. Flagged as a backend gap (needs a
                get_stock_godown_split RPC).
              </div>
            )}

            {/* Summary cards.
                Total SKUs   → get_stock_items_paginated.total_count
                Σ item value → Σ get_stock_items_paginated.amount (display
                               aggregation — no stock-value-total fn exists)
                Need attention → status from get_inventory_forecasting_data
                Books closing → get_stock_in_hand_balances.closing_stock
                               (SIGNED — negative shown negative) */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
              <KpiCard
                label="Σ Item values"
                value={`₹${fLC(data.sumItemValue)}`}
                color="var(--green)"
                sub={`${data.totalSkus} SKUs`}
              />
              <KpiCard label="In Stock" value={String(data.inStock)} color="var(--blue)" />
              <KpiCard
                label="Need Attention"
                value={String(data.lowStock + data.outOfStock)}
                color="var(--red)"
                sub={`${data.lowStock} low · ${data.outOfStock} out`}
              />
              <KpiCard
                label="Closing stock (books)"
                value={data.booksClosing !== null ? fmtSigned(data.booksClosing) : "NA"}
                color="var(--purple)"
                sub={
                  data.booksOpening !== null
                    ? `opening ${fmtSigned(data.booksOpening)} · window ${data.windowFrom.slice(0, 7)}→${data.windowTo.slice(0, 7)}`
                    : clientSafe("get_stock_in_hand_balances", "")
                }
                warn={data.booksClosing !== null && data.booksClosing < 0
                  ? "Negative books valuation — the extract's purchase-side stock entries are incomplete; shown signed, never abs()'d."
                  : undefined}
              />
            </div>

            {/* Search */}
            <div className="flex gap-2 mb-4">
              <div
                className="flex items-center gap-2 rounded-lg px-3 py-2 flex-1"
                style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
              >
                <Search size={14} style={{ color: "var(--text-4)" }} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search products or HSN..."
                  className="bg-transparent text-xs outline-none flex-1"
                  style={{ color: "var(--text-1)" }}
                />
              </div>
            </div>

            {/* Item table — every column from get_stock_items_paginated;
                Reorder + Status columns from get_inventory_forecasting_data. */}
            {filtered.length === 0 ? (
              <StateCard
                icon={<Info size={14} style={{ color: "var(--text-3)" }} />}
                title={searchQuery ? "No items match the search" : "No stock items on the books"}
                body={
                  searchQuery
                    ? "Try a different product name or HSN code."
                    : "The item master for this company is empty."
                }
              />
            ) : (
              <>
                <div
                  className="hidden sm:block rounded-md overflow-hidden"
                  style={{ border: "1px solid var(--border)" }}
                >
                  <table className="w-full text-xs">
                    <thead>
                      <tr style={{ background: "var(--bg-surface)" }}>
                        {["Product", "HSN", "Unit", "Qty", "Avg buy rate", "Value", "Reorder pt", "Status"].map((h) => (
                          <th
                            key={h}
                            className={`px-3 py-2.5 font-semibold ${["Qty", "Avg buy rate", "Value", "Reorder pt"].includes(h) ? "text-right" : h === "Status" ? "text-center" : "text-left"}`}
                            style={{ color: "var(--text-4)", borderBottom: "1px solid var(--border)" }}
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.slice(0, 100).map((item, idx) => {
                        const st = STATUS_CFG[item.status];
                        return (
                          <tr
                            key={item.tallyId}
                            onClick={() => setSelectedItem(item)}
                            className="cursor-pointer transition-colors"
                            onMouseEnter={(e) => {
                              e.currentTarget.style.background = "color-mix(in srgb, var(--green) 6%, var(--bg-surface))";
                            }}
                            onMouseLeave={(e) => {
                              e.currentTarget.style.background =
                                idx % 2 === 0 ? "transparent" : "color-mix(in srgb, var(--bg-surface) 40%, transparent)";
                            }}
                            title="Open item detail — transactions, top parties, monthly movement"
                            style={{
                              background:
                                idx % 2 === 0
                                  ? "transparent"
                                  : "color-mix(in srgb, var(--bg-surface) 40%, transparent)",
                              borderTop: "1px solid var(--border)",
                            }}
                          >
                            <td className="px-3 py-2.5 max-w-[280px] truncate" style={{ color: "var(--text-1)" }} title={item.name}>
                              {item.name}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[12px]" style={{ color: "var(--text-4)" }}>
                              {item.hsn || "—"}
                            </td>
                            <td className="px-3 py-2.5 text-[12px]" style={{ color: "var(--text-4)" }}>
                              {item.unit || "—"}
                            </td>
                            <td
                              className="px-3 py-2.5 text-right tabular-nums"
                              style={{ color: item.qty < 0 ? "var(--red)" : "var(--text-1)" }}
                              title={item.qty < 0 ? "Negative book quantity — oversold or unposted purchases in the extract" : undefined}
                            >
                              {item.qty.toLocaleString("en-IN")}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: "var(--text-3)" }}>
                              {item.avgPurchaseRate > 0 ? fmtAmt(item.avgPurchaseRate) : "—"}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: "var(--text-1)" }}>
                              {item.value !== 0 ? fmtAmt(item.value) : "—"}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: "var(--text-3)" }}>
                              {item.reorderPoint && item.reorderPoint > 0 ? item.reorderPoint.toLocaleString("en-IN") : "—"}
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <Pill color={st.color}>{st.label}</Pill>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {filtered.length > 100 && (
                    <p className="px-3 py-2 text-[12px]" style={{ color: "var(--text-4)", borderTop: "1px solid var(--border)" }}>
                      Showing top 100 of {filtered.length.toLocaleString("en-IN")} by value — search to narrow.
                    </p>
                  )}
                </div>

                {/* Mobile cards */}
                <div className="sm:hidden space-y-2">
                  {filtered.slice(0, 40).map((item) => {
                    const st = STATUS_CFG[item.status];
                    return (
                      <div
                        key={item.tallyId}
                        className="rounded-md p-3"
                        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
                      >
                        <div className="flex items-start justify-between mb-2">
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium truncate" style={{ color: "var(--text-1)" }}>
                              {item.name}
                            </p>
                            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
                              {item.hsn || "—"} · {item.unit || "—"}
                            </p>
                          </div>
                          <Pill color={st.color}>{st.label}</Pill>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-[12px]">
                          <div>
                            <p style={{ color: "var(--text-4)" }}>Qty</p>
                            <p className="font-semibold" style={{ color: item.qty < 0 ? "var(--red)" : "var(--text-1)" }}>
                              {item.qty.toLocaleString("en-IN")}
                            </p>
                          </div>
                          <div>
                            <p style={{ color: "var(--text-4)" }}>Value</p>
                            <p className="font-semibold" style={{ color: "var(--text-1)" }}>
                              {item.value !== 0 ? fmtAmt(item.value) : "—"}
                            </p>
                          </div>
                          <div>
                            <p style={{ color: "var(--text-4)" }}>Reorder pt</p>
                            <p className="font-semibold" style={{ color: "var(--text-3)" }}>
                              {item.reorderPoint && item.reorderPoint > 0 ? item.reorderPoint : "—"}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {/* ── Dead stock — derived from fn fields only:
                qty>0 AND (last_sale_date null OR avg_monthly_sales=0
                OR months_of_stock>=999) from get_inventory_forecasting_data. ── */}
            <div className="mt-8">
              <div
                className="rounded-md p-4 mb-4"
                style={{
                  background: "color-mix(in srgb, var(--yellow) 8%, var(--bg-surface))",
                  border: "1px solid color-mix(in srgb, var(--yellow) 25%, transparent)",
                }}
              >
                <div className="flex items-start gap-3">
                  <span
                    className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
                    style={{ background: "color-mix(in srgb, var(--yellow) 18%, transparent)" }}
                  >
                    <AlertTriangle size={15} style={{ color: "var(--yellow)" }} />
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold mb-0.5" style={{ color: "var(--text-1)" }}>
                      Dead Stock — no recorded sales in the 6-month window
                    </p>
                    <p className="text-xs" style={{ color: "var(--text-2)" }}>
                      <span className="font-semibold" style={{ fontFamily: "'Space Grotesk', sans-serif" }}>
                        {data.dead.count} SKUs
                      </span>
                      {" · "}
                      <span
                        className="font-semibold tabular-nums"
                        style={{ color: "var(--yellow)", fontFamily: "'Space Grotesk', sans-serif" }}
                      >
                        {formatINR(data.dead.totalValue)}
                      </span>
                      {` tied up (${data.dead.pctOfItemValue}% of item value)${fnCite(" · per get_inventory_forecasting_data")}`}
                    </p>
                  </div>
                </div>
              </div>

              {data.dead.count === 0 ? (
                <StateCard
                  icon={<Info size={14} style={{ color: "var(--green)" }} />}
                  title="No dead stock in the window"
                  body="Every positive-quantity SKU recorded at least one sale in the last 6 months."
                />
              ) : (
                <div
                  className="rounded-md overflow-hidden mb-4 overflow-x-auto"
                  style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
                >
                  <table className="w-full text-xs">
                    <thead>
                      <tr style={{ background: "var(--bg-secondary)" }}>
                        {["Product", "Qty", "Value", "Last sold", "Months of stock"].map((h) => (
                          <th
                            key={h}
                            className={`px-3 py-2.5 font-medium text-[12px] ${["Qty", "Value"].includes(h) ? "text-right" : "text-left"}`}
                            style={{ color: "var(--text-4)" }}
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.dead.items.slice(0, 25).map((item, idx) => (
                        <tr
                          key={item.tallyId}
                          onClick={() => setSelectedItem(item)}
                          className="cursor-pointer"
                          title="Open item detail — transactions, top parties, monthly movement"
                          style={{
                            borderTop: "1px solid var(--border)",
                            background:
                              idx % 2 === 0
                                ? "transparent"
                                : "color-mix(in srgb, var(--bg-secondary) 50%, transparent)",
                          }}
                        >
                          <td className="px-3 py-2.5 truncate max-w-[280px]" style={{ color: "var(--text-1)" }} title={item.name}>
                            {item.name}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: "var(--text-2)" }}>
                            {item.qty.toLocaleString("en-IN")}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums font-bold" style={{ color: "var(--text-1)" }}>
                            {item.value !== 0 ? formatINR(item.value) : "—"}
                          </td>
                          <td className="px-3 py-2.5 text-[12px]" style={{ color: "var(--text-4)" }}>
                            {item.lastSaleDate ?? "never"}
                          </td>
                          <td className="px-3 py-2.5 text-[12px]" style={{ color: "var(--text-4)" }}>
                            {item.monthsOfStock !== null
                              ? item.monthsOfStock >= 999
                                ? "no sell-through"
                                : `${item.monthsOfStock}`
                              : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {data.dead.count > 25 && (
                    <p className="px-3 py-2 text-[12px]" style={{ color: "var(--text-4)", borderTop: "1px solid var(--border)" }}>
                      Top 25 of {data.dead.count} by value shown.
                    </p>
                  )}
                </div>
              )}

              {/* Skill handoff — same launch grammar as everywhere else. */}
              {data.dead.count > 0 && (
                <button
                  onClick={() =>
                    window.dispatchEvent(
                      new CustomEvent("riko:ask-riko", { detail: "Run dead stock liquidation" }),
                    )
                  }
                  className="w-full text-xs font-semibold px-4 py-2.5 rounded-lg cursor-pointer"
                  style={{ color: "white", background: "var(--green)" }}
                >
                  Generate liquidation plan ({data.dead.count} SKUs · {formatINR(data.dead.totalValue)})
                </button>
              )}
            </div>
          </>
        )}
      </motion.div>

      <PhysicalStockModal
        open={reconOpen}
        onClose={() => setReconOpen(false)}
        onConfirm={handleReconConfirm}
      />

      {/* Item drill-in — transactions / top parties / monthly movement,
          all from the item fns (rikoai.in parity). Live mode only. */}
      {selectedItem && isLive && (
        <ItemDetailSheet cid={liveCid} item={selectedItem} onClose={() => setSelectedItem(null)} />
      )}
    </>
  );
}

function StateCard({
  icon,
  title,
  body,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  action?: React.ReactNode;
}) {
  return (
    <div
      className="mb-4 rounded-lg p-4 flex items-start gap-3"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      <span className="flex-shrink-0 mt-0.5">{icon}</span>
      <div className="flex-1 min-w-0">
        <p className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>
          {title}
        </p>
        <p className="text-[12px] mt-0.5" style={{ color: "var(--text-3)" }}>
          {body}
        </p>
      </div>
      {action}
    </div>
  );
}

function KpiCard({
  label,
  value,
  color,
  sub,
  warn,
}: {
  label: string;
  value: string;
  color: string;
  sub?: string;
  warn?: string;
}) {
  return (
    <div
      className="rounded-md overflow-hidden"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      title={warn}
    >
      <div className="p-3">
        <div className="flex items-center gap-1.5 mb-1">
          <span
            aria-hidden
            className="inline-block flex-shrink-0"
            style={{ width: 5, height: 5, borderRadius: 999, background: color }}
          />
          <p className="text-[12px] uppercase tracking-wider font-medium" style={{ color: "var(--text-4)" }}>
            {label}
          </p>
          {warn && <AlertTriangle size={10} style={{ color: "var(--yellow)" }} />}
        </div>
        <p
          className="text-xl font-semibold tabular-nums"
          style={{
            color: "var(--text-1)",
            fontFamily: "'Space Grotesk', sans-serif",
            letterSpacing: "-0.02em",
          }}
        >
          {value}
        </p>
        {sub && (
          <p className="text-[12px] mt-0.5 truncate" style={{ color: "var(--text-4)" }} title={sub}>
            {sub}
          </p>
        )}
      </div>
    </div>
  );
}

export type { LiveStockItem };
