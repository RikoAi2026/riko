"use client";

/* ═══════════════════════════════════════════════════════════════
   MetricDrillSheet — the unified BizAnalyst-style dashboard drill.

   Opened by a `riko:drill` CustomEvent { metric, label, windowFrom,
   windowTo } fired from any dashboard KPI tile. Holds an internal
   nav stack (breadcrumb + back): metric overview (L1/L2 breakdown)
   → voucher list (L3) → VoucherInvoice (L4, the full Tax-Invoice modal
   — same one the Day Book and Sales screens open). Every number traces
   to a real Tally voucher. Live-only:
   reads via the gateway RPCs; no mock fallback.
   ═══════════════════════════════════════════════════════════════ */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  X, ChevronRight, ChevronLeft, Loader2, AlertTriangle, ArrowRight, FileText,
} from "lucide-react";
import { useLiveMode, useLiveCompany } from "@/lib/live-data";
import { rpc, num } from "@/lib/founder-briefing-live";
import {
  fetchMonthlySales, fetchPartyWiseSales, fetchSalesBills, fetchPurchaseTotal,
  fetchMonthlyPurchase, fetchSupplierPurchases, fetchVoucherTypeTotal, fetchVouchersByType,
  fetchLedgerTransactions, fetchCashBankAccounts, fetchExpenseLedgers, fetchMonthlyCashFlow,
  type VoucherRow, type LedgerTxnRow,
} from "@/lib/drilldown-live";
import { VoucherInvoice } from "@/components/screens/daybook";

/** Minimal voucher descriptor to open the full Tax-Invoice modal (VoucherInvoice)
 *  from a drill voucher row — the SAME invoice the Day Book and Sales screens show. */
type InvoiceVoucher = { date: string; invoice: string; type: string; party: string; amount: number; tallyId: number };
import { MoMChart } from "@/components/dashboard/mom-chart";
import { fetchDashboardPeriods, type DashboardPeriod } from "@/lib/dashboard-live";
import { DashboardDateRange } from "@/components/dashboard/date-range-picker";

type MetricKey =
  | "revenue" | "purchases" | "receipts" | "payments"
  | "sales_order" | "purchase_order"
  | "gross_margin" | "net_pl" | "cash_bank" | "receipts_payments";

interface DrillDetail { metric: MetricKey; label: string; windowFrom?: string; windowTo?: string }

/* A transaction-list source (L3). */
type Source =
  | { k: "type"; voucherType: string; from?: string | null; to?: string | null; search?: string | null }
  | { k: "ledger"; ledger: string }
  | { k: "sales"; search?: string; from?: string | null; to?: string | null };

type Frame = { kind: "overview" } | { kind: "txns"; title: string; source: Source };

const inr = (v: number) => "₹" + Math.round(Math.abs(v)).toLocaleString("en-IN");
const signed = (v: number) => (v < 0 ? "−" : "") + inr(v);
const fL = (v: number) => (Math.abs(v) >= 1e5 ? `₹${(v / 1e5).toFixed(1)}L` : inr(v));

const MONTHS: Record<string, number> = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
function monthRange(label: string): { from: string; to: string } | null {
  const [mon, yr] = label.split(" ");
  const m = MONTHS[mon]; const y = Number(yr);
  if (m == null || !y) return null;
  const mm = String(m + 1).padStart(2, "0");
  const last = new Date(y, m + 1, 0).getDate();
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, "0")}` };
}

/* A breakdown row in an overview section. */
interface Row { label: string; sub?: string; value: number; onTap?: () => void }
interface Section { title: string; rows: Row[]; footer?: { label: string; onTap: () => void } }
interface MoMPoint { label: string; value: number; onTap?: () => void }
interface Overview {
  headline: { label: string; value: number; sub?: string } | null;
  /** credit/debit-note line shown directly under the headline total. */
  note?: { label: string; value: number; onTap?: () => void } | null;
  sections: Section[];
  mom?: MoMPoint[];
  momColor?: string;
  /** net-of-returns alternative headline (Sale − Credit Notes / Purchase − Debit Notes). */
  net?: { label: string; value: number; sub?: string } | null;
}

export function MetricDrillSheet() {
  const live = useLiveMode();
  const cid = useLiveCompany();
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<DrillDetail | null>(null);
  const [stack, setStack] = useState<Frame[]>([{ kind: "overview" }]);
  const [voucher, setVoucher] = useState<InvoiceVoucher | null>(null);
  const [periods, setPeriods] = useState<DashboardPeriod[]>([]);
  const [win, setWin] = useState<{ from: string | null; to: string | null }>({ from: null, to: null });

  useEffect(() => {
    const onDrill = (e: Event) => {
      const d = (e as CustomEvent).detail as DrillDetail;
      if (!d?.metric) return;
      setDetail(d);
      setWin({ from: d.windowFrom ?? null, to: d.windowTo ?? null });
      setStack([{ kind: "overview" }]);
      setVoucher(null);
      setOpen(true);
    };
    window.addEventListener("riko:drill", onDrill as EventListener);
    return () => window.removeEventListener("riko:drill", onDrill as EventListener);
  }, []);

  // FY options for the in-drill window control (same source the dashboard uses).
  useEffect(() => {
    fetchDashboardPeriods().then((r) => setPeriods(r?.periods ?? [])).catch(() => setPeriods([]));
  }, [cid]);

  const close = useCallback(() => setOpen(false), []);
  const push = useCallback((f: Frame) => setStack((s) => [...s, f]), []);
  const back = useCallback(() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)), []);

  if (live !== true || !detail) {
    // Still render the voucher leaf if it was opened (defensive); else nothing.
    return null;
  }

  const top = stack[stack.length - 1];
  const from = win.from;
  const to = win.to;

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-[88]"
            style={{ background: "rgba(0,0,0,0.5)", backdropFilter: "blur(2px)" }}
            onClick={close}
          />
          <motion.aside
            initial={{ opacity: 0, x: 40 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 40 }}
            transition={{ type: "spring", stiffness: 320, damping: 32 }}
            className="fixed right-0 top-0 bottom-0 z-[89] w-full sm:max-w-lg lg:max-w-2xl xl:max-w-3xl flex flex-col"
            style={{ background: "var(--bg-surface)", borderLeft: "1px solid var(--border)", boxShadow: "-12px 0 40px rgba(0,0,0,0.4)" }}
          >
            {/* Header + breadcrumb */}
            <div className="px-4 py-3 flex items-center gap-2" style={{ borderBottom: "1px solid var(--border)" }}>
              {stack.length > 1 ? (
                <button onClick={back} className="p-1 rounded-md cursor-pointer flex-shrink-0" style={{ color: "var(--text-2)" }} aria-label="Back">
                  <ChevronLeft size={18} />
                </button>
              ) : null}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 text-[12px]" style={{ color: "var(--text-4)" }}>
                  <span className="truncate">{detail.label}</span>
                  {stack.slice(1).map((f, i) => (
                    <span key={i} className="flex items-center gap-1 min-w-0">
                      <ChevronRight size={9} className="flex-shrink-0" />
                      <span className="truncate">{f.kind === "txns" ? f.title : ""}</span>
                    </span>
                  ))}
                </div>
                <h3 className="text-sm font-bold truncate" style={{ color: "var(--text-1)" }}>
                  {top.kind === "overview" ? detail.label : (top as Extract<Frame, { kind: "txns" }>).title}
                </h3>
              </div>
              <button onClick={close} className="p-1.5 rounded-md cursor-pointer flex-shrink-0" style={{ color: "var(--text-3)" }} aria-label="Close">
                <X size={16} />
              </button>
            </div>

            {/* In-drill reporting window — change the date without leaving the drill */}
            <div className="px-4 py-2 flex items-center justify-between gap-2" style={{ borderBottom: "1px solid var(--border)" }}>
              <span className="text-[12px] font-semibold uppercase tracking-wider flex-shrink-0" style={{ color: "var(--text-4)" }}>Window</span>
              <DashboardDateRange
                key={detail.metric + (detail.windowFrom ?? "")}
                periods={periods}
                seed={{ label: detail.label, from: detail.windowFrom ?? "", to: detail.windowTo ?? "" }}
                onPick={(p) => { setWin({ from: p.from, to: p.to }); setStack([{ kind: "overview" }]); }}
              />
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-4 py-4">
              {top.kind === "overview" ? (
                <OverviewView
                  metric={detail.metric} cid={cid} from={from} to={to}
                  onPush={push}
                />
              ) : (
                <TxnsView
                  source={(top as Extract<Frame, { kind: "txns" }>).source}
                  cid={cid} from={from} to={to}
                  onOpenVoucher={setVoucher}
                />
              )}
            </div>
          </motion.aside>

          {voucher && (
            <VoucherInvoice v={voucher} onClose={() => setVoucher(null)} />
          )}
        </>
      )}
    </AnimatePresence>
  );
}

/* ─────────────────────────── Overview (L1/L2) ─────────────────────────── */
function OverviewView({
  metric, cid, from, to, onPush,
}: { metric: MetricKey; cid: number; from: string | null; to: string | null; onPush: (f: Frame) => void }) {
  const [ov, setOv] = useState<Overview | null>(null);
  const [showNet, setShowNet] = useState(false);
  const [activeSec, setActiveSec] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true); setError(null); setOv(null); setShowNet(false);
    (async () => {
      try {
        const res = await buildOverview(metric, cid, from, to, onPush);
        if (alive) { setOv(res); setActiveSec(0); setLoading(false); }
      } catch (e) {
        if (alive) { setError(e instanceof Error ? e.message : "Could not load"); setLoading(false); }
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metric, cid, from, to]);

  if (loading) return <Centered><Loader2 size={14} className="animate-spin" /> Reading the books…</Centered>;
  if (error) return <ErrorBox msg={error} />;

  const headline = ov ? (showNet && ov.net ? ov.net : ov.headline) : null;
  const sections = ov?.sections ?? [];
  const active = sections[activeSec] ?? sections[0];

  return (
    <div className="flex flex-col gap-4">
      {headline && (
        <div className="rounded-md p-3" style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}>
          <div className="flex items-start justify-between gap-2">
            <p className="text-[12px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-4)" }}>{headline.label}</p>
            {ov?.net ? (
              <div className="flex rounded-md overflow-hidden flex-shrink-0" style={{ border: "1px solid var(--border)" }}>
                {([["Gross", false], ["Net", true]] as const).map(([lbl, v]) => (
                  <button
                    key={lbl}
                    onClick={() => setShowNet(v)}
                    className="text-[12px] font-semibold px-2 py-0.5 cursor-pointer"
                    style={{ background: showNet === v ? "var(--green)" : "transparent", color: showNet === v ? "#052E16" : "var(--text-3)" }}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <p className="text-2xl font-bold tabular-nums mt-0.5" style={{ color: "var(--text-1)", fontFamily: "var(--font-display, inherit)" }}>{signed(headline.value)}</p>
          {headline.sub ? <p className="text-[12px] mt-0.5" style={{ color: "var(--text-4)" }}>{headline.sub}</p> : null}
          {ov?.note ? (
            <button
              onClick={ov.note.onTap} disabled={!ov.note.onTap}
              className="mt-2 inline-flex items-center gap-1.5 text-[12px] rounded-md px-2 py-1"
              style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", cursor: ov.note.onTap ? "pointer" : "default" }}
            >
              <span style={{ color: "var(--text-3)" }}>{ov.note.label}</span>
              <span className="font-semibold tabular-nums" style={{ color: ov.note.value < 0 ? "var(--red)" : "var(--text-1)" }}>{signed(ov.note.value)}</span>
              {ov.note.onTap ? <ChevronRight size={12} style={{ color: "var(--text-4)" }} /> : null}
            </button>
          ) : null}
        </div>
      )}
      {ov?.mom && ov.mom.length > 0 ? <MoMChart data={ov.mom} color={ov.momColor ?? "var(--green)"} /> : null}
      {sections.length > 1 ? (
        <div className="flex items-center gap-1.5 flex-wrap">
          {sections.map((sec, si) => (
            <button
              key={si}
              onClick={() => setActiveSec(si)}
              className="text-[12px] font-semibold px-2.5 py-1 rounded-full cursor-pointer"
              style={{
                background: si === activeSec ? "var(--green)" : "var(--bg-primary)",
                color: si === activeSec ? "#052E16" : "var(--text-3)",
                border: "1px solid var(--border)",
              }}
            >
              {sec.title}
            </button>
          ))}
        </div>
      ) : null}
      {active ? (
        <div>
          {sections.length <= 1 ? (
            <p className="text-[12px] uppercase tracking-wider font-semibold mb-1.5" style={{ color: "var(--text-4)" }}>{active.title}</p>
          ) : null}
          <div className="rounded-md overflow-hidden" style={{ border: "1px solid var(--border)" }}>
            {active.rows.map((r, ri) => (
              <button
                key={ri}
                onClick={r.onTap}
                disabled={!r.onTap}
                className="w-full grid grid-cols-[1fr_auto] gap-3 items-center px-3 py-2.5 text-left"
                style={{
                  borderTop: ri ? "1px solid var(--border)" : "none",
                  background: "var(--bg-surface)",
                  cursor: r.onTap ? "pointer" : "default",
                }}
              >
                <div className="min-w-0">
                  <p className="text-[12px] truncate" style={{ color: "var(--text-1)" }}>{r.label}</p>
                  {r.sub ? <p className="text-[12px] truncate" style={{ color: "var(--text-4)" }}>{r.sub}</p> : null}
                </div>
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <span className="text-[12px] font-semibold tabular-nums" style={{ color: "var(--text-1)" }}>{signed(r.value)}</span>
                  {r.onTap ? <ChevronRight size={13} style={{ color: "var(--text-4)" }} /> : null}
                </div>
              </button>
            ))}
          </div>
          {active.footer ? (
            <button onClick={active.footer.onTap} className="mt-1.5 flex items-center gap-1 text-[12px] font-semibold cursor-pointer" style={{ color: "var(--green)" }}>
              {active.footer.label} <ArrowRight size={12} />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* Build the per-metric headline + sections. Each tappable row pushes a txns frame. */
async function buildOverview(
  metric: MetricKey, cid: number, from: string | null, to: string | null, onPush: (f: Frame) => void,
): Promise<Overview> {
  const txns = (title: string, source: Source) => () => onPush({ kind: "txns", title, source });

  if (metric === "revenue" || metric === "gross_margin") {
    const [months, parties, pnlRows, cnTotal, salesTotalRows] = await Promise.all([
      fetchMonthlySales(cid, from, to),
      fetchPartyWiseSales(cid, 12),
      rpc<Record<string, unknown>>("get_profit_and_loss_statement", { start_date: from, end_date: to, p_company_id: cid }).catch(() => []),
      fetchVoucherTypeTotal(cid, "Credit Note", from, to).catch(() => 0),
      rpc<{ total_sales: number | string }>("get_sales_total", {
        p_company_id: cid, p_start_date: from ?? null, p_end_date: to ?? null,
      }).catch(() => []),
    ]);
    const pnl = pnlRows[0];
    // Headline from get_sales_total — ONE server-side SUM over the window.
    // Summing the monthly rows client-side drifts by a few rupees (each month
    // is independently rounded); fall back to that sum only if the RPC fails.
    const revenue =
      num(salesTotalRows[0]?.total_sales) ||
      months.reduce((s, m) => s + m.amount, 0) ||
      num(pnl?.total_revenue);
    const sections: Section[] = [];
    if (metric === "gross_margin" && pnl) {
      sections.push({
        title: "How gross margin is built",
        rows: [
          { label: "Sales", value: num(pnl.total_revenue), onTap: txns("Sales vouchers", { k: "sales", from, to }) },
          { label: "− Cost of goods sold", value: -num(pnl.total_cogs) },
          { label: "Gross profit", value: num(pnl.gross_profit), sub: `${num(pnl.gross_margin_percent).toFixed(1)}% margin` },
        ],
      });
    }
    sections.push({
      title: "By month", rows: months.slice(-12).map((m) => {
        const r = monthRange(m.month_year);
        return { label: m.month_year, sub: `${m.count} invoices`, value: m.amount, onTap: r ? txns(`Sales · ${m.month_year}`, { k: "sales", from: r.from, to: r.to }) : undefined };
      }),
    });
    sections.push({
      title: "Top customers", rows: parties.map((p) => ({ label: p.party_name, value: p.amount, onTap: txns(p.party_name, { k: "sales", search: p.party_name, from, to }) })),
      footer: { label: "All sales vouchers", onTap: () => onPush({ kind: "txns", title: "All sales vouchers", source: { k: "sales", from, to } }) },
    });
    const mom: MoMPoint[] = metric === "revenue"
      ? months.slice(-12).map((m) => {
          const r = monthRange(m.month_year);
          return { label: m.month_year, value: m.amount, onTap: r ? txns(`Sales · ${m.month_year}`, { k: "sales", from: r.from, to: r.to }) : undefined };
        })
      : [];
    return {
      headline: {
        label: metric === "gross_margin" ? "Gross margin" : "Sales (window)",
        value: revenue,
        sub: metric === "gross_margin" && pnl ? `${num(pnl.gross_margin_percent).toFixed(1)}% of sales` : (metric === "revenue" ? "Gross sales · before returns" : undefined),
      },
      note: metric === "revenue" && cnTotal > 0
        ? { label: "− Credit notes (returns)", value: -cnTotal, onTap: txns("Credit notes", { k: "type", voucherType: "Credit Note", from, to }) }
        : null,
      sections,
      mom,
      momColor: "var(--green)",
      net: metric === "revenue" ? { label: "Net sales (window)", value: revenue - cnTotal, sub: "Sales − Credit Notes" } : null,
    };
  }

  if (metric === "purchases") {
    const [netTotal, months, grossTotal, dnTotal, suppliers] = await Promise.all([
      fetchPurchaseTotal(cid, from, to),
      fetchMonthlyPurchase(cid, from, to),
      fetchVoucherTypeTotal(cid, "Purchase", from, to).catch(() => 0),
      fetchVoucherTypeTotal(cid, "Debit Note", from, to).catch(() => 0),
      fetchSupplierPurchases(cid, from, to, 12).catch(() => []),
    ]);
    const sections: Section[] = [{
      title: "By month",
      rows: months.slice(-12).map((m) => {
        const r = monthRange(m.month_year);
        return { label: m.month_year, sub: `${m.count} bills`, value: m.amount, onTap: r ? txns(`Purchases · ${m.month_year}`, { k: "type", voucherType: "Purchase", from: r.from, to: r.to }) : undefined };
      }),
      footer: { label: "All purchase vouchers", onTap: () => onPush({ kind: "txns", title: "All purchase vouchers", source: { k: "type", voucherType: "Purchase", from, to } }) },
    }];
    if (suppliers.length) {
      sections.push({
        title: "Top suppliers",
        rows: suppliers.map((s) => ({ label: s.party_name, value: s.amount, onTap: txns(s.party_name, { k: "type", voucherType: "Purchase", from, to, search: s.party_name }) })),
      });
    }
    const mom: MoMPoint[] = months.slice(-12).map((m) => {
      const r = monthRange(m.month_year);
      return { label: m.month_year, value: m.amount, onTap: r ? txns(`Purchases · ${m.month_year}`, { k: "type", voucherType: "Purchase", from: r.from, to: r.to }) : undefined };
    });
    return {
      headline: { label: "Purchases (window)", value: grossTotal || netTotal, sub: "Gross · before debit notes" },
      note: dnTotal > 0
        ? { label: "− Debit notes (returns)", value: -dnTotal, onTap: txns("Debit notes", { k: "type", voucherType: "Debit Note", from, to }) }
        : null,
      sections,
      mom,
      momColor: "var(--orange)",
      net: { label: "Net purchases (window)", value: netTotal, sub: "Purchase − Debit Note" },
    };
  }

  if (metric === "receipts" || metric === "payments") {
    const vt = metric === "receipts" ? "Receipt" : "Payment";
    const [total, flow, accts] = await Promise.all([
      fetchVoucherTypeTotal(cid, vt, from, to),
      fetchMonthlyCashFlow(cid, from, to).catch(() => []),
      fetchCashBankAccounts(cid).catch(() => []),
    ]);
    const mom: MoMPoint[] = flow.map((f) => {
      const r = monthRange(f.month_year);
      const val = metric === "receipts" ? f.inflow : f.outflow;
      return { label: f.month_year, value: val, onTap: r ? txns(`${vt}s · ${f.month_year}`, { k: "type", voucherType: vt, from: r.from, to: r.to }) : undefined };
    });
    const sections: Section[] = [{
      title: "Vouchers", rows: [{ label: `View all ${vt.toLowerCase()} vouchers`, value: total, onTap: txns(`${vt} vouchers`, { k: "type", voucherType: vt, from, to }) }],
    }];
    if (accts.length) {
      sections.push({
        title: "By bank / cash ledger",
        rows: accts.slice(0, 12).map((a) => ({ label: a.ledger_name, sub: `${a.entry_count} entries`, value: a.balance, onTap: () => onPush({ kind: "txns", title: a.ledger_name, source: { k: "ledger", ledger: a.ledger_name } }) })),
      });
    }
    return {
      headline: { label: `${vt}s (window)`, value: total, sub: `Money ${metric === "receipts" ? "received" : "paid"} · ${vt} vouchers` },
      sections,
      mom,
      momColor: metric === "receipts" ? "var(--green)" : "var(--red)",
    };
  }

  if (metric === "sales_order" || metric === "purchase_order") {
    const vt = metric === "sales_order" ? "Sales Order" : "Purchase Order";
    const total = await fetchVoucherTypeTotal(cid, vt, from, to);
    return {
      headline: { label: `${vt}s (window)`, value: total, sub: `Booked value · ${vt} vouchers` },
      sections: [{
        title: "Vouchers",
        rows: [{ label: `View all ${vt.toLowerCase()} vouchers`, value: total, onTap: txns(`${vt} vouchers`, { k: "type", voucherType: vt, from, to }) }],
      }],
      momColor: metric === "sales_order" ? "var(--green)" : "var(--orange)",
    };
  }

  if (metric === "receipts_payments") {
    const [rcpt, pay] = await Promise.all([fetchVoucherTypeTotal(cid, "Receipt", from, to), fetchVoucherTypeTotal(cid, "Payment", from, to)]);
    return {
      headline: { label: "Net cash movement (window)", value: rcpt - pay, sub: "Receipts − Payments" },
      sections: [{
        title: "Cash in / out",
        rows: [
          { label: "Receipts (money in)", value: rcpt, onTap: txns("Receipt vouchers", { k: "type", voucherType: "Receipt", from, to }) },
          { label: "Payments (money out)", value: -pay, onTap: txns("Payment vouchers", { k: "type", voucherType: "Payment", from, to }) },
        ],
      }],
    };
  }

  if (metric === "cash_bank") {
    const accts = await fetchCashBankAccounts(cid);
    const total = accts.reduce((s, a) => s + a.balance, 0);
    return {
      headline: { label: "Final net (Assets − Liabilities)", value: total, sub: `${accts.length} ledger${accts.length === 1 ? "" : "s"} · opening + entries · assets +, liabilities −` },
      sections: [{
        title: "By ledger — Assets + / Liabilities −",
        rows: accts.map((a) => ({ label: a.ledger_name, sub: `${a.ledger_group ?? "—"} · ${a.entry_count} entries${a.account_number ? ` · A/c ${a.account_number}` : ""}`, value: a.balance, onTap: () => onPush({ kind: "txns", title: a.ledger_name, source: { k: "ledger", ledger: a.ledger_name } }) })),
      }],
    };
  }

  // net_pl
  const [pnlRows, ledgers] = await Promise.all([
    rpc<Record<string, unknown>>("get_profit_and_loss_statement", { start_date: from, end_date: to, p_company_id: cid }).catch(() => []),
    fetchExpenseLedgers(cid, from, to),
  ]);
  const pnl = pnlRows[0];
  const sections: Section[] = [];
  if (pnl) {
    sections.push({
      title: "P&L bridge",
      rows: [
        { label: "Sales", value: num(pnl.total_revenue), onTap: txns("Sales vouchers", { k: "sales", from, to }) },
        { label: "− Cost of goods sold", value: -num(pnl.total_cogs) },
        { label: "Gross profit", value: num(pnl.gross_profit) },
        { label: "− Indirect expenses", value: -num(pnl.indirect_expenses) },
        { label: "Net result", value: num(pnl.net_profit), sub: `${num(pnl.net_margin_percent).toFixed(1)}% net` },
      ],
    });
  }
  sections.push({
    title: "Top expense ledgers",
    rows: ledgers.slice(0, 12).map((l) => ({ label: l.party_name, value: -l.amount, onTap: () => onPush({ kind: "txns", title: l.party_name, source: { k: "ledger", ledger: l.party_name } }) })),
  });
  return { headline: { label: "Net P&L (window)", value: pnl ? num(pnl.net_profit) : 0, sub: pnl ? `${num(pnl.net_margin_percent).toFixed(1)}% net margin` : undefined }, sections };
}

/* ─────────────────────────── Txn list (L3) ─────────────────────────── */
function TxnsView({
  source, cid, from, to, onOpenVoucher,
}: { source: Source; cid: number; from: string | null; to: string | null; onOpenVoucher: (v: InvoiceVoucher) => void }) {
  const [rows, setRows] = useState<Array<VoucherRow | LedgerTxnRow>>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const offsetRef = useRef(0);

  const load = useCallback(async (reset: boolean) => {
    setLoading(true); setError(null);
    const offset = reset ? 0 : offsetRef.current;
    try {
      let res: { rows: Array<VoucherRow | LedgerTxnRow>; total: number };
      if (source.k === "type") res = await fetchVouchersByType(cid, source.voucherType, source.from ?? from, source.to ?? to, source.search ?? null, 50, offset);
      else if (source.k === "ledger") res = await fetchLedgerTransactions(cid, source.ledger, from, to, 50, offset);
      else res = await fetchSalesBills(cid, source.from ?? from, source.to ?? to, source.search ?? null, 50, offset);
      offsetRef.current = offset + res.rows.length;
      setTotal(res.total);
      setRows((prev) => (reset ? res.rows : [...prev, ...res.rows]));
      setLoading(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load transactions"); setLoading(false);
    }
  }, [source, cid, from, to]);

  useEffect(() => { offsetRef.current = 0; void load(true); /* eslint-disable-next-line */ }, [source]);

  if (loading && rows.length === 0) return <Centered><Loader2 size={14} className="animate-spin" /> Loading transactions…</Centered>;
  if (error) return <ErrorBox msg={error} />;
  if (rows.length === 0) return <Centered>No vouchers in this window.</Centered>;

  return (
    <div className="flex flex-col gap-2">
      <p className="text-[12px]" style={{ color: "var(--text-4)" }}>{total.toLocaleString("en-IN")} vouchers · tap any to verify its ledger lines</p>
      <div className="rounded-md overflow-hidden" style={{ border: "1px solid var(--border)" }}>
        {rows.map((r, i) => {
          const isLedger = "debit" in r;
          const amount = isLedger ? (r as LedgerTxnRow).debit || (r as LedgerTxnRow).credit : (r as VoucherRow).total_amount;
          const drcr = isLedger ? ((r as LedgerTxnRow).debit ? "Dr" : "Cr") : "";
          return (
            <button
              key={`${r.tally_id}-${i}`}
              onClick={() => onOpenVoucher({
                tallyId: r.tally_id,
                party: r.party_name || "—",
                type: r.voucher_type_name || "Voucher",
                invoice: r.invoice_number || String(r.tally_id),
                date: r.invoice_date || "",
                amount,
              })}
              className="w-full grid grid-cols-[1fr_auto] gap-3 items-center px-3 py-2.5 text-left"
              style={{ borderTop: i ? "1px solid var(--border)" : "none", background: "var(--bg-surface)", cursor: "pointer" }}
            >
              <div className="min-w-0">
                <p className="text-[12px] truncate" style={{ color: "var(--text-1)" }}>{r.party_name || "—"}</p>
                <p className="text-[12px] truncate" style={{ color: "var(--text-4)" }}>
                  {r.voucher_type_name}{r.invoice_number ? ` · ${r.invoice_number}` : ""}{r.invoice_date ? ` · ${new Date(r.invoice_date).toLocaleDateString("en-IN")}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                <span className="text-[12px] font-semibold tabular-nums" style={{ color: "var(--text-1)" }}>{inr(amount)}{drcr ? ` ${drcr}` : ""}</span>
                <FileText size={12} style={{ color: "var(--text-4)" }} />
              </div>
            </button>
          );
        })}
      </div>
      {rows.length < total ? (
        <button onClick={() => void load(false)} disabled={loading} className="text-[12px] font-semibold px-3 py-2 rounded-md cursor-pointer self-center disabled:opacity-50" style={{ color: "var(--text-2)", border: "1px solid var(--border)" }}>
          {loading ? "Loading…" : `Load more (${rows.length} of ${total.toLocaleString("en-IN")})`}
        </button>
      ) : null}
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex items-center gap-2 py-8 justify-center text-[12px]" style={{ color: "var(--text-4)" }}>{children}</div>;
}
function ErrorBox({ msg }: { msg: string }) {
  return (
    <div className="flex items-start gap-2 px-3 py-2 rounded-md" style={{ background: "color-mix(in srgb, var(--red) 8%, var(--bg-primary))", border: "1px solid color-mix(in srgb, var(--red) 25%, var(--border))" }}>
      <AlertTriangle size={13} style={{ color: "var(--red)", flexShrink: 0, marginTop: 1 }} />
      <p className="text-[12px]" style={{ color: "var(--text-2)" }}>{msg}</p>
    </div>
  );
}
