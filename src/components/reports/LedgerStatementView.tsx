"use client";

/* ═══════════════════════════════════════════════════════════════
   LedgerStatementView — the ONE shared ledger statement, reused by
   both drill paths:
     1. P&L / Balance Sheet ledger line → LedgerDrillSheet → here.
     2. The first-class "Ledger Report" (pick a ledger) → here inline.

   Renders the ledger's transactions with a running balance, a real
   download/share toolbar (builds a ReportDoc directly), and drills
   each transaction down to the verifiable Dr/Cr VoucherDetailSheet.
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import { Loader2, AlertTriangle, ChevronRight } from "lucide-react";
import { useLedgerStatement } from "@/lib/ledger-statement-live";
import { VoucherDetailSheet } from "@/components/ui/voucher-detail-sheet";
import { type ReportDoc } from "@/lib/report-export";
import { ExportMenu } from "@/components/reports/ExportMenu";

interface Props {
  cid: number;
  ledgerName: string;
  group?: string | null;
  side?: string | null;
  window: { label: string; from: string; to: string };
  closing: number;
  company: string;
}

const inr = (v: number) => "₹" + Math.round(Math.abs(v)).toLocaleString("en-IN");
const signed = (v: number) => (v < 0 ? "-" : "") + inr(v);

const fmtDate = (s?: string | null) => {
  if (!s) return "—";
  const dt = new Date(s);
  return Number.isNaN(dt.getTime()) ? "—" : dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "2-digit" });
};
const fmtRange = (from?: string | null, to?: string | null) => {
  const d = (s?: string | null) => {
    if (!s) return "";
    const dt = new Date(s);
    return Number.isNaN(dt.getTime()) ? "" : dt.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  };
  const a = d(from), b = d(to);
  return a && b ? `${a} – ${b}` : "";
};

export function LedgerStatementView({ cid, ledgerName, group, side, window, closing, company }: Props) {
  const { opening, rows, closing: close, total, loading, error, loadMore, hasMore } = useLedgerStatement(
    ledgerName,
    { from: window.from, to: window.to },
    closing,
  );
  const [tallyId, setTallyId] = useState<number | null>(null);

  const debitTotal = rows.reduce((s, r) => s + r.debit, 0);
  const creditTotal = rows.reduce((s, r) => s + r.credit, 0);
  const periodLabel = fmtRange(window.from, window.to) || window.label;

  const doc: ReportDoc = {
    id: `ledger:${ledgerName}`,
    title: `Ledger — ${ledgerName}`,
    company,
    periodLabel,
    generatedAt: new Date().toLocaleString("en-IN"),
    summary: [
      { label: "Opening", value: signed(opening) },
      { label: "Closing", value: signed(close) },
    ],
    sections: [
      {
        name: "Transactions",
        columns: ["Date", "Particulars", "Vch Type", "Vch No", "Debit", "Credit", "Balance"],
        rows: [
          ["Opening Balance", "", "", "", "", "", signed(opening)],
          ...rows.map((r) => [
            fmtDate(r.date),
            r.party ?? "—",
            r.vchType,
            r.vchNo ?? "—",
            r.debit ? inr(r.debit) : "",
            r.credit ? inr(r.credit) : "",
            signed(r.running),
          ]),
          ["Closing Balance", "", "", "", inr(debitTotal), inr(creditTotal), signed(close)],
        ],
      },
    ],
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div>
        <h3 className="text-base font-bold" style={{ color: "#111827" }}>{ledgerName}</h3>
        <p className="text-xs mt-0.5" style={{ color: "#6b7280" }}>
          {group ? `${group} · ` : ""}{side ? `${side} · ` : ""}{periodLabel}
        </p>
      </div>

      {/* Export toolbar (shared compact Download + Share menus) */}
      <ExportMenu doc={doc} />

      {/* Summary KVs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {doc.summary.map((k) => (
          <div key={k.label} className="rounded-lg px-3 py-2 bg-gray-50 border border-gray-100">
            <p className="text-[12px] text-gray-400 uppercase tracking-wider">{k.label}</p>
            <p className="text-sm font-bold text-gray-900 mt-0.5 font-mono">{k.value}</p>
          </div>
        ))}
      </div>

      {error ? (
        <div className="flex items-start gap-2 px-3 py-2 rounded-md" style={{ background: "#fef2f2", border: "1px solid #fecaca" }}>
          <AlertTriangle size={13} style={{ color: "#dc2626", flexShrink: 0, marginTop: 1 }} />
          <p className="text-xs" style={{ color: "#991b1b" }}>{error}</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs" style={{ minWidth: 560 }}>
            <thead>
              <tr className="border-b border-gray-200 text-gray-400 text-[12px]">
                <th className="py-2 px-2 font-medium text-left">Date</th>
                <th className="py-2 px-2 font-medium text-left">Particulars</th>
                <th className="py-2 px-2 font-medium text-left">Vch Type</th>
                <th className="py-2 px-2 font-medium text-left whitespace-nowrap">Vch No</th>
                <th className="py-2 px-2 font-medium text-right">Debit</th>
                <th className="py-2 px-2 font-medium text-right">Credit</th>
                <th className="py-2 px-2 font-medium text-right">Balance</th>
              </tr>
            </thead>
            <tbody>
              {/* Opening Balance */}
              <tr className="border-b" style={{ borderColor: "#f3f4f6", background: "#f9fafb" }}>
                <td className="py-1.5 px-2 text-gray-500 italic" colSpan={6}>Opening Balance</td>
                <td className="py-1.5 px-2 text-right font-mono tabular-nums text-gray-700">{signed(opening)}</td>
              </tr>

              {rows.map((r, i) => (
                <tr
                  key={`${r.tally_id}-${i}`}
                  onClick={() => setTallyId(r.tally_id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setTallyId(r.tally_id);
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  className="border-b cursor-pointer hover:bg-gray-50"
                  style={{ borderColor: "#f3f4f6" }}
                >
                  <td className="py-1.5 px-2 text-gray-600 whitespace-nowrap">{fmtDate(r.date)}</td>
                  <td className="py-1.5 px-2 text-gray-700">
                    <span className="inline-flex items-center gap-1">
                      <span className="truncate max-w-[160px]">{r.party ?? "—"}</span>
                      <ChevronRight size={12} className="shrink-0 text-gray-300" />
                    </span>
                  </td>
                  <td className="py-1.5 px-2 text-gray-600 whitespace-nowrap">{r.vchType}</td>
                  <td className="py-1.5 px-2 text-gray-600 whitespace-nowrap">{r.vchNo ?? "—"}</td>
                  <td className="py-1.5 px-2 text-right font-mono tabular-nums text-gray-900">{r.debit ? inr(r.debit) : "—"}</td>
                  <td className="py-1.5 px-2 text-right font-mono tabular-nums text-gray-900">{r.credit ? inr(r.credit) : "—"}</td>
                  <td className="py-1.5 px-2 text-right font-mono tabular-nums text-gray-700">{signed(r.running)}</td>
                </tr>
              ))}

              {/* Closing Balance */}
              <tr style={{ background: "#f0fdf4" }}>
                <td className="py-2 px-2 font-bold text-gray-900" colSpan={4}>Closing Balance</td>
                <td className="py-2 px-2 text-right font-mono tabular-nums font-bold text-gray-900">{inr(debitTotal)}</td>
                <td className="py-2 px-2 text-right font-mono tabular-nums font-bold text-gray-900">{inr(creditTotal)}</td>
                <td className="py-2 px-2 text-right font-mono tabular-nums font-bold text-gray-900">{signed(close)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {loading && (
        <div className="flex items-center gap-2 py-3 justify-center text-gray-400">
          <Loader2 size={14} className="animate-spin" />
          <span className="text-xs">Reading the ledger from your books…</span>
        </div>
      )}

      {hasMore && !loading && (
        <div className="flex justify-center">
          <button
            onClick={loadMore}
            className="text-xs font-semibold px-4 py-2 rounded-lg cursor-pointer"
            style={{ background: "#fff", border: "1px solid #e5e7eb", color: "#374151" }}
          >
            Load more ({rows.length} of {total})
          </button>
        </div>
      )}

      <VoucherDetailSheet open={tallyId != null} onClose={() => setTallyId(null)} cid={cid} tallyId={tallyId} />
    </div>
  );
}
