"use client";

/* Reports module — Tally's computed Profit & Loss and Balance Sheet.
   Tally-style side-by-side layout: P&L = Expenses | Income, Balance Sheet =
   Liabilities | Assets, with the balancing figure (Net Profit/Loss, or the
   books Difference) on the shorter side so both columns total the same.
   Five periods (This Month / Last Month / This Quarter / This Year / Last
   Year), default This Year. Each group expands to its ledger lines. */

import { useState, useEffect, type ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ChevronRight,
  ChevronDown,
  FileText,
  AlertCircle,
  Loader2,
  Radio,
  Info,
} from "lucide-react";
import { formatINR } from "@/lib/data";
import { useReportsModule, useReportsData, computePeriodWindow, DEFAULT_PERIOD, fetchExpenseTree, fetchTopCustomersReport, fetchTopProductsReport, type ExpenseTreeData, type ExpenseTreeGroup, type TopCustomerReportRow, type TopProductReportRow, type PeriodKey, type ReportGroup, type ReportHeader, type ReportsData } from "@/lib/reports-live";
import { useOutstandingData } from "@/lib/outstanding-live";
import { useInventoryData } from "@/lib/inventory-live";
import { useCompany } from "@/lib/company-context";
import { useLiveCompany } from "@/lib/live-data";
import { type ReportDoc, type ReportKV, type ReportSection } from "@/lib/report-export";
import { fetchDashboardPeriods, type DashboardPeriod } from "@/lib/dashboard-live";
import { DashboardDateRange } from "@/components/dashboard/date-range-picker";
import { LedgerDrillSheet } from "@/components/reports/LedgerDrillSheet";
import { LedgerReportBody } from "@/components/screens/ledger-report";
import { ExportMenu } from "@/components/reports/ExportMenu";

/** A statement's selected period window (label = the period key). */
interface ReportWindow {
  label: string;
  from: string;
  to: string;
}
/** Callback fired when a ledger line in a statement is tapped. */
type DrillLedger = (name: string, closing: number) => void;

const money = (v: number | null | undefined) =>
  v == null ? "—" : formatINR(v, { raw: true });

interface ColEntry {
  name: string;
  value: number;
  lines: { name: string; value: number }[];
}
interface BalancingRow {
  label: string;
  value: number;
  italic?: boolean;
}

const toEntries = (groups: ReportGroup[]): ColEntry[] =>
  groups.map((g) => ({ name: g.name, value: g.display, lines: g.lines.map((l) => ({ name: l.name, value: l.display })) }));

/* ── one expandable group: header row + (on click) its ledger lines.
   Group header rows keep expand/collapse; the ledger lines themselves
   drill (onDrillLedger) into the shared Ledger statement. ── */
function GroupRow({ entry, accent, onDrillLedger }: { entry: ColEntry; accent?: string; onDrillLedger?: DrillLedger }) {
  const [open, setOpen] = useState(false);
  const hasLines = entry.lines.length > 0;
  return (
    <>
      <tr
        onClick={() => hasLines && setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (hasLines && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            setOpen((o) => !o);
          }
        }}
        role={hasLines ? "button" : undefined}
        tabIndex={hasLines ? 0 : undefined}
        aria-expanded={hasLines ? open : undefined}
        style={{ cursor: hasLines ? "pointer" : "default" }}
      >
        <td className="py-2 pl-3 pr-2 align-top" style={{ borderTop: "1px solid var(--border)" }}>
          <span className="inline-flex items-start gap-1.5">
            {hasLines ? (
              open ? (
                <ChevronDown size={14} className="mt-0.5 shrink-0" style={{ color: "var(--text-4)" }} />
              ) : (
                <ChevronRight size={14} className="mt-0.5 shrink-0" style={{ color: "var(--text-4)" }} />
              )
            ) : (
              <span style={{ width: 14, display: "inline-block" }} />
            )}
            <span style={{ color: "var(--text-2)", fontWeight: 500 }}>{entry.name}</span>
          </span>
        </td>
        <td
          className="py-2 pr-3 text-right tabular-nums align-top whitespace-nowrap"
          style={{ color: accent ?? "var(--text-1)", fontWeight: 600, borderTop: "1px solid var(--border)" }}
        >
          {money(entry.value)}
        </td>
      </tr>
      <AnimatePresence initial={false}>
        {open &&
          entry.lines.map((l, i) => {
            const drillable = !!onDrillLedger;
            return (
              <motion.tr
                key={`${l.name}-${i}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={drillable ? () => onDrillLedger!(l.name, l.value) : undefined}
                onKeyDown={
                  drillable
                    ? (e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onDrillLedger!(l.name, l.value);
                        }
                      }
                    : undefined
                }
                role={drillable ? "button" : undefined}
                tabIndex={drillable ? 0 : undefined}
                style={{ cursor: drillable ? "pointer" : "default" }}
              >
                <td className="py-1 pl-10 pr-2 text-[13px]" style={{ color: "var(--text-3)" }}>
                  <span className="inline-flex items-center gap-1">
                    {l.name}
                    {drillable && <ChevronRight size={12} className="shrink-0" style={{ color: "var(--text-4)" }} />}
                  </span>
                </td>
                <td className="py-1 pr-3 text-right text-[13px] tabular-nums whitespace-nowrap" style={{ color: "var(--text-3)" }}>
                  {money(l.value)}
                </td>
              </motion.tr>
            );
          })}
      </AnimatePresence>
    </>
  );
}

function StatementColumn({
  title,
  entries,
  accent,
  balancing,
  total,
  onDrillLedger,
}: {
  title: string;
  entries: ColEntry[];
  accent?: string;
  balancing?: BalancingRow;
  total: number;
  onDrillLedger?: DrillLedger;
}) {
  return (
    <div className="rounded-xl overflow-hidden flex flex-col" style={{ border: "1px solid var(--border)", background: "var(--bg-secondary)" }}>
      <div
        className="px-3 py-2 text-[13px] uppercase tracking-wide"
        style={{ color: "var(--text-3)", fontWeight: 700, borderBottom: "1px solid var(--border)" }}
      >
        {title}
      </div>
      <table className="w-full text-sm flex-1">
        <tbody>
          {entries.map((e) => (
            <GroupRow key={e.name} entry={e} accent={accent} onDrillLedger={onDrillLedger} />
          ))}
          {balancing && (
            <tr>
              <td
                className="py-2 pl-3 pr-2 text-[13px]"
                style={{
                  color: balancing.italic ? "var(--text-4)" : "var(--text-1)",
                  fontStyle: balancing.italic ? "italic" : "normal",
                  fontWeight: balancing.italic ? 400 : 700,
                  borderTop: "1px solid var(--border)",
                }}
              >
                {balancing.label}
              </td>
              <td
                className="py-2 pr-3 text-right text-[13px] tabular-nums whitespace-nowrap"
                style={{
                  color: balancing.italic ? "var(--text-4)" : "var(--text-1)",
                  fontWeight: balancing.italic ? 400 : 700,
                  borderTop: "1px solid var(--border)",
                }}
              >
                {money(balancing.value)}
              </td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr style={{ background: "color-mix(in srgb, var(--green) 8%, transparent)" }}>
            <td className="py-2.5 pl-3 pr-2" style={{ color: "var(--text-1)", fontWeight: 800, borderTop: "1px solid var(--border)" }}>
              Total
            </td>
            <td
              className="py-2.5 pr-3 text-right tabular-nums whitespace-nowrap"
              style={{ color: "var(--text-1)", fontWeight: 800, fontSize: 15, borderTop: "1px solid var(--border)" }}
            >
              {money(total)}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/* ── statement → ReportDoc (so P&L / Balance Sheet export & share like the
   rest). Each column becomes a ReportSection: group total rows interleaved
   with their ledger lines, then the balancing row (Net Profit/Loss or the
   books Difference). `money` keeps the statements' raw-INR formatting. ── */
function sectionFromColumn(name: string, entries: ColEntry[], balancing: BalancingRow | undefined, total: number): ReportSection {
  const rows: (string | number)[][] = [];
  for (const e of entries) {
    rows.push([e.name, money(e.value)]);
    for (const l of e.lines) rows.push([`    ${l.name}`, money(l.value)]);
  }
  if (balancing) rows.push([balancing.label, money(balancing.value)]);
  rows.push(["Total", money(total)]);
  return { name, columns: ["Particulars", "Amount"], rows };
}

function pnlDoc(groups: ReportGroup[], header: ReportHeader, company: string, periodLabel: string): ReportDoc {
  const sideOf = (g: ReportGroup): "income" | "expense" =>
    /closing stock/i.test(g.name) ? "income" : g.amount >= 0 ? "income" : "expense";
  const income = groups.filter((g) => sideOf(g) === "income");
  const expense = groups.filter((g) => sideOf(g) === "expense");
  const incomeTotal = income.reduce((s, g) => s + g.display, 0);
  const expenseTotal = expense.reduce((s, g) => s + g.display, 0);
  const net = header.netProfit ?? incomeTotal - expenseTotal;
  const showNet = Math.abs(net) >= 1;
  const grand = Math.max(incomeTotal, expenseTotal);
  return {
    id: "profit_and_loss",
    title: "Profit & Loss",
    company,
    periodLabel,
    generatedAt: new Date().toLocaleString("en-IN"),
    summary: [
      { label: "Gross Profit", value: money(header.grossProfit ?? 0) },
      { label: "Net Profit", value: money(header.netProfit ?? net) },
    ],
    sections: [
      sectionFromColumn("Expenses", toEntries(expense), showNet && net >= 0 ? { label: "Net Profit", value: net } : undefined, grand),
      sectionFromColumn("Income", toEntries(income), showNet && net < 0 ? { label: "Net Loss", value: -net } : undefined, grand),
    ],
  };
}

function bsDoc(groups: ReportGroup[], header: ReportHeader, company: string, periodLabel: string): ReportDoc {
  const liab = groups.filter((g) => g.side === "liability");
  const asset = groups.filter((g) => g.side === "asset");
  const totalLiab = header.totalLiabilities ?? liab.reduce((s, g) => s + g.display, 0);
  const totalAsset = header.totalAssets ?? asset.reduce((s, g) => s + g.display, 0);
  const diff = header.difference ?? totalAsset - totalLiab;
  const grand = Math.max(totalLiab, totalAsset);
  return {
    id: "balance_sheet",
    title: "Balance Sheet",
    company,
    periodLabel,
    generatedAt: new Date().toLocaleString("en-IN"),
    summary: [
      { label: "Total Assets", value: money(totalAsset) },
      { label: "Total Liabilities", value: money(totalLiab) },
    ],
    sections: [
      sectionFromColumn("Liabilities", toEntries(liab), diff > 0 ? { label: "Difference in Books", value: diff } : undefined, grand),
      sectionFromColumn("Assets", toEntries(asset), diff < 0 ? { label: "Difference in Books", value: -diff } : undefined, grand),
    ],
  };
}

/* ── Profit & Loss (Expenses | Income) ── */
function PnlView({ groups, header, onDrillLedger }: { groups: ReportGroup[]; header: ReportHeader; onDrillLedger?: DrillLedger }) {
  // Place each group by its closing-balance type, like Tally's T-format: a credit
  // balance (amount ≥ 0) sits on Income, a debit (amount < 0) on Expenses — so e.g.
  // an Indirect Income with a net debit shows on the Expenses side. Closing Stock is
  // the one trading credit stored debit-signed, so it's pinned to Income.
  const sideOf = (g: ReportGroup): "income" | "expense" =>
    /closing stock/i.test(g.name) ? "income" : g.amount >= 0 ? "income" : "expense";
  const income = groups.filter((g) => sideOf(g) === "income");
  const expense = groups.filter((g) => sideOf(g) === "expense");
  const incomeTotal = income.reduce((s, g) => s + g.display, 0);
  const expenseTotal = expense.reduce((s, g) => s + g.display, 0);
  const net = header.netProfit ?? incomeTotal - expenseTotal;
  const showNet = Math.abs(net) >= 1;
  const grand = Math.max(incomeTotal, expenseTotal);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <StatementColumn
          title="Expenses"
          entries={toEntries(expense)}
          accent="var(--red)"
          balancing={showNet && net >= 0 ? { label: "Net Profit", value: net } : undefined}
          total={grand}
          onDrillLedger={onDrillLedger}
        />
        <StatementColumn
          title="Income"
          entries={toEntries(income)}
          balancing={showNet && net < 0 ? { label: "Net Loss", value: -net } : undefined}
          total={grand}
          onDrillLedger={onDrillLedger}
        />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <SummaryStat label="Gross Profit" value={header.grossProfit ?? 0} />
        <SummaryStat label="Net Profit" value={header.netProfit ?? net} highlight />
      </div>
    </div>
  );
}

/* ── Balance Sheet (Liabilities | Assets) ── */
function BsView({ groups, header, onDrillLedger }: { groups: ReportGroup[]; header: ReportHeader; onDrillLedger?: DrillLedger }) {
  const liab = groups.filter((g) => g.side === "liability");
  const asset = groups.filter((g) => g.side === "asset");
  const totalLiab = header.totalLiabilities ?? liab.reduce((s, g) => s + g.display, 0);
  const totalAsset = header.totalAssets ?? asset.reduce((s, g) => s + g.display, 0);
  const diff = header.difference ?? totalAsset - totalLiab;
  const grand = Math.max(totalLiab, totalAsset);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <StatementColumn
          title="Liabilities"
          entries={toEntries(liab)}
          balancing={diff > 0 ? { label: "Difference in Books", value: diff, italic: true } : undefined}
          total={grand}
          onDrillLedger={onDrillLedger}
        />
        <StatementColumn
          title="Assets"
          entries={toEntries(asset)}
          balancing={diff < 0 ? { label: "Difference in Books", value: -diff, italic: true } : undefined}
          total={grand}
          onDrillLedger={onDrillLedger}
        />
      </div>
      {Math.abs(diff) >= 1 && (
        <div className="flex items-start gap-2 px-1 text-[12px]" style={{ color: "var(--text-4)" }}>
          <AlertCircle size={13} className="mt-0.5 shrink-0" />
          <span>Books carry a {money(Math.abs(diff))} difference in opening balances (as Tally shows it).</span>
        </div>
      )}
    </div>
  );
}

function SummaryStat({ label, value, highlight }: { label: string; value: number; highlight?: boolean }) {
  return (
    <div
      className="rounded-xl px-4 py-3"
      style={{ border: "1px solid var(--border)", background: highlight ? "color-mix(in srgb, var(--green) 8%, transparent)" : "var(--bg-secondary)" }}
    >
      <div className="text-[12px]" style={{ color: "var(--text-4)" }}>
        {label}
      </div>
      <div
        className="tabular-nums"
        style={{ fontWeight: 800, fontSize: 18, color: value < 0 ? "var(--red)" : highlight ? "var(--green)" : "var(--text-1)" }}
      >
        {money(value)}
      </div>
    </div>
  );
}

const fmtDate = (s?: string | null) => {
  if (!s) return "";
  const dt = new Date(s);
  return Number.isNaN(dt.getTime()) ? "" : dt.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};
// A period that runs to/past today (current FY/quarter/month) is shown "as at today",
// not its future end date — the statement only reflects data up to now.
const capToday = (s?: string | null) => {
  if (!s) return s ?? undefined;
  const dt = new Date(s);
  if (Number.isNaN(dt.getTime())) return s;
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  return dt.getTime() > today.getTime() ? today.toISOString().slice(0, 10) : s;
};
const fmtRange = (from?: string | null, to?: string | null) => {
  const d = (s?: string | null) => {
    if (!s) return "";
    const dt = new Date(s);
    return Number.isNaN(dt.getTime()) ? "" : dt.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "2-digit" });
  };
  const a = d(from), b = d(to);
  return a && b ? `${a} – ${b}` : "";
};

/* ════════════════════════════════════════════════════════
   "More reports" section — graduated live reports + honest
   "coming soon" panels for the gateway-gated ones (bank / tds /
   gst). Ported from dev-ip-migration's reports screen, trimmed to
   the reports that have verified live data on the master gateway.

   `cmoney` is the compact Cr/L formatter the report views use (kept
   separate from the module-level `money`, which renders raw INR for
   the headline P&L / Balance Sheet statements).
   ════════════════════════════════════════════════════════ */
function cmoney(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return "—";
  const s = n < 0 ? "-" : "";
  const a = Math.abs(n);
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(2)}Cr`;
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(2)}L`;
  return `${s}₹${Math.round(a).toLocaleString("en-IN")}`;
}
function pct(n: number | null | undefined, dp = 1): string {
  if (n == null || Number.isNaN(n)) return "—";
  return `${n.toFixed(dp)}%`;
}
function monthLabel(raw: string): string {
  const m = raw?.match(/^(\d{4})-(\d{1,2})/);
  if (m) {
    const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1];
    return `${mon} ${m[1]}`;
  }
  return raw || "—";
}
function windowLabel(rep: ReportsData): string {
  if (!rep.windowFrom || !rep.windowTo) return "live books";
  const d = (isoStr: string) => {
    const m = isoStr.match(/^(\d{4})-(\d{2})/);
    if (!m) return isoStr;
    const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1];
    return `${mon} ${m[1]}`;
  };
  return `${d(rep.windowFrom)} – ${d(rep.windowTo)}`;
}

/** Honest "no source" panel — shown when a section has no live RPC. */
function NaPanel({ title, reason }: { title: string; reason: string }) {
  return (
    <div className="rounded-lg p-4" style={{ background: "#fffbeb", border: "1px solid #fde68a" }}>
      <div className="flex items-start gap-2">
        <Info size={15} style={{ color: "#b45309", marginTop: 1, flexShrink: 0 }} />
        <div>
          <p className="text-xs font-bold" style={{ color: "#92400e" }}>{title}</p>
          <p className="text-[12px] mt-0.5" style={{ color: "#b45309" }}>{reason}</p>
        </div>
      </div>
    </div>
  );
}

/* Reports whose RPCs take no date — they're a balance "as of now", so the period
   picker doesn't scope them. We say so instead of showing a misleading window. */
const POINT_IN_TIME = new Set(["receivables", "payables", "stock", "bank"]);
const todayLabel = () =>
  new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

function LivePreviewHeader({ rep, title, pointInTime }: { rep: ReportsData; title: string; pointInTime?: boolean }) {
  return (
    <div className="text-center py-5 border-b" style={{ borderColor: "var(--border)" }}>
      <p className="text-xs uppercase tracking-widest mb-2" style={{ color: "var(--text-4)" }}>{title}</p>
      <span
        className="inline-flex items-center gap-1 text-[12px] font-bold px-2 py-0.5 rounded-full"
        style={{ color: "var(--green)", background: "var(--green-bg)" }}
      >
        <Radio size={9} /> Live from your Tally
      </span>
      <p className="text-xs mt-2" style={{ color: "var(--text-3)" }}>
        {pointInTime ? `As of ${todayLabel()} · period filter doesn’t apply` : `Books window: ${windowLabel(rep)}`}
      </p>
    </div>
  );
}

function LoadingPreview() {
  return (
    <div className="flex flex-col items-center justify-center py-12">
      <span className="inline-block w-5 h-5 rounded-full border-2 border-t-transparent animate-spin" style={{ borderColor: "var(--text-4)", borderTopColor: "transparent" }} />
      <p className="text-xs mt-3" style={{ color: "var(--text-4)" }}>Reading your live books…</p>
    </div>
  );
}

/* ── Shared report-document view + real export toolbar ── */
function mkDoc(id: string, title: string, rep: ReportsData, company: string, summary: ReportKV[], sections: ReportSection[]): ReportDoc {
  const periodLabel = POINT_IN_TIME.has(id) ? `As of ${todayLabel()}` : windowLabel(rep);
  return { id, title, company, periodLabel, generatedAt: new Date().toLocaleString("en-IN"), summary, sections };
}

function ReportToolbar({ doc }: { doc: ReportDoc }) {
  return <ExportMenu doc={doc} />;
}

function ReportView({ doc, rep, children, hideSections }: { doc: ReportDoc; rep: ReportsData; children?: ReactNode; hideSections?: boolean }) {
  return (
    <div className="space-y-5">
      <LivePreviewHeader rep={rep} title={doc.title} pointInTime={POINT_IN_TIME.has(doc.id)} />
      <ReportToolbar doc={doc} />
      {doc.summary.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {doc.summary.map((k) => (
            <div key={k.label} className="rounded-lg px-3 py-2" style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}>
              <p className="text-[12px] uppercase tracking-wider" style={{ color: "var(--text-4)" }}>{k.label}</p>
              <p className="text-sm font-bold mt-0.5 font-mono" style={{ color: "var(--text-1)" }}>{k.value}</p>
            </div>
          ))}
        </div>
      )}
      {children}
      {/* doc.sections stay in the ReportDoc for CSV/PDF export even when the
          on-screen body renders the same data its own way (hideSections). */}
      {!hideSections && doc.sections.map((s) => (
        <div key={s.name}>
          <p className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: "var(--text-3)" }}>{s.name}</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-[12px]" style={{ borderColor: "var(--border)", color: "var(--text-4)" }}>
                  {s.columns.map((c, i) => (
                    <th key={c} className={`py-2 font-medium ${i === 0 ? "text-left" : "text-right"}`}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.rows.map((r, ri) => (
                  <tr key={ri} className="border-b" style={{ borderColor: "var(--border)" }}>
                    {r.map((c, ci) => (
                      <td key={ci} className={`py-1.5 text-xs ${ci === 0 ? "" : "text-right font-mono"}`} style={{ color: ci === 0 ? "var(--text-2)" : "var(--text-1)" }}>{c}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {s.note && <p className="text-[12px] mt-1" style={{ color: "var(--text-4)" }}>{s.note}</p>}
        </div>
      ))}
    </div>
  );
}

/* ── Graduated live reports (verified data on the master gateway) ── */
function PnLLive({ rep }: { rep: ReportsData }) {
  const company = useCompany().current?.name ?? "Your company";
  const p = rep.pnl;
  if (!p) return <NaPanel title="P&L not available" reason="The profit-and-loss function returned no rows for this window." />;
  const topExp = rep.expenseLedgers.slice(0, 10);
  const steps = [
    { label: "Revenue", value: p.revenue, color: "#22c55e" },
    { label: "(-) COGS", value: -p.cogs, color: "var(--text-3)" },
    { label: "= Gross Profit", value: p.grossProfit, color: p.grossProfit >= 0 ? "#22c55e" : "#ef4444" },
    ...topExp.slice(0, 5).map((e, i) => ({ label: `(-) ${e.ledger_name}`, value: -e.total_amount, color: i === 0 ? "#f97316" : "var(--text-3)" })),
    { label: "= Net Result", value: p.netProfit, color: p.netProfit >= 0 ? "#22c55e" : "#ef4444" },
  ];
  const maxVal = Math.max(...steps.map((s) => Math.abs(s.value)), 1);
  const doc = mkDoc("pnl", "P&L Deep Dive", rep, company, [
    { label: "Revenue", value: cmoney(p.revenue) },
    { label: "Gross profit", value: cmoney(p.grossProfit) },
    { label: "Net result", value: cmoney(p.netProfit) },
    { label: "Net margin", value: pct(p.netMarginPct) },
  ], [
    {
      name: "P&L bridge",
      columns: ["Step", "Amount"],
      rows: [
        ["Revenue", cmoney(p.revenue)],
        ["Less: COGS", cmoney(-p.cogs)],
        ["Gross profit", cmoney(p.grossProfit)],
        ["Less: Indirect expenses", cmoney(-p.indirectExpenses)],
        ["Net result", cmoney(p.netProfit)],
      ],
    },
    {
      name: "Top expense heads",
      columns: ["Ledger", "Amount"],
      rows: topExp.map((e) => [e.ledger_name, cmoney(e.total_amount)]),
      note: topExp.length ? undefined : "Per-ledger expense breakdown returned no rows.",
    },
  ]);
  return (
    <ReportView doc={doc} rep={rep}>
      <div>
        <p className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: "var(--text-3)" }}>Revenue &rarr; Net (top {Math.min(5, topExp.length)} expense heads)</p>
        <div className="space-y-2">
          {steps.map((step, i) => {
            const w = (Math.abs(step.value) / maxVal) * 100;
            return (
              <div key={`${step.label}-${i}`} className="flex items-center gap-3">
                <span className="text-[12px] w-28 sm:w-40 flex-shrink-0 text-right truncate" style={{ color: "var(--text-2)" }} title={step.label}>{step.label}</span>
                <div className="flex-1 h-5 rounded overflow-hidden" style={{ background: "var(--bg-secondary)" }}>
                  <div className="h-full rounded transition-all" style={{ width: `${w}%`, background: step.color }} />
                </div>
                <span className="text-[12px] font-mono w-16 sm:w-20 text-right flex-shrink-0" style={{ color: "var(--text-2)" }}>{cmoney(step.value)}</span>
              </div>
            );
          })}
        </div>
      </div>
    </ReportView>
  );
}

function ReceivablesLive({ rep }: { rep: ReportsData }) {
  const company = useCompany().current?.name ?? "Your company";
  const { stats } = useOutstandingData();
  const buckets = stats.agingDetailed ?? [];
  const top = rep.receivablesTop;
  if (!buckets.length && !top.length) return <NaPanel title="No receivables" reason="The receivables ledger returned no outstanding parties for this company." />;
  const doc = mkDoc("receivables", "Receivables Ageing", rep, company, [
    { label: "Total outstanding", value: cmoney(stats.totalOutstanding) },
    { label: "DSO", value: rep.dsoDays != null ? `${Math.round(rep.dsoDays)}d` : "—" },
    { label: "Parties shown", value: String(top.length) },
  ], [
    { name: "Ageing buckets", columns: ["Bucket", "Amount", "% of total"], rows: buckets.map((b) => [b.label, b.amount, `${b.pct}%`]) },
    { name: "Top outstanding parties", columns: ["#", "Party", "Outstanding"], rows: top.map((r, i) => [i + 1, r.name, cmoney(r.amount)]) },
  ]);
  return (
    <ReportView doc={doc} rep={rep}>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {buckets.map((b) => (
          <div key={b.label} className="rounded-lg px-3 py-2 text-center" style={{ background: "var(--bg-secondary)", border: `1px solid ${b.border}` }}>
            <p className="text-[12px] uppercase tracking-wider" style={{ color: b.color }}>{b.label}</p>
            <p className="text-sm font-bold mt-0.5 font-mono" style={{ color: "var(--text-1)" }}>{b.amount}</p>
            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>{b.pct}% of total</p>
          </div>
        ))}
      </div>
    </ReportView>
  );
}

function PayablesAgeingLive({ rep }: { rep: ReportsData }) {
  const company = useCompany().current?.name ?? "Your company";
  const { stats } = useOutstandingData();
  if (!stats.payAgingAvailable) {
    const doc = mkDoc("payables", "Payables Ageing", rep, company, [
      { label: "Total payable", value: cmoney(stats.totalPayable) },
    ], [
      { name: "Payables", columns: ["Line", "Amount"], rows: [["Total payable", cmoney(stats.totalPayable)]], note: "Ageing buckets need a bill-wise payable trail, which this company's books don't expose — only the total is shown." },
    ]);
    return <ReportView doc={doc} rep={rep} />;
  }
  const buckets = stats.payableBuckets ?? [];
  const doc = mkDoc("payables", "Payables Ageing", rep, company, [
    { label: "Total payable", value: cmoney(stats.totalPayable) },
    { label: "Buckets", value: String(buckets.length) },
  ], [
    { name: "Ageing buckets", columns: ["Bucket", "Amount", "% of total"], rows: buckets.map((b) => [b.label, cmoney(b.amount), `${b.pct}%`]) },
  ]);
  return (
    <ReportView doc={doc} rep={rep}>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {buckets.map((b) => (
          <div key={b.label} className="rounded-lg px-3 py-2 text-center" style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}>
            <p className="text-[12px] uppercase tracking-wider" style={{ color: b.color }}>{b.label}</p>
            <p className="text-sm font-bold mt-0.5 font-mono" style={{ color: "var(--text-1)" }}>{cmoney(b.amount)}</p>
            <p className="text-[12px]" style={{ color: "var(--text-4)" }}>{b.pct}% of total</p>
          </div>
        ))}
      </div>
    </ReportView>
  );
}

function DailyCashLive({ rep }: { rep: ReportsData }) {
  const company = useCompany().current?.name ?? "Your company";
  const flow = rep.monthlyFlow.slice(-12);
  const maxF = Math.max(...flow.map((f) => Math.max(f.inflow, f.outflow)), 1);
  const net = rep.receipts != null && rep.payments != null ? rep.receipts - rep.payments : null;
  const doc = mkDoc("daily_cash", "Daily Cash", rep, company, [
    { label: "Cash + bank", value: cmoney(rep.cash) },
    { label: "Money in (window)", value: cmoney(rep.receipts) },
    { label: "Money out (window)", value: cmoney(rep.payments) },
    { label: "Net", value: net != null ? cmoney(net) : "—" },
  ], [
    {
      name: "Monthly cash in / out",
      columns: ["Month", "In", "Out", "Net"],
      rows: flow.map((f) => [monthLabel(f.label), cmoney(f.inflow), cmoney(f.outflow), cmoney(f.inflow - f.outflow)]),
      note: "Per-day running cash balance + cash expense/income sorting is a fast-follow (needs a daily-cash function).",
    },
  ]);
  return (
    <ReportView doc={doc} rep={rep}>
      {flow.length > 0 && (
        <div>
          <p className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: "var(--text-3)" }}>Monthly cash in (green) vs out (red)</p>
          <div className="space-y-1.5">
            {flow.map((f) => (
              <div key={f.label} className="flex items-center gap-2 text-[12px]">
                <span className="w-16 flex-shrink-0 text-right" style={{ color: "var(--text-3)" }}>{monthLabel(f.label)}</span>
                <div className="flex-1 flex gap-1 items-center">
                  <div className="h-3 rounded-sm" style={{ width: `${(f.inflow / maxF) * 100}%`, background: "#22c55e", minWidth: f.inflow > 0 ? 2 : 0 }} title={`In ${cmoney(f.inflow)}`} />
                  <div className="h-3 rounded-sm" style={{ width: `${(f.outflow / maxF) * 100}%`, background: "#ef4444", minWidth: f.outflow > 0 ? 2 : 0 }} title={`Out ${cmoney(f.outflow)}`} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </ReportView>
  );
}

/* Expense — Direct + Indirect Expenses as Tally's P&L explode: each primary's
   immediate child groups (Tally's own P&L lines) with their ledgers, windowed
   by the section's date filter via get_expense_tree (Tally-verified, see
   riko-aws-migration migration 017). Positive = expense, negative = recovery. */
function ExpenseLive({ rep, cid }: { rep: ReportsData; cid: number }) {
  const company = useCompany().current?.name ?? "Your company";
  /* The result is keyed to its request (company + window); when either
     changes, the stale result simply stops matching — no synchronous
     state reset inside the effect. */
  const reqKey = `${cid}|${rep.windowFrom ?? ""}|${rep.windowTo ?? ""}`;
  const [res, setRes] = useState<{ key: string; tree?: ExpenseTreeData; err?: string } | null>(null);
  useEffect(() => {
    if (!cid) return;
    let alive = true;
    fetchExpenseTree(cid, rep.windowFrom, rep.windowTo)
      .then((t) => { if (alive) setRes({ key: reqKey, tree: t }); })
      .catch((e) => { if (alive) setRes({ key: reqKey, err: e instanceof Error ? e.message : "get_expense_tree failed" }); });
    return () => { alive = false; };
  }, [cid, rep.windowFrom, rep.windowTo, reqKey]);

  const current = res?.key === reqKey ? res : null;
  if (current?.err) return <NaPanel title="Expenses not available" reason={current.err} />;
  const tree = current?.tree;
  if (!tree) return <LoadingPreview />;

  const sides = [
    { label: "Direct Expenses", side: tree.direct },
    { label: "Indirect Expenses", side: tree.indirect },
  ];
  const total = tree.direct.total + tree.indirect.total;
  const ledgers = tree.direct.ledgerCount + tree.indirect.ledgerCount;
  if (ledgers === 0) {
    return <NaPanel title="No expenses in this window" reason="Neither Direct Expenses nor Indirect Expenses has any ledger activity in the selected period." />;
  }

  const groupLabel = (g: ExpenseTreeGroup, primary: string) =>
    g.name ?? `(directly under ${primary})`;
  const doc = mkDoc("sales_profit", "Expense", rep, company, [
    { label: "Total expenses", value: cmoney(total) },
    { label: "Direct expenses", value: cmoney(tree.direct.total) },
    { label: "Indirect expenses", value: cmoney(tree.indirect.total) },
    { label: "Expense ledgers", value: String(ledgers) },
  ], sides.map(({ label, side }) => ({
    name: label,
    columns: ["Group", "Ledger", "Amount"],
    rows: side.groups.flatMap((g) => [
      [groupLabel(g, label), "", cmoney(g.total)],
      ...g.ledgers.map((l) => ["", l.name, cmoney(l.amount)] as (string | number)[]),
    ]),
    note: side.groups.length === 0 ? "No ledger activity in this window." : undefined,
  })));

  return (
    <ReportView doc={doc} rep={rep} hideSections>
      <div className="space-y-5">
        {sides.map(({ label, side }) => (
          <div key={label}>
            <div className="flex items-center justify-between px-3 py-2 rounded-t-lg" style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)", borderBottom: "none" }}>
              <p className="text-xs font-bold uppercase tracking-wider" style={{ color: "var(--text-2)" }}>{label}</p>
              <p className="text-sm font-bold font-mono" style={{ color: "var(--text-1)" }}>{cmoney(side.total)}</p>
            </div>
            <div className="rounded-b-lg overflow-hidden" style={{ border: "1px solid var(--border)" }}>
              {side.groups.length === 0 ? (
                <p className="text-[12px] px-3 py-2.5" style={{ color: "var(--text-4)" }}>No ledger activity in this window.</p>
              ) : (
                side.groups.map((g, i) => (
                  <ExpenseGroupRow key={g.name ?? "__direct__"} group={g} label={groupLabel(g, label)} first={i === 0} />
                ))
              )}
            </div>
          </div>
        ))}
        <p className="text-[11px]" style={{ color: "var(--text-4)" }}>
          Grouped exactly as Tally&apos;s P&L: each heading is the group directly under the primary — tap it to see its ledgers. Negative amounts are net recoveries (e.g. write-backs).
        </p>
      </div>
    </ReportView>
  );
}

/* One collapsible group of the Expense tree: header row (chevron + name +
   ledger count + subtotal) that slides its ledger list open on tap. */
function ExpenseGroupRow({ group, label, first }: { group: ExpenseTreeGroup; label: string; first: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={first ? undefined : { borderTop: "1px solid var(--border)" }}>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full flex items-center gap-2 px-3 py-2.5 cursor-pointer transition-colors hover:[background-color:var(--bg-secondary)] text-left"
        style={{ background: open ? "var(--bg-secondary)" : "transparent" }}
      >
        <ChevronRight
          size={14}
          className="flex-shrink-0 transition-transform duration-200"
          style={{ transform: open ? "rotate(90deg)" : "none", color: "var(--text-4)" }}
        />
        <p className="flex-1 min-w-0 text-[12.5px] font-semibold truncate" style={{ color: "var(--text-1)" }}>{label}</p>
        <span className="flex-shrink-0 text-[11px] px-1.5 py-0.5 rounded-full" style={{ color: "var(--text-3)", background: "var(--bg-secondary)" }}>
          {group.ledgers.length} ledger{group.ledgers.length === 1 ? "" : "s"}
        </span>
        <p className="flex-shrink-0 text-[12.5px] font-bold font-mono" style={{ color: "var(--text-1)" }}>{cmoney(group.total)}</p>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18, ease: "easeInOut" }}
            className="overflow-hidden"
          >
            <div className="py-1" style={{ borderTop: "1px solid var(--border)" }}>
              {group.ledgers.map((l) => (
                <div key={l.name} className="flex items-baseline justify-between gap-3 pl-9 pr-3 py-1">
                  <p className="min-w-0 flex-1 text-[12px] truncate" style={{ color: "var(--text-2)" }}>
                    {l.name}
                    <span style={{ color: "var(--text-4)" }}> · {l.txns} txn{l.txns === 1 ? "" : "s"}</span>
                  </p>
                  <p className="flex-shrink-0 text-[12px] font-mono" style={{ color: l.amount < 0 ? "var(--green)" : "var(--text-1)" }}>
                    {cmoney(l.amount)}
                  </p>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function StockLive({ rep }: { rep: ReportsData }) {
  const company = useCompany().current?.name ?? "Your company";
  const { data } = useInventoryData();
  if (!data) return <NaPanel title="Stock not available" reason="The inventory functions returned no rows for this company." />;
  const dead = data.dead.items.slice(0, 25);
  const doc = mkDoc("stock", "Stock & Slow-Moving", rep, company, [
    { label: "Stock value", value: cmoney(data.sumItemValue) },
    { label: "SKUs", value: String(data.totalSkus) },
    { label: "Out of stock", value: String(data.outOfStock) },
    { label: "Dead / slow", value: `${data.dead.count} · ${cmoney(data.dead.totalValue)}` },
  ], [
    {
      name: "Stock position",
      columns: ["Line", "Value"],
      rows: [
        ["Closing stock value", cmoney(data.sumItemValue)],
        ["Books closing (signed)", cmoney(data.booksClosing)],
        ["SKUs in stock", String(data.inStock)],
        ["Low stock", String(data.lowStock)],
        ["Out of stock", String(data.outOfStock)],
      ],
    },
    {
      name: `Slow-moving / dead stock (${data.dead.count})`,
      columns: ["Item", "Qty", "Value"],
      rows: dead.map((it) => [it.name, it.qty, cmoney(it.value)]),
      note: "Dead = positive qty with no sale on record / no monthly movement.",
    },
  ]);
  return <ReportView doc={doc} rep={rep} />;
}

/** Deferred reports — gateway access not available on this client. No mock data. */
function ComingSoonPanel({ title, reason }: { title: string; reason: string }) {
  return (
    <div className="space-y-4 py-2">
      <NaPanel title={title} reason={reason} />
    </div>
  );
}

/* Top Selling Product / Top Selling Customers — ranked tables over the
   report window, from the same fns the Sales screen uses:
   get_product_sales_metrics / get_top_customers_by_sales (both take
   p_start_date/p_end_date, so the period dropdown applies). The table body
   is ReportView's own section renderer, so CSV/PDF export matches 1:1. */
function TopSellersLive({ rep, cid, kind }: { rep: ReportsData; cid: number; kind: "products" | "customers" }) {
  const company = useCompany().current?.name ?? "Your company";
  const reqKey = `${kind}|${cid}|${rep.windowFrom ?? ""}|${rep.windowTo ?? ""}`;
  const [res, setRes] = useState<{ key: string; customers?: TopCustomerReportRow[]; products?: TopProductReportRow[]; err?: string } | null>(null);
  useEffect(() => {
    if (!cid) return;
    let alive = true;
    const p =
      kind === "customers"
        ? fetchTopCustomersReport(cid, rep.windowFrom, rep.windowTo).then((customers) => ({ key: reqKey, customers }))
        : fetchTopProductsReport(cid, rep.windowFrom, rep.windowTo).then((products) => ({ key: reqKey, products }));
    p.then((r) => { if (alive) setRes(r); })
      .catch((e) => { if (alive) setRes({ key: reqKey, err: e instanceof Error ? e.message : "sales metrics failed" }); });
    return () => { alive = false; };
  }, [cid, rep.windowFrom, rep.windowTo, kind, reqKey]);

  const current = res?.key === reqKey ? res : null;
  if (current?.err) return <NaPanel title={kind === "customers" ? "Top customers not available" : "Top products not available"} reason={current.err} />;
  if (!current) return <LoadingPreview />;

  if (kind === "customers") {
    const rows = current.customers ?? [];
    if (!rows.length) return <NaPanel title="No customer sales in this window" reason="get_top_customers_by_sales returned no rows for the selected period." />;
    const total = rows.reduce((s, r) => s + r.total_sales, 0);
    const doc = mkDoc("top_customers", "Top Selling Customers", rep, company, [
      { label: "Customers shown", value: String(rows.length) },
      { label: "Sales (top set)", value: cmoney(total) },
      { label: "#1 customer", value: rows[0].party_name.length > 18 ? `${rows[0].party_name.slice(0, 17)}…` : rows[0].party_name },
      { label: "#1 share of set", value: pct(total > 0 ? (rows[0].total_sales / total) * 100 : 0) },
    ], [
      {
        name: "Top customers by sales",
        columns: ["#", "Customer", "Sales", "Invoices", "Avg invoice", "Last sale"],
        rows: rows.map((r, i) => [i + 1, r.party_name, cmoney(r.total_sales), r.invoice_count, cmoney(r.avg_invoice_value), r.last_sale_date ?? "—"]),
        note: "Ranked by sales value in the selected period · share % is of the customers shown, not all sales.",
      },
    ]);
    return <ReportView doc={doc} rep={rep} />;
  }

  const rows = current.products ?? [];
  if (!rows.length) return <NaPanel title="No product sales in this window" reason="get_product_sales_metrics returned no rows for the selected period." />;
  const total = rows.reduce((s, r) => s + r.revenue, 0);
  const doc = mkDoc("top_products", "Top Selling Product", rep, company, [
    { label: "Products shown", value: String(rows.length) },
    { label: "Revenue (top set)", value: cmoney(total) },
    { label: "#1 product", value: rows[0].name.length > 18 ? `${rows[0].name.slice(0, 17)}…` : rows[0].name },
    { label: "#1 share of set", value: pct(total > 0 ? (rows[0].revenue / total) * 100 : 0) },
  ], [
    {
      name: "Top products by revenue",
      columns: ["#", "Product", "Revenue", "Units sold", "Margin"],
      rows: rows.map((r, i) => [
        i + 1, r.name, cmoney(r.revenue), r.units_sold,
        // margin honesty: only when the fn vouches for it
        r.has_accurate_margin && r.margin != null ? cmoney(r.margin) : "—",
      ]),
      note: "Ranked by revenue in the selected period · margin shows only where the books carry accurate cost data.",
    },
  ]);
  return <ReportView doc={doc} rep={rep} />;
}

/* ── Unified report catalogue ──────────────────────────────────────────
   ONE ordered list of every report the section offers. The two Tally
   statements (P&L, Balance Sheet) lead and are first-class members of the
   same set as the rest; the gateway-gated ones trail as disabled "coming
   soon" entries. No emoji — `kind` decides how the selected report renders
   (statement view vs ReportView), `status` gates selectability. */
type ReportStatus = "live" | "soon";
type ReportKind = "statement" | "rich";
interface ReportTemplate {
  id: string;
  name: string;
  kind: ReportKind;
  status: ReportStatus;
}
const REPORT_TEMPLATES: ReportTemplate[] = [
  { id: "profit_and_loss", name: "Profit & Loss", kind: "statement", status: "live" },
  { id: "balance_sheet", name: "Balance Sheet", kind: "statement", status: "live" },
  { id: "ledger", name: "Ledger Report", kind: "rich", status: "live" },
  { id: "sales_profit", name: "Expense", kind: "rich", status: "live" },
  { id: "top_products", name: "Top Selling Product", kind: "rich", status: "live" },
  { id: "top_customers", name: "Top Selling Customers", kind: "rich", status: "live" },
  { id: "stock", name: "Stock & Slow-Moving", kind: "rich", status: "live" },
];

/* ── Ledger Report: the same searchable, AJAX-paginated ledger list + detail
   as the standalone Ledger Report menu. Both render <LedgerReportBody/>, which
   calls get_company_ledgers (paged) and get_ledger_transactions (detail) for
   the active company — no snapshot-line approximation. ── */
function LedgerReportLive() {
  return (
    <div className="space-y-4">
      <div className="text-center py-5 border-b" style={{ borderColor: "var(--border)" }}>
        <p className="text-xs uppercase tracking-widest mb-2" style={{ color: "var(--text-4)" }}>Ledger Report</p>
        <span className="inline-flex items-center gap-1 text-[12px] font-bold px-2 py-0.5 rounded-full" style={{ color: "var(--green)", background: "var(--green-bg)" }}>
          <Radio size={9} /> Live from your Tally
        </span>
        <p className="text-xs mt-2" style={{ color: "var(--text-3)" }}>Search a ledger, then view its opening balance, vouchers and closing balance.</p>
      </div>
      <LedgerReportBody />
    </div>
  );
}

function renderMoreReport(id: string, rep: ReportsData, ctx: { cid: number; company: string; window: ReportWindow }): ReactNode {
  switch (id) {
    case "ledger": return <LedgerReportLive />;
    case "receivables": return <ReceivablesLive rep={rep} />;
    case "payables": return <PayablesAgeingLive rep={rep} />;
    case "daily_cash": return <DailyCashLive rep={rep} />;
    case "pnl": return <PnLLive rep={rep} />;
    case "sales_profit": return <ExpenseLive rep={rep} cid={ctx.cid} />;
    case "top_products": return <TopSellersLive rep={rep} cid={ctx.cid} kind="products" />;
    case "top_customers": return <TopSellersLive rep={rep} cid={ctx.cid} kind="customers" />;
    case "stock": return <StockLive rep={rep} />;
    case "bank":
      return <ComingSoonPanel title="Bank Balances — coming soon" reason="Per-bank closing balances need gateway access that isn't enabled on this client yet. No mock numbers are shown until the bank-ledger function is connected." />;
    case "tds":
      return <ComingSoonPanel title="TDS Liability — coming soon" reason="TDS ledgers need gateway access that isn't enabled on this client yet. No mock numbers are shown until the TDS function is connected." />;
    case "gst":
      return <ComingSoonPanel title="GST Summary — coming soon" reason="GST bifurcation needs gateway access that isn't enabled on this client yet. No mock numbers are shown until the GST function is connected." />;
    default: return null;
  }
}

/* ── Statement panel: P&L / Balance Sheet rendered inside the SAME white
   card + header + export toolbar as every other report, so the section reads
   as one module. The T-format statement view sits where a ReportView's body
   would. ── */
function StatementPanel({
  mod,
  periodLabel,
  onDrillLedger,
}: {
  mod: ReturnType<typeof useReportsModule>;
  periodLabel: string;
  onDrillLedger?: DrillLedger;
}) {
  const company = useCompany().current?.name ?? "Your company";
  const tab = mod.report;
  const selectedPeriod = mod.periods.find((p) => p.key === mod.selectedKey);
  const pTo = capToday(mod.header?.periodTo ?? selectedPeriod?.to);
  const isBs = tab === "balance_sheet";
  const title = isBs ? "Balance Sheet" : "Profit & Loss";
  const when = isBs ? (fmtDate(pTo) ? `As at ${fmtDate(pTo)}` : periodLabel) : periodLabel;

  if (mod.loading) return <LoadingPreview />;
  if (mod.error) return <NaPanel title={`${title} unavailable`} reason={mod.error} />;
  if (!mod.available || !mod.groups || !mod.header) {
    return (
      <NaPanel
        title={`No ${title}`}
        reason={
          isBs
            ? `No Balance Sheet for ${selectedPeriod?.label ?? "this period"} yet — run a sync from the desktop app.`
            : `No Profit & Loss activity for ${selectedPeriod?.label ?? "this period"}.`
        }
      />
    );
  }

  const doc = isBs
    ? bsDoc(mod.groups, mod.header, company, when)
    : pnlDoc(mod.groups, mod.header, company, when);

  return (
    <div className="space-y-5">
      <div className="text-center py-5 border-b" style={{ borderColor: "var(--border)" }}>
        <p className="text-xs uppercase tracking-widest mb-2" style={{ color: "var(--text-3)" }}>{title}</p>
        <span
          className="inline-flex items-center gap-1 text-[12px] font-bold px-2 py-0.5 rounded-full"
          style={{ color: "var(--green)", background: "var(--green-bg)" }}
        >
          <Radio size={9} /> Tally&apos;s own computed report
        </span>
        <p className="text-xs mt-2" style={{ color: "var(--text-3)" }}>{when}</p>
      </div>
      <ReportToolbar doc={doc} />
      {/* statement view (uses the app theme tokens, inside the white card) */}
      <div className="riko-statement">
        {isBs ? (
          <BsView groups={mod.groups} header={mod.header} onDrillLedger={onDrillLedger} />
        ) : (
          <PnlView groups={mod.groups} header={mod.header} onDrillLedger={onDrillLedger} />
        )}
      </div>
    </div>
  );
}

export function ReportsScreen() {
  const mod = useReportsModule();
  const cid = useLiveCompany();
  const companyName = useCompany().current?.name ?? "Your company";
  const companyId = useCompany().current?.id;
  // ONE selector drives the whole section: the selected report id.
  const [selectedReport, setSelectedReport] = useState<string>("profit_and_loss");
  // Ledger drill (a P&L / Balance Sheet ledger line was tapped).
  const [ledgerDrill, setLedgerDrill] = useState<{ name: string; closing: number } | null>(null);
  const template = REPORT_TEMPLATES.find((t) => t.id === selectedReport) ?? REPORT_TEMPLATES[0];
  const isStatement = template.kind === "statement";
  // Point-in-time reports (ageing, stock, bank) are an "as of today" snapshot —
  // their RPCs take no date range, so no period control is shown for them.
  const isPointInTime = POINT_IN_TIME.has(selectedReport);

  // FY picker for non-statement reports. We hold the pick in LOCAL state (NOT
  // the dashboard store) so the data layer stays decoupled — DashboardDateRange
  // fires onPick with the default FY on mount, so fyWindow self-seeds.
  const [fyWindow, setFyWindow] = useState<{ label: string; from: string; to: string } | null>(null);
  // FY options present in the books, fetched on mount + when the company changes.
  const [periods, setPeriods] = useState<DashboardPeriod[] | null>(null);
  useEffect(() => {
    let alive = true;
    setPeriods(null);
    fetchDashboardPeriods()
      .then((r) => { if (alive) setPeriods(r?.periods ?? []); })
      .catch(() => { if (alive) setPeriods([]); });
    return () => { alive = false; };
  }, [companyId]);

  // The statement PERIOD (from/to) drives the statements (via
  // useReportsModule.selectedKey) and, when a statement is active, the rich reports.
  const selectedPeriod = mod.periods.find((p) => p.key === mod.selectedKey);
  const periodLabel = selectedPeriod?.label ?? "This Year";
  // Every period now carries a window (snapshot dates, else computed), so the
  // rich reports always refetch for the selected period. Compute as a last-
  // resort guard in case the period list hasn't populated yet.
  const win =
    selectedPeriod?.from && selectedPeriod?.to
      ? { from: selectedPeriod.from, to: selectedPeriod.to }
      : computePeriodWindow(mod.selectedKey as PeriodKey);
  const statementWindow = { label: mod.selectedKey, from: win.from, to: win.to };

  // The window that feeds the NON-statement reports (rich + ledger). Statements
  // use the 5-period select; everything else follows the FY picker (fyWindow),
  // falling back to the default-period window until onPick seeds fyWindow.
  const fallbackFy = computePeriodWindow(DEFAULT_PERIOD);
  const reportWindow = isStatement
    ? statementWindow
    : fyWindow ?? { label: "This Year", from: fallbackFy.from, to: fallbackFy.to };
  const rep = useReportsData(reportWindow);

  // When the active report is a statement, keep useReportsModule pointed at it
  // so its snapshot (P&L vs Balance Sheet) loads.
  useEffect(() => {
    if (isStatement && mod.report !== selectedReport) {
      mod.setReport(selectedReport as "profit_and_loss" | "balance_sheet");
    }
  }, [isStatement, selectedReport, mod]);

  const pFrom = mod.header?.periodFrom ?? selectedPeriod?.from;
  const pTo = capToday(mod.header?.periodTo ?? selectedPeriod?.to);
  const when = isStatement
    ? selectedReport === "balance_sheet"
      ? fmtDate(pTo) ? `as at ${fmtDate(pTo)}` : ""
      : fmtRange(pFrom, pTo)
    : fmtRange(reportWindow.from, capToday(reportWindow.to));

  const controlStyle = {
    background: "var(--bg-secondary)",
    border: "1px solid var(--border)",
    color: "var(--text-2)",
    fontWeight: 600,
  } as const;

  return (
    <div className="max-w-5xl mx-auto px-4 py-5">
      <div className="flex items-center gap-2 mb-1">
        <FileText size={20} style={{ color: "var(--green)" }} />
        <h1 className="text-xl" style={{ fontWeight: 800, color: "var(--text-1)" }}>
          Reports
        </h1>
      </div>
      <p className="text-sm mb-4" style={{ color: "var(--text-3)" }}>
        {template.name}, straight from Tally{when ? ` · ${when}` : ""}.
      </p>

      {/* unified controls: ONE report selector + ONE period picker */}
      <div className="flex flex-wrap items-center gap-2 mb-5">
        <label className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--text-4)" }}>Report</span>
          <select
            data-testid="report-select"
            value={selectedReport}
            onChange={(e) => setSelectedReport(e.target.value)}
            className="text-base px-3 py-2 rounded-lg cursor-pointer"
            style={controlStyle}
          >
            {REPORT_TEMPLATES.map((t) => (
              <option key={t.id} value={t.id} disabled={t.status === "soon"}>
                {t.name}{t.status === "soon" ? " — coming soon" : ""}
              </option>
            ))}
          </select>
        </label>

        {/* The Ledger Report has its own per-ledger period filter (inside the
            detail view), so the top-level period picker is hidden for it. */}
        {!isPointInTime && selectedReport !== "ledger" && (
        <label className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--text-4)" }}>Period</span>
          {isStatement ? (
            <select
              value={mod.selectedKey}
              onChange={(e) => mod.setSelectedKey(e.target.value)}
              className="text-base px-3 py-2 rounded-lg cursor-pointer"
              style={controlStyle}
            >
              {mod.periods.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
            </select>
          ) : periods && periods.length > 0 ? (
            <DashboardDateRange key={companyId} periods={periods} onPick={(p) => setFyWindow(p)} />
          ) : (
            // periods still loading / none in books → fall back to the 5-period select.
            <select
              value={mod.selectedKey}
              onChange={(e) => mod.setSelectedKey(e.target.value)}
              className="text-base px-3 py-2 rounded-lg cursor-pointer"
              style={controlStyle}
            >
              {mod.periods.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
            </select>
          )}
        </label>
        )}
      </div>

      {/* non-live (demo) mode */}
      {mod.isLive === false && <Empty text="Reports are available on live data only." />}

      {/* ONE consistent container for EVERY report */}
      {mod.isLive && (
        <motion.div
          key={selectedReport}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25 }}
          className="rounded-xl p-4 sm:p-6 shadow-lg"
          style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", color: "var(--text-1)" }}
        >
          {isStatement ? (
            <StatementPanel
              mod={mod}
              periodLabel={periodLabel}
              onDrillLedger={(name, closing) => setLedgerDrill({ name, closing })}
            />
          ) : selectedReport === "ledger" ? (
            // The Ledger Report has its own source (get_company_ledgers /
            // get_ledger_transactions via LedgerReportBody) — don't gate it on
            // the rich-extras (rep) loading state.
            renderMoreReport(selectedReport, rep, { cid, company: companyName, window: reportWindow })
          ) : rep.loading ? (
            <LoadingPreview />
          ) : (
            renderMoreReport(selectedReport, rep, { cid, company: companyName, window: reportWindow })
          )}
        </motion.div>
      )}

      {/* Ledger drill-down sheet (opened from a statement ledger line) */}
      <LedgerDrillSheet
        open={!!ledgerDrill}
        onClose={() => setLedgerDrill(null)}
        cid={cid}
        ledgerName={ledgerDrill?.name ?? null}
        window={reportWindow}
        closing={ledgerDrill?.closing ?? 0}
        company={companyName}
      />

      <p className="mt-6 text-xs leading-relaxed" style={{ color: "var(--text-4)" }}>
        Figures are Tally&apos;s own computed reports, synced by the desktop connector. Tap any group in a statement to see its ledgers, then any ledger to see its transactions.
      </p>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-2 rounded-xl px-4 py-10 justify-center text-sm" style={{ border: "1px dashed var(--border)", color: "var(--text-4)" }}>
      <AlertCircle size={18} />
      <span>{text}</span>
    </div>
  );
}
