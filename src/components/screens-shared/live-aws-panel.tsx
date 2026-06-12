"use client";

/* ═══════════════════════════════════════════════════════════════
   LiveAwsPanel — the ONE component that shows real figures from the
   migrated AWS backend (API GW → Lambda → RDS dev copy), dropped into
   a screen with a single line:  <LiveAwsPanel surface="today" />

   Hard rules:
   - Renders NOTHING unless the server proxy reports live mode on, so
     the Vercel deployment keeps behaving as the pure mock.
   - Every number is badged LIVE; everything outside this panel stays
     simulated. The panel never mutates anything (read-only routes).
   - The company picker is the panel's own (real companies from
     get_user_companies) — deliberately NOT the app's mock company
     context, so live data and the demo narrative never tangle.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useMemo } from "react";
import { Database } from "lucide-react";
import { formatINR } from "@/lib/data";
import {
  useLiveMode,
  useLiveCompany,
  setLiveCompany,
  useRpc,
  type LiveCompanyRow,
  type LedgerReceivableRow,
  type LedgerPayableRow,
  type PrioritizedPayableRow,
  type TopCustomerRow,
  type MonthlySalesRow,
  type StockItemRow,
  type CashBankRow,
  type PnlRow,
} from "@/lib/live-data";

export type LiveSurface = "today" | "outstanding" | "sales" | "inventory" | "reports";

/* Snapshot windows — the dev RDS is a frozen migration copy (data
   through Mar 2025), so "current FY" style functions return zero.
   Fixed, clearly-labelled windows keep the demo honest. */
const FY_START = "2024-04-01";
const FY_END = "2025-03-31";
const FY_LABEL = "FY 2024-25";
const ALLTIME_START = "2020-04-01";
const ALLTIME_END = "2025-03-31";

/* ---------- tiny shared pieces ---------- */

function LiveDot() {
  return (
    <span className="relative flex h-2 w-2" aria-hidden>
      <span
        className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-60"
        style={{ background: "var(--green)" }}
      />
      <span className="relative inline-flex rounded-full h-2 w-2" style={{ background: "var(--green)" }} />
    </span>
  );
}

function Num({ v, signed = false }: { v: number | null | undefined; signed?: boolean }) {
  if (v === null || v === undefined) return <span style={{ color: "var(--text-4)" }}>—</span>;
  return (
    <span style={{ fontVariantNumeric: "tabular-nums", color: v < 0 ? "var(--red, #DC2626)" : "var(--text-1)" }}>
      {formatINR(v, { showSign: signed })}
    </span>
  );
}

function Tile({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div
      className="rounded-xl px-3.5 py-3 min-w-[140px] flex-1"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      <p className="font-label text-[9.5px] font-bold uppercase tracking-wide mb-1" style={{ color: "var(--text-4)" }}>
        {label}
      </p>
      <p className="text-[17px] font-bold leading-tight">{value}</p>
      {sub && (
        <p className="text-[10.5px] mt-0.5" style={{ color: "var(--text-4)" }}>
          {sub}
        </p>
      )}
    </div>
  );
}

function MiniTable({
  columns,
  rows,
}: {
  columns: { key: string; label: string; right?: boolean }[];
  rows: Record<string, React.ReactNode>[];
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[12px]">
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                className={`font-label text-[9.5px] font-bold uppercase tracking-wide pb-1.5 ${c.right ? "text-right" : "text-left"}`}
                style={{ color: "var(--text-4)" }}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} style={{ borderTop: "1px solid var(--border)" }}>
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={`py-1.5 pr-3 ${c.right ? "text-right" : "text-left"}`}
                  style={{ color: "var(--text-2)", fontVariantNumeric: "tabular-nums" }}
                >
                  {r[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PanelState({ text }: { text: string }) {
  return (
    <p className="text-[12px] py-2" style={{ color: "var(--text-4)" }}>
      {text}
    </p>
  );
}

/* ---------- per-surface bodies ---------- */

function TodayBody({ cid }: { cid: number }) {
  // The project's get_total_*_summary functions return NULL on this dataset
  // (verified identical on Supabase), so the tiles sum the per-party ledger
  // rows — the same numbers the Outstanding screen shows.
  const recv = useRpc<LedgerReceivableRow>("get_receivables_from_ledger", { p_company_id: cid });
  const pay = useRpc<LedgerPayableRow>("get_payables_from_ledger", { p_company_id: cid });
  const cash = useRpc<CashBankRow>("get_cash_bank_breakdown", { p_company_id: cid });
  const pnl = useRpc<PnlRow>("get_profit_and_loss_statement", {
    p_company_id: cid,
    start_date: FY_START,
    end_date: FY_END,
  });
  const recvTotal = useMemo(
    () => (recv.data ? recv.data.reduce((s, r) => s + (r.outstanding_amount ?? 0), 0) : null),
    [recv.data],
  );
  // Sum the PER-PARTY column. total_outstanding is the grand total
  // repeated on every row on this dataset — summing it overcounts N×.
  const payTotal = useMemo(
    () => (pay.data ? pay.data.reduce((s, r) => s + (r.outstanding_amount ?? 0), 0) : null),
    [pay.data],
  );
  const loading = recv.loading || pay.loading || cash.loading || pnl.loading;
  const pnlRow = pnl.data?.[0];
  return (
    <>
      {loading && <PanelState text="Fetching from RDS…" />}
      <div className="flex gap-2.5 flex-wrap">
        <Tile label="Receivables" value={<Num v={recvTotal} />} sub={`${recv.data?.length ?? "…"} debtor parties`} />
        <Tile label="Payables" value={<Num v={payTotal} />} sub={`${pay.data?.length ?? "…"} creditors`} />
        <Tile label="Cash & bank" value={<Num v={cash.data?.[0]?.total_cash_bank} />} sub="rpc-api Lambda" />
        <Tile label={`Revenue ${FY_LABEL}`} value={<Num v={pnlRow?.total_revenue} />} sub={`${pnlRow?.revenue_transactions ?? "…"} invoices`} />
        <Tile label={`Net P&L ${FY_LABEL}`} value={<Num v={pnlRow?.net_profit} signed />} sub={pnlRow ? `${pnlRow.net_margin_percent}% margin` : undefined} />
      </div>
    </>
  );
}

function OutstandingBody({ cid }: { cid: number }) {
  const recv = useRpc<LedgerReceivableRow>("get_receivables_from_ledger", { p_company_id: cid });
  const pay = useRpc<PrioritizedPayableRow>("get_prioritized_payables", { p_company_id: cid });
  const topRecv = useMemo(
    () => (recv.data ?? []).slice().sort((a, b) => b.outstanding_amount - a.outstanding_amount).slice(0, 8),
    [recv.data],
  );
  const topPay = (pay.data ?? []).slice(0, 5);
  if (recv.loading || pay.loading) return <PanelState text="Fetching from RDS…" />;
  if (recv.error && pay.error) return <PanelState text={`Backend error: ${recv.error}`} />;
  return (
    <div className="grid md:grid-cols-2 gap-4">
      <div>
        <p className="font-label text-[10px] font-bold mb-1.5" style={{ color: "var(--text-3)" }}>
          Top receivable parties · {recv.data?.length ?? 0} debtors on ledger
        </p>
        <MiniTable
          columns={[
            { key: "party", label: "Party" },
            { key: "amt", label: "Outstanding", right: true },
          ]}
          rows={topRecv.map((r) => ({
            party: <span className="truncate block max-w-[260px]">{r.party_name}</span>,
            amt: <Num v={r.outstanding_amount} />,
          }))}
        />
      </div>
      <div>
        <p className="font-label text-[10px] font-bold mb-1.5" style={{ color: "var(--text-3)" }}>
          Prioritized payables · urgency-ranked by the backend
        </p>
        <MiniTable
          columns={[
            { key: "vendor", label: "Vendor" },
            { key: "amt", label: "Payable", right: true },
            { key: "days", label: "Overdue", right: true },
          ]}
          rows={topPay.map((p) => ({
            vendor: <span className="truncate block max-w-[200px]">{p.vendor_name}</span>,
            amt: <Num v={p.total_payable} />,
            days: <span style={{ color: p.days_overdue > 90 ? "var(--red, #DC2626)" : "var(--text-2)" }}>{p.days_overdue}d</span>,
          }))}
        />
      </div>
    </div>
  );
}

function SalesBody({ cid }: { cid: number }) {
  const top = useRpc<TopCustomerRow>("get_top_customers_by_sales", {
    p_company_id: cid,
    p_limit: 5,
    p_start_date: ALLTIME_START,
    p_end_date: ALLTIME_END,
  });
  const monthly = useRpc<MonthlySalesRow>("get_monthly_sales_data", { p_company_id: cid });
  const last6 = useMemo(() => {
    const rows = (monthly.data ?? []).filter((m) => m.total_sales > 0);
    return rows.slice(-6);
  }, [monthly.data]);
  const maxMonth = Math.max(1, ...last6.map((m) => m.total_sales));
  if (top.loading || monthly.loading) return <PanelState text="Fetching from RDS…" />;
  return (
    <div className="grid md:grid-cols-2 gap-4">
      <div>
        <p className="font-label text-[10px] font-bold mb-1.5" style={{ color: "var(--text-3)" }}>
          Top customers · snapshot window {ALLTIME_START.slice(0, 4)}–{ALLTIME_END.slice(0, 4)}
        </p>
        <MiniTable
          columns={[
            { key: "party", label: "Customer" },
            { key: "sales", label: "Sales", right: true },
            { key: "inv", label: "Invoices", right: true },
          ]}
          rows={(top.data ?? []).map((c) => ({
            party: <span className="truncate block max-w-[220px]">{c.party_name}</span>,
            sales: <Num v={c.total_sales} />,
            inv: c.invoice_count,
          }))}
        />
      </div>
      <div>
        <p className="font-label text-[10px] font-bold mb-1.5" style={{ color: "var(--text-3)" }}>
          Last 6 active months
        </p>
        <div className="flex flex-col gap-1.5">
          {last6.map((m) => (
            <div key={m.month_label} className="flex items-center gap-2">
              <span className="text-[10.5px] w-20 flex-shrink-0" style={{ color: "var(--text-3)" }}>
                {m.month_label.replace(/\s+/g, " ").trim()}
              </span>
              <div className="flex-1 h-3 rounded" style={{ background: "var(--bg-secondary)" }}>
                <div
                  className="h-3 rounded"
                  style={{ width: `${Math.round((m.total_sales / maxMonth) * 100)}%`, background: "var(--green)", opacity: 0.75 }}
                />
              </div>
              <span className="text-[10.5px] w-16 text-right flex-shrink-0" style={{ color: "var(--text-2)", fontVariantNumeric: "tabular-nums" }}>
                {formatINR(m.total_sales)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function InventoryBody({ cid }: { cid: number }) {
  const stock = useRpc<StockItemRow>("get_stock_items_data", { p_company_id: cid });
  const rows = useMemo(
    () => (stock.data ?? []).slice().sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0)).slice(0, 8),
    [stock.data],
  );
  const totalValue = useMemo(() => (stock.data ?? []).reduce((s, r) => s + (r.amount ?? 0), 0), [stock.data]);
  if (stock.loading) return <PanelState text="Fetching from RDS…" />;
  if (stock.error) return <PanelState text={`Backend error: ${stock.error}`} />;
  return (
    <>
      <div className="flex gap-2.5 flex-wrap mb-3">
        <Tile label="Stock value (returned set)" value={<Num v={totalValue} />} sub={`${stock.data?.length ?? 0} SKUs from stock_items`} />
      </div>
      <MiniTable
        columns={[
          { key: "item", label: "Item" },
          { key: "hsn", label: "HSN" },
          { key: "qty", label: "Qty", right: true },
          { key: "amt", label: "Value", right: true },
        ]}
        rows={rows.map((r) => ({
          item: <span className="truncate block max-w-[280px]">{r.name}</span>,
          hsn: <span style={{ color: "var(--text-4)" }}>{r.hsn_code ?? "—"}</span>,
          qty: `${r.qty}${r.unit_name ? ` ${r.unit_name}` : ""}`,
          amt: <Num v={r.amount} />,
        }))}
      />
    </>
  );
}

function ReportsBody({ cid }: { cid: number }) {
  const pnl = useRpc<PnlRow>("get_profit_and_loss_statement", {
    p_company_id: cid,
    start_date: FY_START,
    end_date: FY_END,
  });
  const r = pnl.data?.[0];
  if (pnl.loading) return <PanelState text="Fetching from RDS…" />;
  if (!r) return <PanelState text={pnl.error ? `Backend error: ${pnl.error}` : `No P&L rows for ${FY_LABEL}.`} />;
  const lines: { label: string; v: number; pct?: number; strong?: boolean }[] = [
    { label: "Revenue", v: r.total_revenue },
    { label: "COGS (direct purchases)", v: -r.total_cogs },
    { label: "Gross profit", v: r.gross_profit, pct: r.gross_margin_percent, strong: true },
    { label: "Indirect expenses", v: -r.indirect_expenses },
    { label: "Net profit", v: r.net_profit, pct: r.net_margin_percent, strong: true },
  ];
  return (
    <div className="max-w-md">
      <p className="font-label text-[10px] font-bold mb-1.5" style={{ color: "var(--text-3)" }}>
        P&L statement · {FY_LABEL} · computed in Postgres by get_profit_and_loss_statement
      </p>
      {lines.map((l) => (
        <div
          key={l.label}
          className="flex items-baseline justify-between py-1.5"
          style={{ borderTop: "1px solid var(--border)" }}
        >
          <span className="text-[12px]" style={{ color: l.strong ? "var(--text-1)" : "var(--text-3)", fontWeight: l.strong ? 600 : 400 }}>
            {l.label}
            {l.pct !== undefined && (
              <span className="ml-1.5 text-[10.5px]" style={{ color: "var(--text-4)" }}>
                {l.pct}%
              </span>
            )}
          </span>
          <span className="text-[13px] font-semibold">
            <Num v={l.v} signed />
          </span>
        </div>
      ))}
    </div>
  );
}

/* ---------- the panel shell ---------- */

export function LiveAwsPanel({ surface }: { surface: LiveSurface }) {
  const live = useLiveMode();
  const cid = useLiveCompany();
  const companies = useRpc<LiveCompanyRow>("get_user_companies", live ? {} : null);

  // Auto-select: if the stored company isn't one of the user's real
  // companies (ids changed wholesale with the Riko Dev source switch),
  // prefer the Bandra Soap books — the mock chrome around the live
  // panels narrates Bandra, and the first membership (id 74) is a junk
  // test company with garbage balances. Fall back to first if absent.
  useEffect(() => {
    const list = companies.data;
    if (list && list.length > 0 && !list.some((c) => c.id === cid)) {
      const bandra = list.find((c) => /bandra/i.test(c.name));
      setLiveCompany((bandra ?? list[0]).id);
    }
  }, [companies.data, cid]);

  // Off or still probing → render nothing (Vercel/mock behaviour).
  if (live !== true) return null;

  // Bodies fetch only once the selected company is confirmed real.
  const validCid = (companies.data ?? []).some((c) => c.id === cid) ? cid : null;

  return (
    <section
      className="rounded-2xl p-4 mb-5"
      style={{
        background: "color-mix(in srgb, var(--green) 4%, var(--bg-surface))",
        border: "1px solid color-mix(in srgb, var(--green) 30%, var(--border))",
      }}
      aria-label="Live AWS data"
    >
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <LiveDot />
        <span className="font-label text-[10px] font-bold uppercase tracking-wide" style={{ color: "var(--green)" }}>
          Live · AWS RDS (dev migration copy)
        </span>
        <Database size={12} style={{ color: "var(--text-4)" }} aria-hidden />
        <span className="text-[10.5px]" style={{ color: "var(--text-4)" }}>
          API Gateway → Lambda → Postgres · read-only · figures as migrated, frozen at the cutover snapshot
        </span>
        <div className="ml-auto">
          <select
            value={cid}
            onChange={(e) => setLiveCompany(Number(e.target.value))}
            className="text-[11.5px] rounded-lg px-2 py-1 cursor-pointer"
            style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", color: "var(--text-2)" }}
            aria-label="Live company"
          >
            {(companies.data ?? [{ id: cid, name: `Company ${cid}` }]).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {validCid === null ? (
        <PanelState text={companies.loading ? "Fetching companies from RDS…" : companies.error ? `Backend error: ${companies.error}` : "Selecting company…"} />
      ) : (
        <>
          {surface === "today" && <TodayBody cid={validCid} />}
          {surface === "outstanding" && <OutstandingBody cid={validCid} />}
          {surface === "sales" && <SalesBody cid={validCid} />}
          {surface === "inventory" && <InventoryBody cid={validCid} />}
          {surface === "reports" && <ReportsBody cid={validCid} />}
        </>
      )}
    </section>
  );
}
