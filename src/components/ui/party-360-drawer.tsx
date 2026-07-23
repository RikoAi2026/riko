"use client";

import { useState, useMemo, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  Phone,
  Mail,
  MessageCircle,
  TrendingUp,
  Clock,
  CalendarDays,
  Activity,
  ReceiptText,
  ShieldCheck,
  Lock,
  Send,
  Pause,
  Eye,
  ChevronDown,
  CheckCircle2,
  AlertTriangle,
  UserRound,
  Loader2,
} from "lucide-react";
import {
  RECEIVABLES,
  getPartyContact,
  getReminderSettings,
  getPartyReminderHistory,
  recommendTone,
  type ReminderSettings,
  type ReminderChannel,
  type ReminderTone,
  type ReminderStatus,
} from "@/lib/data";
import {
  fetchPartyBills,
  fetchPartyMonthlySales,
  type BillRow,
  type PartyMonthlyRow,
} from "@/lib/outstanding-live";
import { searchPartiesLifetime, type PartyLifetimeRow } from "@/lib/sales-live";
import { fetchVouchersByType } from "@/lib/drilldown-live";
import { VoucherInvoice } from "@/components/screens/daybook";
import { MessageTemplateModal } from "./message-template-modal";
import { PartyLedgerStatement } from "@/components/screens/ledger-report";
import { fnCite, clientSafe } from "@/lib/feature-flags";
import { useLiveReminder } from "@/lib/reminders-live";

interface Party360DrawerProps {
  open: boolean;
  onClose: () => void;
  partyName: string;
  /** Live company id — when set, every tab reads the books (bills from
   *  get_billwise_receivables, history from get_party_sales_by_month);
   *  undefined/null keeps the original mock behaviour (Vercel). */
  cid?: number | null;
  /** The party's live ledger row from the screen (net outstanding). */
  liveRow?: { amount: number; days: number; bills: number } | null;
  /** Receivable (debtor) or payable (creditor) — picks the billwise RPC and
   *  labels. Defaults to receivable. */
  kind?: "receivable" | "payable";
}

type Tab = "overview" | "transactions" | "ledger" | "history";

function formatINR(v: number): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (abs < 1e5) {
    return `${sign}\u20B9${abs.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
  }
  if (abs < 1e7) return `${sign}\u20B9${(abs / 1e5).toFixed(1)}L`;
  return `${sign}\u20B9${(abs / 1e7).toFixed(2)}Cr`;
}

export function Party360Drawer({ open, onClose, partyName, cid, liveRow, kind = "receivable" }: Party360DrawerProps) {
  const isLive = typeof cid === "number";
  const [tab, setTab] = useState<Tab>(kind === "payable" ? "transactions" : "overview");

  /* On each open, reset to the default tab for this party's side. Payables skip
     the sales-oriented Overview/History tabs, so they open on Bills. */
  useEffect(() => {
    if (open) setTab(kind === "payable" ? "transactions" : "overview");
  }, [open, kind]);

  /* ── LIVE party data ──────────────────────────────────────────────
     Bills come from the billwise rows the screen already swept
     (get_billwise_receivables, kept per party — no refetch); the
     sales history is fetched per party from get_party_sales_by_month
     when the drawer opens. Mock mode (cid unset) keeps the original
     demo behaviour. */
  /* Bills load lazily when the drawer opens (one per-party RPC), not from a
     full upfront sweep — that's what keeps the Outstanding list fast. */
  const [liveBills, setLiveBills] = useState<BillRow[]>([]);
  const [billsLoading, setBillsLoading] = useState(false);
  const [monthly, setMonthly] = useState<PartyMonthlyRow[] | null>(null);
  /* Exact ledger row — get_party_wise_sales_paginated, matched by the
     EXACT party name. Needed because get_party_sales_by_month pattern-
     matches the name (verified: "Amazon" silently aggregates the
     "Amazon - Debtors" sibling ledger too, +₹3.15L). The lifetime stat
     prefers this; a flag appears when the monthly series disagrees. */
  const [exactLedger, setExactLedger] = useState<PartyLifetimeRow | null>(null);
  /* Clicking a bill opens its underlying voucher as the full invoice document
     (the same VoucherInvoice the Day Book / Sales drawer render). The billwise
     fn carries no tally_id, so we resolve the voucher by its invoice number —
     Sales for receivables, Purchase for payables. openingBill = the card key
     showing a spinner; noVoucherFor = a card whose voucher couldn't be found. */
  type InvoiceStub = { date: string; invoice: string; type: string; party: string; amount: number; tallyId: number };
  const [invoiceStub, setInvoiceStub] = useState<InvoiceStub | null>(null);
  const [openingBill, setOpeningBill] = useState<string | null>(null);
  const [noVoucherFor, setNoVoucherFor] = useState<string | null>(null);
  const openBill = async (b: BillRow, key: string) => {
    if (!isLive) return;
    const term = (b.invoice_number || b.bill_name || "").trim();
    if (!term) { setNoVoucherFor(key); return; }
    setOpeningBill(key);
    setNoVoucherFor(null);
    try {
      const voucherType = kind === "payable" ? "Purchase" : "Sales";
      const { rows } = await fetchVouchersByType(cid as number, voucherType, null, null, term, 20, 0);
      const wanted = (b.invoice_number ?? "").toLowerCase();
      const match =
        (wanted ? rows.find((r) => (r.invoice_number ?? "").toLowerCase() === wanted) : undefined) ??
        rows.find((r) => (r.invoice_number ?? "") === term) ??
        rows[0];
      if (!match) { setNoVoucherFor(key); return; }
      setInvoiceStub({
        date: match.invoice_date ?? b.invoice_date ?? "",
        invoice: match.invoice_number ?? term,
        type: voucherType,
        party: match.party_name ?? partyName,
        amount: match.total_amount ?? Number(b.bill_amount) ?? 0,
        tallyId: match.tally_id,
      });
    } catch {
      setNoVoucherFor(key);
    } finally {
      setOpeningBill(null);
    }
  };
  useEffect(() => {
    if (!open || !isLive) {
      setMonthly(null);
      setExactLedger(null);
      setLiveBills([]);
      setInvoiceStub(null);
      setNoVoucherFor(null);
      return;
    }
    let mounted = true;
    setBillsLoading(true);
    fetchPartyBills(cid as number, partyName, kind)
      .then((rows) => {
        if (mounted) setLiveBills(rows);
      })
      .finally(() => {
        if (mounted) setBillsLoading(false);
      });
    fetchPartyMonthlySales(cid as number, partyName).then((rows) => {
      if (mounted) setMonthly(rows);
    });
    searchPartiesLifetime(cid as number, partyName).then((rows) => {
      if (mounted) setExactLedger(rows.find((r) => r.party_name === partyName) ?? null);
    });
    return () => {
      mounted = false;
    };
  }, [open, isLive, cid, partyName, kind]);

  const nnum = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
  /** Σ of the fn's monthly rows — display aggregation, labeled in-UI. */
  const lifetimeSales = monthly ? monthly.reduce((s, r) => s + nnum(r.sales_amount), 0) : null;
  /** Preferred lifetime figure = the exact ledger's own fn row. */
  const lifetimeExact = exactLedger ? nnum(exactLedger.sales_amount) : null;
  /** Monthly-series Σ vs exact ledger — >₹1 apart means the monthly fn
   *  swept sibling ledgers into this party's series (pattern match). */
  const siblingDelta = lifetimeExact !== null && lifetimeSales !== null ? lifetimeSales - lifetimeExact : 0;
  const hasSiblings = Math.abs(siblingDelta) > 1;
  const firstMonth = monthly && monthly.length > 0 ? monthly[0] : null;
  const lastMonth = monthly && monthly.length > 0 ? monthly[monthly.length - 1] : null;
  const lifetimeInvoices = monthly ? monthly.reduce((s, r) => s + nnum(r.invoice_count), 0) : null;
  const lastBillDate = liveBills.reduce<string | null>(
    (mx, b) => (b.invoice_date && (!mx || b.invoice_date > mx) ? b.invoice_date : mx),
    null,
  );

  /* Derive party data */
  const receivableRow = useMemo(
    () =>
      RECEIVABLES.find((r) =>
        r.name.toLowerCase().includes(partyName.toLowerCase()) ||
        partyName.toLowerCase().includes(r.name.toLowerCase())
      ),
    [partyName]
  );

  /* Voucher trail: the DAYBOOK mock (and its synthesized-row fallback)
     was deleted with the Day Book live conversion. A per-party voucher
     list needs the same missing get_daybook_vouchers RPC — until that
     exists the drawer shows an honest empty trail, never invented rows. */
  const partyTransactions = useMemo(
    () => [] as { date: string; invoice: number; type: string; name: string; amount: number }[],
    [],
  );

  const totalRevenue = useMemo(
    () =>
      partyTransactions
        .filter((t) => t.type === "Sales")
        .reduce((s, t) => s + t.amount, 0),
    [partyTransactions]
  );

  const outstanding = isLive ? (liveRow?.amount ?? 0) : (receivableRow?.amount ?? 0);
  const avgDaysToPay = receivableRow ? Math.min(Math.max(Math.round(receivableRow.days / 10), 18), 72) : 42;
  const lastTransaction = partyTransactions[0]?.date ?? "—";
  const onTimePct = receivableRow && receivableRow.days > 365 ? 58 : 78;

  const TYPE_COLOR: Record<string, string> = {
    Sales: "var(--green)",
    Purchase: "var(--orange)",
    Receipt: "var(--blue)",
    Payment: "var(--red)",
    Journal: "var(--purple)",
  };

  return (
    <>
    <AnimatePresence>
      {open && (
        <>
          {/* Backdrop */}
          <motion.div
            key="party-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 z-[65]"
            style={{ background: "rgba(0,0,0,0.5)", backdropFilter: "blur(2px)" }}
          />

          {/* Drawer */}
          <motion.aside
            key="party-drawer"
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", damping: 30, stiffness: 300 }}
            className="fixed top-0 right-0 bottom-0 z-[70] flex flex-col w-full md:w-[640px]"
            style={{
              background: "var(--bg-surface)",
              borderLeft: "1px solid var(--border)",
              boxShadow: "-8px 0 30px rgba(0,0,0,0.35)",
            }}
            role="dialog"
            aria-modal="true"
            aria-label={`${partyName} 360 view`}
          >
            {/* Header */}
            <div
              className="flex items-start justify-between gap-2 px-5 py-4"
              style={{ borderBottom: "1px solid var(--border)" }}
            >
              <div className="min-w-0">
                <p
                  className="text-[12px] uppercase tracking-wider font-semibold"
                  style={{ color: "var(--text-4)" }}
                >
                  Party 360
                </p>
                <h2
                  className="text-base font-bold leading-tight mt-0.5 truncate"
                  style={{
                    color: "var(--text-1)",
                    fontFamily: "'Space Grotesk', sans-serif",
                  }}
                >
                  {partyName || "\u2014"}
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="flex items-center justify-center rounded-md transition-colors cursor-pointer flex-shrink-0"
                style={{
                  width: 30,
                  height: 30,
                  color: "var(--text-3)",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--bg-hover)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "transparent";
                }}
              >
                <X size={16} />
              </button>
            </div>

            {/* Tabs */}
            <div
              className="flex"
              style={{ borderBottom: "1px solid var(--border)" }}
            >
              {(
                [
                  ...(kind === "payable" ? [] : [{ id: "overview", label: "Overview" }]),
                  { id: "transactions", label: isLive ? "Bills" : "Transactions" },
                  ...(isLive ? [{ id: "ledger", label: "Ledger" }] : []),
                  ...(kind === "payable" ? [] : [{ id: "history", label: "History" }]),
                ] as { id: Tab; label: string }[]
              ).map((t) => {
                const active = tab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className="flex-1 py-2.5 text-xs font-semibold cursor-pointer transition-colors relative"
                    style={{
                      color: active ? "var(--text-1)" : "var(--text-3)",
                      background: active
                        ? "color-mix(in srgb, var(--green) 8%, transparent)"
                        : "transparent",
                    }}
                  >
                    {t.label}
                    {active && (
                      <span
                        className="absolute left-0 right-0 bottom-0 h-[2px]"
                        style={{ background: "var(--green)" }}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto">
              {tab === "overview" && (
                <div className="p-5 flex flex-col gap-4">
                  {/* Summary grid \u2014 live values are fn outputs:
                      lifetime sales = \u03A3 get_party_sales_by_month rows;
                      avg days to pay has NO working fn on this dataset
                      (get_party_average_payment_days returns 0 rows) \u2192 "\u2014". */}
                  <div className="grid grid-cols-2 gap-2">
                    <SummaryTile
                      icon={<TrendingUp size={13} />}
                      label={isLive ? (lifetimeExact !== null ? "Lifetime sales (this ledger)" : "Lifetime sales (fn \u03A3)") : "Total revenue"}
                      value={
                        isLive
                          ? lifetimeExact !== null
                            ? formatINR(lifetimeExact)
                            : lifetimeSales !== null
                              ? formatINR(lifetimeSales)
                              : "\u2026"
                          : formatINR(totalRevenue || 1240000)
                      }
                      color="var(--green)"
                    />
                    <SummaryTile
                      icon={<ReceiptText size={13} />}
                      label="Outstanding"
                      value={outstanding ? formatINR(outstanding) : "\u20B90"}
                      color={outstanding > 0 ? "var(--red)" : "var(--green)"}
                    />
                    <SummaryTile
                      icon={<Clock size={13} />}
                      label="Avg days to pay"
                      value={isLive ? "\u2014" : `${avgDaysToPay}d`}
                      color="var(--yellow)"
                    />
                    <SummaryTile
                      icon={<CalendarDays size={13} />}
                      label={isLive ? "Last bill date" : "Last transaction"}
                      value={isLive ? (lastBillDate ?? "\u2014") : lastTransaction}
                      color="var(--blue)"
                    />
                  </div>
                  {isLive && (
                    <p className="text-[12px] -mt-2" style={{ color: "var(--text-4)" }}>
                      {clientSafe(
                        "Sources: get_party_wise_sales_paginated (exact ledger) + get_party_sales_by_month + get_billwise_receivables. Avg days to pay has no working function on this dataset, so it shows a dash, never an estimate.",
                        "Read live from your Tally (read-only). Avg days to pay has no source on this dataset, so it shows a dash, never an estimate.",
                      )}
                    </p>
                  )}

                  {/* Contact info row (PRD §Priority 3) */}
                  <ContactInfoRow partyName={partyName} cid={cid} open={open} />

                  {/* AI Payment Reminder card (PRD §Priority 3 — states A/B/C) */}
                  <AiReminderCard
                    partyName={partyName}
                    outstanding={outstanding}
                    daysOverdue={receivableRow?.days ?? 0}
                  />

                  {/* Reminder history timeline (last 4 + View all) */}
                  <ReminderHistorySection partyName={partyName} />

                  {/* Live: monthly sales history mini-bars (fn rows).
                      Mock: the demo credit-rating block. A real on-time
                      score needs receipt-vs-due data no fn provides. */}
                  {isLive ? (
                    monthly && monthly.length > 0 ? (
                      <div
                        className="rounded-md p-4"
                        style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}
                      >
                        <p className="text-[12px] uppercase tracking-wider font-semibold mb-2" style={{ color: "var(--text-4)" }}>
                          Sales by month{fnCite(" · get_party_sales_by_month")}
                        </p>
                        <div className="flex items-end gap-1 h-16">
                          {monthly.slice(-18).map((m) => {
                            const max = Math.max(1, ...monthly.slice(-18).map((x) => nnum(x.sales_amount)));
                            return (
                              <div
                                key={m.month_year}
                                className="flex-1 rounded-t"
                                title={`${m.month_year}: ${formatINR(nnum(m.sales_amount))} · ${m.invoice_count} invoice${m.invoice_count === 1 ? "" : "s"}`}
                                style={{
                                  height: `${Math.max(4, (nnum(m.sales_amount) / max) * 100)}%`,
                                  background: "var(--green)",
                                  opacity: 0.8,
                                }}
                              />
                            );
                          })}
                        </div>
                        <p className="text-[12px] mt-1.5" style={{ color: "var(--text-4)" }}>
                          {monthly[Math.max(0, monthly.length - 18)].month_year} → {lastMonth?.month_year} · {lifetimeInvoices} invoices lifetime
                        </p>
                        {hasSiblings && (
                          <p className="text-[12px] mt-1 leading-snug" style={{ color: "var(--orange)" }}>
                            Flag:{fnCite(" get_party_sales_by_month")} this monthly series pattern-matches the name, so it
                            also sweeps sibling ledgers (Σ {formatINR(lifetimeSales ?? 0)} vs this
                            ledger's own {formatINR(lifetimeExact ?? 0)}, Δ {formatINR(Math.abs(siblingDelta))}).
                            The lifetime tile above is the exact ledger only.
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
                        {monthly === null ? "Reading sales history…" : "No sales history on the books for this party."}
                      </p>
                    )
                  ) : (
                    <div
                      className="rounded-md p-4"
                      style={{
                        background: "var(--bg-secondary)",
                        border: "1px solid var(--border)",
                      }}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-1.5">
                          <ShieldCheck size={13} style={{ color: "var(--green)" }} />
                          <p
                            className="text-[12px] uppercase tracking-wider font-semibold"
                            style={{ color: "var(--text-4)" }}
                          >
                            Credit rating
                          </p>
                        </div>
                        <span
                          className="text-xs font-bold tabular-nums"
                          style={{ color: onTimePct > 70 ? "var(--green)" : "var(--yellow)" }}
                        >
                          {onTimePct}%
                        </span>
                      </div>
                      <p
                        className="text-xs mb-2"
                        style={{ color: "var(--text-2)" }}
                      >
                        Pays on time {onTimePct}% of the time
                      </p>
                      <div
                        className="h-2 rounded-full overflow-hidden"
                        style={{ background: "color-mix(in srgb, var(--text-3) 15%, transparent)" }}
                      >
                        <motion.div
                          initial={{ width: 0 }}
                          whileInView={{ width: `${onTimePct}%` }}
                          viewport={{ once: true }}
                          transition={{ duration: 0.8, ease: "easeOut" }}
                          className="h-full rounded-full"
                          style={{
                            background: onTimePct > 70 ? "var(--green)" : "var(--yellow)",
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {tab === "transactions" && isLive && (
                <div className="p-5">
                  {/* Open bills — get_billwise_receivables rows for this
                      party (the rikoai.in Bills tab). Status derives from
                      the fn's own adjusted_amount column. */}
                  <p className="text-[12px] uppercase tracking-wider font-semibold mb-1" style={{ color: "var(--text-4)" }}>
                    {billsLoading ? "Loading bills…" : `${liveBills.length} open bill${liveBills.length === 1 ? "" : "s"}`}{fnCite(kind === "payable" ? " · get_billwise_payables_for_party" : " · get_billwise_receivables_for_party")}
                  </p>
                  <p className="text-[12px] mb-3" style={{ color: "var(--text-4)" }}>
                    Open bills (New Ref − Agst Ref). See the Ledger tab for the full voucher
                    trail — all types, opening → closing.
                  </p>
                  {billsLoading ? (
                    <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
                      Loading this party&apos;s bills…
                    </p>
                  ) : liveBills.length === 0 ? (
                    <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
                      No open bills on the books for this party.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {/* Card per bill — the drawer is a narrow fixed panel, so a
                          7-column table overlaps (viewport `sm:` doesn't help here).
                          Two clean lines per bill instead: no cell can collide. */}
                      {[...liveBills]
                        .sort((a, b) => (b.invoice_date ?? "").localeCompare(a.invoice_date ?? ""))
                        .slice(0, 50)
                        .map((b, i) => {
                          const adjusted = Number(b.adjusted_amount) || 0;
                          const partPaid = adjusted > 0;
                          const overdue = Number(b.days_overdue) > 0;
                          const cardKey = `${b.invoice_number}-${b.bill_name}-${i}`;
                          const opening = openingBill === cardKey;
                          return (
                            <div
                              key={cardKey}
                              onClick={() => openBill(b, cardKey)}
                              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openBill(b, cardKey); } }}
                              role="button"
                              tabIndex={0}
                              aria-label={`Open the invoice for bill ${b.invoice_number || b.bill_name || ""}`}
                              title="Open the invoice"
                              className="rounded-md p-2.5 flex flex-col gap-1.5 cursor-pointer transition-all hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--green)]"
                              style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}
                            >
                              {/* Line 1 — bill no (left) + status pill (right) */}
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[13px] font-semibold truncate min-w-0 inline-flex items-center gap-1.5" style={{ color: "var(--text-1)" }}>
                                  {opening
                                    ? <Loader2 size={12} className="animate-spin flex-shrink-0" style={{ color: "var(--green)" }} />
                                    : <ReceiptText size={12} className="flex-shrink-0" style={{ color: "var(--text-4)" }} />}
                                  <span className="truncate">{b.invoice_number || b.bill_name || "—"}</span>
                                </span>
                                <span
                                  className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full whitespace-nowrap flex-shrink-0"
                                  style={{
                                    background: partPaid
                                      ? "color-mix(in srgb, var(--yellow) 15%, transparent)"
                                      : "color-mix(in srgb, var(--red) 12%, transparent)",
                                    color: partPaid ? "var(--yellow)" : "var(--red)",
                                  }}
                                >
                                  {partPaid ? "Part-paid" : "Unpaid"}
                                </span>
                              </div>
                              {/* Line 2 — bill amount + date (left) · open outstanding (right) */}
                              <div className="flex items-end justify-between gap-3">
                                <span className="text-[12px] min-w-0 truncate" style={{ color: "var(--text-4)" }}>
                                  Bill {b.bill_amount != null ? formatINR(Number(b.bill_amount)) : "—"}
                                  {b.invoice_date ? ` · ${b.invoice_date}` : ""}
                                </span>
                                <span className="text-right leading-none flex-shrink-0">
                                  <span className="block text-[13px] font-bold tabular-nums" style={{ color: "var(--text-1)" }}>
                                    {formatINR(Number(b.outstanding_amount) || 0)}
                                  </span>
                                  <span className="block text-[10px] uppercase tracking-wider mt-0.5" style={{ color: "var(--text-4)" }}>
                                    open
                                  </span>
                                </span>
                              </div>
                              {/* Line 3 — due date + overdue */}
                              <div className="text-[11px] tabular-nums" style={{ color: overdue ? "var(--red)" : "var(--text-4)" }}>
                                {b.due_date ? `Due ${b.due_date} · ` : ""}
                                {overdue ? `${b.days_overdue}d overdue` : "current"}
                              </div>
                              {noVoucherFor === cardKey && (
                                <div className="text-[11px]" style={{ color: "var(--red)" }}>
                                  Couldn&apos;t find this bill&apos;s voucher in the books.
                                </div>
                              )}
                            </div>
                          );
                        })}
                      {liveBills.length > 50 && (
                        <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
                          Showing 50 of {liveBills.length} bills, newest first.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Ledger statement — the accounting voucher trail (Sales, Receipt,
                  Credit/Debit Note, Journal, Contra…) in one Dr/Cr trail: opening →
                  vouchers → closing. Non-accounting order vouchers (Sales Order /
                  Purchase Order) are dropped on both sides — they're commitments, not
                  postings. Live from get_ledger_transactions, resolved by this party's
                  ledger. Its own tab, sibling to Bills. */}
              {tab === "ledger" && isLive && (
                <div className="p-5">
                  <p className="text-[12px] uppercase tracking-wider font-semibold mb-2" style={{ color: "var(--text-4)" }}>
                    Ledger statement · excl. sales &amp; purchase orders{fnCite(" · get_ledger_transactions")}
                  </p>
                  <PartyLedgerStatement partyName={partyName} hideOrders />
                </div>
              )}

              {tab === "transactions" && !isLive && (
                <div className="p-5">
                  <p
                    className="text-[12px] uppercase tracking-wider font-semibold mb-3"
                    style={{ color: "var(--text-4)" }}
                  >
                    Last {partyTransactions.length} transactions
                  </p>
                  <div
                    className="rounded-md overflow-hidden"
                    style={{ border: "1px solid var(--border)" }}
                  >
                    <table className="w-full text-xs">
                      <thead>
                        <tr
                          style={{
                            background: "var(--bg-secondary)",
                            borderBottom: "1px solid var(--border)",
                          }}
                        >
                          <th
                            className="px-3 py-2 text-left text-[12px] font-semibold uppercase tracking-wider"
                            style={{ color: "var(--text-4)" }}
                          >
                            Date
                          </th>
                          <th
                            className="px-3 py-2 text-left text-[12px] font-semibold uppercase tracking-wider"
                            style={{ color: "var(--text-4)" }}
                          >
                            Type
                          </th>
                          <th
                            className="px-3 py-2 text-right text-[12px] font-semibold uppercase tracking-wider"
                            style={{ color: "var(--text-4)" }}
                          >
                            Amount
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {partyTransactions.map((t, i) => (
                          <tr
                            key={`${t.invoice}-${i}`}
                            style={{
                              borderBottom:
                                i < partyTransactions.length - 1
                                  ? "1px solid var(--border)"
                                  : "none",
                            }}
                          >
                            <td
                              className="px-3 py-2 tabular-nums"
                              style={{ color: "var(--text-3)" }}
                            >
                              {t.date}
                            </td>
                            <td className="px-3 py-2">
                              <span
                                className="inline-flex items-center text-[12px] font-semibold px-1.5 py-0.5 rounded-full"
                                style={{
                                  background: `color-mix(in srgb, ${TYPE_COLOR[t.type] ?? "var(--text-3)"} 15%, transparent)`,
                                  color: TYPE_COLOR[t.type] ?? "var(--text-3)",
                                }}
                              >
                                {t.type}
                              </span>
                            </td>
                            <td
                              className="px-3 py-2 text-right font-bold tabular-nums"
                              style={{
                                color: "var(--text-1)",
                                fontFamily: "'Space Grotesk', sans-serif",
                              }}
                            >
                              {formatINR(t.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {tab === "history" && isLive && (
                <div className="p-5 flex flex-col gap-4">
                  {/* Relationship — every value from get_party_sales_by_month
                      rows (first/last active month, fn Σ, invoice count). */}
                  <div
                    className="rounded-md p-4"
                    style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}
                  >
                    <p className="text-[12px] uppercase tracking-wider font-semibold mb-2" style={{ color: "var(--text-4)" }}>
                      Relationship{fnCite(" · get_party_sales_by_month")}
                    </p>
                    {monthly === null ? (
                      <p className="text-[12px]" style={{ color: "var(--text-4)" }}>Reading sales history…</p>
                    ) : monthly.length === 0 ? (
                      <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
                        No sales history on the books — this party may be payables-side or opening-balance only.
                      </p>
                    ) : (
                      <div className="flex flex-col gap-2">
                        <HistoryRow label="First invoice month" value={firstMonth?.month_year ?? "—"} icon={<CalendarDays size={12} />} />
                        <HistoryRow label="Latest invoice month" value={lastMonth?.month_year ?? "—"} icon={<Clock size={12} />} />
                        <HistoryRow
                          label={lifetimeExact !== null ? "Lifetime sales (this ledger)" : "Lifetime sales (fn Σ)"}
                          value={
                            lifetimeExact !== null
                              ? formatINR(lifetimeExact)
                              : lifetimeSales !== null
                                ? formatINR(lifetimeSales)
                                : "—"
                          }
                          icon={<TrendingUp size={12} />}
                          highlight
                        />
                        <HistoryRow label="Invoices lifetime" value={String(lifetimeInvoices ?? "—")} icon={<Activity size={12} />} />
                        <HistoryRow label="Active months" value={String(monthly.length)} icon={<CalendarDays size={12} />} />
                        {hasSiblings && (
                          <p className="text-[12px] leading-snug" style={{ color: "var(--orange)" }}>
                            Flag: the month series (and its invoice/month counts) comes from
                            {" "}{fnCite("get_party_sales_by_month") || "a name-matched lookup"}, which pattern-matches the name and sweeps
                            sibling ledgers too (Δ {formatINR(Math.abs(siblingDelta))} vs this
                            ledger alone). Lifetime sales above is the exact ledger's own row.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                  <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
                    Reminder history lives on the Overview tab (real follow-up log). Milestone
                    timelines need receipt-level data no function provides yet.
                  </p>
                </div>
              )}

              {tab === "history" && !isLive && (
                <div className="p-5 flex flex-col gap-4">
                  <div
                    className="rounded-md p-4"
                    style={{
                      background: "var(--bg-secondary)",
                      border: "1px solid var(--border)",
                    }}
                  >
                    <p
                      className="text-[12px] uppercase tracking-wider font-semibold mb-2"
                      style={{ color: "var(--text-4)" }}
                    >
                      Relationship
                    </p>
                    <div className="flex flex-col gap-2">
                      <HistoryRow
                        label="Joined as customer"
                        value="Apr 2024"
                        icon={<CalendarDays size={12} />}
                      />
                      <HistoryRow
                        label="Customer for"
                        value="742 days"
                        icon={<Clock size={12} />}
                      />
                      <HistoryRow
                        label="Lifetime value"
                        value={formatINR(totalRevenue * 4 || 8920000)}
                        icon={<TrendingUp size={12} />}
                        highlight
                      />
                      <HistoryRow
                        label="Cohort"
                        value="FY24 Q1"
                        icon={<Activity size={12} />}
                      />
                    </div>
                  </div>

                  <div
                    className="rounded-md p-4"
                    style={{
                      background: "color-mix(in srgb, var(--green) 6%, var(--bg-secondary))",
                      border: "1px solid color-mix(in srgb, var(--green) 25%, var(--border))",
                    }}
                  >
                    <p
                      className="text-[12px] uppercase tracking-wider font-semibold mb-1"
                      style={{ color: "var(--green)" }}
                    >
                      Milestones
                    </p>
                    <ul className="text-xs flex flex-col gap-1.5 mt-2" style={{ color: "var(--text-2)" }}>
                      <li>First invoice — 04 Apr 2024</li>
                      <li>Crossed {"\u20B9"}5L revenue — 22 Jun 2024</li>
                      <li>Crossed {"\u20B9"}25L revenue — 18 Nov 2024</li>
                      <li>Most recent invoice — {lastTransaction}</li>
                    </ul>
                  </div>
                </div>
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>

    {/* Bill → full invoice document. Opens over the drawer (VoucherInvoice is a
        z-[97] overlay) from a bill click in the Bills tab. */}
    {invoiceStub && (
      <VoucherInvoice v={invoiceStub} onClose={() => setInvoiceStub(null)} />
    )}
    </>
  );
}

/* ------------------------------------------------------------------ */
function SummaryTile({
  icon,
  label,
  value,
  color,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  color: string;
}) {
  return (
    <div
      className="rounded-md p-3"
      style={{
        background: "var(--bg-secondary)",
        border: "1px solid var(--border)",
      }}
    >
      <div className="flex items-center gap-1.5 mb-1">
        <span style={{ color }}>{icon}</span>
        <p
          className="text-[12px] uppercase tracking-wider font-semibold"
          style={{ color: "var(--text-4)" }}
        >
          {label}
        </p>
      </div>
      <p
        className="text-sm font-bold tabular-nums"
        style={{
          color: "var(--text-1)",
          fontFamily: "'Space Grotesk', sans-serif",
        }}
      >
        {value}
      </p>
    </div>
  );
}

function HistoryRow({
  label,
  value,
  icon,
  highlight,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
  highlight?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span
        className="inline-flex items-center gap-1.5 text-xs"
        style={{ color: "var(--text-3)" }}
      >
        <span style={{ color: "var(--text-4)" }}>{icon}</span>
        {label}
      </span>
      <span
        className="text-xs font-bold tabular-nums"
        style={{
          color: highlight ? "var(--green)" : "var(--text-1)",
          fontFamily: "'Space Grotesk', sans-serif",
        }}
      >
        {value}
      </span>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   Contact Info Row — displays phone + email + source tag
   (Tally / Manual / none) with an Edit affordance. Maps to PRD §Priority 3.
   ═══════════════════════════════════════════════════════════════ */
function ContactInfoRow({
  partyName,
  cid,
  open,
}: {
  partyName: string;
  cid?: number | null;
  open: boolean;
}) {
  const companyId = cid ?? 0;
  const isLive = companyId > 0;
  // The email is the SAME one the auto-reminder tab reads/writes: it lives in
  // party_contacts and is loaded/saved via useLiveReminder (get_party_contacts /
  // upsert_party_contact). So whatever email is set here shows in the reminder
  // tab and vice-versa. Phone/contact-person stay from the party master (mock/
  // Tally) — the reminder channel is email.
  const rem = useLiveReminder(companyId, partyName, open);
  const mock = getPartyContact(partyName);

  const email = isLive ? rem.email : mock.email;
  const phone = mock.phone;
  const optedOut = mock.optedOut;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  // Seed the input with the current email whenever we enter edit mode or the
  // loaded email changes.
  useEffect(() => {
    if (editing) setDraft(email ?? "");
  }, [editing, email]);

  const save = async () => {
    const v = draft.trim();
    if (isLive && v && v !== (email ?? "")) {
      try {
        await rem.saveEmail(v);
      } catch {
        return; // keep the editor open; rem.error surfaces the reason
      }
    }
    setEditing(false);
  };

  const loadingContact = isLive && rem.loading && !rem.ready;
  const hasEmail = !!email;

  const emailInput = (
    <div className="flex items-center gap-2">
      <input
        type="email"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="name@company.in"
        autoFocus
        onKeyDown={(e) => {
          if (e.key === "Enter") void save();
        }}
        className="flex-1 min-w-0 bg-transparent px-2 py-1.5 text-xs rounded-md outline-none"
        style={{ color: "var(--text-1)", background: "var(--bg-primary)", border: "1px solid var(--border)" }}
      />
      <button
        onClick={() => void save()}
        disabled={rem.saving || !draft.trim()}
        className="text-[12px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer flex-shrink-0"
        style={{
          background: rem.saving || !draft.trim() ? "var(--bg-hover)" : "var(--green)",
          color: rem.saving || !draft.trim() ? "var(--text-4)" : "#fff",
        }}
      >
        {rem.saving ? "Saving…" : "Save"}
      </button>
    </div>
  );

  /* No email yet — an inline "add email" affordance (replaces the old
     "No contact info on file" nag). Adding one here enables reminders and is the
     same email the auto-reminder tab uses. */
  if (!hasEmail && !loadingContact) {
    return (
      <div
        className="rounded-md p-4"
        style={{
          background: "color-mix(in srgb, var(--yellow) 8%, var(--bg-secondary))",
          border: "1px solid color-mix(in srgb, var(--yellow) 25%, transparent)",
        }}
      >
        <div className="flex items-start gap-2 mb-2.5">
          <Mail size={14} style={{ color: "var(--yellow)", flexShrink: 0, marginTop: 2 }} />
          <div className="min-w-0">
            <p className="text-xs font-semibold" style={{ color: "var(--text-1)" }}>
              Add an email to enable reminders
            </p>
            <p className="text-[12px] mt-0.5" style={{ color: "var(--text-3)" }}>
              Saved to this party&apos;s reminder settings — the same address the auto-reminder
              tab sends to.
            </p>
          </div>
        </div>
        {isLive ? emailInput : (
          <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
            Connect your books to save a reminder email.
          </p>
        )}
        {rem.error && (
          <p className="text-[11px] mt-1.5" style={{ color: "var(--red)" }}>{rem.error}</p>
        )}
      </div>
    );
  }

  return (
    <div
      className="rounded-md p-4"
      style={{
        background: "var(--bg-secondary)",
        border: "1px solid var(--border)",
      }}
    >
      <div className="flex items-center justify-between mb-2">
        <p
          className="text-[12px] uppercase tracking-wider font-semibold"
          style={{ color: "var(--text-4)" }}
        >
          Contact
        </p>
        <div className="flex items-center gap-1.5">
          {hasEmail && (
            <span
              className="text-[12px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded"
              style={{
                background: "color-mix(in srgb, var(--green) 15%, transparent)",
                color: "var(--green)",
              }}
              title="On file — used for payment reminders"
            >
              Reminder
            </span>
          )}
          {isLive && (
            <button
              onClick={() => (editing ? void save() : setEditing(true))}
              className="text-[12px] font-semibold px-2 py-0.5 rounded-md cursor-pointer"
              style={{
                background: editing ? "var(--green)" : "var(--bg-hover)",
                color: editing ? "#fff" : "var(--text-3)",
              }}
            >
              {editing ? (rem.saving ? "Saving…" : "Save") : "Edit"}
            </button>
          )}
        </div>
      </div>
      {optedOut && (
        <div
          className="flex items-center gap-1.5 text-[12px] font-semibold mb-2 px-2 py-1 rounded-md"
          style={{
            background: "color-mix(in srgb, var(--red) 12%, transparent)",
            color: "var(--red)",
          }}
        >
          <AlertTriangle size={10} />
          Opted out via STOP reply — reminders auto-disabled
        </div>
      )}
      <div className="flex flex-col gap-2">
        {phone && (
          <FieldRow icon={<Phone size={12} />} value={phone} placeholder="+91 …" editing={false} />
        )}
        {editing ? (
          <div className="flex items-center gap-2 text-xs">
            <span style={{ color: "var(--text-4)" }}><Mail size={12} /></span>
            {emailInput}
          </div>
        ) : (
          <FieldRow icon={<Mail size={12} />} value={email ?? "—"} placeholder="name@company.in" editing={false} />
        )}
        {mock.contactPerson && !editing && (
          <FieldRow icon={<UserRound size={12} />} value={mock.contactPerson} placeholder="" editing={false} />
        )}
        {rem.error && editing && (
          <p className="text-[11px]" style={{ color: "var(--red)" }}>{rem.error}</p>
        )}
      </div>
    </div>
  );
}

function FieldRow({
  icon,
  value,
  placeholder,
  editing,
}: {
  icon: React.ReactNode;
  value: string;
  placeholder: string;
  editing: boolean;
}) {
  if (editing) {
    return (
      <div className="flex items-center gap-2 text-xs">
        <span style={{ color: "var(--text-4)" }}>{icon}</span>
        <input
          defaultValue={value === "—" ? "" : value}
          placeholder={placeholder}
          className="flex-1 bg-transparent border-0 px-2 py-1.5 text-xs rounded-md outline-none"
          style={{
            color: "var(--text-1)",
            background: "var(--bg-primary)",
            border: "1px solid var(--border)",
          }}
        />
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 text-xs" style={{ color: "var(--text-2)" }}>
      <span style={{ color: "var(--text-4)" }}>{icon}</span>
      {value}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   AI Reminder Card — 3 states (PRD §Priority 3)
     A. Locked   — no phone on file, greyed toggle, CTA to add contact
     B. Ready    — toggle OFF, one-liner preview, [Configure]
     C. Active   — full control: frequency / channels / tone / pause /
                   Send Now / Preview
   ═══════════════════════════════════════════════════════════════ */

function AiReminderCard({
  partyName,
  outstanding,
  daysOverdue,
}: {
  partyName: string;
  outstanding: number;
  daysOverdue: number;
}) {
  // Demo-only local state — in production wired to reminder_settings table.
  const seed = getReminderSettings(partyName);
  const contact = getPartyContact(partyName);
  const hasPhone = !!contact.phone;
  const canEnable = hasPhone && !contact.optedOut;

  const [enabled, setEnabled] = useState<boolean>(seed?.enabled ?? false);
  const [expanded, setExpanded] = useState<boolean>(!!(seed?.enabled));
  const [frequency, setFrequency] = useState<ReminderSettings["frequencyDays"]>(seed?.frequencyDays ?? 7);
  const [channels, setChannels] = useState<ReminderChannel[]>(seed?.channels ?? ["whatsapp"]);
  const [tone, setTone] = useState<ReminderSettings["tone"]>(seed?.tone ?? "auto");
  const [pauseOpen, setPauseOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2200);
  };

  const effectiveTone: ReminderTone = tone === "auto" ? recommendTone(daysOverdue) : tone;

  const toggleChannel = (id: ReminderChannel) => {
    setChannels((prev) =>
      prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id],
    );
  };

  /* STATE A — Locked: no phone, or opted out */
  if (!canEnable) {
    const reason = contact.optedOut
      ? "Party opted out via STOP reply — reminders permanently disabled"
      : "Add a mobile number above to enable reminders";
    return (
      <div
        className="rounded-md p-4 flex items-center gap-3"
        style={{
          background: "var(--bg-secondary)",
          border: "1px solid var(--border)",
          opacity: 0.82,
        }}
      >
        <div
          className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0"
          style={{ background: "var(--bg-hover)" }}
        >
          <Lock size={14} style={{ color: "var(--text-4)" }} />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold" style={{ color: "var(--text-2)" }}>
            AI payment reminder
          </p>
          <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
            {reason}
          </p>
        </div>
        <ToggleSwitch value={false} onChange={() => { /* locked */ }} disabled />
      </div>
    );
  }

  /* STATE B — Ready: can enable but currently off */
  if (!enabled) {
    return (
      <>
        <div
          className="rounded-md p-4"
          style={{
            background: "var(--bg-secondary)",
            border: "1px solid var(--border)",
          }}
        >
          <div className="flex items-center gap-3">
            <div
              className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0"
              style={{ background: "var(--bg-hover)" }}
            >
              <MessageCircle size={14} style={{ color: "var(--green)" }} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold" style={{ color: "var(--text-1)" }}>
                AI payment reminder
              </p>
              <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
                Send reminders via <strong>{channels.map((c) => c).join(" + ")}</strong> every{" "}
                <strong>{frequency} days</strong>
              </p>
            </div>
            <ToggleSwitch
              value={false}
              onChange={() => {
                setEnabled(true);
                setExpanded(true);
                showToast("Reminders enabled — next send scheduled");
              }}
            />
          </div>
          <button
            onClick={() => {
              setEnabled(true);
              setExpanded(true);
            }}
            className="text-[12px] font-semibold mt-3 cursor-pointer"
            style={{ color: "var(--green)" }}
          >
            Configure →
          </button>
        </div>
        {toast && <Toast text={toast} />}
      </>
    );
  }

  /* STATE C — Active: full control */
  return (
    <>
      <div
        className="rounded-md p-4"
        style={{
          background: "color-mix(in srgb, var(--green) 5%, var(--bg-secondary))",
          border: "1px solid color-mix(in srgb, var(--green) 30%, transparent)",
        }}
      >
        {/* Header row */}
        <div className="flex items-center gap-3 mb-3">
          <div
            className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0"
            style={{ background: "var(--green)" }}
          >
            <MessageCircle size={14} style={{ color: "#fff" }} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold" style={{ color: "var(--text-1)" }}>
              AI payment reminder · Active
            </p>
            <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
              Next send {seed?.nextReminderAt ?? "in 7 days"} · {seed?.sendsSoFar ?? 0}/
              {seed?.maxReminders ?? 5} sends used
            </p>
          </div>
          <ToggleSwitch
            value
            onChange={() => {
              setEnabled(false);
              setExpanded(false);
              showToast("Reminders paused for this party");
            }}
          />
        </div>

        {/* Configuration rows */}
        {expanded && (
          <div className="flex flex-col gap-3 pt-3" style={{ borderTop: "1px solid color-mix(in srgb, var(--green) 20%, transparent)" }}>
            {/* Frequency */}
            <ConfigRow label="Frequency">
              <select
                value={frequency}
                onChange={(e) =>
                  setFrequency(parseInt(e.target.value, 10) as ReminderSettings["frequencyDays"])
                }
                className="text-[12px] font-semibold px-2 py-1 rounded-md cursor-pointer"
                style={{
                  background: "var(--bg-surface)",
                  color: "var(--text-1)",
                  border: "1px solid var(--border)",
                }}
              >
                {[3, 5, 7, 14, 30].map((d) => (
                  <option key={d} value={d}>
                    Every {d} days
                  </option>
                ))}
              </select>
            </ConfigRow>

            {/* Channels */}
            <ConfigRow label="Channels">
              <div className="flex gap-1">
                {(["whatsapp", "email", "sms"] as ReminderChannel[]).map((ch) => {
                  const on = channels.includes(ch);
                  const Icon = ch === "whatsapp" ? MessageCircle : ch === "email" ? Mail : MessageCircle;
                  const color = ch === "whatsapp" ? "var(--green)" : ch === "email" ? "var(--blue)" : "var(--text-2)";
                  const isEmailEnabled = ch !== "email" || !!contact.email;
                  return (
                    <button
                      key={ch}
                      onClick={() => isEmailEnabled && toggleChannel(ch)}
                      disabled={!isEmailEnabled}
                      className="flex items-center gap-1 text-[12px] font-semibold px-2 py-1 rounded-md cursor-pointer disabled:opacity-40"
                      style={{
                        background: on
                          ? `color-mix(in srgb, ${color} 18%, transparent)`
                          : "var(--bg-hover)",
                        color: on ? color : "var(--text-4)",
                        border: `1px solid ${on ? `color-mix(in srgb, ${color} 35%, transparent)` : "var(--border)"}`,
                      }}
                      title={!isEmailEnabled ? "No email on file" : undefined}
                    >
                      <Icon size={10} /> {ch}
                    </button>
                  );
                })}
              </div>
            </ConfigRow>

            {/* Tone */}
            <ConfigRow label="Tone">
              <div className="flex gap-1">
                {(["auto", "gentle", "standard", "firm", "final"] as const).map((t) => {
                  const on = tone === t;
                  const colorMap: Record<typeof t, string> = {
                    auto: "var(--purple)",
                    gentle: "var(--green)",
                    standard: "var(--blue)",
                    firm: "var(--orange)",
                    final: "var(--red)",
                  };
                  return (
                    <button
                      key={t}
                      onClick={() => setTone(t)}
                      className="text-[12px] font-semibold px-2 py-1 rounded-md cursor-pointer capitalize"
                      style={{
                        background: on
                          ? `color-mix(in srgb, ${colorMap[t]} 18%, transparent)`
                          : "var(--bg-hover)",
                        color: on ? colorMap[t] : "var(--text-4)",
                        border: `1px solid ${on ? `color-mix(in srgb, ${colorMap[t]} 35%, transparent)` : "var(--border)"}`,
                      }}
                    >
                      {t}
                    </button>
                  );
                })}
              </div>
            </ConfigRow>
            {tone === "auto" && (
              <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
                Auto picks <strong style={{ color: "var(--text-2)" }}>{effectiveTone}</strong> based on{" "}
                {daysOverdue}d overdue
              </p>
            )}

            {/* Pause state */}
            {seed?.pauseUntil && (
              <div
                className="flex items-center gap-2 text-[12px] px-2.5 py-1.5 rounded-md"
                style={{
                  background: "color-mix(in srgb, var(--yellow) 12%, transparent)",
                  color: "var(--yellow)",
                }}
              >
                <Pause size={11} />
                Paused until {seed.pauseUntil}
              </div>
            )}

            {/* Action row */}
            <div className="flex items-center gap-2 pt-2">
              <button
                onClick={() => showToast("Reminder queued to send now")}
                className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-1.5 rounded-md cursor-pointer"
                style={{ background: "var(--green)", color: "#fff" }}
              >
                <Send size={11} /> Send now
              </button>
              <button
                onClick={() => setPauseOpen((v) => !v)}
                className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-1.5 rounded-md cursor-pointer"
                style={{ background: "var(--bg-hover)", color: "var(--text-2)" }}
              >
                <Pause size={11} /> Pause until…
              </button>
              <button
                onClick={() => setPreviewOpen(true)}
                className="flex items-center gap-1.5 text-[12px] font-semibold px-3 py-1.5 rounded-md cursor-pointer ml-auto"
                style={{ background: "var(--bg-hover)", color: "var(--text-2)" }}
              >
                <Eye size={11} /> Preview
              </button>
            </div>

            {pauseOpen && (
              <div
                className="rounded-lg p-3 flex items-center gap-2"
                style={{
                  background: "var(--bg-primary)",
                  border: "1px solid var(--border)",
                }}
              >
                <CalendarDays size={12} style={{ color: "var(--text-4)" }} />
                <input
                  type="date"
                  className="flex-1 bg-transparent border-0 text-[12px] outline-none"
                  style={{ color: "var(--text-1)" }}
                />
                <button
                  onClick={() => {
                    setPauseOpen(false);
                    showToast("Pause applied");
                  }}
                  className="text-[12px] font-semibold px-2 py-1 rounded-md cursor-pointer"
                  style={{ background: "var(--green)", color: "#fff" }}
                >
                  Apply
                </button>
              </div>
            )}
          </div>
        )}

        {!expanded && (
          <button
            onClick={() => setExpanded(true)}
            className="flex items-center gap-1 text-[12px] font-semibold cursor-pointer"
            style={{ color: "var(--green)" }}
          >
            Configure <ChevronDown size={11} />
          </button>
        )}
      </div>

      <MessageTemplateModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        partyName={partyName}
        daysOverdue={daysOverdue}
        netAmount={outstanding}
        defaultChannel={channels[0] ?? "whatsapp"}
      />
      {toast && <Toast text={toast} />}
    </>
  );
}

function ConfigRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 flex-wrap">
      <span
        className="text-[12px] uppercase tracking-wider font-semibold"
        style={{ color: "var(--text-4)" }}
      >
        {label}
      </span>
      {children}
    </div>
  );
}

function ToggleSwitch({
  value,
  onChange,
  disabled,
}: {
  value: boolean;
  onChange: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={disabled ? undefined : onChange}
      disabled={disabled}
      className="relative rounded-full cursor-pointer transition-colors disabled:cursor-not-allowed"
      style={{
        width: 32,
        height: 18,
        background: value ? "var(--green)" : "var(--bg-hover)",
        border: "1px solid var(--border)",
        opacity: disabled ? 0.5 : 1,
      }}
      aria-pressed={value}
      aria-label={value ? "Reminders enabled" : "Reminders disabled"}
    >
      <motion.div
        animate={{ x: value ? 14 : 0 }}
        transition={{ type: "spring", stiffness: 400, damping: 28 }}
        className="absolute top-0 left-0 rounded-full"
        style={{
          width: 16,
          height: 16,
          background: "#fff",
          boxShadow: "0 1px 2px rgba(0,0,0,0.3)",
          margin: 0,
        }}
      />
    </button>
  );
}

function Toast({ text }: { text: string }) {
  return (
    <motion.div
      initial={{ y: 20, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: 20, opacity: 0 }}
      className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[95] px-4 py-2 rounded-md text-[12px] font-semibold"
      style={{
        background: "var(--text-1)",
        color: "var(--bg-primary)",
        boxShadow: "0 8px 24px rgba(0,0,0,0.3)",
      }}
    >
      {text}
    </motion.div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   Reminder History Timeline — last 4 + "View all" modal
   ═══════════════════════════════════════════════════════════════ */

const STATUS_META: Record<ReminderStatus, { label: string; color: string; icon: React.ReactNode }> = {
  sent:       { label: "Sent",       color: "var(--text-3)", icon: <Send size={10} /> },
  delivered:  { label: "Delivered",  color: "var(--blue)",   icon: <CheckCircle2 size={10} /> },
  read:       { label: "Read",       color: "var(--green)",  icon: <Eye size={10} /> },
  replied:    { label: "Replied",    color: "var(--green)",  icon: <MessageCircle size={10} /> },
  failed:     { label: "Failed",     color: "var(--red)",    icon: <AlertTriangle size={10} /> },
  "opted-out":{ label: "Opted out",  color: "var(--red)",    icon: <X size={10} /> },
};

function ReminderHistorySection({ partyName }: { partyName: string }) {
  const [viewAll, setViewAll] = useState(false);
  const history = getPartyReminderHistory(partyName);
  const preview = history.slice(0, 4);

  if (history.length === 0) {
    return (
      <div
        className="rounded-md p-4 text-center"
        style={{
          background: "var(--bg-secondary)",
          border: "1px dashed var(--border)",
        }}
      >
        <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
          No reminders sent yet
        </p>
      </div>
    );
  }

  return (
    <>
      <div
        className="rounded-md p-4"
        style={{
          background: "var(--bg-secondary)",
          border: "1px solid var(--border)",
        }}
      >
        <div className="flex items-center justify-between mb-3">
          <p
            className="text-[12px] uppercase tracking-wider font-semibold"
            style={{ color: "var(--text-4)" }}
          >
            Reminder history
          </p>
          {history.length > 4 && (
            <button
              onClick={() => setViewAll(true)}
              className="text-[12px] font-semibold cursor-pointer"
              style={{ color: "var(--green)" }}
            >
              View all {history.length} →
            </button>
          )}
        </div>

        <div className="flex flex-col gap-2">
          {preview.map((h) => {
            const meta = STATUS_META[h.status];
            const channelIcon =
              h.channel === "whatsapp" ? <MessageCircle size={11} /> : h.channel === "email" ? <Mail size={11} /> : <MessageCircle size={11} />;
            return (
              <div
                key={h.id}
                className="flex items-start gap-2.5 p-2.5 rounded-lg"
                style={{ background: "var(--bg-primary)" }}
              >
                <div
                  className="w-6 h-6 rounded-md flex items-center justify-center flex-shrink-0 mt-0.5"
                  style={{
                    background: "var(--bg-hover)",
                    color: "var(--text-3)",
                  }}
                >
                  {channelIcon}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[12px] font-semibold capitalize" style={{ color: "var(--text-1)" }}>
                      {h.channel} · {h.tone}
                    </span>
                    <span
                      className="inline-flex items-center gap-1 text-[12px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded"
                      style={{
                        background: `color-mix(in srgb, ${meta.color} 15%, transparent)`,
                        color: meta.color,
                      }}
                    >
                      {meta.icon}
                      {meta.label}
                    </span>
                  </div>
                  <p className="text-[12px] mt-0.5 truncate" style={{ color: "var(--text-3)" }}>
                    {h.messagePreview}
                  </p>
                  <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
                    {new Date(h.sentAt).toLocaleDateString("en-IN", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })} · {h.billsCovered} bills
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* "View all" modal */}
      <AnimatePresence>
        {viewAll && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[80]"
              style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(2px)" }}
              onClick={() => setViewAll(false)}
            />
            <motion.div
              initial={{ opacity: 0, y: 20, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 16 }}
              className="fixed inset-0 z-[90] flex items-center justify-center p-4 pointer-events-none"
            >
              <div
                className="w-full max-w-lg rounded-lg overflow-hidden flex flex-col pointer-events-auto"
                style={{
                  background: "var(--bg-surface)",
                  border: "1px solid var(--border)",
                  boxShadow: "0 24px 60px rgba(0,0,0,0.5)",
                  maxHeight: "80vh",
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <div
                  className="flex items-center justify-between px-5 py-3"
                  style={{ borderBottom: "1px solid var(--border)" }}
                >
                  <div>
                    <h3 className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
                      Full reminder history
                    </h3>
                    <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
                      {partyName} · {history.length} events
                    </p>
                  </div>
                  <button
                    onClick={() => setViewAll(false)}
                    className="p-1.5 rounded-md cursor-pointer"
                    style={{ color: "var(--text-3)" }}
                  >
                    <X size={16} />
                  </button>
                </div>
                <div className="p-4 overflow-y-auto flex flex-col gap-2">
                  {history.map((h) => {
                    const meta = STATUS_META[h.status];
                    return (
                      <div
                        key={h.id}
                        className="flex items-start gap-2.5 p-2.5 rounded-lg"
                        style={{ background: "var(--bg-primary)" }}
                      >
                        <div
                          className="w-6 h-6 rounded-md flex items-center justify-center flex-shrink-0 mt-0.5"
                          style={{ background: "var(--bg-hover)", color: "var(--text-3)" }}
                        >
                          {h.channel === "whatsapp" ? (
                            <MessageCircle size={11} />
                          ) : h.channel === "email" ? (
                            <Mail size={11} />
                          ) : (
                            <MessageCircle size={11} />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[12px] font-semibold capitalize" style={{ color: "var(--text-1)" }}>
                              {h.channel} · {h.tone}
                            </span>
                            <span
                              className="inline-flex items-center gap-1 text-[12px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded"
                              style={{
                                background: `color-mix(in srgb, ${meta.color} 15%, transparent)`,
                                color: meta.color,
                              }}
                            >
                              {meta.icon} {meta.label}
                            </span>
                            <span className="text-[12px]" style={{ color: "var(--text-4)" }}>
                              {h.daysOverdueAtSend}d overdue at send
                            </span>
                          </div>
                          <p className="text-[12px] mt-1" style={{ color: "var(--text-2)" }}>
                            {h.messagePreview}
                          </p>
                          <p className="text-[12px] mt-0.5" style={{ color: "var(--text-4)" }}>
                            {new Date(h.sentAt).toLocaleString("en-IN", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
