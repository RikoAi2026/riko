"use client";

/* ═══════════════════════════════════════════════════════════════
   Sales — LIVE screen. Every number traces to a curated DB function
   via src/lib/sales-live.ts (see its header for the function list,
   the voucher-flag exclusions, and the flagged catalog gaps: no
   channel/state/HSN/cohort functions — those sections render an
   explicit gap note, never an invented split). No mock fallback.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  TrendingUp,
  AlertTriangle,
  Info,
  RefreshCw,
  ArrowRight,
  Search,
  CalendarClock,
  ChevronRight,
} from "lucide-react";
import { fL, formatINR } from "@/lib/data";
import { AgentInResidence } from "@/components/screens-shared/agent-in-residence";
import {
  useSalesData,
  retryLiveSales,
  searchPartiesLifetime,
  computeSalesInsights,
  fetchSalesPeriods,
  setSalesPeriod,
  getSalesPeriod,
  type LiveSales,
  type PartyLifetimeRow,
  type SalesPeriod,
} from "@/lib/sales-live";
import { useLiveCompany, useRpc, type LiveCompanyRow } from "@/lib/live-data";
import nextDynamic from "next/dynamic";
import type { DataShape } from "@/components/ui/chart-switcher";

/* Revenue-concentration chart (Customers tab) — lazy so ECharts/chart
   code stays out of the initial Sales chunk. */
const ChartRenderer = nextDynamic(
  () => import("@/components/ui/chart-switcher").then((m) => m.ChartRenderer),
  {
    ssr: false,
    loading: () => (
      <div style={{ height: 280 }} className="rounded-md animate-pulse" />
    ),
  },
);
import { PartySalesDrawer } from "@/components/ui/party-sales-drawer";
import { ProductDetailSheet } from "@/components/ui/product-detail-sheet";
import { fnCite, clientSafe } from "@/lib/feature-flags";
import { InsightCard, AdvisoryCard, RiskMatrixGrid } from "@/components/ui/live-insights";

const TABS = ["Overview", "Customers", "Products", "Insights"] as const;
type Tab = (typeof TABS)[number];

/** Indian-grouped rupees (1,23,45,678 — never 12,345,678). */
const inr = (v: number) => "₹" + Math.round(v).toLocaleString("en-IN");
/** Compact lakh/crore for chart labels. */
const lakh = (v: number) =>
  v >= 10000000 ? `₹${(v / 10000000).toFixed(2)}Cr` : v >= 100000 ? `₹${(v / 100000).toFixed(1)}L` : inr(v);

/* Reporting-window picker — re-scopes every windowed Sales fn to the
   chosen FY (or the default trailing 12 months). Mirrors the Dashboard
   period picker; renders nothing until the company's windows load. */
function SalesPeriodPicker() {
  const [periods, setPeriods] = useState<SalesPeriod[] | null>(null);
  const [selected, setSelected] = useState<string>(getSalesPeriod()?.label ?? "Latest 12 months");
  useEffect(() => {
    let alive = true;
    fetchSalesPeriods()
      .then((r) => {
        if (alive) setPeriods(r?.periods ?? []);
      })
      .catch(() => {
        if (alive) setPeriods([]);
      });
    return () => {
      alive = false;
    };
  }, []);
  if (!periods || periods.length === 0) return null;
  return (
    <div className="flex items-center gap-1.5 flex-shrink-0">
      <CalendarClock size={12} style={{ color: "var(--text-4)", flexShrink: 0 }} />
      <select
        value={selected}
        onChange={(e) => {
          const label = e.target.value;
          setSelected(label);
          const p = periods.find((x) => x.label === label);
          // "Latest 12 months" is the default window → clear the override.
          setSalesPeriod(p && p.label !== "Latest 12 months" ? p : null);
        }}
        className="text-[11px] px-2 py-1 rounded-md cursor-pointer outline-none"
        style={{ background: "var(--bg-surface)", color: "var(--text-1)", border: "1px solid var(--border)" }}
        aria-label="Sales reporting window"
        title="Re-scope sales, customers, products and the charts to this window"
      >
        {periods.map((p) => (
          <option key={p.label} value={p.label}>
            {p.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function SalesScreen() {
  const [activeTab, setActiveTab] = useState<Tab>("Overview");
  const { data, loading, error, isLive } = useSalesData();
  /* Drill chain: any customer name on this screen opens the party
     ledger drawer → invoice trail → voucher economics → invoice doc. */
  const liveCid = useLiveCompany();
  const companies = useRpc<LiveCompanyRow>("get_user_companies", isLive ? {} : null);
  const companyName = companies.data?.find((c) => c.id === liveCid)?.name ?? "Live company";
  const [drawerParty, setDrawerParty] = useState<string | null>(null);
  // Products drill: a product row opens a stats sheet (rank carried so the
  // sheet can show "#N by revenue" and the share-of-sales denominator).
  const [drawerProduct, setDrawerProduct] = useState<{ product: LiveSales["products"][number]; rank: number } | null>(null);

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.1 }}
      transition={{ duration: 0.4 }}
      className="px-4 py-4 max-w-6xl w-full"
    >
      <div className="flex items-start justify-between gap-3 mb-1">
        <h2 className="text-lg font-bold" style={{ color: "var(--text-1)" }}>
          Sales
        </h2>
        <SalesPeriodPicker />
      </div>
      {/* Window: the picked period, or anchored to the latest month with sales. */}
      <p className="text-[11px] mb-4" style={{ color: "var(--text-4)" }}>
        {data
          ? `Window ${data.windowFrom} → ${data.windowTo} · prior-year ghost ${data.prevFrom.slice(0, 7)} → ${data.prevTo.slice(0, 7)}`
          : "Live sales from the migrated books"}
      </p>

      <AgentInResidence
        config={{
          header: {
            icon: TrendingUp,
            title: "Sales agent",
            subtitle: data
              ? `${inr(data.fyTotal)} across ${data.fyInvoices.toLocaleString("en-IN")} sales vouchers in the window · ${data.partyWise.length} billed parties.`
              : "Watches the channel mix + customer cadence for the swings worth a call.",
          },
          proposalIds: ["p-sal-001", "p-sal-002", "p-sal-003", "p-sal-004", "p-sal-005"],
          procedureSlugs: [
            "top-customer-health-scan",
            "weekly-sales-pulse",
            "channel-performance-memo",
            "sales-forecast-update",
          ],
        }}
      />

      {/* Live-state gates — no mock fallback anywhere on this screen. */}
      {isLive === false && (
        <StateCard
          icon={<Info size={14} style={{ color: "var(--text-3)" }} />}
          title="Live data not configured"
          body="Sales reads only the migrated books (RDS dev copy). Set RIKO_API_BASE + RIKO_DEV_USER_ID on the server to enable it."
        />
      )}
      {loading && (
        <StateCard
          icon={<RefreshCw size={14} className="animate-spin" style={{ color: "var(--green)" }} />}
          title="Reading the sales registers…"
          body={clientSafe("get_monthly_sales_breakdown · get_sales_total · get_party_wise_sales · get_top_customers_by_sales · get_customer_sales_metrics · get_product_sales_metrics", "Live from your Tally sales books · read-only")}
        />
      )}
      {error && (
        <StateCard
          icon={<AlertTriangle size={14} style={{ color: "var(--red)" }} />}
          title="Live sales fetch failed"
          body={error}
          action={
            <button
              onClick={retryLiveSales}
              className="flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer"
              style={{ background: "var(--red)", color: "#fff" }}
            >
              Retry <ArrowRight size={11} />
            </button>
          }
        />
      )}

      {data && (
        <>
          {/* Tab bar */}
          <div
            className="flex gap-1 rounded-md p-1 mb-5"
            style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
          >
            {TABS.map((t) => (
              <button
                key={t}
                onClick={() => setActiveTab(t)}
                className="flex-1 text-xs font-medium py-2 rounded-lg transition-colors cursor-pointer"
                style={{
                  background: activeTab === t ? "var(--bg-hover)" : "transparent",
                  color: activeTab === t ? "var(--green)" : "var(--text-3)",
                }}
              >
                {t}
              </button>
            ))}
          </div>

          {activeTab === "Overview" && <OverviewTab d={data} cid={liveCid} onParty={setDrawerParty} />}
          {activeTab === "Customers" && <CustomersTab d={data} onParty={setDrawerParty} />}
          {activeTab === "Products" && <ProductsTab d={data} onProduct={(product, rank) => setDrawerProduct({ product, rank })} />}
          {activeTab === "Insights" && <InsightsTab d={data} />}
        </>
      )}

      {drawerParty && isLive && (
        <PartySalesDrawer
          cid={liveCid}
          companyName={companyName}
          party={drawerParty}
          onClose={() => setDrawerParty(null)}
        />
      )}

      {drawerProduct && data && (
        <ProductDetailSheet
          product={drawerProduct.product}
          rank={drawerProduct.rank}
          totalSales={data.fyTotal}
          topRevenue={data.products[0]?.revenue ?? 0}
          onClose={() => setDrawerProduct(null)}
          onOpenInventory={() => {
            setDrawerProduct(null);
            window.dispatchEvent(new CustomEvent("riko:navigate", { detail: "inventory" }));
          }}
        />
      )}
    </motion.div>
  );
}

/* ════════════════ Overview ════════════════ */

function OverviewTab({ d, cid, onParty }: { d: LiveSales; cid: number; onParty: (p: string) => void }) {
  return (
    <div className="space-y-5">
      {/* Lifetime headline — rikoai.in's Sales Analytics header, same fns.
          Both verified equal to rikoai to the paisa on company 77. */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <Kpi
          label="Sales (all books)"
          value={d.lifetimeSales !== null ? inr(d.lifetimeSales) : "NA"}
          color="var(--green)"
          sub={`${fnCite("get_sales_total · ")}lifetime range`}
        />
        <Kpi
          label="Return / credit notes (all books)"
          value={d.lifetimeCreditNotes !== null ? inr(d.lifetimeCreditNotes) : "NA"}
          color="var(--orange)"
          sub={`${fnCite("get_credit_note_total · ")}lifetime range`}
        />
        <Kpi
          label="Sales records (all books)"
          value={d.lifetimeInvoices !== null ? d.lifetimeInvoices.toLocaleString("en-IN") : "NA"}
          color="var(--blue)"
          sub={fnCite("get_sales_total.record_count")}
        />
      </div>

      {/* Sales growth analysis — yearly bars + growth line (rikoai parity). */}
      <YearlyGrowth d={d} />

      {/* Window KPI row.
          Window sales → get_sales_total.total_sales
          Vouchers     → get_sales_total.record_count
          Credit notes → get_credit_note_total (or Σ party_wise credit col)
          Avg invoice  → get_monthly_sales_breakdown.avg_invoice_value (latest month) */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Kpi label="Window sales" value={`₹${fL(d.fyTotal)}L`} color="var(--green)" sub={fnCite("get_sales_total")} />
        <Kpi label="Sales vouchers" value={d.fyInvoices.toLocaleString("en-IN")} color="var(--blue)" sub="record_count" />
        <Kpi
          label="Credit notes (returns)"
          value={d.creditNoteTotal !== 0 ? inr(d.creditNoteTotal) : "₹0"}
          color="var(--orange)"
          sub={fnCite(d.creditNoteSource)}
        />
        <Kpi
          label="Avg invoice (latest mo)"
          value={d.monthly.length ? inr(d.monthly[d.monthly.length - 1].avg_invoice_value) : "NA"}
          color="var(--purple)"
          sub="avg_invoice_value"
        />
      </div>

      {/* Monthly revenue — SVG bars + prior-year ghost + value labels. */}
      <MonthlyChart d={d} />

      {/* The Ledger — every billed party, searchable over the FULL books,
          each row clickable into the party drill (rikoai Ledger parity). */}
      <LedgerTable d={d} cid={cid} onParty={onParty} />

      {/* Sales insights — ranked observations, a customer risk matrix and
          advisories, all derived from the live sales rows (computeSalesInsights). */}
      <SalesInsightsBlock d={d} />

      <GapNote text={clientSafe("Channel/ledger mix, state-wise (place of supply) and HSN-wise splits are not shown — the curated function library has no function for them. Flagged as backend gaps (needs get_sales_by_ledger / get_state_wise_sales / get_hsn_wise_sales RPCs).", "Channel/ledger mix, state-wise (place of supply) and HSN-wise splits are not shown — those are flagged backend gaps, not estimated.")} />
    </div>
  );
}

/* Sales insight block — same pattern as Outstanding (ranked insight cards +
   customer risk matrix + advisories), powered by computeSalesInsights over
   the live sales rows. Cards/grid are the shared components in live-insights. */
function SalesInsightsBlock({ d }: { d: LiveSales }) {
  const { insights, advisories, riskMatrix, riskMethod } = useMemo(
    () => computeSalesInsights(d),
    [d],
  );
  const hasMatrix = [riskMatrix.topLeft, riskMatrix.topRight, riskMatrix.bottomLeft, riskMatrix.bottomRight]
    .some((q) => q.parties.length > 0);
  if (!insights.length && !advisories.length && !hasMatrix) return null;
  const card = { background: "var(--bg-surface)", border: "1px solid var(--border)" };
  return (
    <>
      {insights.length > 0 && (
        <div className="rounded-md p-4" style={card}>
          <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
            Sales Insights
          </p>
          <p className="text-[10px] mb-3" style={{ color: "var(--text-4)" }}>
            What your sales data is telling you
          </p>
          <div className="flex flex-col gap-2">
            {insights.map((item) => (
              <InsightCard key={item.num} item={item} />
            ))}
          </div>
        </div>
      )}
      {hasMatrix && (
        <div className="rounded-md p-4" style={card}>
          <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
            Customer Risk Matrix
          </p>
          <RiskMatrixGrid matrix={riskMatrix} method={riskMethod} />
        </div>
      )}
      {advisories.length > 0 && (
        <div className="rounded-md p-4" style={card}>
          <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
            Riko Advisories
          </p>
          <p className="text-[10px] mb-3" style={{ color: "var(--text-4)" }}>
            Risk flags from your sales
          </p>
          <div className="flex flex-col gap-2">
            {advisories.map((adv) => (
              <AdvisoryCard key={adv.id} item={adv} />
            ))}
          </div>
        </div>
      )}
    </>
  );
}

/* ── Sales growth analysis (yearly) ──
   Bars = Σ get_monthly_sales_data per calendar year (labeled client
   aggregation); line = growth % vs prior year of the same series.
   Tie check: Σ(years) must equal get_sales_total lifetime. */
function YearlyGrowth({ d }: { d: LiveSales }) {
  const years = d.yearly;
  if (years.length === 0) return null;
  const W = 700;
  const H = 190;
  const padL = 10;
  const padR = 10;
  const top = 26;
  const floor = H - 38;
  const maxY = Math.max(1, ...years.map((y) => y.total));
  const bw = (W - padL - padR) / years.length;
  const sumYears = years.reduce((s, y) => s + y.total, 0);
  const tieOk = d.lifetimeSales !== null && Math.abs(sumYears - d.lifetimeSales) <= 1;
  /* Growth-line vertical scale: clamp to ±100% band for readability. */
  const gy = (pct: number) => {
    const clamped = Math.max(-100, Math.min(100, pct));
    return top + ((100 - clamped) / 200) * (floor - top);
  };
  const linePts = years
    .map((y, i) => (y.growthPct === null ? null : `${padL + i * bw + bw / 2},${gy(y.growthPct)}`))
    .filter((p): p is string => p !== null)
    .join(" ");
  return (
    <div className="rounded-md p-4" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <p className="text-xs font-semibold" style={{ color: "var(--text-2)" }}>
            Sales growth analysis
          </p>
          <p className="text-[10px] mt-0.5" style={{ color: "var(--text-4)" }}>
            {d.monthSpan ? `${d.monthSpan.count} months (${d.monthSpan.first} – ${d.monthSpan.last})` : "lifetime"} ·
            bars = Σ{fnCite(" get_monthly_sales_data")} per calendar year (client Σ, labeled) · line = growth % vs prior year
          </p>
        </div>
        <span
          className="text-[9px] font-semibold px-1.5 py-0.5 rounded"
          style={{
            color: tieOk ? "var(--green)" : "var(--red)",
            background: tieOk
              ? "color-mix(in srgb, var(--green) 12%, transparent)"
              : "color-mix(in srgb, var(--red) 12%, transparent)",
          }}
          title={`Σ years ${inr(sumYears)} vs${fnCite(" get_sales_total")} lifetime ${d.lifetimeSales !== null ? inr(d.lifetimeSales) : "NA"}`}
        >
          {tieOk ? "Σ years = lifetime fn total ✓" : "Σ years ≠ lifetime fn total — flagged"}
        </span>
      </div>
      <div className="overflow-x-auto mt-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[560px] sm:min-w-0" role="img" aria-label="Yearly sales with growth line">
        {years.map((y, i) => {
          const h = Math.max(3, (y.total / maxY) * (floor - top));
          const x = padL + i * bw + bw * 0.14;
          return (
            <g key={y.year}>
              <rect
                x={x}
                y={floor - h}
                width={bw * 0.72}
                height={h}
                rx={3}
                fill="color-mix(in srgb, var(--green) 72%, transparent)"
              >
                <title>{`${y.year}: ${inr(y.total)} · ${y.monthsWithSales} months with sales`}</title>
              </rect>
              <text x={padL + i * bw + bw / 2} y={floor - h - 6} textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--text-2)">
                {lakh(y.total)}
              </text>
              <text x={padL + i * bw + bw / 2} y={floor + 13} textAnchor="middle" fontSize="10" fill="var(--text-4)">
                {y.year}
              </text>
              <text
                x={padL + i * bw + bw / 2}
                y={floor + 26}
                textAnchor="middle"
                fontSize="9"
                fontWeight="600"
                fill={y.growthPct === null ? "var(--text-4)" : y.growthPct >= 0 ? "var(--green)" : "var(--red)"}
              >
                {y.growthPct === null ? "—" : `${y.growthPct >= 0 ? "+" : ""}${y.growthPct.toFixed(1)}%`}
              </text>
            </g>
          );
        })}
        {linePts.includes(" ") && (
          <polyline points={linePts} fill="none" stroke="var(--red)" strokeWidth="1.6" strokeLinejoin="round" opacity="0.85" />
        )}
        {years.map((y, i) =>
          y.growthPct === null ? null : (
            <circle key={y.year} cx={padL + i * bw + bw / 2} cy={gy(y.growthPct)} r="2.6" fill="var(--red)">
              <title>{`${y.year}: ${y.growthPct >= 0 ? "+" : ""}${y.growthPct.toFixed(1)}% vs ${y.year - 1}`}</title>
            </circle>
          ),
        )}
      </svg>
      </div>
      <p className="text-[8.5px] mt-1" style={{ color: "var(--text-4)" }}>
        Growth % is a labeled derivation (Δ vs prior calendar year of the same fn rows) · the line is clamped to ±100% for scale; exact value printed under each year
      </p>
    </div>
  );
}

/* ── Monthly chart (window vs prior year) — SVG with value labels. ── */
function MonthlyChart({ d }: { d: LiveSales }) {
  const maxBar = Math.max(
    1,
    ...d.monthly.map((m) => m.total_sales),
    ...d.monthlyPrev.map((m) => m.total_sales),
  );
  if (d.monthly.length === 0) return null;
  const W = 700;
  const H = 170;
  const padL = 8;
  const top = 22;
  const floor = H - 22;
  const bw = (W - padL * 2) / d.monthly.length;
  return (
    <div className="rounded-md p-4" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
        Monthly sales — window vs prior year
      </p>
      <p className="text-[10px] mb-2" style={{ color: "var(--text-4)" }}>
        {fnCite("get_monthly_sales_breakdown · ")}solid = current window · outline = same month last year · labels on months with sales
      </p>
      <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[640px] sm:min-w-0" role="img" aria-label="Monthly sales bars">
        {d.monthly.map((m, i) => {
          const prev = d.monthlyPrev[i];
          const h = Math.max(2, (m.total_sales / maxBar) * (floor - top));
          const hp = Math.max(2, ((prev?.total_sales ?? 0) / maxBar) * (floor - top));
          const x = padL + i * bw;
          return (
            <g key={m.month_year}>
              <rect x={x + bw * 0.12} y={floor - h} width={bw * 0.42} height={h} rx={2} fill="var(--green)">
                <title>{`${m.month_year}: ${inr(m.total_sales)} · ${m.invoice_count} invoices`}</title>
              </rect>
              <rect
                x={x + bw * 0.58}
                y={floor - hp}
                width={bw * 0.28}
                height={hp}
                rx={2}
                fill="transparent"
                stroke="var(--text-4)"
                strokeWidth="1"
              >
                <title>{prev ? `${prev.month_year}: ${inr(prev.total_sales)}` : "no prior data"}</title>
              </rect>
              {m.total_sales > 0 && (
                <text x={x + bw * 0.33} y={floor - h - 4} textAnchor="middle" fontSize="8" fontWeight="600" fill="var(--text-3)">
                  {lakh(m.total_sales)}
                </text>
              )}
              <text x={x + bw / 2} y={floor + 12} textAnchor="middle" fontSize="8.5" fill="var(--text-4)">
                {m.month_year.split(" ")[0].slice(0, 3)}
              </text>
            </g>
          );
        })}
      </svg>
      </div>
    </div>
  );
}

/* ── The Ledger — searchable party list, rows open the party drill. ──
   Default rows: get_party_wise_sales over the anchored window.
   Search (2+ chars): get_party_wise_sales_paginated over the FULL
   books, server-side ILIKE — the rikoai Ledger experience. */
function LedgerTable({ d, cid, onParty }: { d: LiveSales; cid: number; onParty: (p: string) => void }) {
  const [q, setQ] = useState("");
  const [serverRows, setServerRows] = useState<PartyLifetimeRow[] | null>(null);
  const [searching, setSearching] = useState(false);
  // Default to top 12 by net; reveal more in batches of 100 (dumping a
  // large party list at once slows the render — search reaches everything).
  const PARTY_PAGE = 100;
  const [visible, setVisible] = useState(12);
  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) {
      setServerRows(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    const t = setTimeout(() => {
      void searchPartiesLifetime(cid, query).then((rows) => {
        setServerRows(rows);
        setSearching(false);
      });
    }, 350);
    return () => clearTimeout(t);
  }, [q, cid]);

  const isSearch = serverRows !== null;
  const rows = isSearch
    ? serverRows
    : d.partyWise.slice(0, visible).map((p) => ({
        party_id: null,
        party_name: p.party_name,
        sales_amount: p.sales_amount,
        credit_note_amount: p.credit_note_amount,
        net_amount: p.net_amount,
        total_count: 0,
      }));

  return (
    <div className="rounded-md overflow-hidden" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <div className="px-4 pt-3 pb-2 flex items-start justify-between gap-3 flex-wrap">
        <div>
          <p className="text-xs font-semibold" style={{ color: "var(--text-2)" }}>
            Ledger — party-wise sales
          </p>
          <p className="text-[10px] mt-0.5" style={{ color: "var(--text-4)" }}>
            {isSearch
              ? `Full-books search${fnCite(" via get_party_wise_sales_paginated")} · ${rows.length} match${rows.length === 1 ? "" : "es"} (lifetime amounts)`
              : `${fnCite("get_party_wise_sales · ")}anchored window · showing ${Math.min(visible, d.partyWise.length)} of ${d.partyWise.length} by net — search to reach ANY party on the books`}
            {" · "}click a party to open its ledger → invoices → voucher
          </p>
        </div>
        <div
          className="flex items-center gap-1.5 rounded-md px-2 py-1.5"
          style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}
        >
          {searching ? (
            <RefreshCw size={11} className="animate-spin" style={{ color: "var(--text-4)" }} />
          ) : (
            <Search size={11} style={{ color: "var(--text-4)" }} />
          )}
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search all parties…"
            className="bg-transparent outline-none text-[11px] w-36 sm:w-44"
            style={{ color: "var(--text-1)" }}
          />
        </div>
      </div>
      {/* Mobile (<sm): credit notes fold under Net so the table fits the
          card; party names wrap to two lines instead of forcing width. */}
      <table className="w-full text-xs" style={{ tableLayout: "fixed" }}>
        <thead>
          <tr style={{ background: "var(--bg-secondary)" }}>
            {["Party", "Gross sales", "Credit notes", "Net"].map((h, i) => (
              <th
                key={h}
                className={`px-4 py-2 font-medium text-[10px] ${i ? "text-right" : "text-left"} ${h === "Credit notes" ? "hidden sm:table-cell" : ""} ${h === "Party" ? "w-[40%] sm:w-auto" : ""}`}
                style={{ color: "var(--text-4)" }}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr style={{ borderTop: "1px solid var(--border)" }}>
              <td colSpan={4} className="px-4 py-3 text-[10.5px]" style={{ color: "var(--text-4)" }}>
                No parties match "{q.trim()}" on the books.
              </td>
            </tr>
          )}
          {rows.map((p, idx) => (
            <tr
              key={p.party_name}
              onClick={() => onParty(p.party_name)}
              className="cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
              title={`Open ${p.party_name} — ledger, invoices, vouchers`}
              style={{ borderTop: "1px solid var(--border)", background: idx % 2 ? "color-mix(in srgb, var(--bg-secondary) 50%, transparent)" : "transparent" }}
            >
              <td className="px-4 py-2 break-words underline-offset-2 hover:underline" style={{ color: "var(--text-1)" }}>{p.party_name}</td>
              <td className="px-4 py-2 text-right tabular-nums" style={{ color: "var(--text-2)" }}>{inr(p.sales_amount)}</td>
              <td className="px-4 py-2 text-right tabular-nums hidden sm:table-cell" style={{ color: p.credit_note_amount > 0 ? "var(--orange)" : "var(--text-4)" }}>
                {p.credit_note_amount > 0 ? `−${inr(p.credit_note_amount)}` : "—"}
              </td>
              <td className="px-4 py-2 text-right tabular-nums font-semibold" style={{ color: "var(--text-1)" }}>
                {inr(p.net_amount)}
                {/* CN folds here below sm */}
                {p.credit_note_amount > 0 && (
                  <span className="block sm:hidden text-[8.5px] font-normal tabular-nums" style={{ color: "var(--orange)" }}>
                    CN −{inr(p.credit_note_amount)}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!isSearch && d.partyWise.length > 12 && (
        <div
          className="flex items-center justify-center gap-4 py-2.5"
          style={{ borderTop: "1px solid var(--border)" }}
        >
          {visible < d.partyWise.length && (
            <button
              onClick={() => setVisible((v) => Math.min(v + PARTY_PAGE, d.partyWise.length))}
              className="text-[11px] font-semibold cursor-pointer hover:underline"
              style={{ color: "var(--green)" }}
            >
              Show {Math.min(PARTY_PAGE, d.partyWise.length - visible)} more · {d.partyWise.length - visible} hidden
            </button>
          )}
          {visible > 12 && (
            <button
              onClick={() => setVisible(12)}
              className="text-[11px] font-medium cursor-pointer hover:underline"
              style={{ color: "var(--text-4)" }}
            >
              Show top 12
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/* ════════════════ Customers ════════════════ */

function CustomersTab({ d, onParty }: { d: LiveSales; onParty: (p: string) => void }) {
  // Concentration shares: top-N revenue ÷ window total — display
  // arithmetic on two fn outputs (commented per the no-frontend-math
  // rule; the division is presentation, both inputs are fn values).
  const topSorted = [...d.topCustomers].sort((a, b) => b.total_sales - a.total_sales);
  const share = (n: number) =>
    d.fyTotal > 0
      ? Math.round((topSorted.slice(0, n).reduce((s, c) => s + c.total_sales, 0) / d.fyTotal) * 100)
      : 0;

  /* Revenue concentration (composition) — share of window NET sales across
     the top billed parties, with an explicit "All other customers" remainder
     so the donut sums to the true net total (no implied "top 6 = everything").
     Net basis = get_sales_total − credit notes; slices use partyWise.net_amount
     (sales − CN per party). All real fn outputs — no fabricated series. */
  const concentrationShape: DataShape = useMemo(() => {
    const netTotal = Math.max(0, d.fyTotal - d.creditNoteTotal);
    const top = d.partyWise.slice(0, 6);
    const topSum = top.reduce((s, p) => s + p.net_amount, 0);
    const rest = Math.max(0, netTotal - topSum);
    const parts: { label: string; value: number; color?: string }[] = top.map(
      (p) => ({ label: p.party_name, value: p.net_amount }),
    );
    if (rest > 0) parts.push({ label: "All other customers", value: rest, color: "var(--text-4)" });
    const topName = d.partyWise[0]?.party_name ?? "—";
    const topShare = netTotal > 0 ? Math.round(((d.partyWise[0]?.net_amount ?? 0) / netTotal) * 100) : 0;
    return {
      kind: "composition",
      title: "Revenue concentration",
      subtitle: "Top customers · share of window net sales",
      parts,
      total: netTotal,
      currency: true,
      insight: `Top customer ${topName} is ${topShare}% of window net sales${topShare >= 40 ? " — concentration risk" : ""}.`,
    };
  }, [d.partyWise, d.fyTotal, d.creditNoteTotal]);

  return (
    <div className="space-y-5">
      {/* KPIs: get_total_customers · get_average_customer_value (all-time, per fn). */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <Kpi
          label="Customers (all-time)"
          value={d.totalCustomers !== null ? d.totalCustomers.toLocaleString("en-IN") : "NA"}
          color="var(--blue)"
          sub={fnCite("get_total_customers")}
        />
        <Kpi
          label="Avg customer value"
          value={d.avgCustomerValue !== null ? inr(d.avgCustomerValue) : "NA"}
          color="var(--green)"
          sub={fnCite("get_average_customer_value")}
        />
        <Kpi label="Top-3 share of window sales" value={`${share(3)}%`} color="var(--orange)" sub={`topN${fnCite(" ÷ get_sales_total")}`} />
      </div>

      {/* Revenue concentration — donut/bar/treemap of top customers' share of
          net sales. Graphical twin of the worded "Top-3 share" KPI above. */}
      {d.partyWise.length > 0 && (
        <ChartRenderer shape={concentrationShape} defaultType="donut" />
      )}

      {/* Top customers — get_top_customers_by_sales. */}
      <div className="rounded-md overflow-hidden" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
        <p className="text-xs font-semibold px-4 pt-3 pb-1" style={{ color: "var(--text-2)" }}>
          Top customers (window)
        </p>
        <p className="text-[10px] px-4 pb-2" style={{ color: "var(--text-4)" }}>
          {fnCite("get_top_customers_by_sales · ")}caveat: this also counts Sales Order / Delivery Note voucher
          types — marketplace totals can exceed pure invoice revenue. Click a customer to open their
          ledger → invoices → voucher.
        </p>
        {/* Mobile (<sm): Avg invoice + Last sale fold away (last sale shows
            under the name) so the table never clips. */}
        <table className="w-full text-xs">
          <thead>
            <tr style={{ background: "var(--bg-secondary)" }}>
              {["Customer", "Sales", "Invoices", "Avg invoice", "Last sale"].map((h, i) => (
                <th
                  key={h}
                  className={`px-2.5 sm:px-4 py-2 font-medium text-[10px] ${i ? "text-right whitespace-nowrap" : "text-left w-full"} ${["Avg invoice", "Last sale"].includes(h) ? "hidden sm:table-cell" : ""}`}
                  style={{ color: "var(--text-4)" }}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {topSorted.slice(0, 12).map((c, idx) => (
              <tr
                key={c.party_name}
                onClick={() => onParty(c.party_name)}
                className="cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                title={`Open ${c.party_name} — ledger, invoices, vouchers`}
                style={{ borderTop: "1px solid var(--border)", background: idx % 2 ? "color-mix(in srgb, var(--bg-secondary) 50%, transparent)" : "transparent" }}
              >
                {/* w-full + max-w-0: tables ignore max-width on cells, so the
                    name must absorb-and-truncate or it forces the row past
                    the card edge on phones. */}
                <td className="px-2.5 sm:px-4 py-2 w-full max-w-0 underline-offset-2 hover:underline" style={{ color: "var(--text-1)" }}>
                  <span className="block truncate" title={c.party_name}>{c.party_name}</span>
                  <span className="block sm:hidden text-[9px] tabular-nums no-underline" style={{ color: "var(--text-4)" }}>
                    last sale {c.last_sale_date ?? "—"}
                  </span>
                </td>
                <td className="px-2.5 sm:px-4 py-2 text-right tabular-nums font-semibold whitespace-nowrap" style={{ color: "var(--text-1)" }}>{inr(c.total_sales)}</td>
                <td className="px-2.5 sm:px-4 py-2 text-right tabular-nums whitespace-nowrap" style={{ color: "var(--text-3)" }}>{c.invoice_count}</td>
                <td className="px-4 py-2 text-right tabular-nums hidden sm:table-cell" style={{ color: "var(--text-3)" }}>{inr(c.avg_invoice_value)}</td>
                <td className="px-4 py-2 text-right text-[10px] hidden sm:table-cell" style={{ color: "var(--text-4)" }}>{c.last_sale_date ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Churn / LTV — get_customer_sales_metrics (fn-computed flags). */}
      <div className="rounded-md overflow-hidden" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
        <p className="text-xs font-semibold px-4 pt-3 pb-1" style={{ color: "var(--text-2)" }}>
          Customer health (fn-scored)
        </p>
        <p className="text-[10px] px-4 pb-2" style={{ color: "var(--text-4)" }}>
          {fnCite("get_customer_sales_metrics · ")}churn_risk + lifetime_value are computed for you
        </p>
        {/* Mobile (<sm): AOV + LTV fold away so churn risk stays visible. */}
        <table className="w-full text-xs">
          <thead>
            <tr style={{ background: "var(--bg-secondary)" }}>
              {["Customer", "Revenue", "Orders", "AOV", "LTV", "Churn risk"].map((h, i) => (
                <th
                  key={h}
                  className={`px-2.5 sm:px-4 py-2 font-medium text-[10px] ${i ? "text-right whitespace-nowrap" : "text-left w-full"} ${["AOV", "LTV"].includes(h) ? "hidden sm:table-cell" : ""}`}
                  style={{ color: "var(--text-4)" }}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {d.customerMetrics.slice(0, 10).map((c, idx) => (
              <tr
                key={c.name}
                onClick={() => onParty(c.name)}
                className="cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                title={`Open ${c.name} — ledger, invoices, vouchers`}
                style={{ borderTop: "1px solid var(--border)", background: idx % 2 ? "color-mix(in srgb, var(--bg-secondary) 50%, transparent)" : "transparent" }}
              >
                <td className="px-2.5 sm:px-4 py-2 w-full max-w-0 underline-offset-2 hover:underline" style={{ color: "var(--text-1)" }}>
                  <span className="block truncate" title={c.name}>{c.name}</span>
                </td>
                <td className="px-2.5 sm:px-4 py-2 text-right tabular-nums whitespace-nowrap" style={{ color: "var(--text-1)" }}>{inr(c.revenue)}</td>
                <td className="px-2.5 sm:px-4 py-2 text-right tabular-nums whitespace-nowrap" style={{ color: "var(--text-3)" }}>{c.order_count}</td>
                <td className="px-4 py-2 text-right tabular-nums hidden sm:table-cell" style={{ color: "var(--text-3)" }}>{inr(c.avg_order_value)}</td>
                <td className="px-4 py-2 text-right tabular-nums hidden sm:table-cell" style={{ color: "var(--text-2)" }}>{inr(c.lifetime_value)}</td>
                <td className="px-2.5 sm:px-4 py-2 text-right">
                  <span
                    className="text-[10px] font-semibold px-1.5 py-0.5 rounded"
                    style={{
                      color: c.churn_risk === "high" ? "var(--red)" : c.churn_risk === "medium" ? "var(--yellow)" : "var(--green)",
                      background: "var(--bg-secondary)",
                    }}
                  >
                    {c.churn_risk ?? "NA"}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <GapNote text={clientSafe("Cohort retention is not shown — no cohort function exists in the catalog (needs a get_cohort_retention RPC).", "Cohort retention is not shown — it is a flagged gap, not estimated.")} />
    </div>
  );
}

/* ════════════════ Products ════════════════ */

function ProductsTab({ d, onProduct }: { d: LiveSales; onProduct: (p: LiveSales["products"][number], rank: number) => void }) {
  const PRODUCT_PAGE = 100;
  const [visible, setVisible] = useState(15);
  return (
    <div className="space-y-5">
      {d.products.length === 0 ? (
        <StateCard
          icon={<Info size={14} style={{ color: "var(--text-3)" }} />}
          title="No product metrics for the window"
          body={clientSafe("get_product_sales_metrics returned no rows.", "No product metrics for this window.")}
        />
      ) : (
        <div className="rounded-md overflow-hidden" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
          <p className="text-xs font-semibold px-4 pt-3 pb-1" style={{ color: "var(--text-2)" }}>
            Top products by revenue{" "}
            <span className="font-normal text-[10px]" style={{ color: "var(--text-4)" }}>· tap a row for the full breakdown</span>
          </p>
          <p className="text-[10px] px-4 pb-2" style={{ color: "var(--text-4)" }}>
            {clientSafe(
              "get_product_sales_metrics · margin shown ONLY when the fn flags has_accurate_margin — otherwise NA (get_product_gross_margin is broken at source, flagged).",
              "Margin is shown ONLY where the source can support it accurately — otherwise NA, never estimated.",
            )}
          </p>
          {/* Product name absorbs free width and truncates (tables ignore
              max-width on cells) so the numeric columns never overflow the
              card on phones. */}
          <table className="w-full text-xs">
            <thead>
              <tr style={{ background: "var(--bg-secondary)" }}>
                {["Product", "Revenue", "Units", "Margin"].map((h, i) => (
                  <th key={h} className={`px-2.5 sm:px-4 py-2 font-medium text-[10px] ${i ? "text-right" : "text-left"} ${h === "Product" ? "w-full" : "whitespace-nowrap"}`} style={{ color: "var(--text-4)" }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.products.slice(0, visible).map((p, idx) => (
                <tr key={`${p.name}-${idx}`} onClick={() => onProduct(p, idx + 1)} className="cursor-pointer" style={{ borderTop: "1px solid var(--border)", background: idx % 2 ? "color-mix(in srgb, var(--bg-secondary) 50%, transparent)" : "transparent" }}>
                  <td className="px-2.5 sm:px-4 py-2 w-full max-w-0" style={{ color: "var(--text-1)" }}>
                    <span className="flex items-center gap-1 min-w-0">
                      <span className="block truncate" title={p.name}>{p.name}</span>
                      <ChevronRight size={11} className="flex-shrink-0" style={{ color: "var(--text-4)" }} aria-hidden />
                    </span>
                  </td>
                  <td className="px-2.5 sm:px-4 py-2 text-right tabular-nums font-semibold whitespace-nowrap" style={{ color: "var(--text-1)" }}>{inr(p.revenue)}</td>
                  <td className="px-2.5 sm:px-4 py-2 text-right tabular-nums whitespace-nowrap" style={{ color: "var(--text-3)" }}>{p.units_sold.toLocaleString("en-IN")}</td>
                  <td className="px-2.5 sm:px-4 py-2 text-right tabular-nums whitespace-nowrap" style={{ color: "var(--text-3)" }}>
                    {p.has_accurate_margin && p.margin !== null ? inr(p.margin) : "NA"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {d.products.length > 15 && (
            <div className="flex items-center justify-center gap-4 py-2.5" style={{ borderTop: "1px solid var(--border)" }}>
              {visible < d.products.length && (
                <button onClick={() => setVisible((v) => Math.min(v + PRODUCT_PAGE, d.products.length))} className="text-[11px] font-semibold cursor-pointer" style={{ color: "var(--green)" }}>
                  Show {Math.min(PRODUCT_PAGE, d.products.length - visible)} more · {d.products.length - visible} hidden
                </button>
              )}
              {visible > 15 && (
                <button onClick={() => setVisible(15)} className="text-[11px] font-semibold cursor-pointer" style={{ color: "var(--text-4)" }}>
                  Show top 15
                </button>
              )}
            </div>
          )}
        </div>
      )}
      <GapNote text={clientSafe("HSN-wise sales table removed — no HSN-rollup function exists (needs a get_hsn_wise_sales RPC). Item HSN codes are visible on the Inventory screen.", "HSN-wise sales rollup is not shown — a flagged gap. Item HSN codes are visible on the Inventory screen.")} />
    </div>
  );
}

/* ════════════════ Insights ════════════════ */

/** A Pareto/concentration card — cumulative top-N share of a total.
    Bars turn amber past 60% (a real concentration-risk signal, not a
    judgement). Denominator + values are fn outputs; the share is
    presentation arithmetic. */
function ConcentrationCard({
  title,
  subtitle,
  rows,
}: {
  title: string;
  subtitle: string;
  rows: { n: number; label: string; value: number; share: number }[];
}) {
  return (
    <div className="rounded-md p-4" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <p className="text-xs font-semibold mb-0.5" style={{ color: "var(--text-2)" }}>{title}</p>
      <p className="text-[10px] mb-3" style={{ color: "var(--text-4)" }}>{fnCite("get_sales_total denominator · ")}{subtitle}</p>
      <div className="space-y-2.5">
        {rows.map((r) => (
          <div key={r.n}>
            <div className="flex items-baseline justify-between mb-1">
              <span className="text-[11px]" style={{ color: "var(--text-2)" }}>{r.label}</span>
              <span className="text-[11px] tabular-nums" style={{ color: "var(--text-3)" }}>
                {inr(r.value)} · <span className="font-bold" style={{ color: r.share >= 60 ? "var(--orange)" : "var(--text-1)" }}>{r.share.toFixed(0)}%</span>
              </span>
            </div>
            <div className="h-1.5 rounded-full overflow-hidden" style={{ background: "var(--bg-secondary)" }}>
              <div className="h-full rounded-full" style={{ width: `${Math.max(2, r.share)}%`, background: r.share >= 60 ? "var(--orange)" : "var(--green)" }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function InsightsTab({ d }: { d: LiveSales }) {
  // YoY per month: (cur − prev) — subtraction of two fn outputs for
  // the divergence bars (presentation arithmetic, commented).
  const pairs = d.monthly.map((m, i) => ({
    label: m.month_year.split(" ")[0],
    cur: m.total_sales,
    prev: d.monthlyPrev[i]?.total_sales ?? 0,
  }));
  const maxAbs = Math.max(1, ...pairs.map((p) => Math.abs(p.cur - p.prev)));
  // Concentration (Pareto): cumulative top-N share of WINDOW sales
  // (get_sales_total). This is the RISK view — the Products/Customers tabs
  // list the names; only here do we show how much rests on the few. Not
  // repeated anywhere else.
  const totalSales = d.fyTotal;
  const cust = [...d.partyWise].sort((a, b) => b.net_amount - a.net_amount);
  const cumProd = (n: number) => d.products.slice(0, n).reduce((s, p) => s + p.revenue, 0);
  const cumCust = (n: number) => cust.slice(0, n).reduce((s, c) => s + c.net_amount, 0);
  const pct = (v: number) => (totalSales > 0 ? Math.min(100, (v / totalSales) * 100) : 0);
  return (
    <div className="space-y-5">
      {/* Gate EACH card on its own data: a company can have window sales
          but no product-level metrics (get_product_sales_metrics empty) —
          summing an empty list would read "Top 5 products ₹0 · 0%", which
          is misleading. Show a card only when its source has rows. */}
      {totalSales > 0 && (d.products.length > 0 || cust.length > 0) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {d.products.length > 0 && (
            <ConcentrationCard
              title="Revenue concentration"
              subtitle="cumulative top-N products ÷ window sales"
              rows={[
                { n: 5, label: "Top 5 products", value: cumProd(5), share: pct(cumProd(5)) },
                { n: 10, label: "Top 10 products", value: cumProd(10), share: pct(cumProd(10)) },
                { n: 25, label: "Top 25 products", value: cumProd(25), share: pct(cumProd(25)) },
              ]}
            />
          )}
          {cust.length > 0 && (
            <ConcentrationCard
              title="Customer concentration"
              subtitle="cumulative top-N customers ÷ window sales"
              rows={[
                { n: 5, label: "Top 5 customers", value: cumCust(5), share: pct(cumCust(5)) },
                { n: 10, label: "Top 10 customers", value: cumCust(10), share: pct(cumCust(10)) },
                { n: 25, label: "Top 25 customers", value: cumCust(25), share: pct(cumCust(25)) },
              ]}
            />
          )}
        </div>
      )}
      <div className="rounded-md p-4" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
        <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
          YoY divergence by month
        </p>
        <p className="text-[10px] mb-3" style={{ color: "var(--text-4)" }}>
          {fnCite("get_monthly_sales_breakdown (two windows) · ")}green above = grew vs same month last year
        </p>
        <div className="flex items-center gap-1.5 h-32">
          {pairs.map((p) => {
            const diff = p.cur - p.prev;
            const h = Math.max(3, (Math.abs(diff) / maxAbs) * 56);
            return (
              <div key={p.label} className="flex-1 flex flex-col items-center min-w-0" title={`${p.label}: ${diff >= 0 ? "+" : "−"}${inr(Math.abs(diff))} vs LY`}>
                <div className="h-14 flex items-end">
                  {diff >= 0 && <div className="w-3 rounded-t" style={{ height: h, background: "var(--green)" }} />}
                </div>
                <div className="w-full h-px" style={{ background: "var(--border)" }} />
                <div className="h-14 flex items-start">
                  {diff < 0 && <div className="w-3 rounded-b" style={{ height: h, background: "var(--red)" }} />}
                </div>
                <span className="text-[8.5px]" style={{ color: "var(--text-4)" }}>{p.label}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* New vs existing customers — get_monthly_revenue_breakdown. */}
      <div className="rounded-md p-4" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
        <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
          New vs existing customers by month
        </p>
        <p className="text-[10px] mb-3" style={{ color: "var(--text-4)" }}>
          {fnCite("get_monthly_revenue_breakdown · ")}new vs existing customers per month
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2">
          {d.revBreakdown.map((m) => (
            <div key={m.month} className="rounded-md p-2 text-center" style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}>
              <p className="text-[9px] font-semibold" style={{ color: "var(--text-4)" }}>{m.month}</p>
              <p className="text-[11px] tabular-nums font-bold" style={{ color: "var(--text-1)" }}>{formatINR(m.revenue)}</p>
              <p className="text-[9px]" style={{ color: "var(--text-3)" }}>
                <span style={{ color: "var(--green)" }}>{m.new_customers} new</span> · {m.existing_customers} repeat
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ════════════════ shared bits ════════════════ */

function Kpi({ label, value, color, sub }: { label: string; value: string; color: string; sub?: string }) {
  return (
    <div className="rounded-md p-3" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <div className="flex items-center gap-1.5 mb-1">
        <span aria-hidden className="inline-block flex-shrink-0" style={{ width: 5, height: 5, borderRadius: 999, background: color }} />
        <p className="text-[10px] uppercase tracking-wider font-medium" style={{ color: "var(--text-4)" }}>{label}</p>
      </div>
      <p className="text-xl font-semibold tabular-nums" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif", letterSpacing: "-0.02em" }}>
        {value}
      </p>
      {sub && <p className="text-[9px] mt-0.5 truncate" style={{ color: "var(--text-4)" }} title={sub}>{sub}</p>}
    </div>
  );
}

function GapNote({ text }: { text: string }) {
  return (
    <div
      className="rounded-lg px-3 py-2 flex items-start gap-2 text-[10.5px]"
      style={{ background: "var(--bg-surface)", border: "1px dashed var(--border)", color: "var(--text-4)" }}
    >
      <Info size={11} style={{ flexShrink: 0, marginTop: 1 }} />
      {text}
    </div>
  );
}

function StateCard({ icon, title, body, action }: { icon: React.ReactNode; title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="mb-4 rounded-lg p-4 flex items-start gap-3" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <span className="flex-shrink-0 mt-0.5">{icon}</span>
      <div className="flex-1 min-w-0">
        <p className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>{title}</p>
        <p className="text-[10.5px] mt-0.5" style={{ color: "var(--text-3)" }}>{body}</p>
      </div>
      {action}
    </div>
  );
}
