"use client";

/* Reports module — Profit & Loss and Balance Sheet, per financial year.
   Tally-style side-by-side layout: P&L = Expenses | Income, Balance Sheet =
   Liabilities | Assets. The balancing figure (Net Profit/Loss, or the books
   Difference) sits on the shorter side so both columns total the same.
   Five periods (the 5 most recent FYs) via a selector; default "This Year".
   Each section is expandable to its ledger lines. */

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ChevronRight, ChevronDown, FileText, AlertCircle, Loader2 } from "lucide-react";
import { formatINR } from "@/lib/data";
import {
  useReportsModule,
  type StatementGroup,
  type PnlData,
  type BsData,
} from "@/lib/reports-live";

const money = (v: number | null | undefined) =>
  v == null ? "—" : formatINR(v, { raw: true });
const pct = (v: number | null | undefined) =>
  v == null ? "—" : `${v >= 0 ? "" : "-"}${Math.abs(v).toFixed(1)}%`;

interface BalancingRow {
  label: string;
  value: number;
  italic?: boolean;
}

/* ── one expandable section: header row + (on click) its ledger lines ── */
function SectionRows({ group, accent }: { group: StatementGroup; accent?: string }) {
  const [open, setOpen] = useState(false);
  const hasLines = group.lines.length > 0;
  return (
    <>
      <tr
        onClick={() => hasLines && setOpen((o) => !o)}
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
            <span style={{ color: "var(--text-2)", fontWeight: 500 }}>{group.label}</span>
          </span>
        </td>
        <td
          className="py-2 pr-3 text-right tabular-nums align-top whitespace-nowrap"
          style={{ color: accent ?? "var(--text-1)", fontWeight: 600, borderTop: "1px solid var(--border)" }}
        >
          {money(group.total)}
        </td>
      </tr>
      <AnimatePresence initial={false}>
        {open &&
          group.lines.map((l) => (
            <motion.tr key={l.name} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <td className="py-1 pl-10 pr-2 text-[13px]" style={{ color: "var(--text-3)" }}>
                {l.name}
              </td>
              <td
                className="py-1 pr-3 text-right text-[13px] tabular-nums whitespace-nowrap"
                style={{ color: "var(--text-3)" }}
              >
                {money(l.amount)}
              </td>
            </motion.tr>
          ))}
      </AnimatePresence>
    </>
  );
}

/* ── one side of a Tally-style statement (a card with its groups + total) ── */
function StatementColumn({
  title,
  groups,
  accent,
  balancing,
  total,
}: {
  title: string;
  groups: StatementGroup[];
  accent?: string;
  balancing?: BalancingRow;
  total: number;
}) {
  return (
    <div
      className="rounded-xl overflow-hidden flex flex-col"
      style={{ border: "1px solid var(--border)", background: "var(--bg-secondary)" }}
    >
      <div
        className="px-3 py-2 text-[13px] uppercase tracking-wide"
        style={{ color: "var(--text-3)", fontWeight: 700, borderBottom: "1px solid var(--border)" }}
      >
        {title}
      </div>
      <table className="w-full text-sm flex-1">
        <tbody>
          {groups.map((g) => (
            <SectionRows key={g.key} group={g} accent={accent} />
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

/* ── Profit & Loss (Expenses | Income, Tally T-format) ── */
function PnlView({ p }: { p: PnlData }) {
  const totalIncome = p.revenue + p.otherIncome;
  const totalExpense = p.cogs + p.indirectExpenses;
  const profit = p.netProfit; // = totalIncome − totalExpense
  const colTotal = Math.max(totalIncome, totalExpense);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <StatementColumn
          title="Expenses"
          groups={p.expenseGroups}
          accent="var(--red)"
          balancing={profit > 0 ? { label: "Net Profit", value: profit } : undefined}
          total={colTotal}
        />
        <StatementColumn
          title="Income"
          groups={p.incomeGroups}
          balancing={profit < 0 ? { label: "Net Loss", value: -profit } : undefined}
          total={colTotal}
        />
      </div>

      {/* margin summary strip */}
      <div className="grid grid-cols-2 gap-3">
        <SummaryStat label="Gross Profit" value={p.grossProfit} sub={`Margin ${pct(p.grossMarginPct)}`} />
        <SummaryStat label="Net Profit" value={p.netProfit} sub={`Margin ${pct(p.netMarginPct)}`} highlight />
      </div>
    </div>
  );
}

/* ── Balance Sheet (Liabilities | Assets, Tally format) ── */
function BsView({ b }: { b: BsData }) {
  const diff = b.difference; // assets − liabilities
  const grand = Math.max(b.assetsTotal, b.liabilitiesTotal);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <StatementColumn
          title="Liabilities"
          groups={b.liabilities}
          balancing={diff > 0 ? { label: "Difference in Books", value: diff, italic: true } : undefined}
          total={grand}
        />
        <StatementColumn
          title="Assets"
          groups={b.assets}
          balancing={diff < 0 ? { label: "Difference in Books", value: -diff, italic: true } : undefined}
          total={grand}
        />
      </div>
      {Math.abs(diff) >= 1 && (
        <div className="flex items-start gap-2 px-1 text-[12px]" style={{ color: "var(--text-4)" }}>
          <AlertCircle size={13} className="mt-0.5 shrink-0" />
          <span>
            Books carry a {money(Math.abs(diff))} difference (unbalanced/opening entries in the
            source data) — shown as a balancing line, as Tally does.
          </span>
        </div>
      )}
    </div>
  );
}

function SummaryStat({
  label,
  value,
  sub,
  highlight,
}: {
  label: string;
  value: number;
  sub: string;
  highlight?: boolean;
}) {
  return (
    <div
      className="rounded-xl px-4 py-3"
      style={{
        border: "1px solid var(--border)",
        background: highlight ? "color-mix(in srgb, var(--green) 8%, transparent)" : "var(--bg-secondary)",
      }}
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
      <div className="text-[12px]" style={{ color: "var(--text-4)" }}>
        {sub}
      </div>
    </div>
  );
}

export function ReportsScreen() {
  const rep = useReportsModule();
  const [tab, setTab] = useState<"pnl" | "bs">("pnl");

  const selectedLabel = rep.periods.find((p) => p.key === rep.selectedKey)?.label ?? "";

  return (
    <div className="max-w-5xl mx-auto px-4 py-5">
      {/* header */}
      <div className="flex items-center gap-2 mb-1">
        <FileText size={20} style={{ color: "var(--green)" }} />
        <h1 className="text-xl" style={{ fontWeight: 800, color: "var(--text-1)" }}>
          Reports
        </h1>
      </div>
      <p className="text-[13px] mb-4" style={{ color: "var(--text-4)" }}>
        Profit &amp; Loss and Balance Sheet, computed live for the selected financial year.
      </p>

      {/* controls: tabs + period selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div
          className="inline-flex rounded-lg p-0.5"
          style={{ background: "var(--bg-hover)", border: "1px solid var(--border)" }}
        >
          {(
            [
              ["pnl", "Profit & Loss"],
              ["bs", "Balance Sheet"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className="px-3.5 py-1.5 rounded-md text-[13px] transition-colors cursor-pointer"
              style={{
                background: tab === key ? "var(--green)" : "transparent",
                color: tab === key ? "#fff" : "var(--text-3)",
                fontWeight: 600,
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <select
          value={rep.selectedKey ?? ""}
          onChange={(e) => rep.setSelectedKey(e.target.value)}
          disabled={!rep.periods.length}
          className="px-3 py-1.5 rounded-lg text-[13px] cursor-pointer"
          style={{
            background: "var(--bg-secondary)",
            border: "1px solid var(--border)",
            color: "var(--text-2)",
            fontWeight: 600,
          }}
        >
          {rep.periods.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>
      </div>

      {/* states */}
      {rep.isLive === false && (
        <Empty icon={<AlertCircle size={18} />} text="Reports are available on live data only." />
      )}
      {rep.isLive && (rep.periodsLoading || rep.loading) && (
        <div className="flex items-center gap-2 py-16 justify-center" style={{ color: "var(--text-4)" }}>
          <Loader2 size={18} className="animate-spin" />
          <span className="text-sm">
            Computing {tab === "pnl" ? "Profit & Loss" : "Balance Sheet"} for {selectedLabel}…
          </span>
        </div>
      )}
      {rep.isLive && !rep.loading && !rep.periodsLoading && rep.error && (
        <Empty icon={<AlertCircle size={18} />} text={rep.error} />
      )}
      {rep.isLive && !rep.loading && !rep.periodsLoading && !rep.error && !rep.periods.length && (
        <Empty icon={<AlertCircle size={18} />} text="No financial years found in this company's data." />
      )}

      {/* statements */}
      {rep.isLive && !rep.loading && !rep.error && (
        <>
          {tab === "pnl" && rep.pnl && <PnlView p={rep.pnl} />}
          {tab === "bs" && rep.bs && <BsView b={rep.bs} />}
        </>
      )}

      <p className="mt-6 text-[11px] leading-relaxed" style={{ color: "var(--text-4)" }}>
        Figures are computed from your vouchers for {selectedLabel || "the selected period"} (P&amp;L
        over the year; Balance Sheet as at 31 Mar). Tap any section to see its ledgers.
      </p>
    </div>
  );
}

function Empty({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div
      className="flex items-center gap-2 rounded-xl px-4 py-10 justify-center text-sm"
      style={{ border: "1px dashed var(--border)", color: "var(--text-4)" }}
    >
      {icon}
      <span>{text}</span>
    </div>
  );
}
