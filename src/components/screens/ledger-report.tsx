"use client";

/* ═══════════════════════════════════════════════════════════════
   Ledger Report (DEV) — searchable, paginated ledger list; selecting a
   ledger shows its opening balance, every voucher (with a running
   balance) and the closing balance. Live from the migrated books via
   get_company_ledgers + get_ledger_transactions. No mock fallback.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useMemo, useState } from "react";
import { Search, RefreshCw, AlertTriangle, ChevronLeft, ChevronRight } from "lucide-react";
import {
  useLedgerList,
  useLedgerReport,
  signedOpening,
  fmtDrCr,
  ledgerPeriodRange,
  LEDGER_PERIODS,
  LEDGER_PAGE_SIZE,
  type LedgerRow,
  type LedgerPeriodKey,
} from "@/lib/ledger-report-live";
import { ExportMenu } from "@/components/reports/ExportMenu";
import { type ReportDoc } from "@/lib/report-export";
import { useLiveCompanyName } from "@/lib/live-data";

const inr = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* The searchable, AJAX-paginated ledger list + selected-ledger detail. Kept
   as a standalone, company-context-driven body (no props) so it can be reused
   verbatim inside the Reports menu — both call get_company_ledgers (paged) and
   get_ledger_transactions (detail). */
export function LedgerReportBody() {
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState(""); // debounced
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<LedgerRow | null>(null);

  // Debounce the search box → AJAX query; reset to first page on a new term.
  useEffect(() => {
    const id = setTimeout(() => {
      setSearch(searchInput);
      setPage(0);
    }, 300);
    return () => clearTimeout(id);
  }, [searchInput]);

  const { rows, total, loading, error } = useLedgerList(search, page);
  const pageCount = Math.max(1, Math.ceil(total / LEDGER_PAGE_SIZE));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(280px,360px)_1fr] gap-4">
        {/* ── Left: searchable, paginated ledger list ── */}
        <div className="rounded-md overflow-hidden" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", alignSelf: "start" }}>
          <div className="p-2.5" style={{ borderBottom: "1px solid var(--border)" }}>
            <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md" style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}>
              <Search size={13} style={{ color: "var(--text-4)", flexShrink: 0 }} />
              <input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search ledgers…"
                className="w-full bg-transparent outline-none text-[13px]"
                style={{ color: "var(--text-1)" }}
              />
              {loading && <RefreshCw size={12} className="animate-spin" style={{ color: "var(--text-4)" }} />}
            </div>
          </div>

          {error ? (
            <div className="p-3 flex items-start gap-2 text-[12px]" style={{ color: "var(--red)" }}>
              <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} /> {error}
            </div>
          ) : rows && rows.length === 0 ? (
            <p className="p-3 text-[12px]" style={{ color: "var(--text-4)" }}>
              {search ? `No ledgers match “${search}”.` : "No ledgers found."}
            </p>
          ) : (
            <ul className="max-h-[60vh] overflow-auto">
              {(rows ?? []).map((r) => {
                const active = selected?.ledger_tally_id === r.ledger_tally_id;
                return (
                  <li key={r.ledger_tally_id}>
                    <button
                      onClick={() => setSelected(r)}
                      className="w-full text-left px-3 py-2 cursor-pointer transition-colors hover:[background-color:var(--bg-secondary)]"
                      style={{ borderTop: "1px solid var(--border)", background: active ? "var(--bg-secondary)" : "transparent" }}
                    >
                      <div className="text-[13px] font-medium truncate" style={{ color: active ? "var(--green)" : "var(--text-1)" }}>{r.ledger_name}</div>
                      <div className="text-[11px] truncate" style={{ color: "var(--text-4)" }}>{r.primary_group}</div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {/* Pagination */}
          {total > LEDGER_PAGE_SIZE && (
            <div className="flex items-center justify-between gap-2 px-3 py-2" style={{ borderTop: "1px solid var(--border)" }}>
              <span className="text-[11px] tabular-nums" style={{ color: "var(--text-4)" }}>
                {page * LEDGER_PAGE_SIZE + 1}–{Math.min((page + 1) * LEDGER_PAGE_SIZE, total)} of {total.toLocaleString("en-IN")}
              </span>
              <div className="flex items-center gap-1.5">
                <PageBtn disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}><ChevronLeft size={13} /></PageBtn>
                <span className="text-[11px] tabular-nums" style={{ color: "var(--text-3)" }}>{page + 1}/{pageCount}</span>
                <PageBtn disabled={page >= pageCount - 1} onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}><ChevronRight size={13} /></PageBtn>
              </div>
            </div>
          )}
        </div>

        {/* ── Right: selected ledger report ── */}
        <div className="min-w-0">
          {selected ? <LedgerDetail ledger={selected} /> : (
            <div className="rounded-md p-6 text-center text-[13px]" style={{ background: "var(--bg-surface)", border: "1px dashed var(--border)", color: "var(--text-4)" }}>
              Select a ledger from the list to view its report.
            </div>
          )}
        </div>
      </div>
  );
}

function PageBtn({ children, disabled, onClick }: { children: React.ReactNode; disabled: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} disabled={disabled} aria-label="page"
      className="flex items-center justify-center w-6 h-6 rounded-md"
      style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)", color: disabled ? "var(--text-4)" : "var(--text-2)", cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.5 : 1 }}>
      {children}
    </button>
  );
}

/** Sales Orders and Purchase Orders are non-accounting ORDER vouchers in Tally —
 *  they record a commitment, not a posting, so they don't belong on a party's
 *  accounting ledger. When the migrated books surface them in the trail, the
 *  Outstanding Party 360 ledger drops them (see hideOrders) so the statement and
 *  its outstanding reflect real accounting movement only. */
const isOrderVoucher = (name?: string | null) => /\b(sales|purchase)\s+order\b/i.test(name ?? "");

function LedgerDetail({ ledger, hideOrders = false }: { ledger: LedgerRow; hideOrders?: boolean }) {
  const [periodKey, setPeriodKey] = useState<LedgerPeriodKey>("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const { from, to } = ledgerPeriodRange(periodKey, customFrom, customTo);
  const { txns, loading, error } = useLedgerReport(ledger.ledger_tally_id, from, to);

  // seq=0 is the period "Opening Balance" row; seq>0 are the vouchers.
  const openingRow = txns?.find((t) => t.seq === 0) ?? null;
  const allTxnRows = (txns ?? []).filter((t) => t.seq > 0);
  const txnRows = hideOrders
    ? allTxnRows.filter((t) => !isOrderVoucher(t.voucher_type_name))
    : allTxnRows;
  const opening = openingRow ? openingRow.running_balance : signedOpening(ledger);

  // Paginate the voucher trail — at most 25 rows per page. Opening / Totals /
  // Closing are period-level summaries and stay visible on every page; only the
  // voucher rows page. Reset to the first page whenever the ledger or period
  // changes (a new query → the old page index may no longer exist).
  const VOUCHER_PAGE_SIZE = 25;
  const [txnPage, setTxnPage] = useState(0);
  useEffect(() => {
    setTxnPage(0);
  }, [ledger.ledger_tally_id, from, to]);
  const txnPageCount = Math.max(1, Math.ceil(txnRows.length / VOUCHER_PAGE_SIZE));
  const pagedTxnRows = txnRows.slice(txnPage * VOUCHER_PAGE_SIZE, (txnPage + 1) * VOUCHER_PAGE_SIZE);

  const { totalDebit, totalCredit, closing } = useMemo(() => {
    const all = (txns ?? []).filter((t) => t.seq > 0);
    const rows = hideOrders ? all.filter((t) => !isOrderVoucher(t.voucher_type_name)) : all;
    const td = rows.reduce((s, t) => s + t.debit, 0);
    const tc = rows.reduce((s, t) => s + t.credit, 0);
    const last = txns && txns.length ? txns[txns.length - 1].running_balance : opening;
    // When PO rows are dropped, the server's last running_balance still counts
    // them — re-derive closing from opening + net movement of the kept rows so
    // the outstanding excludes purchase orders. With nothing dropped this equals
    // the server's last running balance (accounting identity), so the unfiltered
    // view is unchanged.
    const closing = rows.length !== all.length ? opening + td - tc : last;
    return { totalDebit: td, totalCredit: tc, closing };
  }, [txns, opening, hideOrders]);

  // Export/share document — built from the SAME filtered rows the table shows,
  // so the download/share always reflects the active period filter exactly
  // (opening → vouchers → totals → closing).
  const companyName = useLiveCompanyName();
  const periodLabel =
    periodKey === "custom"
      ? `${customFrom || "…"} → ${customTo || "…"}`
      : periodKey === "all"
        ? "All time"
        : (LEDGER_PERIODS.find((p) => p.key === periodKey)?.label ?? periodKey);
  const exportDoc: ReportDoc = useMemo(
    () => ({
      id: `ledger-${ledger.ledger_tally_id}`,
      title: `Ledger Statement — ${ledger.ledger_name}`,
      company: companyName ?? "",
      periodLabel,
      generatedAt: new Date().toLocaleString("en-IN"),
      summary: [
        { label: "Opening", value: fmtDrCr(opening) },
        { label: "Total Debit", value: `₹${inr(totalDebit)}` },
        { label: "Total Credit", value: `₹${inr(totalCredit)}` },
        { label: "Closing", value: fmtDrCr(closing) },
      ],
      sections: [
        {
          name: `Voucher trail (${ledger.primary_group ?? "ledger"})`,
          columns: ["Date", "Voucher", "Vch #", "Debit", "Credit"],
          rows: [
            ["Opening Balance", "", "", "", fmtDrCr(opening)],
            ...txnRows.map((t) => [
              t.invoice_date?.slice(0, 10) ?? "",
              t.voucher_type_name ?? "",
              t.invoice_number ?? "",
              t.debit ? inr(t.debit) : "—",
              t.credit ? inr(t.credit) : "—",
            ]),
            ["Totals", "", "", inr(totalDebit), inr(totalCredit)],
            ["Closing Balance", "", "", "", fmtDrCr(closing)],
          ],
          note: hideOrders
            ? "Excludes sales & purchase orders (non-accounting) · opening → vouchers → closing, as filtered."
            : "All voucher types · opening → vouchers → closing, as filtered.",
        },
      ],
    }),
    [ledger, companyName, periodLabel, opening, txnRows, totalDebit, totalCredit, closing, hideOrders],
  );

  return (
    <div className="rounded-md overflow-hidden" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <div className="px-4 pt-3 pb-2" style={{ borderBottom: "1px solid var(--border)" }}>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <h3 className="text-base font-bold" style={{ color: "var(--text-1)" }}>{ledger.ledger_name}</h3>
          {/* Download + Share the statement exactly as currently filtered.
              Share attaches the real PDF via the OS share sheet (same as the
              invoice share), on the ledger report + outstanding Party 360. */}
          <ExportMenu doc={exportDoc} />
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[12px] mt-0.5" style={{ color: "var(--text-4)" }}>
          <span>{ledger.primary_group}</span>
          {(from || to) && <span>Period: <span style={{ color: "var(--text-2)" }}>{from ?? "…"} → {to ?? "…"}</span></span>}
        </div>
        {/* Period filter — default All */}
        <div className="flex flex-wrap items-center gap-1.5 mt-2">
          {LEDGER_PERIODS.map((p) => {
            const active = periodKey === p.key;
            return (
              <button
                key={p.key}
                onClick={() => setPeriodKey(p.key)}
                className="text-[11px] font-medium px-2.5 py-1 rounded-md cursor-pointer"
                style={{
                  background: active ? "var(--bg-surface)" : "transparent",
                  color: active ? "var(--text-1)" : "var(--text-3)",
                  border: `1px solid ${active ? "var(--text-3)" : "var(--border)"}`,
                }}
              >
                {p.label}
              </button>
            );
          })}
          {periodKey === "custom" && (
            <span className="flex items-center gap-1.5 ml-1">
              <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)}
                className="text-[11px] px-2 py-1 rounded-md" style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)", color: "var(--text-1)" }} />
              <span className="text-[11px]" style={{ color: "var(--text-4)" }}>→</span>
              <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)}
                className="text-[11px] px-2 py-1 rounded-md" style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)", color: "var(--text-1)" }} />
            </span>
          )}
        </div>
      </div>

      {error ? (
        <div className="p-3 flex items-start gap-2 text-[12px]" style={{ color: "var(--red)" }}>
          <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} /> {error}
        </div>
      ) : loading && !txns ? (
        <div className="p-4 flex items-center gap-2 text-[12px]" style={{ color: "var(--text-4)" }}>
          <RefreshCw size={13} className="animate-spin" /> Loading vouchers…
        </div>
      ) : (
        <>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr style={{ background: "var(--bg-secondary)" }}>
                <th className="px-3 py-2 text-left font-medium text-[11px] whitespace-nowrap" style={{ color: "var(--text-4)" }}>Date</th>
                <th className="px-3 py-2 text-left font-medium text-[11px]" style={{ color: "var(--text-4)" }}>Voucher</th>
                <th className="px-3 py-2 text-left font-medium text-[11px]" style={{ color: "var(--text-4)" }}>Vch #</th>
                <th className="px-3 py-2 text-right font-medium text-[11px] whitespace-nowrap" style={{ color: "var(--text-4)" }}>Debit</th>
                <th className="px-3 py-2 text-right font-medium text-[11px] whitespace-nowrap" style={{ color: "var(--text-4)" }}>Credit</th>
              </tr>
            </thead>
            <tbody>
              <tr style={{ borderTop: "1px solid var(--border)" }}>
                <td className="px-3 py-2 text-[12px] font-bold" colSpan={4} style={{ color: "var(--text-1)" }}>Opening Balance</td>
                <td className="px-3 py-2 text-right text-[12px] tabular-nums font-bold" style={{ color: "var(--text-1)" }}>{fmtDrCr(opening)}</td>
              </tr>
              {pagedTxnRows.map((t) => (
                <tr key={t.seq} style={{ borderTop: "1px solid var(--border)" }}>
                  <td className="px-3 py-2 text-[12px] whitespace-nowrap" style={{ color: "var(--text-2)" }}>{t.invoice_date?.slice(0, 10)}</td>
                  <td className="px-3 py-2 text-[12px]" style={{ color: "var(--text-2)" }}>{t.voucher_type_name}</td>
                  <td className="px-3 py-2 text-[12px]" style={{ color: "var(--text-3)" }}>{t.invoice_number}</td>
                  <td className="px-3 py-2 text-right text-[12px] tabular-nums" style={{ color: "var(--text-1)" }}>{t.debit ? inr(t.debit) : "—"}</td>
                  <td className="px-3 py-2 text-right text-[12px] tabular-nums" style={{ color: "var(--text-1)" }}>{t.credit ? inr(t.credit) : "—"}</td>
                </tr>
              ))}
              {txns && txnRows.length === 0 && (
                <tr style={{ borderTop: "1px solid var(--border)" }}>
                  <td className="px-3 py-3 text-[12px]" colSpan={5} style={{ color: "var(--text-4)" }}>No vouchers in this period.</td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr style={{ borderTop: "2px solid var(--border)", background: "var(--bg-secondary)" }}>
                <td className="px-3 py-2 text-[12px] font-semibold" colSpan={3} style={{ color: "var(--text-2)" }}>Totals</td>
                <td className="px-3 py-2 text-right text-[12px] tabular-nums font-semibold" style={{ color: "var(--text-1)" }}>{inr(totalDebit)}</td>
                <td className="px-3 py-2 text-right text-[12px] tabular-nums font-semibold" style={{ color: "var(--text-1)" }}>{inr(totalCredit)}</td>
              </tr>
              <tr style={{ background: "var(--bg-secondary)" }}>
                <td className="px-3 py-2 text-[12px] font-bold" colSpan={4} style={{ color: "var(--text-1)" }}>Closing Balance</td>
                <td className="px-3 py-2 text-right text-[13px] tabular-nums font-bold" style={{ color: "var(--text-1)" }}>{fmtDrCr(closing)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        {/* Voucher pagination — 25 rows/page. Only shown when the trail exceeds
            one page; the summary rows above/below always reflect the full period. */}
        {txnRows.length > VOUCHER_PAGE_SIZE && (
          <div className="flex items-center justify-between gap-2 px-3 py-2" style={{ borderTop: "1px solid var(--border)" }}>
            <span className="text-[11px] tabular-nums" style={{ color: "var(--text-4)" }}>
              {txnPage * VOUCHER_PAGE_SIZE + 1}–{Math.min((txnPage + 1) * VOUCHER_PAGE_SIZE, txnRows.length)} of {txnRows.length.toLocaleString("en-IN")} vouchers
            </span>
            <div className="flex items-center gap-1.5">
              <PageBtn disabled={txnPage === 0} onClick={() => setTxnPage((p) => Math.max(0, p - 1))}><ChevronLeft size={13} /></PageBtn>
              <span className="text-[11px] tabular-nums" style={{ color: "var(--text-3)" }}>{txnPage + 1}/{txnPageCount}</span>
              <PageBtn disabled={txnPage >= txnPageCount - 1} onClick={() => setTxnPage((p) => Math.min(txnPageCount - 1, p + 1))}><ChevronRight size={13} /></PageBtn>
            </div>
          </div>
        )}
        </>
      )}
    </div>
  );
}

/* Party-scoped ledger statement — resolves a party name to its ledger
   (get_company_ledgers, exact-name match with a first-hit fallback) and renders
   its full voucher trail (ALL voucher types, opening → vouchers → closing) via
   the shared LedgerDetail. Used by the AR/AP Party 360 drawer, alongside the
   open-bills view. Company comes from the live-company context (same as the
   Ledger Report screen), so no cid prop is needed. */
export function PartyLedgerStatement({
  partyName,
  hideOrders = false,
}: {
  partyName: string;
  /** Drop non-accounting Sales/Purchase Order vouchers from the trail +
   *  outstanding (used by the Outstanding Party 360, where order commitments
   *  don't belong on the accounting ledger). */
  hideOrders?: boolean;
}) {
  const { rows, loading, error } = useLedgerList(partyName, 0);
  const ledger =
    (rows ?? []).find((r) => r.ledger_name === partyName) ?? (rows ?? [])[0] ?? null;

  if (error) {
    return (
      <div className="p-3 flex items-start gap-2 text-[12px]" style={{ color: "var(--red)" }}>
        <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} /> {error}
      </div>
    );
  }
  if (!rows || (loading && !ledger)) {
    return (
      <div className="p-3 flex items-center gap-2 text-[12px]" style={{ color: "var(--text-4)" }}>
        <RefreshCw size={13} className="animate-spin" /> Loading ledger statement…
      </div>
    );
  }
  if (!ledger) {
    return (
      <p className="p-3 text-[12px]" style={{ color: "var(--text-4)" }}>
        No ledger found for “{partyName}”.
      </p>
    );
  }
  return <LedgerDetail ledger={ledger} hideOrders={hideOrders} />;
}
