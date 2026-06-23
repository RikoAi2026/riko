"use client";

/* ═══════════════════════════════════════════════════════════════
   Day Book — LIVE screen. Per-type voucher totals trace to curated
   DB functions via src/lib/daybook-live.ts. The day-wise voucher
   TABLE covers the listable types (Sales via
   get_sales_bills_data_paginated, Purchase via
   get_purchase_with_inventory_details) with an in-UI cross-check
   that the listed bills sum to the same fn totals shown above.
   Receipt/Payment/Journal/Contra lists + per-voucher Dr/Cr legs
   remain a flagged gap (needs get_daybook_vouchers). Date filtering
   happens inside the functions on the DATE column (no client-side
   timezone arithmetic). No mock fallback.
   ═══════════════════════════════════════════════════════════════ */

import { useState, useEffect, useRef } from "react";
import { motion } from "framer-motion";
import {
  Plus,
  ArrowRight,
  BookOpen,
  Info,
  AlertTriangle,
  RefreshCw,
  Search,
  X,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { ENTRIES } from "@/lib/data";
import { usePendingEntries } from "@/lib/use-pending-entries";
import { AgentInResidence } from "@/components/screens-shared/agent-in-residence";
import { fnCite, clientSafe } from "@/lib/feature-flags";
import {
  useDaybookData,
  fetchRange,
  retryLiveDaybook,
  setDaybookCustomRange,
  type DaybookRangeKey,
} from "@/lib/daybook-live";
import { DashboardDateRange } from "@/components/dashboard/date-range-picker";
import { fetchDashboardPeriods, type DashboardPeriod } from "@/lib/dashboard-live";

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

const RANGE_ORDER: DaybookRangeKey[] = ["anchor-month", "prev-month", "quarter", "fy"];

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
  const pendingLive = usePendingEntries();

  useEffect(() => {
    if (data) void fetchRange(cid, activeRange);
  }, [data, cid, activeRange]);

  useEffect(() => {
    calFirst.current = true;
    fetchDashboardPeriods().then((r) => setPeriods(r?.periods ?? [])).catch(() => setPeriods([]));
  }, [cid]);

  // Draft/pending callout — the write-side queue (session store + the
  // hand-authored samples); this is workflow state, not book data.
  const draftCount =
    ENTRIES.filter((e) => e.state === "draft").length +
    pendingLive.filter((e) => e.state === "draft").length;
  const pendingCount =
    ENTRIES.filter((e) => e.state === "pending").length +
    pendingLive.filter((e) => e.state === "pending").length;

  const rangeRows = data?.byRange[activeRange];
  const rangeTotal = rangeRows ? rangeRows.reduce((s, r) => s + r.amount, 0) : 0;
  const rangeVouchers = data?.vouchersByRange[activeRange];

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
        <button
          onClick={() => window.dispatchEvent(new CustomEvent("riko:navigate", { detail: "entries" }))}
          className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-2 rounded-lg cursor-pointer"
          style={{ background: "var(--green)", color: "#fff" }}
        >
          <Plus size={12} />
          New entry
        </button>
      </div>
      <p className="text-[12px] mb-4" style={{ color: "var(--text-4)" }}>
        {data
          ? `Anchored to ${data.anchorLabel} (latest voucher month on the books) · ${data.types.length} voucher types`
          : "Live voucher totals from the migrated books"}
      </p>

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
          {/* Anchored range pills + voucher search — windows are pure
              dates compared to invoice_date inside the fns (no TZ math
              anywhere); search filters the loaded voucher rows. */}
          <div className="flex items-center gap-1.5 mb-1 flex-wrap">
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
            {RANGE_ORDER.map((key) => {
              const r = data.ranges[key];
              const active = activeRange === key;
              return (
                <button
                  key={key}
                  onClick={() => setActiveRange(key)}
                  className="text-[12px] font-medium px-3 py-1.5 rounded-md cursor-pointer"
                  style={{
                    background: active ? "var(--bg-surface)" : "transparent",
                    color: active ? "var(--text-1)" : "var(--text-3)",
                    border: `1px solid ${active ? "var(--text-3)" : "var(--border)"}`,
                  }}
                  title={`${r.from} → ${r.to}`}
                >
                  {r.label}
                </button>
              );
            })}
            <div
              className="flex items-center gap-2 flex-1 min-w-[180px] px-3 py-1.5 rounded-md"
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
          </div>
          <p className="text-[12px] mb-4" style={{ color: "var(--text-4)" }}>
            {data.ranges[activeRange].from} → {data.ranges[activeRange].to}
          </p>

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
                {rangeRows.slice(0, 8).map((r) => (
                  <div
                    key={r.type}
                    className="rounded-md p-3"
                    style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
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
                  </div>
                ))}
              </div>

              {/* Voucher type breakdown — horizontal bars (fn totals over
                  the max). Counts only where a fn provides them:
                  Sales = get_sales_bills_data_paginated.total_count;
                  Purchase = deduped voucher list length. */}
              <div
                className="rounded-md p-4 mb-5"
                style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
              >
                <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
                  Voucher type breakdown — {data.ranges[activeRange].label}
                </p>
                <p className="text-[12px] mb-3" style={{ color: "var(--text-4)" }}>
                  Σ window total {inr(rangeTotal)}{fnCite(" · get_voucher_total_amount per type")} · counts shown only where a function provides them
                </p>
                <div className="space-y-2">
                  {rangeRows
                    .filter((r) => r.amount > 0)
                    .map((r) => {
                      const max = Math.max(1, ...rangeRows.map((x) => x.amount));
                      const count =
                        r.type === "Sales"
                          ? data.salesCountByRange[activeRange]
                          : r.type === "Purchase"
                            ? rangeVouchers?.filter((v) => v.type === "Purchase").length || undefined
                            : undefined;
                      return (
                        <div key={r.type} className="flex items-center gap-2">
                          <span className="text-[12px] w-24 truncate flex-shrink-0 flex items-center gap-1.5" style={{ color: "var(--text-2)" }}>
                            <span style={{ width: 6, height: 6, borderRadius: 999, background: TYPE_COLORS[r.type] ?? "var(--text-4)", flexShrink: 0 }} />
                            {r.type}
                          </span>
                          <div className="flex-1 h-3.5 rounded-sm overflow-hidden" style={{ background: "var(--bg-secondary)" }}>
                            <div
                              className="h-full rounded-sm"
                              style={{ width: `${Math.max(2, (r.amount / max) * 100)}%`, background: TYPE_COLORS[r.type] ?? "var(--text-4)", opacity: 0.8 }}
                            />
                          </div>
                          <span className="text-[12px] w-14 text-right flex-shrink-0" style={{ color: "var(--text-4)" }}>
                            {count !== undefined ? `${count} bill${count === 1 ? "" : "s"}` : ""}
                          </span>
                          <span className="text-[12px] tabular-nums w-20 text-right flex-shrink-0 font-semibold" style={{ color: "var(--text-1)" }}>
                            {inr(r.amount)}
                          </span>
                        </div>
                      );
                    })}
                </div>
              </div>

              {/* Daily Sales pulse — get_daily_sales_total per day of the
                  ANCHOR month (raw scalar per call). Sales only: no daily
                  fn exists for the other voucher types. */}
              {activeRange === "anchor-month" && data.dailySales && data.dailySales.length > 0 && (
                <DailyPulse days={data.dailySales} label={data.anchorLabel} />
              )}

              {/* Day-wise voucher table — the listable types. In-UI
                  cross-check: Σ listed bills vs the per-type fn totals
                  shown above (two independent functions). */}
              {rangeVouchers && (
                <VoucherTable
                  vouchers={rangeVouchers}
                  query={query}
                  rangeLabel={data.ranges[activeRange].label}
                  salesTotal={rangeRows.find((r) => r.type === "Sales")?.amount ?? 0}
                  purchaseTotal={rangeRows.find((r) => r.type === "Purchase")?.amount ?? 0}
                />
              )}
            </>
          )}

          {/* The REMAINING gap — narrower after the 12 Jun re-audit:
              trading vouchers are listed above from real fns. */}
          <div
            className="rounded-lg p-4 mb-5 flex items-start gap-3"
            style={{
              background: "color-mix(in srgb, var(--yellow) 8%, var(--bg-surface))",
              border: "1px solid color-mix(in srgb, var(--yellow) 25%, transparent)",
            }}
          >
            <AlertTriangle size={14} style={{ color: "var(--yellow)", flexShrink: 0, marginTop: 2 }} />
            <div>
              <p className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>
                Money &amp; journal vouchers not listed — backend gap
              </p>
              <p className="text-[12px] mt-0.5 leading-relaxed" style={{ color: "var(--text-3)" }}>
                {clientSafe(
                  <>
                    Sales and Purchase vouchers above come from real list functions. The debit/credit
                    legs for every voucher DO exist in voucher_ledger_entries — one line per ledger,
                    each tagged with the account group the voucher type assigns (a Receipt debits a
                    Bank Accounts ledger and credits a Sundry Debtors ledger; a Sales voucher credits
                    Sales Accounts and Duties &amp; Taxes) — but no curated function reads that table
                    yet, so Receipt / Payment / Journal / Contra show window totals only. A{" "}
                    <code className="text-[12px]">get_daybook_vouchers(p_company_id, p_start_date, p_end_date)</code>{" "}
                    RPC returning each voucher with its ledger lines (ledger_name, group_name, debit,
                    credit) completes this table and unlocks the per-voucher Dr = Cr check.
                  </>,
                  <>
                    Sales and Purchase vouchers above are read live from your Tally books. The
                    per-voucher debit/credit legs for Receipt / Payment / Journal / Contra are a
                    known gap, so those types show window totals only for now.
                  </>,
                )}
              </p>
            </div>
          </div>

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

/** Day-wise Sales bars for the anchor month — one fn call per day. */
function DailyPulse({ days, label }: { days: { date: string; amount: number }[]; label: string }) {
  const max = Math.max(1, ...days.map((d) => d.amount));
  const activeDays = days.filter((d) => d.amount > 0).length;
  const W = 760, H = 150, padL = 8, top = 26, bottom = 26;
  const plotH = H - top - bottom;
  const colW = (W - padL * 2) / days.length;
  const barW = Math.max(6, Math.min(18, colW * 0.6));
  return (
    <div className="rounded-md p-4 mb-5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
        Daily sales pulse — {label}
      </p>
      <p className="text-[12px] mb-2" style={{ color: "var(--text-4)" }}>
        {fnCite("get_daily_sales_total per day · ")}Sales only (no daily function exists for other voucher types) ·{" "}
        {activeDays === 0 ? "no invoicing days" : `${activeDays} invoicing day${activeDays === 1 ? "" : "s"} this month`}
      </p>
      {/* Full-width at every size (a sparse month inside a scroll window
          looks blank when the spike is past the fold). In-SVG labels are
          unreadable at phone scale, so they hide below sm and the chips
          underneath carry the values instead. */}
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Daily sales for the month">
        <line x1={padL} x2={W - padL} y1={H - bottom} y2={H - bottom} stroke="var(--border)" strokeWidth="1" />
        {days.map((d, i) => {
          const cx = padL + colW * i + colW / 2;
          const h = (d.amount / max) * plotH;
          const dayNo = Number(d.date.slice(8, 10));
          return (
            <g key={d.date}>
              <rect
                x={cx - barW / 2}
                y={H - bottom - Math.max(d.amount > 0 ? 3 : 1, h)}
                width={barW}
                height={Math.max(d.amount > 0 ? 3 : 1, h)}
                rx="2"
                fill={d.amount > 0 ? "var(--green)" : "var(--border)"}
                opacity={d.amount > 0 ? 0.9 : 0.6}
              >
                <title>{`${d.date}: ${inr(d.amount)}`}</title>
              </rect>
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
            </g>
          );
        })}
      </svg>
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

/** The day-wise voucher table for the listable types, with an in-UI
 *  cross-check that listed bills sum to the per-type fn totals. */
function VoucherTable({
  vouchers,
  query,
  rangeLabel,
  salesTotal,
  purchaseTotal,
}: {
  vouchers: { date: string; invoice: string; type: "Sales" | "Purchase"; party: string; amount: number }[];
  query: string;
  rangeLabel: string;
  salesTotal: number;
  purchaseTotal: number;
}) {
  type VRow = (typeof vouchers)[number];
  const [detail, setDetail] = useState<VRow | null>(null);
  // Client-side pagination over the loaded window vouchers.
  const PAGE_SIZE = 50;
  const [page, setPage] = useState(0);
  // Tie chips always reconcile the FULL window list against the
  // totals fn — search only filters what the table displays.
  const listedSales = vouchers.filter((v) => v.type === "Sales").reduce((s, v) => s + v.amount, 0);
  const listedPurchase = vouchers.filter((v) => v.type === "Purchase").reduce((s, v) => s + v.amount, 0);
  const tie = (listed: number, total: number) => Math.abs(listed - total) <= 1;
  const q = query.trim().toLowerCase();
  const matched = q
    ? vouchers.filter(
        (v) =>
          v.party.toLowerCase().includes(q) ||
          v.invoice.toLowerCase().includes(q) ||
          v.type.toLowerCase().includes(q) ||
          v.date.includes(q),
      )
    : vouchers;
  // Reset to the first page when the search query or window changes.
  useEffect(() => {
    setPage(0);
  }, [q, rangeLabel]);
  const pageCount = Math.max(1, Math.ceil(matched.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const start = safePage * PAGE_SIZE;
  const shown = matched.slice(start, start + PAGE_SIZE);
  let lastDate = "";
  return (
    <div className="rounded-md overflow-hidden mb-5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <p className="text-xs font-semibold px-4 pt-3 pb-1" style={{ color: "var(--text-2)" }}>
        Vouchers — {rangeLabel} <span className="font-normal" style={{ color: "var(--text-4)" }}>(Sales + Purchase — the types with list functions)</span>
      </p>
      <p className="text-[12px] px-4 pb-2 flex gap-3 flex-wrap" style={{ color: "var(--text-4)" }}>
        {clientSafe(<span>get_sales_bills_data_paginated + get_purchase_with_inventory_details</span>, null)}
        <span style={{ color: tie(listedSales, salesTotal) ? "var(--green)" : "var(--red)" }}>
          Σ sales bills {inr(listedSales)} {tie(listedSales, salesTotal) ? "= type total ✓" : `≠ type total ${inr(salesTotal)} — flagged`}
        </span>
        <span style={{ color: tie(listedPurchase, purchaseTotal) ? "var(--green)" : "var(--red)" }}>
          Σ purchases {inr(listedPurchase)} {tie(listedPurchase, purchaseTotal) ? "= type total ✓" : `≠ type total ${inr(purchaseTotal)} — flagged`}
        </span>
        {q && (
          <span style={{ color: "var(--text-3)" }}>
            {matched.length} of {vouchers.length} match “{query.trim()}” — tie totals cover the full window
          </span>
        )}
      </p>
      {matched.length === 0 ? (
        <p className="px-4 pb-3 text-[12px]" style={{ color: "var(--text-4)" }}>
          {q
            ? `Nothing matches “${query.trim()}” in this window's Sales + Purchase vouchers.`
            : "No Sales or Purchase vouchers in this window."}
        </p>
      ) : (
        /* Mobile (<sm): 3 columns — date + type fold under party so the
           amount never clips off the right edge. ≥sm: all 5 columns. */
        <table className="w-full text-xs">
          <thead>
            <tr style={{ background: "var(--bg-secondary)" }}>
              <th className="px-2.5 sm:px-4 py-2 text-left font-medium text-[12px] hidden sm:table-cell" style={{ color: "var(--text-4)" }}>Date</th>
              <th className="px-2.5 sm:px-4 py-2 text-left font-medium text-[12px]" style={{ color: "var(--text-4)" }}>Invoice #</th>
              <th className="px-2.5 sm:px-4 py-2 text-left font-medium text-[12px] hidden sm:table-cell" style={{ color: "var(--text-4)" }}>Type</th>
              {/* w-full + max-w-0 on the cells: party absorbs the free width
                  and truncates, so the amount column never clips. */}
              <th className="px-2.5 sm:px-4 py-2 text-left font-medium text-[12px] w-full" style={{ color: "var(--text-4)" }}>Party</th>
              <th className="px-2.5 sm:px-4 py-2 text-right font-medium text-[12px] whitespace-nowrap" style={{ color: "var(--text-4)" }}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((v, idx) => {
              const showDate = v.date !== lastDate;
              lastDate = v.date;
              return (
                <tr
                  key={`${v.type}-${v.invoice}-${idx}`}
                  onClick={() => setDetail(v)}
                  title="View voucher detail"
                  className="cursor-pointer transition-colors hover:[background-color:var(--bg-secondary)]"
                  style={{ borderTop: "1px solid var(--border)" }}
                >
                  <td className="px-2.5 sm:px-4 py-2 text-[12px] hidden sm:table-cell whitespace-nowrap" style={{ color: showDate ? "var(--text-2)" : "transparent" }}>
                    {v.date}
                  </td>
                  <td className="px-2.5 sm:px-4 py-2 text-[12px] break-words" style={{ color: "var(--text-2)" }}>{v.invoice}</td>
                  <td className="px-2.5 sm:px-4 py-2 hidden sm:table-cell">
                    <span
                      className="text-[12px] font-bold uppercase tracking-wide inline-flex items-center gap-1"
                      style={{ color: TYPE_COLORS[v.type] ?? "var(--text-3)" }}
                    >
                      <span style={{ width: 5, height: 5, borderRadius: 999, background: TYPE_COLORS[v.type] ?? "var(--text-3)" }} />
                      {v.type}
                    </span>
                  </td>
                  <td className="px-2.5 sm:px-4 py-2 text-[12px] w-full max-w-0" style={{ color: "var(--text-1)" }}>
                    <span className="block truncate" title={v.party}>{v.party}</span>
                    {/* date + type fold here below sm */}
                    <span className="flex sm:hidden items-center gap-1.5 text-[12px] whitespace-nowrap" style={{ color: "var(--text-4)" }}>
                      <span
                        className="font-bold uppercase tracking-wide inline-flex items-center gap-1"
                        style={{ color: TYPE_COLORS[v.type] ?? "var(--text-3)" }}
                      >
                        <span style={{ width: 4, height: 4, borderRadius: 999, background: TYPE_COLORS[v.type] ?? "var(--text-3)" }} />
                        {v.type}
                      </span>
                      <span className="tabular-nums">{v.date}</span>
                    </span>
                  </td>
                  <td className="px-2.5 sm:px-4 py-2 text-right tabular-nums font-semibold whitespace-nowrap" style={{ color: "var(--text-1)" }}>{inr(v.amount)}</td>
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
      {detail && <VoucherDetailModal v={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}

/* Voucher detail — opens on row click. Shows the REAL voucher header
   from the live books (party / invoice / date / amount). Deliberately
   does NOT route to chat: the per-voucher ledger-leg + line-item feed
   isn't wired yet, so we show what the books give at the voucher level
   and say so, rather than fabricating a breakdown. */
function VoucherDetailModal({
  v,
  onClose,
}: {
  v: { date: string; invoice: string; type: "Sales" | "Purchase"; party: string; amount: number };
  onClose: () => void;
}) {
  const color = TYPE_COLORS[v.type] ?? "var(--text-3)";
  const row = (label: string, value: string) => (
    <div className="flex items-start justify-between gap-3">
      <span className="text-[12px] uppercase tracking-wider flex-shrink-0" style={{ color: "var(--text-4)" }}>{label}</span>
      <span className="text-[12px] text-right break-words" style={{ color: "var(--text-1)" }}>{value}</span>
    </div>
  );
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.45)" }} onClick={onClose}>
      <div
        className="w-full max-w-sm rounded-lg overflow-hidden"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3" style={{ borderBottom: "1px solid var(--border)" }}>
          <span className="text-[12px] font-bold uppercase tracking-wide inline-flex items-center gap-1.5" style={{ color }}>
            <span style={{ width: 6, height: 6, borderRadius: 999, background: color }} />
            {v.type} voucher
          </span>
          <button onClick={onClose} className="cursor-pointer" style={{ color: "var(--text-4)" }} aria-label="Close">
            <X size={15} />
          </button>
        </div>
        <div className="px-4 py-3 flex flex-col gap-2.5">
          {row("Party", v.party)}
          {row("Invoice #", v.invoice)}
          {row("Date", v.date)}
          <div className="flex items-center justify-between pt-1.5" style={{ borderTop: "1px solid var(--border)" }}>
            <span className="text-[12px] uppercase tracking-wider" style={{ color: "var(--text-4)" }}>Voucher value</span>
            <span className="text-lg font-semibold tabular-nums" style={{ color: "var(--text-1)" }}>{inr(v.amount)}</span>
          </div>
        </div>
        <div className="px-4 py-2.5 flex items-center gap-1.5" style={{ borderTop: "1px solid var(--border)", background: "var(--bg-primary)" }}>
          <span style={{ width: 6, height: 6, borderRadius: 999, background: "var(--green)", flexShrink: 0 }} />
          <span className="text-[12px]" style={{ color: "var(--text-4)" }}>Read live from your Tally books · read-only</span>
        </div>
        <p className="text-[12px] px-4 pb-3 pt-2" style={{ color: "var(--text-4)" }}>
          Line items and ledger legs (Dr/Cr, GST split) aren&apos;t in this view yet.
        </p>
      </div>
    </div>
  );
}
