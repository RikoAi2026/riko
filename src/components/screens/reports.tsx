"use client";

/* Reports module — Tally's computed Profit & Loss and Balance Sheet.
   Tally-style side-by-side layout: P&L = Expenses | Income, Balance Sheet =
   Liabilities | Assets, with the balancing figure (Net Profit/Loss, or the
   books Difference) on the shorter side so both columns total the same.
   Five periods (This Month / Last Month / This Quarter / This Year / Last
   Year), default This Year. Each group expands to its ledger lines. */

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ChevronRight, ChevronDown, FileText, AlertCircle, Loader2 } from "lucide-react";
import { formatINR } from "@/lib/data";
import { useReportsModule, type ReportGroup, type ReportHeader } from "@/lib/reports-live";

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

/* ── one expandable group: header row + (on click) its ledger lines ── */
function GroupRow({ entry, accent }: { entry: ColEntry; accent?: string }) {
  const [open, setOpen] = useState(false);
  const hasLines = entry.lines.length > 0;
  return (
    <>
      <tr onClick={() => hasLines && setOpen((o) => !o)} style={{ cursor: hasLines ? "pointer" : "default" }}>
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
          entry.lines.map((l, i) => (
            <motion.tr key={`${l.name}-${i}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <td className="py-1 pl-10 pr-2 text-[13px]" style={{ color: "var(--text-3)" }}>
                {l.name}
              </td>
              <td className="py-1 pr-3 text-right text-[13px] tabular-nums whitespace-nowrap" style={{ color: "var(--text-3)" }}>
                {money(l.value)}
              </td>
            </motion.tr>
          ))}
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
}: {
  title: string;
  entries: ColEntry[];
  accent?: string;
  balancing?: BalancingRow;
  total: number;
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
            <GroupRow key={e.name} entry={e} accent={accent} />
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

/* ── Profit & Loss (Expenses | Income) ── */
function PnlView({ groups, header }: { groups: ReportGroup[]; header: ReportHeader }) {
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
      <div className="grid grid-cols-2 gap-3">
        <StatementColumn
          title="Expenses"
          entries={toEntries(expense)}
          accent="var(--red)"
          balancing={showNet && net >= 0 ? { label: "Net Profit", value: net } : undefined}
          total={grand}
        />
        <StatementColumn
          title="Income"
          entries={toEntries(income)}
          balancing={showNet && net < 0 ? { label: "Net Loss", value: -net } : undefined}
          total={grand}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <SummaryStat label="Gross Profit" value={header.grossProfit ?? 0} />
        <SummaryStat label="Net Profit" value={header.netProfit ?? net} highlight />
      </div>
    </div>
  );
}

/* ── Balance Sheet (Liabilities | Assets) ── */
function BsView({ groups, header }: { groups: ReportGroup[]; header: ReportHeader }) {
  const liab = groups.filter((g) => g.side === "liability");
  const asset = groups.filter((g) => g.side === "asset");
  const totalLiab = header.totalLiabilities ?? liab.reduce((s, g) => s + g.display, 0);
  const totalAsset = header.totalAssets ?? asset.reduce((s, g) => s + g.display, 0);
  const diff = header.difference ?? totalAsset - totalLiab;
  const grand = Math.max(totalLiab, totalAsset);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <StatementColumn
          title="Liabilities"
          entries={toEntries(liab)}
          balancing={diff > 0 ? { label: "Difference in Books", value: diff, italic: true } : undefined}
          total={grand}
        />
        <StatementColumn
          title="Assets"
          entries={toEntries(asset)}
          balancing={diff < 0 ? { label: "Difference in Books", value: -diff, italic: true } : undefined}
          total={grand}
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

export function ReportsScreen() {
  const rep = useReportsModule();
  const tab = rep.report;
  const selectedPeriod = rep.periods.find((p) => p.key === rep.selectedKey);
  const pFrom = rep.header?.periodFrom ?? selectedPeriod?.from;
  const pTo = capToday(rep.header?.periodTo ?? selectedPeriod?.to);
  const isBs = tab === "balance_sheet";
  // Balance Sheet is a point-in-time statement → "as at <date>"; P&L is for a period → a range.
  const when = isBs ? (fmtDate(pTo) ? `as at ${fmtDate(pTo)}` : "") : fmtRange(pFrom, pTo);
  const reportTitle = isBs ? "Balance Sheet" : "Profit & Loss";

  return (
    <div className="max-w-5xl mx-auto px-4 py-5">
      <div className="flex items-center gap-2 mb-1">
        <FileText size={20} style={{ color: "var(--green)" }} />
        <h1 className="text-xl" style={{ fontWeight: 800, color: "var(--text-1)" }}>
          Reports
        </h1>
      </div>
      <p className="text-[13px] mb-4" style={{ color: "var(--text-4)" }}>
        {reportTitle}, straight from Tally{when ? ` · ${when}` : ""}.
      </p>

      {/* controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="inline-flex rounded-lg p-0.5" style={{ background: "var(--bg-hover)", border: "1px solid var(--border)" }}>
          {(
            [
              ["profit_and_loss", "Profit & Loss"],
              ["balance_sheet", "Balance Sheet"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => rep.setReport(key)}
              className="px-3.5 py-1.5 rounded-md text-[13px] transition-colors cursor-pointer"
              style={{ background: tab === key ? "var(--green)" : "transparent", color: tab === key ? "#fff" : "var(--text-3)", fontWeight: 600 }}
            >
              {label}
            </button>
          ))}
        </div>

        <select
          value={rep.selectedKey}
          onChange={(e) => rep.setSelectedKey(e.target.value)}
          className="px-3 py-1.5 rounded-lg text-[13px] cursor-pointer"
          style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)", color: "var(--text-2)", fontWeight: 600 }}
        >
          {rep.periods.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>
      </div>

      {/* states */}
      {rep.isLive === false && <Empty text="Reports are available on live data only." />}
      {rep.isLive && rep.loading && (
        <div className="flex items-center gap-2 py-16 justify-center" style={{ color: "var(--text-4)" }}>
          <Loader2 size={18} className="animate-spin" />
          <span className="text-sm">Loading {tab === "profit_and_loss" ? "Profit & Loss" : "Balance Sheet"}…</span>
        </div>
      )}
      {rep.isLive && !rep.loading && rep.error && <Empty text={rep.error} />}
      {rep.isLive && !rep.loading && !rep.error && !rep.available && (
        <Empty
          text={
            tab === "profit_and_loss"
              ? `No Profit & Loss activity for ${selectedPeriod?.label ?? "this period"}.`
              : `No Balance Sheet for ${selectedPeriod?.label ?? "this period"} yet — run a sync from the desktop app.`
          }
        />
      )}

      {/* statements */}
      {rep.isLive && !rep.loading && !rep.error && rep.available && rep.groups && rep.header && (
        <>
          {tab === "profit_and_loss" && <PnlView groups={rep.groups} header={rep.header} />}
          {tab === "balance_sheet" && <BsView groups={rep.groups} header={rep.header} />}
        </>
      )}

      <p className="mt-6 text-[11px] leading-relaxed" style={{ color: "var(--text-4)" }}>
        Figures are Tally&apos;s own computed reports, synced by the desktop connector. Tap any group to see its ledgers.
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
