"use client";

/* ═══════════════════════════════════════════════════════════════
   Dashboard — LIVE drill-in (reached from Today). Every KPI card
   and chart traces to a curated DB function via
   src/lib/dashboard-live.ts; the one-line comment above each widget
   names the function, params and field. All financial computation
   stays in the DB layer — the frontend only formats. No mock
   fallback: not-configured / loading / error states render instead.

   Removed mock-only sections (no function equivalents — flagged):
   ALERTS strip, HEALTH_SCORES, unit-economics WATERFALL, channel
   mix, liquidity gauges, balance-sheet snapshot, CCC bar,
   CASH_FORECAST_WEEKS/SCENARIOS (forecast_cash_flow covers the
   forward view where the fn returns rows).
   ═══════════════════════════════════════════════════════════════ */

import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  Info,
  RefreshCw,
  ArrowRight,
  ArrowUpRight,
} from "lucide-react";
import { fL } from "@/lib/data";
import { AgentProposalsSection } from "@/components/ui/agent-proposals-section";
import { fnCite, clientSafe, IS_CLIENT_MODE } from "@/lib/feature-flags";
import { useDashboardWow } from "@/lib/dashboard-wow";
import { HeroBand } from "@/components/dashboard/hero-band";
import { InsightTicker } from "@/components/dashboard/insight-ticker";
import { InsightStrip } from "@/components/dashboard/insight-strip";
import { FirstRunReveal } from "@/components/dashboard/first-run-reveal";
import { OnboardingWelcome } from "@/components/dashboard/onboarding-welcome";
import { MetricDrillSheet } from "@/components/dashboard/metric-drill-sheet";
import { DashboardDateRange } from "@/components/dashboard/date-range-picker";
import { useCompany } from "@/lib/company-context";
import {
  useDashboardData,
  retryLiveDashboard,
  fetchDashboardPeriods,
  setDashboardPeriod,
  type DashboardPeriod,
  type LiveDashboard,
  type ExpenseLedger,
} from "@/lib/dashboard-live";

interface DashboardScreenProps {
  onAskRiko?: (q: string) => void;
}

/** Indian-grouped rupees (1,23,45,678 — never 12,345,678). */
const inr = (v: number) => "₹" + Math.round(v).toLocaleString("en-IN");
/** Signed variant — credit balances stay negative, never abs()'d. */
const inrSigned = (v: number) => (v < 0 ? `−${inr(Math.abs(v))}` : inr(v));

/* Reporting-window control. "Latest 12 months" (default) + one entry per
   financial year present in the books, company-aware. Selecting a window
   sets the module store; useDashboardData re-reads onto that window's key
   (cached if seen before). Hidden when live mode is off / no months. */
function DashboardPeriodPicker() {
  const { current } = useCompany();
  const [periods, setPeriods] = useState<DashboardPeriod[] | null>(null);
  // Re-resolve the FY options whenever the company changes. While they reload,
  // reset to the default window; once loaded, DashboardDateRange (keyed by
  // company so it remounts) defaults to that company's CURRENT financial year.
  useEffect(() => {
    let alive = true;
    setDashboardPeriod(null);
    setPeriods(null);
    fetchDashboardPeriods()
      .then((r) => {
        if (alive) setPeriods(r?.periods ?? []);
      })
      .catch(() => {
        if (alive) setPeriods([]);
      });
    return () => {
      alive = false;
    };
  }, [current.id]);
  if (!periods || periods.length === 0) return null;
  return <DashboardDateRange key={current.id} periods={periods} onPick={setDashboardPeriod} />;
}

export default function DashboardScreen({ onAskRiko }: DashboardScreenProps = {}) {
  void onAskRiko;
  const { data, loading, error, isLive } = useDashboardData();
  // First-impression layer: hero vitals, rotating insight ticker, the
  // one-time reveal — all composed from the live figures below.
  const wow = useDashboardWow();

  // KPI drill-down: receivables/payables/revenue jump to their deep screen;
  // the P&L / cash metrics scroll to the breakdown chart already on this page.
  const goTab = (tab: string) =>
    window.dispatchEvent(new CustomEvent("riko:navigate", { detail: tab }));
  const goOutstanding = (sub: "receivables" | "payables") => {
    goTab("outstanding");
    // Let Outstanding mount before asking it to select the AR/AP sub-tab.
    window.setTimeout(() => window.dispatchEvent(new CustomEvent("riko:outstanding-tab", { detail: sub })), 90);
  };
  // BizAnalyst-style drill — open MetricDrillSheet for this tile, scoped to the
  // dashboard's active reporting window so the breakdown matches the headline.
  const drill = (metric: string, label: string) =>
    window.dispatchEvent(
      new CustomEvent("riko:drill", { detail: { metric, label, windowFrom: data?.windowFrom, windowTo: data?.windowTo } }),
    );
  // YoY deltas vs the same window one year earlier (data.prev). Shown under
  // each flow tile in place of the function name. goodUp = is "up" favourable.
  const pctDelta = (cur: number | null, prev: number | null | undefined, goodUp: boolean) => {
    if (cur == null || prev == null || prev === 0) return undefined;
    const up = cur >= prev;
    return { text: `${Math.abs(((cur - prev) / prev) * 100).toFixed(0)}% vs PY`, favorable: up === goodUp, up };
  };
  const ppDelta = (cur: number | null | undefined, prev: number | null | undefined) => {
    if (cur == null || prev == null) return undefined;
    const up = cur >= prev;
    return { text: `${Math.abs(cur - prev).toFixed(1)}pp vs PY`, favorable: up, up };
  };
  const valDelta = (cur: number | null | undefined, prev: number | null | undefined, goodUp: boolean) => {
    if (cur == null || prev == null) return undefined;
    const up = cur >= prev;
    return { text: `₹${fL(Math.abs(cur - prev))}L vs PY`, favorable: up === goodUp, up };
  };
  const scrollToChart = (id: string) =>
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <>
      <motion.div
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.05 }}
      transition={{ duration: 0.4 }}
      className="px-4 py-4 max-w-6xl w-full"
    >
      <div className="flex items-start justify-between gap-3 mb-1">
        <h2 className="text-lg font-bold" style={{ color: "var(--text-1)" }}>
          Dashboard
        </h2>
        <DashboardPeriodPicker />
      </div>
      <p className="text-[12px] mb-4" style={{ color: "var(--text-4)" }}>
        {data
          ? `${data.windowFrom} → ${data.windowTo} · revenue, P&L and the charts re-scope to this window; cash, receivables & payables are current balances`
          : "Live financials from the migrated books"}
      </p>

      {/* Wow layer — at-a-glance hero vitals, a per-login rotating
          insight ticker, and the client-safe "Riko noticed" strip
          (replaces the client-hidden AgentInResidence proposals; same
          live figures, every number derived from this page). Mock mode
          (Vercel) keeps the sample AGENT_PROPOSALS feed. */}
      {/* Held behind the first-login welcome on the client box (so a brand-new
          prospect gets the warm intro before the numbers); mounts fresh — and
          the reveal fires — once they tap "Get started". Always shown in dev. */}
      {!wow.shouldShowWelcome && (
        <>
          <HeroBand hero={wow.hero} loading={wow.loading} />
          <InsightTicker items={wow.ticker} loading={wow.loading} />
          {data && data.liveProposals.length > 0 ? (
            <InsightStrip proposals={data.liveProposals} max={3} />
          ) : (
            isLive === false && <AgentProposalsSection />
          )}
        </>
      )}

      {isLive === false && (
        <StateCard
          icon={<Info size={14} style={{ color: "var(--text-3)" }} />}
          title="Live data not configured"
          body="The dashboard reads only the migrated books. Set RIKO_API_BASE + RIKO_DEV_USER_ID on the server to enable it."
        />
      )}
      {loading && (
        <StateCard
          icon={<RefreshCw size={14} className="animate-spin" style={{ color: "var(--green)" }} />}
          title="Reading the books…"
          body={clientSafe("get_profit_and_loss_statement · get_sales_total · get_cash_bank_breakdown · summaries · get_monthly_profit_breakdown · get_comprehensive_cash_flow", "Live from your Tally books · read-only")}
        />
      )}
      {error && (
        <StateCard
          icon={<AlertTriangle size={14} style={{ color: "var(--red)" }} />}
          title="Live dashboard fetch failed"
          body={error}
          action={
            <button
              onClick={retryLiveDashboard}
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
          {/* KPI grid — one fn per card:
              Revenue   → get_sales_total.total_sales (window)
              Gross %   → get_profit_and_loss_statement.gross_margin_percent
              Net P&L   → get_profit_and_loss_statement.net_profit (signed)
              Cash+bank → Σ get_drill_cash_bank_accounts.balance (signed net:
                          opening by type + VLE + VAA; assets +, liabilities −)
              Receivable→ Σ get_receivables_from_ledger.outstanding_amount
              Payable   → Σ get_payables_from_ledger.outstanding_amount
                          (the one-call get_total_*_summary fns return
                          NULL at source on this dataset — flagged) */}
          {/* Every tile is tappable → MetricDrillSheet drills to the verifiable
              voucher (BizAnalyst-style). Receivables/Payables keep their deep
              Outstanding screen. */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-5">
            <Kpi label="Sale (window)" value={data.salesTotal !== null ? `₹${fL(data.salesTotal)}L` : "NA"} color="var(--green)" sub="Net sales this window" delta={pctDelta(data.salesTotal, data.prev?.salesTotal, true)} onClick={() => drill("revenue", "Sale")} drillLabel="Drill: months · customers · invoices" />
            <Kpi label="Purchases" value={data.purchasesTotal !== null ? `₹${fL(data.purchasesTotal)}L` : "NA"} color="var(--orange)" sub="Purchase − Debit Note" delta={pctDelta(data.purchasesTotal, data.prev?.purchasesTotal, false)} onClick={() => drill("purchases", "Purchases")} drillLabel="Drill: months · purchase vouchers" />
            <Kpi
              label="Gross margin"
              value={data.pnl ? `${data.pnl.gross_margin_percent.toFixed(1)}%` : "NA"}
              color="var(--blue)"
              sub="Gross profit ÷ revenue"
              delta={ppDelta(data.pnl?.gross_margin_percent ?? null, data.prev?.grossMarginPct)}
              onClick={() => drill("gross_margin", "Gross margin")}
              drillLabel="Drill: P&L bridge · sales vouchers"
            />
            <Kpi
              label="Net P&L (window)"
              value={data.pnl ? inrSigned(data.pnl.net_profit) : "NA"}
              color={data.pnl && data.pnl.net_profit < 0 ? "var(--red)" : "var(--green)"}
              sub={data.pnl ? `${data.pnl.net_margin_percent.toFixed(1)}% net` : clientSafe("get_profit_and_loss_statement", "")}
              delta={valDelta(data.pnl?.net_profit ?? null, data.prev?.netProfit, true)}
              onClick={() => drill("net_pl", "Net P&L")}
              drillLabel="Drill: P&L bridge · expense ledgers"
            />
            <Kpi label="Receipts" value={data.receiptsTotal !== null ? `₹${fL(data.receiptsTotal)}L` : "NA"} color="var(--green)" sub="Money in · Receipt vouchers" delta={pctDelta(data.receiptsTotal, data.prev?.receiptsTotal, true)} onClick={() => drill("receipts", "Receipts")} drillLabel="Drill: receipt vouchers → Dr/Cr" />
            <Kpi label="Payments" value={data.paymentsTotal !== null ? `₹${fL(data.paymentsTotal)}L` : "NA"} color="var(--red)" sub="Money out · Payment vouchers" delta={pctDelta(data.paymentsTotal, data.prev?.paymentsTotal, false)} onClick={() => drill("payments", "Payments")} drillLabel="Drill: payment vouchers → Dr/Cr" />
            <Kpi
              label="Cash + bank (net)"
              value={data.cashBankNet !== null ? inr(data.cashBankNet) : "NA"}
              color={(data.cashBankNet ?? 0) < 0 ? "var(--red)" : "var(--green)"}
              sub="Final net (Assets − Liabilities)"
              onClick={() => drill("cash_bank", "Cash + bank (net)")}
              drillLabel="Drill: ledgers · Assets + / Liabilities −"
            />
            <Kpi
              label="Receivables"
              value={data.receivablesTotal !== null ? inr(data.receivablesTotal) : "NA"}
              color="var(--orange)"
              sub={data.receivableParties ? `${data.receivableParties} parties owe you` : "No open receivables"}
              onClick={() => goOutstanding("receivables")}
              drillLabel="Open Outstanding · who owes you"
            />
            <Kpi
              label="Payables"
              value={data.payablesTotal !== null ? inr(data.payablesTotal) : "NA"}
              color="var(--red)"
              sub={data.payableParties ? `${data.payableParties} parties you owe` : "No open payables"}
              onClick={() => goOutstanding("payables")}
              drillLabel="Open Outstanding · who you owe"
            />
          </div>

          {/* Monthly revenue + net profit — get_monthly_profit_breakdown
              (per calendar year, window-filtered), bar = revenue,
              dot = net_profit sign. */}
          {data.profitMonths.length > 0 && (
            <div id="dash-monthly" className="rounded-md p-4 mb-5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", scrollMarginTop: 16 }}>
              <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
                Monthly revenue & net result
              </p>
              <p className="text-[12px] mb-3" style={{ color: "var(--text-4)" }}>
                {fnCite("get_monthly_profit_breakdown(p_year, p_company_id) · ")}bar = total_revenue · dot = net_profit sign
              </p>
              <div className="flex items-end gap-1.5 h-32">
                {(() => {
                  const maxRev = Math.max(1, ...data.profitMonths.map((m) => m.total_revenue));
                  return data.profitMonths.map((m) => (
                    <div key={m.period_start} className="flex-1 flex flex-col items-center gap-1 min-w-0">
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ background: m.net_profit >= 0 ? "var(--green)" : "var(--red)" }}
                        title={`Net ${inrSigned(m.net_profit)} (${m.net_margin_percent.toFixed(1)}%)`}
                      />
                      <div className="w-full flex items-end justify-center h-20">
                        <div
                          className="w-2/3 rounded-t"
                          style={{ height: `${Math.max(2, (m.total_revenue / maxRev) * 100)}%`, background: "var(--blue)" }}
                          title={`${m.month}: revenue ${inr(m.total_revenue)} · COGS ${inr(m.total_cogs)} · net ${inrSigned(m.net_profit)}`}
                        />
                      </div>
                      <span className="text-[12px] truncate w-full text-center" style={{ color: "var(--text-4)" }}>
                        {m.month.split(" ")[0]}
                      </span>
                    </div>
                  ));
                })()}
              </div>
            </div>
          )}

          {/* Cash flow by month — get_comprehensive_cash_flow(window, month).
              Mirrored bars: inflow up (green), outflow down (red), net line
              across month centers — same chart grammar as the old 6-week
              forecast, but every bar is a REAL month from the books. */}
          {data.cashFlow.length > 0 && (
            <div id="dash-cashflow" style={{ scrollMarginTop: 16 }}>
              <CashFlowChart rows={data.cashFlow} />
            </div>
          )}

          {/* P&L waterfall — every stage is a COLUMN of
              get_profit_and_loss_statement (revenue → COGS → gross profit →
              indirect → net). No client-side P&L math: subtotals are the
              fn's own gross_profit / net_profit fields. */}
          {data.pnl && (
            <div id="dash-pnl" style={{ scrollMarginTop: 16 }}>
              <PnlWaterfall pnl={data.pnl} />
            </div>
          )}

          {/* Expense composition — get_expense_breakdown_by_ledger's
              breakdown jsonb: real ledger names + amounts. Share % is
              ledger ÷ the same fn's total_expense (display only). */}
          {data.expenses && data.expenseLedgers.length > 0 && (
            <ExpenseBars rows={data.expenseLedgers} total={data.expenses.total} direct={data.expenses.direct} indirect={data.expenses.indirect} />
          )}

          {/* Forward view — forecast_cash_flow(p_months_ahead=3). The fn
              projects from the months before the CURRENT date; beyond the
              frozen snapshot it returns zeros — collapse to one honest
              line instead of a grid of dead cards. */}
          {(() => {
            const hasSignal = data.forecast.some(
              (f) => num2(f.expected_inflows) !== 0 || num2(f.expected_outflows) !== 0 || num2(f.cumulative_balance) !== 0,
            );
            if (!hasSignal) {
              // Dev-only honest empty-state; hidden from clients (WIP / names a fn).
              return IS_CLIENT_MODE ? null : (
                <div
                  className="rounded-lg px-3 py-2 mb-5 flex items-start gap-2 text-[12px]"
                  style={{ background: "var(--bg-surface)", border: "1px dashed var(--border)", color: "var(--text-4)" }}
                >
                  <Info size={11} style={{ flexShrink: 0, marginTop: 1 }} />
                  Forward cash forecast: forecast_cash_flow projects from the months before today —
                  this copy of the books is frozen at {data.windowTo}, so the projection is empty.
                  It fills in automatically once a live Tally sync resumes. Shown honest, not simulated.
                </div>
              );
            }
            return (
              <div className="rounded-md p-4 mb-5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
                <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>Cash forecast (fn-computed)</p>
                <p className="text-[12px] mb-3" style={{ color: "var(--text-4)" }}>forecast_cash_flow(p_company_id, p_months_ahead: 3)</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {data.forecast.slice(0, 6).map((f, i) => (
                    <div key={`${f.forecast_month}-${f.scenario ?? i}`} className="rounded-md p-2" style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}>
                      <p className="text-[12px] font-semibold" style={{ color: "var(--text-4)" }}>
                        {f.forecast_month}
                        {f.scenario ? ` · ${f.scenario}` : ""}
                      </p>
                      <p className="text-[12px] tabular-nums" style={{ color: "var(--text-2)" }}>
                        in {inr(f.expected_inflows)} · out {inr(f.expected_outflows)}
                      </p>
                      <p className="text-[12px] tabular-nums font-bold" style={{ color: f.net_cash_flow >= 0 ? "var(--green)" : "var(--red)" }}>
                        net {inrSigned(f.net_cash_flow)} · bal {inrSigned(f.cumulative_balance)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          {/* What still has no data source — owner phrasing, not jargon.
              Dev-only: internal gap note (and names a fn), hidden from clients. */}
          {!IS_CLIENT_MODE && (
            <div
              className="rounded-lg px-3 py-2 mb-5 flex items-start gap-2 text-[12px]"
              style={{ background: "var(--bg-surface)", border: "1px dashed var(--border)", color: "var(--text-4)" }}
            >
              <Info size={11} style={{ flexShrink: 0, marginTop: 1 }} />
              Not shown because no function in the migrated library computes them yet: health score,
              alert thresholds, channel-wise revenue, liquidity ratios (needs a balance-sheet
              function) and the cash conversion cycle. Riko shows real figures or nothing —
              these return as the backend adds the functions (calculate_financial_kpis is
              broken at source and flagged).
            </div>
          )}
        </>
      )}
      </motion.div>
      <FirstRunReveal reveal={wow.reveal} open={wow.shouldShowReveal} onClose={wow.markRevealSeen} />
      <OnboardingWelcome
        open={wow.shouldShowWelcome}
        companyName={wow.hero?.companyName ?? wow.reveal?.companyName}
        onGetStarted={wow.markOnboarded}
      />
      <MetricDrillSheet />
    </>
  );
}

/* ════ chart helpers (formatting only — every value is an fn output) ════ */

const num2 = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const lakh = (v: number): string =>
  Math.abs(v) >= 100000 ? `${v < 0 ? "−" : ""}₹${(Math.abs(v) / 100000).toFixed(1)}L` : `${v < 0 ? "−" : ""}₹${Math.round(Math.abs(v)).toLocaleString("en-IN")}`;
const monthLabel = (period: string): string => {
  const [y, m] = period.split("-").map(Number);
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return m >= 1 && m <= 12 ? `${names[m - 1]} ${String(y).slice(2)}` : period;
};

/** Inflow up / outflow down mirrored bars + net line. SVG, no chart lib. */
function CashFlowChart({ rows }: { rows: LiveDashboard["cashFlow"] }) {
  const months = [...rows]
    .sort((a, b) => String(a.period).localeCompare(String(b.period)))
    .slice(-12);
  const W = 760, H = 240, padL = 8, padR = 8, yZero = 118, span = 92;
  const max = Math.max(1, ...months.map((m) => Math.max(num2(m.total_inflows), num2(m.total_outflows), Math.abs(num2(m.net_cash_flow)))));
  const colW = (W - padL - padR) / months.length;
  const barW = Math.min(34, colW * 0.52);
  const y = (v: number) => yZero - (v / max) * span;
  const netPts = months.map((m, i) => `${padL + colW * i + colW / 2},${y(num2(m.net_cash_flow))}`).join(" ");
  return (
    <div className="rounded-md p-4 mb-5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>Cash flow by month</p>
      <p className="text-[12px] mb-2" style={{ color: "var(--text-4)" }}>
        {fnCite("get_comprehensive_cash_flow · ")}inflows up, outflows down, line = net per month
      </p>
      {/* Mobile: keep SVG text readable by letting the chart scroll
          sideways instead of shrinking to ~50%. */}
      <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[640px] sm:min-w-0" role="img" aria-label="Monthly cash inflows, outflows and net">
        <line x1={padL} x2={W - padR} y1={yZero} y2={yZero} stroke="var(--border)" strokeWidth="1" />
        {months.map((m, i) => {
          const cx = padL + colW * i + colW / 2;
          const inflow = num2(m.total_inflows);
          const outflow = num2(m.total_outflows);
          const net = num2(m.net_cash_flow);
          const hIn = (inflow / max) * span;
          const hOut = (outflow / max) * span;
          return (
            <g key={String(m.period)}>
              <rect x={cx - barW / 2} y={yZero - hIn} width={barW} height={Math.max(1, hIn)} rx="3" fill="var(--green)" opacity="0.85">
                <title>{`${monthLabel(String(m.period))}: in ${lakh(inflow)} · out ${lakh(outflow)} · net ${lakh(net)}`}</title>
              </rect>
              <rect x={cx - barW / 2} y={yZero} width={barW} height={Math.max(1, hOut)} rx="3" fill="var(--red)" opacity="0.8">
                <title>{`${monthLabel(String(m.period))}: out ${lakh(outflow)}`}</title>
              </rect>
              <text x={cx} y={H - 14} textAnchor="middle" fontSize="9.5" fill="var(--text-4)">{monthLabel(String(m.period))}</text>
              <text x={cx} y={H - 2} textAnchor="middle" fontSize="9" fontWeight="700" fill={net >= 0 ? "var(--green)" : "var(--red)"}>
                {lakh(net)}
              </text>
            </g>
          );
        })}
        <polyline points={netPts} fill="none" stroke="var(--blue)" strokeWidth="1.8" strokeLinejoin="round" />
        {months.map((m, i) => (
          <circle
            key={`n-${String(m.period)}`}
            cx={padL + colW * i + colW / 2}
            cy={y(num2(m.net_cash_flow))}
            r="2.6"
            fill="var(--blue)"
          />
        ))}
      </svg>
      </div>
      <p className="text-[12px] mt-1 flex gap-3 flex-wrap" style={{ color: "var(--text-4)" }}>
        <span><span className="inline-block w-2 h-2 rounded-sm mr-1" style={{ background: "var(--green)" }} />Money in</span>
        <span><span className="inline-block w-2 h-2 rounded-sm mr-1" style={{ background: "var(--red)" }} />Money out</span>
        <span><span className="inline-block w-2 h-2 rounded-full mr-1" style={{ background: "var(--blue)" }} />Net for the month</span>
      </p>
    </div>
  );
}

/** Floating waterfall over the P&L fn's own columns. */
function PnlWaterfall({ pnl }: { pnl: NonNullable<LiveDashboard["pnl"]> }) {
  const rev = num2(pnl.total_revenue);
  const cogs = num2(pnl.total_cogs);
  const gp = num2(pnl.gross_profit);
  const ind = num2(pnl.indirect_expenses);
  const net = num2(pnl.net_profit);
  // Bar spans: abs bars run 0→value; delta bars float from the running total.
  const steps = [
    { label: "Revenue", from: 0, to: rev, color: "var(--blue)", bold: true, value: rev },
    { label: "− COGS", from: rev, to: rev - cogs, color: "var(--red)", bold: false, value: -cogs },
    { label: "= Gross profit", from: 0, to: gp, color: "var(--green)", bold: true, value: gp },
    { label: "− Indirect", from: gp, to: gp - ind, color: "var(--red)", bold: false, value: -ind },
    { label: "= Net result", from: 0, to: net, color: net >= 0 ? "var(--green)" : "var(--red)", bold: true, value: net },
  ];
  const minV = Math.min(0, ...steps.map((s) => Math.min(s.from, s.to)));
  const maxV = Math.max(1, ...steps.map((s) => Math.max(s.from, s.to)));
  const W = 760, H = 250, padL = 8, top = 26, bottom = 44;
  const plotH = H - top - bottom;
  const y = (v: number) => top + ((maxV - v) / (maxV - minV)) * plotH;
  const colW = (W - padL * 2) / steps.length;
  const barW = Math.min(86, colW * 0.6);
  return (
    <div className="rounded-md p-4 mb-5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>Where the money went (window P&amp;L)</p>
      <p className="text-[12px] mb-2" style={{ color: "var(--text-4)" }}>
        {fnCite("get_profit_and_loss_statement — ")}each step is the fn&apos;s own column; revenue is voucher-gross (labeled caveat)
      </p>
      <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[640px] sm:min-w-0" role="img" aria-label="Profit and loss waterfall">
        <line x1={padL} x2={W - padL} y1={y(0)} y2={y(0)} stroke="var(--border)" strokeWidth="1" />
        {steps.map((s, i) => {
          const cx = padL + colW * i + colW / 2;
          const yTop = Math.min(y(s.from), y(s.to));
          const h = Math.max(2, Math.abs(y(s.from) - y(s.to)));
          const next = steps[i + 1];
          return (
            <g key={s.label}>
              <rect x={cx - barW / 2} y={yTop} width={barW} height={h} rx="3" fill={s.color} opacity={s.bold ? 0.92 : 0.75}>
                <title>{`${s.label}: ${lakh(s.value)}`}</title>
              </rect>
              {next && (
                <line
                  x1={cx + barW / 2}
                  x2={padL + colW * (i + 1) + colW / 2 - barW / 2}
                  y1={y(s.to)}
                  y2={y(s.to)}
                  stroke="var(--text-4)"
                  strokeWidth="0.8"
                  strokeDasharray="3 3"
                />
              )}
              <text x={cx} y={yTop - 5} textAnchor="middle" fontSize="10" fontWeight="700" fill={s.color}>
                {lakh(s.value)}
              </text>
              <text x={cx} y={H - 26} textAnchor="middle" fontSize="10" fontWeight={s.bold ? 700 : 400} fill="var(--text-3)">
                {s.label}
              </text>
            </g>
          );
        })}
        <text x={padL + colW * 4 + colW / 2} y={H - 12} textAnchor="middle" fontSize="9" fill="var(--text-4)">
          {`${num2(pnl.net_margin_percent).toFixed(1)}% net margin`}
        </text>
      </svg>
      </div>
    </div>
  );
}

/** Top expense ledgers as horizontal bars — real ledger names from the fn. */
function ExpenseBars({ rows, total, direct, indirect }: { rows: ExpenseLedger[]; total: number; direct: number; indirect: number }) {
  const top = rows.slice(0, 8);
  const max = Math.max(1, ...top.map((r) => r.total_amount));
  const shownSum = top.reduce((s, r) => s + r.total_amount, 0);
  return (
    <div className="rounded-md p-4 mb-5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>Where expenses go — top ledgers</p>
      <p className="text-[12px] mb-3" style={{ color: "var(--text-4)" }}>
        {fnCite("get_expense_breakdown_by_ledger.breakdown · ")}total {lakh(total)} (direct {lakh(direct)} · indirect {lakh(indirect)}) ·
        share = ledger ÷ the same fn&apos;s total_expense
      </p>
      {/* Column widths shrink below sm — the fixed name+amount+share
          columns must never exceed the card width, or the % pokes past
          the card edge on phones. */}
      <div className="space-y-2">
        {top.map((r) => (
          <div key={r.ledger_name} className="flex items-center gap-1.5 sm:gap-2">
            <span className="text-[12px] w-28 sm:w-44 truncate flex-shrink-0" style={{ color: "var(--text-2)" }} title={`${r.ledger_name} · ${r.transaction_count} transactions`}>
              {r.ledger_name}
            </span>
            <div className="flex-1 min-w-[24px] h-3.5 rounded-sm overflow-hidden" style={{ background: "var(--bg-secondary)" }}>
              <div
                className="h-full rounded-sm"
                style={{ width: `${Math.max(2, (r.total_amount / max) * 100)}%`, background: "var(--orange)", opacity: 0.85 }}
              />
            </div>
            <span className="text-[12px] tabular-nums w-14 sm:w-16 text-right flex-shrink-0" style={{ color: "var(--text-2)" }}>
              {lakh(r.total_amount)}
            </span>
            <span className="text-[12px] tabular-nums w-8 sm:w-9 text-right flex-shrink-0" style={{ color: "var(--text-4)" }}>
              {total > 0 ? `${Math.round((r.total_amount / total) * 100)}%` : "—"}
            </span>
          </div>
        ))}
      </div>
      {rows.length > top.length && (
        <p className="text-[12px] mt-2" style={{ color: "var(--text-4)" }}>
          + {rows.length - top.length} more ledgers covering {lakh(Math.max(0, total - shownSum))} — full list in the expense breakdown fn
        </p>
      )}
    </div>
  );
}

function Kpi({
  label,
  value,
  color,
  sub,
  delta,
  onClick,
  drillLabel,
}: {
  label: string;
  value: string;
  color: string;
  sub?: string;
  /** Year-over-year change badge — replaces the sub line when present. */
  delta?: { text: string; favorable: boolean; up: boolean };
  /** When set, the tile becomes a keyboard-accessible drill-in button. */
  onClick?: () => void;
  /** Hover hint for where the drill goes (e.g. "Open Sales"). */
  drillLabel?: string;
}) {
  const clickable = !!onClick;
  return (
    <div
      onClick={onClick}
      role={clickable ? "button" : undefined}
      tabIndex={clickable ? 0 : undefined}
      onKeyDown={
        clickable
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick!();
              }
            }
          : undefined
      }
      className={`group relative rounded-md p-3 ${clickable ? "cursor-pointer riko-kpi-clickable" : ""}`}
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      title={clickable ? drillLabel ?? "Drill in" : undefined}
    >
      {clickable && (
        <ArrowUpRight
          size={12}
          className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity"
          style={{ color: "var(--text-4)" }}
        />
      )}
      <div className="flex items-center gap-1.5 mb-1">
        <span aria-hidden className="inline-block flex-shrink-0" style={{ width: 5, height: 5, borderRadius: 999, background: color }} />
        <p className="text-[12px] uppercase tracking-wider font-medium" style={{ color: "var(--text-4)" }}>{label}</p>
      </div>
      <p className="text-lg font-semibold tabular-nums" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif", letterSpacing: "-0.02em" }}>
        {value}
      </p>
      {delta ? (
        <p className="text-[12px] mt-0.5 font-medium tabular-nums truncate" style={{ color: delta.favorable ? "var(--green)" : "var(--red)" }} title={`${delta.up ? "Up" : "Down"} ${delta.text}`}>
          {delta.up ? "▲" : "▼"} {delta.text}
        </p>
      ) : sub ? (
        <p className="text-[12px] mt-0.5 truncate" style={{ color: "var(--text-4)" }} title={sub}>{sub}</p>
      ) : null}
    </div>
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
