"use client";

/* ═══════════════════════════════════════════════════════════════
   Day Book — LIVE screen. Per-type voucher totals trace to curated
   DB functions via src/lib/daybook-live.ts. The day-wise voucher
   TABLE now covers EVERY voucher type: Sales (get_sales_bills_data_
   paginated) and Purchase (get_purchase_with_inventory_details) keep
   their dedicated per-bill/per-line fns with an in-UI cross-check that
   the listed bills sum to the fn totals shown above; Receipt / Payment
   / Journal / Contra / Credit·Debit Note are listed from
   get_drill_vouchers_by_type (per-voucher rows for any type). Only the
   per-voucher Dr/Cr ledger legs remain unsurfaced (voucher-level here).
   Date filtering happens inside the functions on the DATE column (no
   client-side timezone arithmetic). No mock fallback.
   ═══════════════════════════════════════════════════════════════ */

import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ArrowRight,
  BookOpen,
  Info,
  AlertTriangle,
  RefreshCw,
  Search,
  X,
  ChevronLeft,
  ChevronRight,
  ListFilter,
  ChevronDown,
  ChevronUp,
  Check,
  FileText,
  Loader2,
  Download,
  Share2,
  Landmark,
  SlidersHorizontal,
} from "lucide-react";
import { usePendingEntries } from "@/lib/use-pending-entries";
import { blockIfLocked } from "@/lib/subscription-lock";
import { AgentInResidence } from "@/components/screens-shared/agent-in-residence";
import { clientSafe } from "@/lib/feature-flags";
import {
  useDaybookData,
  fetchRange,
  retryLiveDaybook,
  setDaybookCustomRange,
  type DaybookRangeKey,
} from "@/lib/daybook-live";
import { DashboardDateRange } from "@/components/dashboard/date-range-picker";
import { fetchDashboardPeriods, type DashboardPeriod } from "@/lib/dashboard-live";
import { useLiveCompanyName, useLiveCompany } from "@/lib/live-data";
import { fetchVoucherDetail, fetchSalesVoucherItems, fetchVoucherHeader, fetchCompanyProfile, fetchBankLedgers, fetchVoucherInvoiceMeta, fetchVoucherPartyDetails, fetchSharedVoucherInvoice, type VoucherDetail, type VoucherLine, type VoucherItems, type VoucherHeader, type CompanyProfile, type InvoiceBankAccount, type VoucherInvoiceMeta, type VoucherPartyDetails } from "@/lib/drilldown-live";
import { fetchVoucherGP, type VoucherGP } from "@/lib/sales-live";
import { getDefaultBankLedger } from "@/lib/default-bank";
import type { InvoicePdfData } from "@/lib/invoice-pdf";

/* Invoice declaration — editable per user and persisted (company-wide default). */
const DEFAULT_DECLARATION =
  "We declare that this invoice shows the actual price of the goods/services described and that all particulars are true and correct.";
const DECLARATION_KEY = "riko_invoice_declaration";

const TYPE_COLORS: Record<string, string> = {
  Sales: "var(--green)",
  Purchase: "var(--orange)",
  Receipt: "var(--blue)",
  Payment: "var(--red)",
  Journal: "var(--purple)",
  Contra: "var(--teal, #00BCD4)",
};

/** Indian-grouped rupees (1,23,45,678). */
const inr = (v: number) => "₹" + Math.round(v).toLocaleString("en-IN");

/** ISO date (YYYY-MM-DD) → "30 Apr 2025" for friendlier display.
 *  String-parsed (not `new Date`) to avoid any timezone shift. */
const V_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDate = (iso: string): string => {
  const [y, m, d] = iso.split("-");
  return y && m && d ? `${Number(d)} ${V_MONTHS[Number(m) - 1] ?? m} ${y}` : iso;
};

export function DaybookScreen() {
  const { data, loading, error, isLive, cid } = useDaybookData();
  const [activeRange, setActiveRange] = useState<DaybookRangeKey>("anchor-month");
  const [periods, setPeriods] = useState<DashboardPeriod[]>([]);
  // Ignore the date-range control's fire-on-mount so the default stays the
  // anchor month; only a real user pick switches to the custom window.
  const calFirst = useRef(true);
  // Search filters the loaded voucher rows (party / invoice / type /
  // date) — display filtering only; window totals stay untouched.
  const [query, setQuery] = useState("");
  // Voucher-type filter is lifted here so the pie chart can set it (and scroll
  // to the table) as well as the table's own dropdown.
  const [voucherTypeFilter, setVoucherTypeFilter] = useState("all");
  const tableRef = useRef<HTMLDivElement>(null);
  const selectVoucherType = (type: string) => {
    setVoucherTypeFilter(type);
    requestAnimationFrame(() => tableRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const pendingLive = usePendingEntries();

  useEffect(() => {
    if (data) void fetchRange(cid, activeRange);
  }, [data, cid, activeRange]);

  useEffect(() => {
    calFirst.current = true;
    fetchDashboardPeriods().then((r) => setPeriods(r?.periods ?? [])).catch(() => setPeriods([]));
  }, [cid]);

  // Draft/pending callout — REAL staged entries only (the session store
  // populated when a voucher is posted for review). No hardcoded sample
  // seed, so the queue reflects genuine workflow state and stays hidden
  // until the user actually stages something.
  const draftCount = pendingLive.filter((e) => e.state === "draft").length;
  const pendingCount = pendingLive.filter((e) => e.state === "pending").length;

  const rangeRows = data?.byRange[activeRange];
  const rangeVouchers = data?.vouchersByRange[activeRange];
  // Per-type voucher counts for the active window (every type) — shown
  // on each breakdown bar.
  const rangeCounts = data?.countsByRange[activeRange];

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.1 }}
      transition={{ duration: 0.4 }}
      className="px-4 py-4 max-w-6xl w-full"
    >
      <div className="flex items-start justify-between gap-3 mb-1 flex-wrap">
        <h2 className="text-lg font-bold" style={{ color: "var(--text-1)" }}>
          Day Book
        </h2>
      </div>

      {(draftCount > 0 || pendingCount > 0) && (
        <button
          onClick={() => window.dispatchEvent(new CustomEvent("riko:navigate", { detail: "entries" }))}
          className="w-full mb-4 rounded-lg p-3 flex items-center gap-3 cursor-pointer text-left"
          style={{
            background: "color-mix(in srgb, var(--yellow) 8%, var(--bg-surface))",
            border: "1px solid color-mix(in srgb, var(--yellow) 25%, transparent)",
          }}
        >
          <BookOpen size={14} style={{ color: "var(--yellow)" }} />
          <span className="flex-1 text-[12px]" style={{ color: "var(--text-2)" }}>
            <strong>{draftCount + pendingCount}</strong> entr{draftCount + pendingCount === 1 ? "y" : "ies"} waiting in the
            approval queue ({draftCount} draft · {pendingCount} pending)
          </span>
          <ArrowRight size={12} style={{ color: "var(--text-4)" }} />
        </button>
      )}

      {/* Live mode derives suggestions from the window's fn outputs
          (buildLiveProposals in daybook-live) — the sample p-db-*
          cards only render when live mode is off. */}
      <AgentInResidence
        config={{
          header: {
            icon: BookOpen,
            title: "Day Book agent",
            subtitle: data
              ? `${data.types.length} voucher types on the books · totals + bill lists window-scoped · every number names its function.`
              : "Scans posted vouchers for duplicates, outliers and GST gaps.",
          },
          proposalIds: data ? [] : ["p-db-001", "p-db-002", "p-db-003", "p-db-004"],
          liveProposals: data?.liveProposals?.length ? data.liveProposals : undefined,
          procedureSlugs: ["voucher-anomaly-scan", "monthly-mis"],
          maxProposals: 4,
        }}
      />

      {isLive === false && (
        <StateCard
          icon={<Info size={14} style={{ color: "var(--text-3)" }} />}
          title="Live data not configured"
          body="Day Book reads only the migrated books. Set RIKO_API_BASE + RIKO_DEV_USER_ID on the server to enable it."
        />
      )}
      {loading && (
        <StateCard
          icon={<RefreshCw size={14} className="animate-spin" style={{ color: "var(--green)" }} />}
          title="Reading voucher types…"
          body={clientSafe("get_distinct_voucher_types · get_voucher_types_data · get_voucher_total_amount per type", "Live from your Tally day book · read-only")}
        />
      )}
      {error && (
        <StateCard
          icon={<AlertTriangle size={14} style={{ color: "var(--red)" }} />}
          title="Live day book fetch failed"
          body={error}
          action={
            <button
              onClick={retryLiveDaybook}
              className="flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer"
              style={{ background: "var(--red)", color: "#fff" }}
            >
              Retry <ArrowRight size={11} />
            </button>
          }
        />
      )}

      {data && (
        <>
          {/* Date-range control — windows are pure dates compared to
              invoice_date inside the fns (no TZ math anywhere). The
              voucher search now sits directly above the table it filters. */}
          <div className="flex items-center justify-end gap-1.5 mb-1 flex-wrap">
            <DashboardDateRange
              key={cid}
              periods={periods}
              seed={{ label: data.ranges["anchor-month"].label, from: data.ranges["anchor-month"].from, to: data.ranges["anchor-month"].to }}
              onPick={(p) => {
                if (calFirst.current) { calFirst.current = false; return; }
                setDaybookCustomRange(cid, p.from, p.to, p.label);
                setActiveRange("custom");
              }}
            />
          </div>

          {/* Per-type totals for the window — one get_voucher_total_amount
              call per type; the sum row adds the fn outputs for display. */}
          {!rangeRows ? (
            <StateCard
              icon={<RefreshCw size={14} className="animate-spin" style={{ color: "var(--green)" }} />}
              title="Totalling the window…"
              body={clientSafe(`get_voucher_total_amount × ${data.types.length} types`, "Totalling your live Tally day book")}
            />
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
                {rangeRows.slice(0, 8).map((r) => {
                  // Tapping a type tile sets the table's voucher-type filter to
                  // that type (and scrolls down to it) — same as the donut.
                  const isActive = voucherTypeFilter === r.type;
                  return (
                    <button
                      key={r.type}
                      type="button"
                      onClick={() => selectVoucherType(r.type)}
                      title={`Filter the table to ${r.type} vouchers`}
                      className="rounded-md p-3 text-left cursor-pointer transition-colors"
                      style={{
                        background: isActive ? "var(--bg-hover)" : "var(--bg-surface)",
                        border: `1px solid ${isActive ? "var(--green)" : "var(--border)"}`,
                      }}
                      onMouseEnter={(e) => { if (!isActive) e.currentTarget.style.background = "var(--bg-hover)"; }}
                      onMouseLeave={(e) => { if (!isActive) e.currentTarget.style.background = "var(--bg-surface)"; }}
                    >
                      <div className="flex items-center gap-1.5 mb-1">
                        <span
                          aria-hidden
                          style={{ width: 5, height: 5, borderRadius: 999, background: TYPE_COLORS[r.type] ?? "var(--text-3)" }}
                        />
                        <p className="text-[12px] uppercase tracking-wider font-medium" style={{ color: "var(--text-4)" }}>
                          {r.type}
                        </p>
                      </div>
                      <p
                        className="text-lg font-semibold tabular-nums"
                        style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
                      >
                        {r.amount !== 0 ? inr(r.amount) : "₹0"}
                      </p>
                    </button>
                  );
                })}
              </div>

              {/* Voucher type breakdown — horizontal bars (fn totals over
                  the max). Counts only where a fn provides them:
                  Sales = get_sales_bills_data_paginated.total_count;
                  Purchase = deduped voucher list length. */}
              <div
                className="rounded-md p-4 mb-5"
                style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
              >
                <p className="text-xs font-semibold mb-3" style={{ color: "var(--text-2)" }}>
                  Voucher type breakdown — {data.ranges[activeRange].label}
                </p>
                <VoucherDonut rows={rangeRows} counts={rangeCounts} onSelectType={selectVoucherType} />
              </div>

              {/* Daily Sales pulse — get_daily_sales_total per day of the
                  ANCHOR month (raw scalar per call). Sales only: no daily
                  fn exists for the other voucher types. */}
              {activeRange === "anchor-month" && data.dailySales && data.dailySales.length > 0 && (
                <DailyPulse days={data.dailySales} label={data.anchorLabel} />
              )}

              {/* Voucher search + day-wise table for the listable types.
                  The search bar sits right above the table it filters. */}
              {rangeVouchers && (
                <div ref={tableRef} style={{ scrollMarginTop: 12 }}>
                  <div
                    className="flex items-center gap-2 mb-2 px-3 py-1.5 rounded-md"
                    style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
                  >
                    <Search size={12} style={{ color: "var(--text-4)", flexShrink: 0 }} />
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search vouchers — party, invoice #, type…"
                      className="w-full bg-transparent outline-none text-[12px]"
                      style={{ color: "var(--text-1)" }}
                    />
                  </div>
                  <VoucherTable
                    vouchers={rangeVouchers}
                    query={query}
                    rangeLabel={data.ranges[activeRange].label}
                    typeFilter={voucherTypeFilter}
                    onTypeFilterChange={setVoucherTypeFilter}
                  />
                </div>
              )}
            </>
          )}

          {/* All-time voucher-totals table removed (12 Jun, user call) —
              the lifetime data still feeds the credit-note proposal. */}
        </>
      )}
    </motion.div>
  );
}

function StateCard({ icon, title, body, action }: { icon: React.ReactNode; title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="mb-4 rounded-lg p-4 flex items-start gap-3" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <span className="flex-shrink-0 mt-0.5">{icon}</span>
      <div className="flex-1 min-w-0">
        <p className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>{title}</p>
        <p className="text-[12px] mt-0.5" style={{ color: "var(--text-3)" }}>{body}</p>
      </div>
      {action}
    </div>
  );
}

const lakh = (v: number): string =>
  Math.abs(v) >= 100000 ? `₹${(v / 100000).toFixed(1)}L` : inr(v);

/** Animated donut of voucher totals by type — replaces the horizontal
 *  bars. Slices grow in on mount; hovering a slice (or its legend row)
 *  pops it out, dims the rest, and swaps the centre readout to that
 *  type. Legend and donut cross-highlight both ways. */
function VoucherDonut({
  rows,
  counts,
  onSelectType,
}: {
  rows: { type: string; amount: number }[];
  counts?: Record<string, number>;
  // Clicking a slice / legend row filters the table to that type + scrolls to it.
  onSelectType?: (type: string) => void;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const data = rows.filter((r) => r.amount > 0);
  const total = data.reduce((s, r) => s + r.amount, 0);

  const size = 184;
  const cx = size / 2;
  const cy = size / 2;
  const R = 84; // outer radius
  const r = 52; // inner radius (donut hole)

  // Annular-segment path for the slice spanning angles a0→a1 (radians).
  const arc = (a0: number, a1: number) => {
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const pt = (rad: number, ang: number) => `${cx + rad * Math.cos(ang)} ${cy + rad * Math.sin(ang)}`;
    return `M ${pt(R, a0)} A ${R} ${R} 0 ${large} 1 ${pt(R, a1)} L ${pt(r, a1)} A ${r} ${r} 0 ${large} 0 ${pt(r, a0)} Z`;
  };

  // Cumulative slices, starting at 12 o'clock (−90°).
  let acc = -Math.PI / 2;
  const segments = data.map((row) => {
    const frac = total > 0 ? row.amount / total : 0;
    const a0 = acc;
    const a1 = acc + frac * Math.PI * 2;
    acc = a1;
    return { ...row, frac, a0, a1, mid: (a0 + a1) / 2, color: TYPE_COLORS[row.type] ?? "var(--text-3)" };
  });
  const active = hovered ? segments.find((s) => s.type === hovered) ?? null : null;

  if (data.length === 0) {
    return (
      <p className="text-[12px] py-6 text-center" style={{ color: "var(--text-4)" }}>
        No voucher amounts in this window.
      </p>
    );
  }

  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-5">
      {/* Donut + centre readout */}
      <div className="relative flex-shrink-0 mx-auto sm:mx-0" style={{ width: size, height: size }}>
        <motion.svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          initial={{ opacity: 0, scale: 0.85 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
        >
          {segments.length === 1 ? (
            <circle cx={cx} cy={cy} r={(R + r) / 2} fill="none" stroke={segments[0].color} strokeWidth={R - r} />
          ) : (
            segments.map((s) => {
              const isHover = hovered === s.type;
              const pop = isHover ? 7 : 0;
              return (
                <motion.path
                  key={s.type}
                  d={arc(s.a0, s.a1)}
                  fill={s.color}
                  initial={false}
                  animate={{
                    x: Math.cos(s.mid) * pop,
                    y: Math.sin(s.mid) * pop,
                    opacity: hovered && !isHover ? 0.4 : 1,
                  }}
                  transition={{ duration: 0.25, ease: "easeOut" }}
                  style={{ cursor: "pointer" }}
                  onMouseEnter={() => setHovered(s.type)}
                  onMouseLeave={() => setHovered(null)}
                  onClick={() => onSelectType?.(s.type)}
                >
                  <title>{`Filter table to ${s.type}`}</title>
                </motion.path>
              );
            })
          )}
        </motion.svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center px-6">
          <AnimatePresence mode="wait">
            <motion.div
              key={active ? active.type : "total"}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.15 }}
              className="flex flex-col items-center"
            >
              {active ? (
                <>
                  <span className="text-[11px] font-bold uppercase tracking-wide" style={{ color: active.color }}>{active.type}</span>
                  <span className="text-base font-bold tabular-nums leading-tight" style={{ color: "var(--text-1)" }}>{lakh(active.amount)}</span>
                  <span className="text-[11px] tabular-nums" style={{ color: "var(--text-4)" }}>{Math.round(active.frac * 100)}%</span>
                </>
              ) : (
                <>
                  <span className="text-lg font-bold tabular-nums leading-tight" style={{ color: "var(--text-1)" }}>{lakh(total)}</span>
                  <span className="text-[11px] uppercase tracking-wide" style={{ color: "var(--text-4)" }}>total</span>
                </>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* Legend — cross-highlights with the donut. */}
      <div className="flex-1 min-w-0 w-full space-y-0.5">
        {segments.map((s) => {
          const isHover = hovered === s.type;
          const count = counts?.[s.type];
          return (
            <div
              key={s.type}
              className="flex items-center gap-2 rounded-md px-2 py-1 cursor-pointer transition-colors"
              style={{ background: isHover ? "var(--bg-hover)" : "transparent", opacity: hovered && !isHover ? 0.55 : 1 }}
              onMouseEnter={() => setHovered(s.type)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => onSelectType?.(s.type)}
              title={`Filter table to ${s.type}`}
            >
              <span style={{ width: 9, height: 9, borderRadius: 999, background: s.color, flexShrink: 0 }} />
              <span className="text-[12px] flex-1 truncate" style={{ color: "var(--text-2)" }}>{s.type}</span>
              <span className="text-[11px] tabular-nums w-16 text-right hidden sm:block" style={{ color: "var(--text-4)" }}>
                {count !== undefined ? `${count.toLocaleString("en-IN")} vch${count === 1 ? "" : "s"}` : ""}
              </span>
              <span className="text-[11px] tabular-nums w-9 text-right" style={{ color: "var(--text-4)" }}>{Math.round(s.frac * 100)}%</span>
              <span className="text-[12px] tabular-nums w-20 text-right font-semibold" style={{ color: "var(--text-1)" }}>{inr(s.amount)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Day-wise Sales bars for the anchor month — one fn call per day. */
function DailyPulse({ days, label }: { days: { date: string; amount: number }[]; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const monthAbbr = label.split(" ")[0].slice(0, 3);
  const max = Math.max(1, ...days.map((d) => d.amount));
  const activeDays = days.filter((d) => d.amount > 0).length;
  const W = 760, H = 150, padL = 8, top = 26, bottom = 26;
  const plotH = H - top - bottom;
  const colW = (W - padL * 2) / days.length;
  const barW = Math.max(6, Math.min(18, colW * 0.6));
  return (
    <div className="rounded-md p-4 mb-5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <p className="text-xs font-semibold mb-3" style={{ color: "var(--text-2)" }}>
        Daily sales pulse — {label}
      </p>
      {/* Full-width at every size (a sparse month inside a scroll window
          looks blank when the spike is past the fold). In-SVG labels are
          unreadable at phone scale, so they hide below sm and the chips
          underneath carry the values instead. Hover highlights the day's
          column and floats a popup with the exact date + amount. */}
      <div className="relative">
        {hover !== null && days[hover] && (() => {
          const d = days[hover];
          const barH = Math.max(d.amount > 0 ? 3 : 1, (d.amount / max) * plotH);
          const cxPct = ((padL + colW * hover + colW / 2) / W) * 100;
          const topPct = ((H - bottom - barH) / H) * 100;
          return (
            <div
              className="absolute z-10 pointer-events-none"
              style={{ left: `${cxPct}%`, top: `${topPct}%`, transform: "translate(-50%, -100%)", paddingBottom: 6 }}
            >
              <div
                className="rounded-md px-2.5 py-1.5 text-center whitespace-nowrap"
                style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", boxShadow: "0 6px 18px rgba(0,0,0,0.16)" }}
              >
                <div className="text-[11px] font-semibold" style={{ color: "var(--text-3)" }}>
                  {Number(d.date.slice(8, 10))} {monthAbbr}
                </div>
                <div className="text-[13px] font-bold tabular-nums" style={{ color: d.amount > 0 ? "var(--green)" : "var(--text-4)" }}>
                  {inr(d.amount)}
                </div>
              </div>
            </div>
          );
        })()}
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Daily sales for the month" onMouseLeave={() => setHover(null)}>
          <line x1={padL} x2={W - padL} y1={H - bottom} y2={H - bottom} stroke="var(--border)" strokeWidth="1" />
          {days.map((d, i) => {
            const cx = padL + colW * i + colW / 2;
            const h = (d.amount / max) * plotH;
            const dayNo = Number(d.date.slice(8, 10));
            const isHover = hover === i;
            return (
              <g key={d.date}>
                {isHover && (
                  <rect x={padL + colW * i} y={top - 4} width={colW} height={H - top - bottom + 4} fill="var(--green)" opacity={0.07} />
                )}
                <rect
                  x={cx - barW / 2}
                  y={H - bottom - Math.max(d.amount > 0 ? 3 : 1, h)}
                  width={barW}
                  height={Math.max(d.amount > 0 ? 3 : 1, h)}
                  rx="2"
                  fill={d.amount > 0 ? "var(--green)" : "var(--border)"}
                  opacity={d.amount > 0 ? (isHover ? 1 : 0.9) : 0.6}
                />
                {d.amount > 0 && (
                  <text className="hidden sm:block" x={cx} y={H - bottom - h - 6} textAnchor="middle" fontSize="9" fontWeight="700" fill="var(--green)">
                    {lakh(d.amount)}
                  </text>
                )}
                {(dayNo === 1 || dayNo % 5 === 0) && (
                  <text className="hidden sm:block" x={cx} y={H - 8} textAnchor="middle" fontSize="8.5" fill="var(--text-4)">
                    {dayNo}
                  </text>
                )}
                {/* Full-column hover hit area, on top so hovering anywhere in
                    the day's column shows its popup. */}
                <rect
                  x={padL + colW * i}
                  y={0}
                  width={colW}
                  height={H}
                  fill="transparent"
                  style={{ cursor: "pointer", pointerEvents: "all" }}
                  onMouseEnter={() => setHover(i)}
                />
              </g>
            );
          })}
        </svg>
      </div>
      {/* Invoicing-day chips — the mobile labels (and a desktop summary):
          same fn rows as the bars, biggest day first. */}
      {activeDays > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-2">
          {[...days]
            .filter((d) => d.amount > 0)
            .sort((a, b) => b.amount - a.amount)
            .slice(0, 6)
            .map((d) => (
              <span
                key={d.date}
                className="text-[12px] font-semibold px-1.5 py-0.5 rounded tabular-nums"
                style={{
                  color: "var(--green)",
                  background: "color-mix(in srgb, var(--green) 10%, transparent)",
                }}
              >
                {Number(d.date.slice(8, 10))} {label.split(" ")[0].slice(0, 3)} · {inr(d.amount)}
              </span>
            ))}
          {activeDays > 6 && (
            <span className="text-[12px] px-1 py-0.5" style={{ color: "var(--text-4)" }}>
              +{activeDays - 6} more day{activeDays - 6 === 1 ? "" : "s"}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/** Animated voucher-type filter — a custom dropdown (native <select>
 *  popups can't be transitioned) matching the app's RunDropdown motion:
 *  fade + slide + scale in/out, rotating chevron, close on outside
 *  click / Escape. Colour dots mirror the table's type swatches. */
function VoucherTypeFilter({
  value,
  options,
  onChange,
}: {
  value: string;
  options: string[];
  onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!wrapperRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const items = ["all", ...options];
  const label = value === "all" ? "All types" : value;

  return (
    <div ref={wrapperRef} className="relative inline-block">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="inline-flex items-center gap-1.5 text-[12px] font-medium px-2.5 py-1 rounded-md cursor-pointer transition-colors"
        style={{
          background: "var(--bg-secondary)",
          color: "var(--text-1)",
          border: `1px solid ${open ? "var(--green)" : "var(--border)"}`,
        }}
        title="Filter by voucher type"
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <ListFilter size={12} style={{ color: "var(--text-4)" }} />
        <span>{label}</span>
        <ChevronDown
          size={12}
          style={{
            color: "var(--text-4)",
            transition: "transform 0.2s ease",
            transform: open ? "rotate(180deg)" : "rotate(0deg)",
          }}
        />
      </button>
      <AnimatePresence>
        {open && (
          <motion.ul
            initial={{ opacity: 0, y: -6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.96 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            role="listbox"
            className="absolute right-0 mt-1.5 z-30 rounded-md py-1 max-h-64 overflow-y-auto"
            style={{
              background: "var(--bg-surface)",
              border: "1px solid var(--border)",
              boxShadow: "0 8px 24px rgba(0,0,0,0.18)",
              minWidth: 168,
              transformOrigin: "top right",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {items.map((t) => {
              const selected = t === value;
              const display = t === "all" ? "All types" : t;
              const dot = t === "all" ? null : TYPE_COLORS[t] ?? "var(--text-3)";
              return (
                <li key={t} role="option" aria-selected={selected}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange(t);
                      setOpen(false);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-[12px] cursor-pointer transition-colors"
                    style={{
                      background: selected ? "var(--bg-hover)" : "transparent",
                      color: selected ? "var(--text-1)" : "var(--text-2)",
                      fontWeight: selected ? 600 : 500,
                    }}
                    onMouseEnter={(e) => {
                      (e.currentTarget as HTMLElement).style.background = "var(--bg-hover)";
                    }}
                    onMouseLeave={(e) => {
                      (e.currentTarget as HTMLElement).style.background = selected
                        ? "var(--bg-hover)"
                        : "transparent";
                    }}
                  >
                    {dot ? (
                      <span style={{ width: 6, height: 6, borderRadius: 999, background: dot, flexShrink: 0 }} />
                    ) : (
                      <span style={{ width: 6, height: 6, flexShrink: 0 }} />
                    )}
                    <span className="flex-1 truncate">{display}</span>
                    {selected && <Check size={12} style={{ color: "var(--green)", flexShrink: 0 }} />}
                  </button>
                </li>
              );
            })}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}

/* Rich bank-account picker for the invoice "Company's Bank Details". Mirrors the
   voucher-type filter dropdown (styled button + animated popover, click-outside +
   Esc). Each row shows the bank name, A/c no and IFSC · branch. */
function BankPicker({
  accounts,
  index,
  onChange,
}: {
  accounts: InvoiceBankAccount[];
  index: number;
  onChange: (i: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!wrapperRef.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, [open]);

  if (accounts.length === 0) return null;
  const sel = accounts[index];
  const title = sel ? sel.bankName || sel.ledgerName : "Select bank";

  return (
    <div ref={wrapperRef} className="relative inline-block">
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
        className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-1 rounded-md cursor-pointer transition-colors max-w-[220px]"
        style={{ background: "var(--bg-secondary)", color: "var(--text-1)", border: `1px solid ${open ? "var(--green)" : "var(--border)"}` }}
        title="Choose which bank account prints on this invoice"
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <Landmark size={12} style={{ color: "var(--text-4)", flexShrink: 0 }} />
        <span className="truncate">{title}</span>
        <ChevronDown size={12} style={{ color: "var(--text-4)", flexShrink: 0, transition: "transform 0.2s ease", transform: open ? "rotate(180deg)" : "rotate(0deg)" }} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.ul
            initial={{ opacity: 0, y: -6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.96 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            role="listbox"
            className="absolute right-0 mt-1.5 z-30 rounded-md py-1 max-h-72 overflow-y-auto"
            style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", boxShadow: "0 8px 24px rgba(0,0,0,0.18)", minWidth: 248, transformOrigin: "top right" }}
            onClick={(e) => e.stopPropagation()}
          >
            {accounts.map((acc, i) => {
              const selected = i === index;
              const meta = [acc.ifsc, acc.branch].filter(Boolean).join(" · ");
              return (
                <li key={`${acc.ledgerName}-${i}`} role="option" aria-selected={selected}>
                  <button
                    type="button"
                    onClick={() => { onChange(i); setOpen(false); }}
                    className="w-full flex items-start gap-2 px-3 py-2 text-left cursor-pointer transition-colors"
                    style={{ background: selected ? "var(--bg-hover)" : "transparent" }}
                    onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.background = "var(--bg-hover)"; }}
                    onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.background = selected ? "var(--bg-hover)" : "transparent"; }}
                  >
                    <Landmark size={13} style={{ color: "var(--text-4)", flexShrink: 0, marginTop: 2 }} />
                    <span className="flex-1 min-w-0">
                      <span className="block text-[12px] font-semibold truncate" style={{ color: "var(--text-1)" }}>{acc.bankName || acc.ledgerName}</span>
                      {acc.accountNumber && <span className="block text-[11px] tabular-nums truncate" style={{ color: "var(--text-3)" }}>A/c {acc.accountNumber}</span>}
                      {meta && <span className="block text-[10px] truncate" style={{ color: "var(--text-4)" }}>{meta}</span>}
                    </span>
                    {selected && <Check size={13} style={{ color: "var(--green)", flexShrink: 0, marginTop: 2 }} />}
                  </button>
                </li>
              );
            })}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}

/** The day-wise voucher table for the listable types, with an in-UI
 *  cross-check that listed bills sum to the per-type fn totals. */
function VoucherTable({
  vouchers,
  query,
  rangeLabel,
  typeFilter,
  onTypeFilterChange,
}: {
  vouchers: { date: string; invoice: string; type: string; party: string; amount: number; tallyId: number }[];
  query: string;
  rangeLabel: string;
  // Voucher-type filter is lifted to the parent so the pie chart can set it too.
  typeFilter: string;
  onTypeFilterChange: (v: string) => void;
}) {
  type VRow = (typeof vouchers)[number];
  const [detail, setDetail] = useState<VRow | null>(null);
  // Client-side pagination over the loaded window vouchers.
  const PAGE_SIZE = 25;
  const [page, setPage] = useState(0);
  // Column sort — click the Date / Amount headers to change it. Default: newest first.
  const [sort, setSort] = useState<{ key: "date" | "amount"; dir: "asc" | "desc" }>({ key: "date", dir: "desc" });
  const toggleSort = (key: "date" | "amount") =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "desc" }));
  // Distinct voucher types present in this window, for the dropdown.
  const availableTypes = Array.from(new Set(vouchers.map((v) => v.type))).sort();
  const q = query.trim().toLowerCase();
  const byType = typeFilter === "all" ? vouchers : vouchers.filter((v) => v.type === typeFilter);
  const matched = q
    ? byType.filter(
        (v) =>
          v.party.toLowerCase().includes(q) ||
          v.invoice.toLowerCase().includes(q) ||
          v.type.toLowerCase().includes(q) ||
          v.date.includes(q),
      )
    : byType;
  // Apply the chosen column sort; the other key breaks ties for a stable order.
  const sortDir = sort.dir === "asc" ? 1 : -1;
  const sorted = [...matched].sort((a, b) =>
    sort.key === "amount"
      ? (a.amount - b.amount) * sortDir || b.date.localeCompare(a.date)
      : a.date.localeCompare(b.date) * sortDir || b.amount - a.amount,
  );
  // Reset to the first page when the search, type filter, sort or window changes.
  useEffect(() => {
    setPage(0);
  }, [q, typeFilter, rangeLabel, sort.key, sort.dir]);
  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const start = safePage * PAGE_SIZE;
  const shown = sorted.slice(start, start + PAGE_SIZE);
  return (
    <div className="rounded-md mb-5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <div className="flex items-center justify-between gap-3 px-4 pt-3 pb-3 flex-wrap">
        <p className="text-xs font-semibold" style={{ color: "var(--text-2)" }}>
          Vouchers — {rangeLabel}{" "}
          <span className="font-normal" style={{ color: "var(--text-4)" }}>
            ({typeFilter === "all" ? "all voucher types" : typeFilter})
          </span>
        </p>
        <VoucherTypeFilter value={typeFilter} options={availableTypes} onChange={onTypeFilterChange} />
      </div>
      {matched.length === 0 ? (
        <p className="px-4 pb-3 text-[12px]" style={{ color: "var(--text-4)" }}>
          {q
            ? `Nothing matches “${query.trim()}” in this window's vouchers.`
            : typeFilter === "all"
              ? "No vouchers in this window."
              : `No ${typeFilter} vouchers in this window.`}
        </p>
      ) : (
        /* Mobile (<sm): 3 columns — date + type fold under party so the
           amount never clips off the right edge. ≥sm: all 5 columns. */
        <table className="w-full text-xs">
          <thead>
            <tr style={{ background: "var(--bg-secondary)", borderBottom: "1px solid var(--border)" }}>
              <th className="px-2.5 sm:px-4 py-2.5 text-left text-[10.5px] hidden sm:table-cell" style={{ color: "var(--text-4)" }}>
                <button type="button" onClick={() => toggleSort("date")} className="inline-flex items-center gap-1 font-semibold uppercase tracking-wider cursor-pointer p-0 bg-transparent" style={{ color: sort.key === "date" ? "var(--text-2)" : "inherit" }} title="Sort by date">
                  Date{sort.key === "date" && (sort.dir === "asc" ? <ChevronUp size={11} /> : <ChevronDown size={11} />)}
                </button>
              </th>
              <th className="px-2.5 sm:px-4 py-2.5 text-left font-semibold text-[10.5px] uppercase tracking-wider" style={{ color: "var(--text-4)" }}>Invoice #</th>
              <th className="px-2.5 sm:px-4 py-2.5 text-left font-semibold text-[10.5px] uppercase tracking-wider hidden sm:table-cell" style={{ color: "var(--text-4)" }}>Type</th>
              {/* w-full + max-w-0 on the cells: party absorbs the free width
                  and truncates, so the amount column never clips. */}
              <th className="px-2.5 sm:px-4 py-2.5 text-left font-semibold text-[10.5px] uppercase tracking-wider w-full" style={{ color: "var(--text-4)" }}>Party</th>
              <th className="px-2.5 sm:px-4 py-2.5 text-right text-[10.5px] whitespace-nowrap" style={{ color: "var(--text-4)" }}>
                <button type="button" onClick={() => toggleSort("amount")} className="inline-flex items-center gap-1 font-semibold uppercase tracking-wider cursor-pointer p-0 bg-transparent" style={{ color: sort.key === "amount" ? "var(--text-2)" : "inherit" }} title="Sort by amount">
                  Amount{sort.key === "amount" && (sort.dir === "asc" ? <ChevronUp size={11} /> : <ChevronDown size={11} />)}
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((v, idx) => {
              const color = TYPE_COLORS[v.type] ?? "var(--text-3)";
              // Zebra striping for scannability; hover is applied in JS so it
              // layers cleanly over the inline zebra background.
              const zebra = idx % 2 === 1 ? "color-mix(in srgb, var(--bg-secondary) 45%, transparent)" : "transparent";
              return (
                <tr
                  key={`${v.type}-${v.invoice}-${idx}`}
                  onClick={() => setDetail(v)}
                  title="View voucher detail"
                  className="cursor-pointer transition-colors"
                  style={{ background: zebra }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = "var(--bg-hover)"; }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = zebra; }}
                >
                  {/* Show each voucher's invoice_date on its own row (no
                      repeated-date grouping — every row carries its date). */}
                  <td className="px-2.5 sm:px-4 py-2.5 text-[12px] hidden sm:table-cell whitespace-nowrap tabular-nums" style={{ color: "var(--text-3)" }}>
                    {fmtDate(v.date)}
                  </td>
                  <td className="px-2.5 sm:px-4 py-2.5 text-[12px] break-words tabular-nums" style={{ color: "var(--text-2)" }}>{v.invoice}</td>
                  <td className="px-2.5 sm:px-4 py-2.5 hidden sm:table-cell">
                    <span
                      className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full whitespace-nowrap"
                      style={{ color, background: `color-mix(in srgb, ${color} 13%, transparent)` }}
                    >
                      <span style={{ width: 5, height: 5, borderRadius: 999, background: color, flexShrink: 0 }} />
                      {v.type}
                    </span>
                  </td>
                  <td className="px-2.5 sm:px-4 py-2.5 text-[12px] w-full max-w-0" style={{ color: "var(--text-1)" }}>
                    <span className="block truncate font-medium" title={v.party}>{v.party}</span>
                    {/* date + type fold here below sm */}
                    <span className="flex sm:hidden items-center gap-1.5 mt-1 text-[12px] whitespace-nowrap" style={{ color: "var(--text-4)" }}>
                      <span
                        className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-full"
                        style={{ color, background: `color-mix(in srgb, ${color} 13%, transparent)` }}
                      >
                        <span style={{ width: 4, height: 4, borderRadius: 999, background: color, flexShrink: 0 }} />
                        {v.type}
                      </span>
                      <span className="tabular-nums">{fmtDate(v.date)}</span>
                    </span>
                  </td>
                  <td className="px-2.5 sm:px-4 py-2.5 text-right tabular-nums font-semibold whitespace-nowrap" style={{ color: "var(--text-1)" }}>{inr(v.amount)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {matched.length > 0 && (
        <div
          className="px-4 py-2 flex items-center justify-between gap-3 flex-wrap"
          style={{ borderTop: "1px solid var(--border)" }}
        >
          <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
            Showing {start + 1}–{Math.min(start + PAGE_SIZE, matched.length)} of {matched.length}
            {q ? " matching" : ""} voucher{matched.length === 1 ? "" : "s"} — totals above cover all of them.
          </p>
          {pageCount > 1 && (
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={safePage === 0}
                aria-label="Previous page"
                className="flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1.5 rounded-md"
                style={{
                  background: "var(--bg-secondary)",
                  border: "1px solid var(--border)",
                  color: safePage === 0 ? "var(--text-4)" : "var(--text-2)",
                  cursor: safePage === 0 ? "not-allowed" : "pointer",
                  opacity: safePage === 0 ? 0.5 : 1,
                }}
              >
                <ChevronLeft size={12} /> Prev
              </button>
              <span className="text-[12px] tabular-nums" style={{ color: "var(--text-3)" }}>
                Page {safePage + 1} of {pageCount}
              </span>
              <button
                onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                disabled={safePage >= pageCount - 1}
                aria-label="Next page"
                className="flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1.5 rounded-md"
                style={{
                  background: "var(--bg-secondary)",
                  border: "1px solid var(--border)",
                  color: safePage >= pageCount - 1 ? "var(--text-4)" : "var(--text-2)",
                  cursor: safePage >= pageCount - 1 ? "not-allowed" : "pointer",
                  opacity: safePage >= pageCount - 1 ? 0.5 : 1,
                }}
              >
                Next <ChevronRight size={12} />
              </button>
            </div>
          )}
        </div>
      )}
      {detail && <VoucherInvoice v={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}

/* ── Invoice preview ──────────────────────────────────────────────
   Clicking a voucher row opens a full TallyPrime-style invoice. The
   header (party / invoice no. / date / value / company name) AND the
   posted Dr/Cr ledger particulars are REAL — the particulars are
   fetched per voucher via get_drill_voucher_ledger_lines (the exact
   lines as in Tally). Only the parties' GSTIN/address and the bank
   block are illustrative, seeded deterministically (hybrid demo). */

/** GST state → 2-digit code, for when a real state name is known but its GSTIN
 *  isn't (e.g. B2C sales). When a GSTIN IS present its first 2 digits win. */
const GST_STATE_CODE: Record<string, string> = {
  "jammu and kashmir": "01", "himachal pradesh": "02", "punjab": "03", "chandigarh": "04",
  "uttarakhand": "05", "haryana": "06", "delhi": "07", "rajasthan": "08", "uttar pradesh": "09",
  "bihar": "10", "sikkim": "11", "arunachal pradesh": "12", "nagaland": "13", "manipur": "14",
  "mizoram": "15", "tripura": "16", "meghalaya": "17", "assam": "18", "west bengal": "19",
  "jharkhand": "20", "odisha": "21", "chhattisgarh": "22", "madhya pradesh": "23", "gujarat": "24",
  "maharashtra": "27", "karnataka": "29", "goa": "30", "lakshadweep": "31", "kerala": "32",
  "tamil nadu": "33", "puducherry": "34", "andaman and nicobar islands": "35", "telangana": "36",
  "andhra pradesh": "37", "ladakh": "38",
};
/** 2-digit GST code → Title-cased state name (reverse of GST_STATE_CODE). */
function stateFromCode(code: string): string {
  const hit = Object.entries(GST_STATE_CODE).find(([, c]) => c === code);
  return hit ? hit[0].replace(/\b\w/g, (m) => m.toUpperCase()) : "";
}
/** Bank block stays blank until the user picks one of the company's real bank
 *  ledgers (get_bank_ledgers). No fabricated placeholder account is shown. */
const EMPTY_BANK = { name: "", ac: "", ifsc: "", branch: "" };

const money2 = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Whole-rupee amount → Indian-system words. */
function amountWords(value: number): string {
  const num = Math.round(value);
  if (num === 0) return "Zero";
  const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (n: number): string => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? " " + ones[n % 10] : ""}`);
  const three = (n: number): string => (n >= 100 ? `${ones[Math.floor(n / 100)]} Hundred${n % 100 ? " " + two(n % 100) : ""}` : two(n));
  let n = num;
  const crore = Math.floor(n / 10000000); n %= 10000000;
  const lakh = Math.floor(n / 100000); n %= 100000;
  const thousand = Math.floor(n / 1000); n %= 1000;
  const parts: string[] = [];
  if (crore) parts.push(`${three(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (n) parts.push(three(n));
  return parts.join(" ");
}

/** Party identity is read live (get_voucher_party_details / get_voucher_header /
 *  get_company_profile). Anything the books don't carry is left BLANK, never
 *  fabricated — an empty GSTIN / address / state, exactly as Tally prints an
 *  unset field. The name is the only always-known value. */
function invParty(name: string) {
  return {
    name,
    addr: [] as string[],
    gstin: "",
    state: { name: "", code: "", city: "" },
  };
}

/* ── Particulars reconciliation ──────────────────────────────────────
   get_drill_voucher_ledger_lines returns the posted ledger legs, but on
   an ITEM invoice (Sales / Purchase) the base ledger (Sales A/c /
   Purchase A/c) is carried on the inventory allocation, so it's absent
   from the ledger-lines fn — which leaves the party + taxes only, Dr≠Cr,
   and the goods value missing from the invoice.

   When the posted legs DON'T balance we complete them: keep the real
   party + tax legs, add the base (goods/services) value — taken from the
   voucher's net-of-GST figure (get_order_gross_profit, the same source
   the Sales invoice sheet uses) when it reconciles, else total − tax —
   and post the small rounding residual so the statement ties to the
   voucher total, exactly as Tally's accounting view shows it. Vouchers
   whose legs already balance (Journal / Contra / Receipt / Payment) are
   shown verbatim. */
export interface DisplayLine {
  ledger_name: string;
  group_name: string | null;
  debit: number;
  credit: number;
  synthetic?: boolean;
  /** true = the party (buyer/supplier) leg — shown as the invoice header, not a particular. */
  isParty?: boolean;
}
export interface ReconciledLedger {
  lines: DisplayLine[];
  sumDebit: number;
  sumCredit: number;
  balanced: boolean;
  /** true when we added the inventory-allocated base leg the fn omits. */
  completed: boolean;
}
const TAX_RE = /\b(c?gst|sgst|igst|cess|tax|duty|tcs|tds)\b/i;
const r2 = (n: number) => Math.round(n * 100) / 100;

function reconcileVoucherLedger(
  ledger: VoucherDetail,
  gp: VoucherGP | null,
  v: { amount: number; party: string; type: string },
): ReconciledLedger {
  const legs = ledger.lines;
  const isPartyLeg = (l: VoucherLine) =>
    l.ledger_name === v.party || ["yes", "true", "1"].includes(String(l.is_party_ledger ?? "").toLowerCase());
  const asDisplay = (l: VoucherLine): DisplayLine => ({
    ledger_name: l.ledger_name, group_name: l.group_name, debit: l.debit, credit: l.credit, isParty: isPartyLeg(l),
  });
  // Already balanced (pure ledger vouchers) → show exactly as posted.
  if (ledger.balanced || legs.length === 0) {
    return { lines: legs.map(asDisplay), sumDebit: ledger.sumDebit, sumCredit: ledger.sumCredit, balanced: ledger.balanced, completed: false };
  }

  const party = legs.find(isPartyLeg) ?? null;
  const taxLegs = legs.filter((l) => !isPartyLeg(l) && TAX_RE.test(l.ledger_name));
  const taxTotal = r2(taxLegs.reduce((s, l) => s + (l.debit || l.credit), 0));
  const purchaseSide = ["Purchase", "Payment", "Debit Note"].includes(v.type);
  const partyOnDebit = party ? party.debit >= party.credit : !purchaseSide;
  const partyAmt = party ? party.debit || party.credit : v.amount;

  // Base (goods/services) value: the real net-of-GST figure when it ties
  // out within a rounding tolerance, else (total − tax) so it still
  // reconciles to the voucher amount.
  const tol = Math.max(5, v.amount * 0.005);
  let baseAmt: number, roundoff: number;
  if (gp && Math.abs(partyAmt - gp.total_sales_amount - taxTotal) <= tol) {
    baseAmt = r2(gp.total_sales_amount);
    roundoff = r2(partyAmt - baseAmt - taxTotal);
  } else {
    baseAmt = r2(partyAmt - taxTotal);
    roundoff = 0;
  }

  const baseLabel = purchaseSide ? "Purchase A/c" : ["Sales", "Credit Note"].includes(v.type) ? "Sales A/c" : "Value of Supply";
  const oppDebit = !partyOnDebit; // base + taxes sit opposite the party

  const lines: DisplayLine[] = [];
  lines.push(party
    ? asDisplay(party)
    : { ledger_name: v.party, group_name: partyOnDebit ? "Sundry Debtors" : "Sundry Creditors", debit: partyOnDebit ? partyAmt : 0, credit: partyOnDebit ? 0 : partyAmt, isParty: true });
  lines.push({ ledger_name: baseLabel, group_name: partyOnDebit ? "Sales Accounts" : "Purchase Accounts", debit: oppDebit ? baseAmt : 0, credit: oppDebit ? 0 : baseAmt, synthetic: true });
  for (const t of taxLegs) lines.push(asDisplay(t));
  if (Math.abs(roundoff) >= 0.01) {
    const onOpp = roundoff >= 0; // +residual sits with base/taxes; −residual lands on the party side
    const amt = Math.abs(roundoff);
    const debitSide = onOpp ? oppDebit : partyOnDebit;
    lines.push({ ledger_name: "Rounding Off", group_name: "Indirect Expenses", debit: debitSide ? amt : 0, credit: debitSide ? 0 : amt, synthetic: true });
  }
  const sumDebit = r2(lines.reduce((s, l) => s + l.debit, 0));
  const sumCredit = r2(lines.reduce((s, l) => s + l.credit, 0));
  return { lines, sumDebit, sumCredit, balanced: Math.abs(sumDebit - sumCredit) < 1, completed: true };
}

/* Full invoice — opens on row click. Header figures are live; the rest
   is illustrative for the preview (see the footer note). Exported so the
   Sales party drawer can open the SAME invoice document as the Day Book. */
export function VoucherInvoice({
  v,
  onClose,
  companyId,
  shareToken,
}: {
  v: { date: string; invoice: string; type: string; party: string; amount: number; tallyId: number };
  onClose: () => void;
  /* Explicit company scope for the fetches. The Day Book / Sales drawers ride the
     signed-in user's selected company (useLiveCompany, below). The PUBLIC shared
     statement (/shared/[token]) has no selected company, so it passes the id
     get_shared_party_bills returned for the party — letting the same invoice
     document render on the login-less email link. */
  companyId?: number;
  /* Share-link mode: when set, the invoice is fetched through ONE token-gated
     aggregate (get_shared_voucher_invoice) instead of the per-voucher RPCs, which
     require a signed-in user and 401 on the public /shared page (prod). */
  shareToken?: string;
}) {
  const color = TYPE_COLORS[v.type] ?? "var(--text-3)";

  // Our own company — the NAME is read live from the books; its GSTIN,
  // address and bank aren't exposed by the API, so those stay illustrative
  // (seeded from the name so they're stable per company, not a hardcoded
  // "Riko" placeholder). Falls back to a neutral label when live mode is off.
  const liveName = useLiveCompanyName()?.trim() || "Your Company";
  // Our own company — name from the live books; GSTIN / address / State / PAN
  // from get_company_profile when present, else seeded. Bank stays illustrative
  // (no source). companyProfile is fetched below by company id.
  const [companyProfile, setCompanyProfile] = useState<CompanyProfile | null>(null);
  const company = (() => {
    const base = { ...invParty(liveName), pan: null as string | null, bank: EMPTY_BANK };
    const p = companyProfile;
    if (!p) return base;
    const code = p.gstin?.slice(0, 2) || GST_STATE_CODE[(p.state ?? "").toLowerCase()] || base.state.code;
    const stateName = p.state || (p.gstin ? stateFromCode(p.gstin.slice(0, 2)) : "") || base.state.name;
    // Full address from the profile; drop the pincode from line 2 if it's
    // already in the street line so it isn't printed twice.
    const line2 = [p.city, p.state, (p.pinCode && !(p.address ?? "").includes(p.pinCode)) ? p.pinCode : null, p.country]
      .filter(Boolean).join(", ");
    const addr = p.address ? [p.address, line2].filter((x): x is string => !!x && x.trim() !== "") : base.addr;
    return { name: p.name || liveName, gstin: p.gstin || base.gstin, pan: p.pan, state: { name: stateName, code, city: p.city || base.state.city }, addr, bank: base.bank };
  })();

  // Company's Bank Details — the user picks which of the company's real bank
  // ledgers (get_bank_ledgers, same source as Settings ▸ Bank Details) prints on
  // the invoice. Falls back to the seeded placeholder when live mode is off or
  // the company has no bank ledger.
  const [bankAccounts, setBankAccounts] = useState<InvoiceBankAccount[]>([]);
  const [bankIdx, setBankIdx] = useState(0);
  const selectedBank = bankAccounts[bankIdx] ?? null;
  const invoiceBank = selectedBank
    ? {
        name: selectedBank.bankName || selectedBank.ledgerName,
        ac: selectedBank.accountNumber || "—",
        ifsc: selectedBank.ifsc || "—",
        branch: selectedBank.branch || "—",
      }
    : company.bank;

  // Purchase-side vouchers: the party is the supplier, we're the buyer.
  const purchaseSide = ["Purchase", "Payment", "Debit Note"].includes(v.type);
  // Real party fields (GSTIN / state / pincode + reference + place of supply)
  // from get_voucher_header — replaces the seeded party values when present.
  const [header, setHeader] = useState<VoucherHeader | null>(null);
  // Dispatch / delivery / order fields for the meta grid (get_voucher_invoice_meta).
  const [meta, setMeta] = useState<VoucherInvoiceMeta | null>(null);
  // Party (buyer) ledger — real mailing address (get_voucher_party_details).
  const [party, setParty] = useState<VoucherPartyDetails | null>(null);
  // Per-invoice field customisation (in-memory only — no DB, resets when the
  // invoice is reopened). The user can hide any meta field before printing.
  const [editFields, setEditFields] = useState(false);
  const [hiddenFields, setHiddenFields] = useState<Set<string>>(new Set());
  const hideField = (key: string) => setHiddenFields((s) => new Set(s).add(key));
  // Declaration text — editable inline and persisted to localStorage so the
  // user's wording carries to every future invoice.
  const [declaration, setDeclaration] = useState<string>(DEFAULT_DECLARATION);
  const [editingDecl, setEditingDecl] = useState(false);
  useEffect(() => {
    try { const s = window.localStorage.getItem(DECLARATION_KEY); if (s != null) setDeclaration(s); } catch { /* ignore */ }
  }, []);
  const saveDeclaration = (text: string) => {
    setDeclaration(text);
    try { window.localStorage.setItem(DECLARATION_KEY, text); } catch { /* ignore */ }
  };
  const resetFields = () => { setHiddenFields(new Set()); setEditFields(false); };
  const other = (() => {
    const base = { ...invParty(v.party), pan: null as string | null };
    if (!party && !header) return base;
    // Prefer the party ledger (get_voucher_party_details) for the REAL street /
    // city / GSTIN / state / PIN; fall back to the voucher header, then seeded.
    const gstin = party?.gstin || header?.buyerGstin || base.gstin;
    const stateName = party?.stateName || header?.buyerState || base.state.name;
    const pincode = party?.pinCode || header?.buyerPincode || null;
    const code = gstin?.slice(0, 2) || GST_STATE_CODE[(stateName ?? "").toLowerCase()] || base.state.code;
    const pan = party?.pan ?? null;
    let addr: string[];
    if (party && (party.street || party.city)) {
      // Real mailing address from the ledger: street, city, then "State - PIN".
      addr = [party.street, party.city, [stateName, pincode].filter(Boolean).join(" - ")]
        .filter((x): x is string => !!x && String(x).trim() !== "");
    } else if (header?.buyerState || header?.buyerPincode) {
      // Real state + PIN only — the books carry no street line, so we show none
      // rather than fabricate one.
      addr = [[stateName, pincode].filter(Boolean).join(" - ")].filter((x) => x !== "");
    } else {
      addr = base.addr;
    }
    return { name: party?.ledgerName || base.name, gstin, pan, state: { name: stateName, code, city: base.state.city }, addr };
  })();
  const seller = purchaseSide ? other : company;
  const buyer = purchaseSide ? company : other;

  // Real posted ledger legs (Dr/Cr particulars) for THIS voucher, fetched by
  // tally_id — the exact lines as in Tally, the same source the dashboard's
  // verifiable voucher sheet uses. No more fabricated goods / GST split.
  const liveCid = useLiveCompany();
  const cid = companyId && companyId > 0 ? companyId : liveCid;
  const [ledger, setLedger] = useState<VoucherDetail | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(true);
  const [ledgerError, setLedgerError] = useState(false);
  // The voucher's net-of-GST value (get_order_gross_profit) — used to fill
  // the inventory-allocated base leg the ledger-lines fn omits on item
  // invoices, so the particulars complete and tie to the voucher total.
  const [gp, setGp] = useState<VoucherGP | null>(null);
  const [gpLoading, setGpLoading] = useState(true);
  // Real posted STOCK-ITEM lines (get_sales_voucher_by_name) — the actual
  // goods with quantity / rate, exactly as billed in Tally. Sales-side only;
  // everything else falls back to the reconciled ledger particulars.
  const wantItems = ["Sales", "Credit Note"].includes(v.type);
  const [items, setItems] = useState<VoucherItems | null>(null);
  const [itemsLoading, setItemsLoading] = useState(true);
  useEffect(() => {
    if (!v.tallyId) { setLedgerLoading(false); setGpLoading(false); setItemsLoading(false); return; }
    let alive = true;

    // Per-voucher path — the authenticated RPCs by company id. Used directly by the
    // Day Book / Sales drawers (signed-in company), and as the share-link FALLBACK
    // when the token-gated aggregate is unavailable (e.g. not yet deployed / a dev
    // gateway rebuild dropped it) so the invoice never renders empty where dev-auth
    // can still answer.
    const loadViaCompany = () => {
      if (cid <= 0) { setLedgerLoading(false); setGpLoading(false); setItemsLoading(false); return; }
      setLedgerLoading(true); setLedgerError(false); setGpLoading(true);
      fetchVoucherDetail(cid, v.tallyId)
        .then((d) => { if (alive) { setLedger(d); setLedgerLoading(false); } })
        .catch(() => { if (alive) { setLedgerError(true); setLedgerLoading(false); } });
      fetchVoucherGP(cid, v.tallyId)
        .then((row) => { if (alive) { setGp(row); setGpLoading(false); } })
        .catch(() => { if (alive) { setGpLoading(false); } });
      if (wantItems && v.invoice) {
        setItemsLoading(true);
        fetchSalesVoucherItems(cid, v.invoice, v.amount, v.party)
          .then((r) => { if (alive) { setItems(r); setItemsLoading(false); } })
          .catch(() => { if (alive) { setItemsLoading(false); } });
      } else {
        setItemsLoading(false);
      }
      fetchVoucherHeader(cid, v.tallyId).then((h) => { if (alive) setHeader(h); }).catch(() => {});
      fetchVoucherInvoiceMeta(cid, v.tallyId).then((m) => { if (alive) setMeta(m); }).catch(() => {});
      fetchVoucherPartyDetails(cid, v.tallyId).then((p) => { if (alive) setParty(p); }).catch(() => {});
      fetchCompanyProfile(cid).then((p) => { if (alive) setCompanyProfile(p); }).catch(() => {});
      fetchBankLedgers(cid)
        .then((banks) => {
          if (!alive) return;
          setBankAccounts(banks);
          // Pre-select the company's default bank (Settings ▸ Bank Details), else first.
          const def = getDefaultBankLedger(cid);
          const idx = def ? banks.findIndex((bnk) => bnk.ledgerName === def) : -1;
          setBankIdx(idx >= 0 ? idx : 0);
        })
        .catch(() => {});
    };

    // Share-link mode — one token-gated aggregate call feeds every piece, so the
    // public /shared page renders the SAME invoice without a signed-in user.
    if (shareToken) {
      setLedgerLoading(true); setLedgerError(false); setGpLoading(true); setItemsLoading(true);
      fetchSharedVoucherInvoice(shareToken, v.tallyId, v.amount, v.party)
        .then((agg) => {
          if (!alive) return;
          if (agg) {
            setLedger(agg.detail); setGp(agg.gp); setItems(agg.items);
            setHeader(agg.header); setMeta(agg.meta); setParty(agg.party);
            setCompanyProfile(agg.companyProfile);
            setBankAccounts(agg.bankLedgers); setBankIdx(0);
            setLedgerLoading(false); setGpLoading(false); setItemsLoading(false);
          } else if (cid > 0) {
            loadViaCompany(); // aggregate unavailable → fall back to the per-voucher RPCs
          } else {
            setLedgerError(true); setLedgerLoading(false); setGpLoading(false); setItemsLoading(false);
          }
        })
        .catch(() => {
          if (!alive) return;
          if (cid > 0) loadViaCompany();
          else { setLedgerError(true); setLedgerLoading(false); setGpLoading(false); setItemsLoading(false); }
        });
      return () => { alive = false; };
    }

    loadViaCompany();
    return () => { alive = false; };
  }, [cid, v.tallyId, wantItems, v.invoice, v.amount, v.party, shareToken]);

  // Completed particulars: real legs, plus the base leg the fn omits on
  // item invoices (see reconcileVoucherLedger). Recomputed from both fetches.
  const view = ledger ? reconcileVoucherLedger(ledger, gp, { amount: v.amount, party: v.party, type: v.type }) : null;
  const hasItems = !!items && items.items.length > 0;
  const detailLoading = ledgerLoading || gpLoading || (wantItems && itemsLoading);
  // Particulars for the invoice = the ledger legs OTHER than the party (the
  // party is the buyer, shown in the header), each with a single Amount — the
  // way Tally's voucher shows it. Total = their sum = the voucher value.
  // Non-party legs, with the tax ledgers (CGST/SGST/IGST) always sorted to the
  // end of the table — item/expense legs first, taxes last, before the total.
  const partics = view
    ? view.lines
        .filter((l) => !l.isParty)
        .sort((a, b) => (TAX_RE.test(a.ledger_name) ? 1 : 0) - (TAX_RE.test(b.ledger_name) ? 1 : 0))
    : [];
  const particsTotal = r2(partics.reduce((s, l) => s + (l.debit || l.credit), 0));
  // Rounding = grand total − taxable − GST (matches Tally's "Rounding Off" line).
  const itemRound = hasItems && items ? r2(v.amount - items.taxable - items.cgst - items.sgst - items.igst) : 0;

  // Tax summary for the HSN/SAC breakdown table. Standard GST layout: a single
  // "Integrated Tax" column when IGST applies, else separate "Central Tax" +
  // "State Tax" columns. Amounts come from the live stock-item lines when
  // present, else from the posted tax ledger legs; the rate is derived from
  // amount ÷ taxable value.
  const taxSummary = (() => {
    let taxable: number, igstAmt: number, cgstAmt: number, sgstAmt: number, hsn: string;
    if (hasItems && items) {
      taxable = items.taxable; igstAmt = items.igst; cgstAmt = items.cgst; sgstAmt = items.sgst;
      const hsns = Array.from(new Set(items.items.map((i) => (i.hsn_code || "").trim()).filter(Boolean)));
      hsn = hsns.length === 1 ? hsns[0] : "";
    } else {
      const isTax = (l: DisplayLine) => TAX_RE.test(l.ledger_name);
      const legAmt = (l: DisplayLine) => l.debit || l.credit;
      const sumWhere = (re: RegExp) => partics.filter((l) => re.test(l.ledger_name)).reduce((s, l) => s + legAmt(l), 0);
      igstAmt = sumWhere(/igst/i); cgstAmt = sumWhere(/cgst/i); sgstAmt = sumWhere(/sgst/i);
      taxable = partics.filter((l) => !isTax(l) && !/round/i.test(l.ledger_name)).reduce((s, l) => s + legAmt(l), 0);
      hsn = "";
    }
    const rate = (amt: number) => (taxable > 0 ? Math.round((amt / taxable) * 1000) / 10 : 0);
    return {
      hsn,
      taxable: r2(taxable),
      igst: igstAmt > 0 ? { rate: rate(igstAmt), amount: r2(igstAmt) } : null,
      cgst: cgstAmt > 0 ? { rate: rate(cgstAmt), amount: r2(cgstAmt) } : null,
      sgst: sgstAmt > 0 ? { rate: rate(sgstAmt), amount: r2(sgstAmt) } : null,
      totalTax: r2(igstAmt + cgstAmt + sgstAmt),
    };
  })();

  const title =
    v.type === "Purchase" ? "Purchase Invoice"
    : v.type === "Sales" ? "Tax Invoice"
    : v.type === "Credit Note" ? "Credit Note"
    : v.type === "Debit Note" ? "Debit Note"
    : `${v.type} Voucher`;

  const b = "1px solid var(--border)";
  const lab = (t: string) => <span className="text-[10px] uppercase tracking-wider" style={{ color: "var(--text-4)" }}>{t}</span>;

  // What the honesty notes say about the seller block depends on whether the
  // company profile came back live (get_company_profile) or stayed seeded.
  const sellerNote = companyProfile
    ? "The seller block is your company profile from the books; the bank block is blank until you pick a bank ledger."
    : "The seller-side GSTIN, address and bank are left blank when the books don't carry them — nothing is fabricated.";

  // Invoice meta fields — the full standard set, one source for both the
  // on-screen grid and the printed PDF. Each is user-removable per invoice via
  // the "Edit fields" toggle; hidden keys are dropped from both. Raw value is ""
  // when Tally didn't record it (shows "—" on screen, blank cell in the PDF).
  const metaFields: { key: string; label: string; value: string }[] = [
    { key: "invoice_no", label: "Invoice No.", value: v.invoice },
    { key: "invoice_date", label: "Dated", value: fmtDate(v.date) },
    { key: "voucher_type", label: "Voucher Type", value: v.type },
    { key: "reference", label: "Supplier Invoice No. & Date", value: [header?.reference, header?.referenceDate].filter(Boolean).join(" · ") },
    { key: "terms_of_payment", label: "Mode/Terms of Payment", value: header?.termsOfPayment ?? "" },
    { key: "other_references", label: "Other References", value: meta?.orderReference ?? "" },
    { key: "buyer_order_no", label: "Buyer's Order No.", value: meta?.buyerOrderNo ?? "" },
    { key: "buyer_order_date", label: "Buyer's Order Date", value: meta?.orderDate ?? "" },
    { key: "delivery_note", label: "Delivery Note", value: meta?.deliveryNoteNo ?? "" },
    { key: "delivery_note_date", label: "Delivery Note Date", value: meta?.deliveryNoteDate ?? "" },
    { key: "dispatch_doc", label: "Dispatch Doc No.", value: meta?.dispatchDocNo ?? "" },
    { key: "dispatched_through", label: "Dispatched through", value: meta?.dispatchThrough ?? "" },
    { key: "destination", label: "Destination", value: meta?.destination ?? "" },
    { key: "terms_of_delivery", label: "Terms of Delivery", value: meta?.termsOfDelivery ?? "" },
    { key: "place_of_supply", label: "Place of Supply", value: header?.placeOfSupply || items?.placeOfSupply || buyer.state.name },
  ];
  const visibleMeta = metaFields.filter((f) => !hiddenFields.has(f.key));

  // ── PDF download + share (Web Share attaches the file → WhatsApp on mobile) ──
  const fileBase = `${(v.type || "voucher").replace(/\s+/g, "-")}-${(v.invoice || String(v.tallyId)).replace(/[^\w.-]+/g, "") || v.tallyId}`;
  const buildPdfData = (): InvoicePdfData => {
    let pdfItems: InvoicePdfData["items"];
    let taxRows: InvoicePdfData["taxRows"];
    let taxable: number;
    let note: string;

    if (hasItems && items) {
      // Real stock-item lines with quantity / rate, exactly as billed in Tally.
      pdfItems = items.items.map((it) => ({
        description: it.stock_item_name,
        hsn: it.hsn_code ?? "",
        qty: it.billed_qty.toLocaleString("en-IN"),
        rate: money2(it.rate),
        per: it.unit_name ?? "",
        amount: it.line_amount,
      }));
      taxRows = [];
      if (items.igst > 0) taxRows.push({ label: "IGST", amount: items.igst });
      if (items.cgst > 0) taxRows.push({ label: "CGST", amount: items.cgst });
      if (items.sgst > 0) taxRows.push({ label: "SGST", amount: items.sgst });
      const round = r2(v.amount - items.taxable - items.cgst - items.sgst - items.igst);
      if (Math.abs(round) >= 0.01) taxRows.push({ label: "Rounding Off", amount: round });
      taxable = items.taxable;
      note = `Read live from your Tally books: party, invoice no., date, value, company name, the posted stock-item lines (item, quantity, rate) with GST, and — when recorded on the voucher — the party's GSTIN, state, place of supply, reference no. and terms of payment. The party's street address isn't in the books, so it's left blank. ${sellerNote}`;
    } else {
      // No stock lines (non-sales / not itemised) → the COMPLETED ledger
      // particulars (see reconcileVoucherLedger) so the PDF still carries the
      // goods/services base leg, not just the party + taxes.
      const legs = view?.lines ?? [];
      const isParty = (l: DisplayLine) => l.ledger_name === v.party;
      const isTax = (l: DisplayLine) => TAX_RE.test(l.ledger_name);
      const legAmt = (l: DisplayLine) => (l.debit ? l.debit : l.credit);
      const nonParty = legs.filter((l) => !isParty(l));
      const itemLegs = nonParty.filter((l) => !isTax(l));
      const taxLegs = nonParty.filter((l) => isTax(l));
      pdfItems =
        itemLegs.length > 0
          ? itemLegs.map((l) => ({ description: l.ledger_name, hsn: "", qty: "", rate: "", per: "", amount: legAmt(l) }))
          : [{ description: v.party, hsn: "", qty: "", rate: "", per: "", amount: v.amount }];
      taxRows = taxLegs.map((l) => ({ label: l.ledger_name, amount: legAmt(l) }));
      taxable = pdfItems.reduce((s, it) => s + it.amount, 0);
      note = `Read live from your Tally books: party, invoice no., date, value, company name, the posted ledger particulars, and — when recorded — the party's GSTIN, state, place of supply, reference no. and terms of payment. The party's street address and the goods-only columns (HSN / Quantity / Rate) are left blank when the books don't carry them. ${sellerNote}`;
    }
    const taxTotal = taxRows.filter((r) => TAX_RE.test(r.label)).reduce((s, r) => s + r.amount, 0);

    // Meta grid = the fields the user kept (visibleMeta), chunked 2-per-row in
    // the PDF. Hidden fields don't print.
    const metaPairs: { label: string; value: string }[] = visibleMeta.map((f) => ({ label: f.label, value: f.value }));

    return {
      title,
      invoiceNo: v.invoice,
      date: fmtDate(v.date),
      metaPairs,
      // Print only what Tally recorded — a blank cell, never a fabricated value.
      termsOfPayment: header?.termsOfPayment ?? "",
      reference: header?.reference ?? "",
      placeOfSupply: header?.placeOfSupply || items?.placeOfSupply || buyer.state.name,
      seller: { name: seller.name, addr: seller.addr, gstin: seller.gstin, stateName: seller.state.name, stateCode: seller.state.code, pan: seller.pan ?? undefined },
      buyer: { name: buyer.name, addr: buyer.addr, gstin: buyer.gstin, stateName: buyer.state.name, stateCode: buyer.state.code },
      items: pdfItems,
      taxRows,
      total: v.amount,
      amountWords: `INR ${amountWords(v.amount)} Only`,
      taxable,
      taxTotal,
      taxWords: `INR ${amountWords(taxSummary.totalTax)} Only`,
      taxSummary,
      bank: invoiceBank,
      note,
      declaration,
    };
  };
  const onDownload = async () => {
    const [{ buildInvoicePdf }, { deliverFile }] = await Promise.all([
      import("@/lib/invoice-pdf"),
      import("@/lib/file-download"),
    ]);
    const blob = buildInvoicePdf(buildPdfData()).output("blob") as Blob;
    // iOS-safe: keeps the .pdf name/extension so the file is re-shareable
    // (jsPDF pdf.save() saves an extension-less "download" on iOS Safari).
    await deliverFile(blob, `${fileBase}.pdf`, "application/pdf");
  };
  const onShare = async () => {
    // Sharing the invoice (file-share or WhatsApp link) is gated when locked —
    // guard here so nav.share / window.open never fire past the lapse.
    if (blockIfLocked()) return;
    const [{ buildInvoicePdf }, { saveBlob }] = await Promise.all([
      import("@/lib/invoice-pdf"),
      import("@/lib/file-download"),
    ]);
    const blob = buildInvoicePdf(buildPdfData()).output("blob") as Blob;
    const file = new File([blob], `${fileBase}.pdf`, { type: "application/pdf" });
    const shareText = `${title} · ${buyer.name} · ${inr(v.amount)}`;
    const nav = navigator as Navigator & { canShare?: (data?: unknown) => boolean; share?: (data: unknown) => Promise<void> };
    if (nav.share && nav.canShare?.({ files: [file] })) {
      try { await nav.share({ files: [file], title, text: shareText }); } catch { /* user cancelled */ }
      return;
    }
    // No file-share (usually desktop): download the PDF + open WhatsApp with a note.
    saveBlob(blob, `${fileBase}.pdf`);
    window.open(`https://wa.me/?text=${encodeURIComponent(`${shareText} — invoice PDF downloaded; please attach it here.`)}`, "_blank", "noopener");
  };

  return (
    <div className="fixed inset-0 z-[97] flex items-start justify-center p-3 sm:p-6 overflow-y-auto" style={{ background: "rgba(0,0,0,0.5)" }} onClick={onClose}>
      <motion.div
        initial={{ opacity: 0, y: 8, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-3xl rounded-lg my-2"
        style={{ background: "var(--bg-surface)", border: b }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky title bar */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 px-4 py-3 rounded-t-lg" style={{ borderBottom: b, background: "var(--bg-surface)" }}>
          <span className="text-[13px] font-bold uppercase tracking-wide inline-flex items-center gap-2 min-w-0" style={{ color }}>
            <FileText size={15} className="flex-shrink-0" />
            <span className="truncate">{title}</span>
          </span>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <button
              onClick={onDownload}
              className="inline-flex items-center gap-1.5 text-[12px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer"
              style={{ background: "var(--bg-secondary)", color: "var(--text-1)", border: b }}
              title="Download as PDF"
            >
              <Download size={13} /> <span className="hidden sm:inline">PDF</span>
            </button>
            <button
              onClick={onShare}
              className="inline-flex items-center gap-1.5 text-[12px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer"
              style={{ background: "var(--green)", color: "#fff" }}
              title="Share the PDF (WhatsApp, etc.)"
            >
              <Share2 size={13} /> <span className="hidden sm:inline">Share</span>
            </button>
            <button onClick={onClose} className="cursor-pointer p-1" style={{ color: "var(--text-4)" }} aria-label="Close">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-5 text-[12px]" style={{ color: "var(--text-1)" }}>
          {/* Parties + invoice meta */}
          <div className="grid grid-cols-1 sm:grid-cols-2 rounded-md overflow-hidden" style={{ border: b }}>
            <div className="p-3" style={{ borderBottom: b }}>
              <p className="font-bold text-[13px]">{seller.name}</p>
              {seller.addr.map((l, i) => <p key={i} style={{ color: "var(--text-3)" }}>{l}</p>)}
              <p className="mt-1" style={{ color: "var(--text-3)" }}>GSTIN/UIN: <span style={{ color: "var(--text-1)" }}>{seller.gstin}</span></p>
              {seller.pan ? <p style={{ color: "var(--text-3)" }}>PAN: <span style={{ color: "var(--text-1)" }}>{seller.pan}</span></p> : null}
              <p style={{ color: "var(--text-3)" }}>State: {seller.state.name}, Code: {seller.state.code}</p>
            </div>
            <div className="p-3" style={{ borderBottom: b, borderLeft: b }}>
              {/* Field customiser — remove any field for THIS invoice only (no DB).
                  Hidden fields drop from both the screen and the printed PDF; the
                  grid reflows so it never looks empty or misaligned. */}
              {/* Field customiser is hidden on the public shared link — the emailed
                  invoice is read-only for the recipient (no Edit/Reset). */}
              {!shareToken && (
                <div className="flex items-center justify-end gap-2 mb-2 -mt-1">
                  {hiddenFields.size > 0 && (
                    <button onClick={resetFields} className="text-[10px] font-medium cursor-pointer" style={{ color: "var(--text-4)" }} title="Restore all fields">
                      Reset ({hiddenFields.size})
                    </button>
                  )}
                  <button
                    onClick={() => setEditFields((e) => !e)}
                    className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded cursor-pointer"
                    style={{ color: editFields ? "var(--green)" : "var(--text-3)", border: `1px solid ${editFields ? "var(--green)" : "var(--border)"}` }}
                    title="Remove fields from this invoice before printing"
                  >
                    <SlidersHorizontal size={11} /> {editFields ? "Done" : "Edit fields"}
                  </button>
                </div>
              )}
              <div className="grid grid-cols-2 content-start rounded-md overflow-hidden" style={{ border: b }}>
                {visibleMeta.map((f, i) => (
                  <div key={f.key} className="relative group px-2 py-1.5" style={{ borderBottom: b, borderRight: i % 2 === 0 ? b : undefined }}>
                    {lab(f.label)}
                    <p className="font-semibold">{f.value || "—"}</p>
                    {editFields && (
                      <button
                        onClick={() => hideField(f.key)}
                        className="absolute -top-1 -right-1 inline-flex items-center justify-center rounded-full cursor-pointer"
                        style={{ width: 16, height: 16, background: "var(--red)", color: "#fff" }}
                        title={`Remove "${f.label}" from this invoice`}
                        aria-label={`Remove ${f.label}`}
                      >
                        <X size={10} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {editFields && (
                <p className="mt-2 text-[10px]" style={{ color: "var(--text-4)" }}>
                  Tap ✕ on any field to remove it from this invoice (screen + PDF). This is one-time and isn&apos;t saved.
                </p>
              )}
            </div>
            <div className="p-3 sm:col-span-2">
              {lab("Buyer (Bill to)")}
              <p className="font-bold text-[13px]">{buyer.name}</p>
              {buyer.addr.map((l, i) => <p key={i} style={{ color: "var(--text-3)" }}>{l}</p>)}
              <p className="mt-1" style={{ color: "var(--text-3)" }}>GSTIN/UIN: <span style={{ color: "var(--text-1)" }}>{buyer.gstin}</span></p>
              <p style={{ color: "var(--text-3)" }}>State: {buyer.state.name}, Code: {buyer.state.code}</p>
            </div>
          </div>

          {/* Line items / particulars. Sales vouchers show the REAL stock-item
              lines (get_sales_voucher_by_name) — item, qty, rate, amount, GST —
              exactly as billed in Tally. Everything else shows the posted
              ledger legs, with the inventory-allocated base leg completed
              (marked †) when the ledger-lines fn omits it. */}
          {detailLoading ? (
            <div className="mt-3 rounded-md p-5 text-center" style={{ border: b, color: "var(--text-4)" }}>
              <span className="inline-flex items-center gap-2"><Loader2 size={13} className="animate-spin" /> Reading the posted lines from your books…</span>
            </div>
          ) : hasItems && items ? (
            <>
              <div className="mt-3 rounded-md overflow-x-auto" style={{ border: b }}>
                <table className="w-full text-[12px]" style={{ minWidth: 520 }}>
                  <thead>
                    <tr style={{ background: "var(--bg-secondary)" }}>
                      <th className="px-2 py-1.5 text-left font-semibold" style={{ color: "var(--text-4)" }}>Name of Item</th>
                      <th className="px-2 py-1.5 text-left font-semibold" style={{ color: "var(--text-4)", borderLeft: b }}>HSN/SAC</th>
                      <th className="px-2 py-1.5 text-right font-semibold" style={{ color: "var(--text-4)", borderLeft: b }}>Quantity</th>
                      <th className="px-2 py-1.5 text-right font-semibold" style={{ color: "var(--text-4)", borderLeft: b }}>Rate</th>
                      <th className="px-2 py-1.5 text-left font-semibold" style={{ color: "var(--text-4)", borderLeft: b }}>per</th>
                      <th className="px-2 py-1.5 text-right font-semibold" style={{ color: "var(--text-4)", borderLeft: b }}>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.items.map((it, i) => (
                      <tr key={`${it.stock_item_name}-${i}`} style={{ borderTop: b }}>
                        <td className="px-2 py-1.5 font-medium">{it.stock_item_name}</td>
                        <td className="px-2 py-1.5 tabular-nums" style={{ color: "var(--text-3)", borderLeft: b }}>{it.hsn_code || "—"}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums" style={{ borderLeft: b }}>{it.billed_qty.toLocaleString("en-IN")}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums" style={{ borderLeft: b }}>{money2(it.rate)}</td>
                        <td className="px-2 py-1.5" style={{ color: "var(--text-3)", borderLeft: b }}>{it.unit_name || ""}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums" style={{ borderLeft: b }}>{money2(it.line_amount)}</td>
                      </tr>
                    ))}
                    <tr style={{ borderTop: b }}>
                      <td className="px-2 py-1.5 text-right" colSpan={5} style={{ color: "var(--text-3)" }}>Subtotal (Taxable Value)</td>
                      <td className="px-2 py-1.5 text-right tabular-nums font-medium">{money2(items.taxable)}</td>
                    </tr>
                    {items.igst > 0 && (
                      <tr><td className="px-2 py-1 text-right" colSpan={5} style={{ color: "var(--text-3)" }}>IGST</td><td className="px-2 py-1 text-right tabular-nums">{money2(items.igst)}</td></tr>
                    )}
                    {items.cgst > 0 && (
                      <tr><td className="px-2 py-1 text-right" colSpan={5} style={{ color: "var(--text-3)" }}>CGST</td><td className="px-2 py-1 text-right tabular-nums">{money2(items.cgst)}</td></tr>
                    )}
                    {items.sgst > 0 && (
                      <tr><td className="px-2 py-1 text-right" colSpan={5} style={{ color: "var(--text-3)" }}>SGST</td><td className="px-2 py-1 text-right tabular-nums">{money2(items.sgst)}</td></tr>
                    )}
                    {Math.abs(itemRound) >= 0.01 && (
                      <tr><td className="px-2 py-1 text-right" colSpan={5} style={{ color: "var(--text-3)" }}>Rounding Off</td><td className="px-2 py-1 text-right tabular-nums">{money2(itemRound)}</td></tr>
                    )}
                    <tr style={{ borderTop: b, background: "var(--bg-secondary)" }}>
                      <td className="px-2 py-1.5 font-bold" colSpan={2}>Total</td>
                      <td className="px-2 py-1.5 text-right tabular-nums font-semibold" style={{ color: "var(--text-3)", borderLeft: b }}>{items.items.reduce((s, it) => s + it.billed_qty, 0).toLocaleString("en-IN")}</td>
                      <td colSpan={2} />
                      <td className="px-2 py-1.5 text-right tabular-nums font-bold" style={{ borderLeft: b }}>{money2(v.amount)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-1 rounded-md" style={{ color: "var(--green)", background: "color-mix(in srgb, var(--green) 12%, transparent)" }}>
                <Check size={11} /> {items.items.length} item{items.items.length === 1 ? "" : "s"} · read live from your Tally books
              </div>
            </>
          ) : (
            <>
              <div className="mt-3 rounded-md overflow-hidden" style={{ border: b }}>
                <table className="w-full text-[12px]">
                  <thead>
                    <tr style={{ background: "var(--bg-secondary)" }}>
                      <th className="px-2 py-1.5 text-left font-semibold" style={{ color: "var(--text-4)" }}>Particulars</th>
                      <th className="px-2 py-1.5 text-right font-semibold" style={{ color: "var(--text-4)" }}>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view && partics.length > 0 ? (
                      <>
                        {partics.map((l, i) => (
                          <tr key={`${l.ledger_name}-${i}`} style={{ borderTop: b }}>
                            <td className="px-2 py-1.5">
                              {l.ledger_name}
                              {l.synthetic ? <span className="text-[10px] align-super" style={{ color: "var(--text-4)" }} title="Completed from the voucher's net-of-GST value — the item ledger isn't returned by the ledger-lines function">&nbsp;†</span> : null}
                            </td>
                            <td className="px-2 py-1.5 text-right tabular-nums" style={{ color: "var(--text-1)" }}>{money2(l.debit || l.credit)}</td>
                          </tr>
                        ))}
                        <tr style={{ borderTop: b, background: "var(--bg-secondary)" }}>
                          <td className="px-2 py-1.5 text-right font-bold">Total</td>
                          <td className="px-2 py-1.5 text-right tabular-nums font-bold">{money2(particsTotal)}</td>
                        </tr>
                      </>
                    ) : (
                      <>
                        <tr style={{ borderTop: b }}>
                          <td colSpan={2} className="px-2 py-3 text-center" style={{ color: "var(--text-4)" }}>
                            {ledgerError ? "Couldn't load the posted ledger lines for this voucher." : "No posted ledger lines returned for this voucher."}
                          </td>
                        </tr>
                        <tr style={{ borderTop: b, background: "var(--bg-secondary)" }}>
                          <td className="px-2 py-1.5 text-right font-bold">Voucher Total</td>
                          <td className="px-2 py-1.5 text-right tabular-nums font-bold">{inr(v.amount)}</td>
                        </tr>
                      </>
                    )}
                  </tbody>
                </table>
              </div>
              {view && partics.length > 0 && (
                <div
                  className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-1 rounded-md"
                  style={{ color: "var(--green)", background: "color-mix(in srgb, var(--green) 12%, transparent)" }}
                >
                  <Check size={11} />
                  Straight from your Tally books{view.completed ? " · † goods line completed" : ""}
                </div>
              )}
            </>
          )}

          {/* Amount in words */}
          <div className="mt-3 rounded-md p-3" style={{ border: b }}>
            {lab("Amount Chargeable (in words)")}
            <p className="font-semibold">INR {amountWords(v.amount)} Only</p>
          </div>

          {/* Bank + declaration + signatory */}
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-md p-3" style={{ border: b }}>
              <div className="flex items-center justify-between gap-2 mb-1">
                {lab("Company's Bank Details")}
                {/* No account switcher on the public shared link — the recipient sees
                    the sender's chosen bank, static (can't change the A/c number). */}
                {!shareToken && <BankPicker accounts={bankAccounts} index={bankIdx} onChange={setBankIdx} />}
              </div>
              <p style={{ color: "var(--text-2)" }}>Bank: <span style={{ color: "var(--text-1)" }}>{invoiceBank.name}</span></p>
              <p style={{ color: "var(--text-2)" }}>A/c No: <span className="tabular-nums" style={{ color: "var(--text-1)" }}>{invoiceBank.ac}</span></p>
              <p style={{ color: "var(--text-2)" }}>IFSC: <span style={{ color: "var(--text-1)" }}>{invoiceBank.ifsc}</span></p>
              <p style={{ color: "var(--text-2)" }}>Branch: <span style={{ color: "var(--text-1)" }}>{invoiceBank.branch}</span></p>
              {bankAccounts.length > 0 && (
                <p className="mt-1 text-[10px]" style={{ color: "var(--green)" }}>Live from your Tally bank ledgers</p>
              )}
            </div>
            <div className="rounded-md p-3 flex flex-col justify-between" style={{ border: b }}>
              <div>
                <div className="flex items-center justify-between gap-2">
                  {lab("Declaration")}
                  {/* Declaration is fixed on the public shared link — not editable by
                      the recipient. */}
                  {!shareToken && (
                    <button
                      type="button"
                      onClick={() => setEditingDecl((val) => !val)}
                      className="text-[10px] font-semibold inline-flex items-center gap-1 px-1.5 py-0.5 rounded cursor-pointer flex-shrink-0"
                      style={{ color: editingDecl ? "var(--green)" : "var(--text-4)", border: `1px solid ${editingDecl ? "var(--green)" : "var(--border)"}` }}
                      title="Edit the declaration text (saved for future invoices)"
                    >
                      <SlidersHorizontal size={9} /> {editingDecl ? "Done" : "Edit"}
                    </button>
                  )}
                </div>
                {editingDecl ? (
                  <textarea
                    value={declaration}
                    onChange={(e) => saveDeclaration(e.target.value)}
                    rows={3}
                    placeholder="Declaration shown on the invoice…"
                    className="w-full mt-1 px-2 py-1.5 rounded-md text-[12px] outline-none resize-y"
                    style={{ border: "1px solid var(--border)", background: "var(--bg-secondary)", color: "var(--text-2)" }}
                  />
                ) : (
                  <p style={{ color: "var(--text-3)" }}>{declaration}</p>
                )}
              </div>
              <div className="mt-4 text-right">
                <p className="font-semibold">for {seller.name}</p>
                <p className="mt-5" style={{ color: "var(--text-4)" }}>Authorised Signatory</p>
              </div>
            </div>
          </div>

          <p className="mt-3 text-center text-[10px]" style={{ color: "var(--text-4)" }}>This is a computer-generated invoice.</p>
          <p className="mt-1 text-center text-[11px] font-bold tracking-wide" style={{ color: "var(--green)" }}>Created by RikoAI</p>
        </div>
      </motion.div>
    </div>
  );
}
