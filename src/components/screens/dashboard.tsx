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

import { motion } from "framer-motion";
import {
  AlertTriangle,
  Info,
  RefreshCw,
  ArrowRight,
} from "lucide-react";
import { fL } from "@/lib/data";
import { AgentProposalsSection } from "@/components/ui/agent-proposals-section";
import { LiveAwsPanel } from "@/components/screens-shared/live-aws-panel";
import {
  useDashboardData,
  retryLiveDashboard,
} from "@/lib/dashboard-live";

interface DashboardScreenProps {
  onAskRiko?: (q: string) => void;
}

/** Indian-grouped rupees (1,23,45,678 — never 12,345,678). */
const inr = (v: number) => "₹" + Math.round(v).toLocaleString("en-IN");
/** Signed variant — credit balances stay negative, never abs()'d. */
const inrSigned = (v: number) => (v < 0 ? `−${inr(Math.abs(v))}` : inr(v));

export default function DashboardScreen({ onAskRiko }: DashboardScreenProps = {}) {
  void onAskRiko;
  const { data, loading, error, isLive } = useDashboardData();

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.05 }}
      transition={{ duration: 0.4 }}
      className="px-4 py-4 max-w-6xl w-full"
    >
      <h2 className="text-lg font-bold mb-1" style={{ color: "var(--text-1)" }}>
        Dashboard
      </h2>
      <p className="text-[11px] mb-4" style={{ color: "var(--text-4)" }}>
        {data
          ? `Anchored window ${data.windowFrom} → ${data.windowTo} · every figure names its function`
          : "Live financials from the migrated books"}
      </p>

      <LiveAwsPanel surface="today" />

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
          body="get_profit_and_loss_statement · get_sales_total · get_cash_bank_breakdown · summaries · get_monthly_profit_breakdown · get_comprehensive_cash_flow"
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
          {/* KPI grid — one fn per card:
              Revenue   → get_sales_total.total_sales (window)
              Gross %   → get_profit_and_loss_statement.gross_margin_percent
              Net P&L   → get_profit_and_loss_statement.net_profit (signed)
              Cash+bank → get_cash_bank_breakdown.total_cash_bank (fn uses
                          ABS — an overdrawn account reads positive; caveat)
              Receivable→ Σ get_receivables_from_ledger.outstanding_amount
              Payable   → Σ get_payables_from_ledger.outstanding_amount
                          (the one-call get_total_*_summary fns return
                          NULL at source on this dataset — flagged) */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-5">
            <Kpi label="Revenue (window)" value={data.salesTotal !== null ? `₹${fL(data.salesTotal)}L` : "NA"} color="var(--green)" sub="get_sales_total" />
            <Kpi
              label="Gross margin"
              value={data.pnl ? `${data.pnl.gross_margin_percent.toFixed(1)}%` : "NA"}
              color="var(--blue)"
              sub="P&L stmt · voucher-gross revenue"
            />
            <Kpi
              label="Net P&L (window)"
              value={data.pnl ? inrSigned(data.pnl.net_profit) : "NA"}
              color={data.pnl && data.pnl.net_profit < 0 ? "var(--red)" : "var(--green)"}
              sub={data.pnl ? `${data.pnl.net_margin_percent.toFixed(1)}% net` : "get_profit_and_loss_statement"}
            />
            <Kpi
              label="Cash + bank"
              value={data.cash ? inr(data.cash.total) : "NA"}
              color="var(--purple)"
              sub="fn uses ABS — overdrafts read positive"
            />
            <Kpi
              label="Receivables"
              value={data.receivablesTotal !== null ? inr(data.receivablesTotal) : "NA"}
              color="var(--orange)"
              sub={data.receivableParties ? `Σ ledger rows · ${data.receivableParties} parties` : "summary fn NULL at source"}
            />
            <Kpi
              label="Payables"
              value={data.payablesTotal !== null ? inr(data.payablesTotal) : "NA"}
              color="var(--red)"
              sub={data.payableParties ? `Σ ledger rows · ${data.payableParties} parties` : "summary fn NULL at source"}
            />
          </div>

          {/* Monthly revenue + net profit — get_monthly_profit_breakdown
              (per calendar year, window-filtered), bar = revenue,
              dot = net_profit sign. */}
          {data.profitMonths.length > 0 && (
            <div className="rounded-md p-4 mb-5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
              <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
                Monthly revenue & net result
              </p>
              <p className="text-[10px] mb-3" style={{ color: "var(--text-4)" }}>
                get_monthly_profit_breakdown(p_year, p_company_id) · bar = total_revenue · dot = net_profit sign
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
                      <span className="text-[8.5px] truncate w-full text-center" style={{ color: "var(--text-4)" }}>
                        {m.month.split(" ")[0]}
                      </span>
                    </div>
                  ));
                })()}
              </div>
            </div>
          )}

          {/* Cash flow by month — get_comprehensive_cash_flow(window, month):
              inflow vs outflow pairs, net labeled. */}
          {data.cashFlow.length > 0 && (
            <div className="rounded-md p-4 mb-5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
              <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
                Cash flow by month
              </p>
              <p className="text-[10px] mb-3" style={{ color: "var(--text-4)" }}>
                get_comprehensive_cash_flow · total_inflows vs total_outflows per period
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
                {data.cashFlow.slice(-12).map((c) => (
                  <div key={c.period} className="rounded-md p-2" style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}>
                    <p className="text-[9px] font-semibold" style={{ color: "var(--text-4)" }}>{c.period}</p>
                    <p className="text-[10px] tabular-nums" style={{ color: "var(--green)" }}>+{inr(c.total_inflows)}</p>
                    <p className="text-[10px] tabular-nums" style={{ color: "var(--red)" }}>−{inr(c.total_outflows)}</p>
                    <p className="text-[10px] tabular-nums font-bold" style={{ color: c.net_cash_flow >= 0 ? "var(--green)" : "var(--red)" }}>
                      net {inrSigned(c.net_cash_flow)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Expense split — get_expense_breakdown_by_ledger(window):
              direct vs indirect totals from the fn. */}
          {data.expenses && (
            <div className="rounded-md p-4 mb-5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
              <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
                Expense split (window)
              </p>
              <p className="text-[10px] mb-3" style={{ color: "var(--text-4)" }}>
                get_expense_breakdown_by_ledger · direct_expense / indirect_expense / total_expense
              </p>
              <div className="grid grid-cols-3 gap-3">
                <Kpi label="Total expenses" value={inr(data.expenses.total)} color="var(--red)" />
                <Kpi label="Direct" value={inr(data.expenses.direct)} color="var(--orange)" />
                <Kpi label="Indirect" value={inr(data.expenses.indirect)} color="var(--yellow)" />
              </div>
            </div>
          )}

          {/* Forward view — forecast_cash_flow(p_months_ahead=3); the fn
              computes scenarios from history. Honest empty if it has
              nothing for the frozen snapshot. */}
          <div className="rounded-md p-4 mb-5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
            <p className="text-xs font-semibold mb-1" style={{ color: "var(--text-2)" }}>
              Cash forecast (fn-computed)
            </p>
            <p className="text-[10px] mb-3" style={{ color: "var(--text-4)" }}>
              forecast_cash_flow(p_company_id, p_months_ahead: 3) · the fn projects from the
              months before the CURRENT date — beyond the frozen snapshot those are empty, so
              zero rows here are expected, not a bug
            </p>
            {data.forecast.length === 0 ? (
              <p className="text-[11px]" style={{ color: "var(--text-4)" }}>
                The forecast function returned no rows for this snapshot — shown empty, not simulated.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {data.forecast.slice(0, 6).map((f, i) => (
                  <div key={`${f.forecast_month}-${f.scenario ?? i}`} className="rounded-md p-2" style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}>
                    <p className="text-[9px] font-semibold" style={{ color: "var(--text-4)" }}>
                      {f.forecast_month}
                      {f.scenario ? ` · ${f.scenario}` : ""}
                    </p>
                    <p className="text-[10px] tabular-nums" style={{ color: "var(--text-2)" }}>
                      in {inr(f.expected_inflows)} · out {inr(f.expected_outflows)}
                    </p>
                    <p className="text-[10px] tabular-nums font-bold" style={{ color: f.net_cash_flow >= 0 ? "var(--green)" : "var(--red)" }}>
                      net {inrSigned(f.net_cash_flow)} · bal {inrSigned(f.cumulative_balance)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Gap note for the retired mock sections. */}
          <div
            className="rounded-lg px-3 py-2 mb-5 flex items-start gap-2 text-[10.5px]"
            style={{ background: "var(--bg-surface)", border: "1px dashed var(--border)", color: "var(--text-4)" }}
          >
            <Info size={11} style={{ flexShrink: 0, marginTop: 1 }} />
            Health scores, alerts, unit-economics waterfall, channel mix, liquidity ratios and the
            CCC bar were simulated and had no function equivalents — removed. calculate_financial_kpis
            (the natural source for several) is broken at source (500) — flagged for a backend fix.
          </div>

          {/* Agent proposals — workflow surface (not book data). */}
          <AgentProposalsSection />
        </>
      )}
    </motion.div>
  );
}

function Kpi({ label, value, color, sub }: { label: string; value: string; color: string; sub?: string }) {
  return (
    <div className="rounded-md p-3" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <div className="flex items-center gap-1.5 mb-1">
        <span aria-hidden className="inline-block flex-shrink-0" style={{ width: 5, height: 5, borderRadius: 999, background: color }} />
        <p className="text-[10px] uppercase tracking-wider font-medium" style={{ color: "var(--text-4)" }}>{label}</p>
      </div>
      <p className="text-lg font-semibold tabular-nums" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif", letterSpacing: "-0.02em" }}>
        {value}
      </p>
      {sub && <p className="text-[9px] mt-0.5 truncate" style={{ color: "var(--text-4)" }} title={sub}>{sub}</p>}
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
