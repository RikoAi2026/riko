"use client";

/* ═══════════════════════════════════════════════════════════════
   /debug/validate — hidden validation harness (Phase 3 of the
   live-mapping task). NOT linked from any nav.

   For a given company (?cid=NN, default 77 = Bandra Soap) it:
   1. Renders the SAME live-lib hooks the four screens use
      (inventory-live / sales-live / daybook-live / dashboard-live) —
      the "UI value" column is literally the data object the screen
      renders from.
   2. Independently re-pulls each displayed number via raw fetches to
      the same curated rpc functions, with its OWN minimal parsing —
      so a mapping bug in a live lib shows up as a mismatch instead of
      being copied into both columns.
   3. Prints the reconciliation table:
      section | widget | UI value | DB value | match?
      plus internal-consistency cross-checks where the catalog allows,
      and BLOCKED rows where it doesn't (no get_daybook_vouchers →
      per-voucher Dr==Cr is impossible — flagged, not improvised).

   Mismatches are FLAGGED with a suspected cause — never "fixed" by
   bending a number to match.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useMemo, useState } from "react";
import { setLiveCompany } from "@/lib/live-data";
import { useInventoryData } from "@/lib/inventory-live";
import { useSalesData } from "@/lib/sales-live";
import { useDaybookData } from "@/lib/daybook-live";
import { useDashboardData } from "@/lib/dashboard-live";

/* ---------- independent rpc plumbing (deliberately NOT the libs') ---------- */

async function post<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T[]> {
  const r = await fetch(`/api/riko/rpc/${fn}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(args),
  });
  const j = (await r.json()) as { success?: boolean; data?: T[]; error?: string };
  if (!r.ok || j.success === false) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j.data ?? [];
}

const n = (v: unknown): number => (typeof v === "number" ? v : Number(v) || 0);
/** Raw-scalar OR single-OUT row → number|null (independent copy). */
const sc = (rows: unknown[]): number | null => {
  if (!rows.length || rows[0] == null) return null;
  const v = rows[0];
  if (typeof v === "object") {
    const f = Object.values(v as Record<string, unknown>)[0];
    return f == null ? null : n(f);
  }
  return n(v);
};

const inr = (v: number) => "₹" + Math.round(v).toLocaleString("en-IN");

type Status = "MATCH" | "MISMATCH" | "DOCUMENTED ≠" | "BLOCKED" | "NA";
interface Row {
  section: string;
  widget: string;
  ui: string;
  db: string;
  status: Status;
  note?: string;
}

const cmp = (section: string, widget: string, ui: number | null, db: number | null, opts?: { money?: boolean; tol?: number; note?: string }): Row => {
  const money = opts?.money ?? true;
  const tol = opts?.tol ?? 1; // rupee tolerance for paise rounding
  const f = (v: number | null) => (v === null ? "NA" : money ? inr(v) : String(Math.round(v * 100) / 100));
  if (ui === null && db === null) return { section, widget, ui: "NA", db: "NA", status: "NA", note: opts?.note };
  if (ui === null || db === null)
    return { section, widget, ui: f(ui), db: f(db), status: "MISMATCH", note: (opts?.note ?? "") + " one side missing" };
  const ok = Math.abs(ui - db) <= tol;
  return { section, widget, ui: f(ui), db: f(db), status: ok ? "MATCH" : "MISMATCH", note: ok ? opts?.note : `${opts?.note ?? ""} Δ=${inr(ui - db)}`.trim() };
};

/* ---------- page shell: pin the company BEFORE the data hooks mount ---------- */

export default function ValidatePage() {
  const [cid, setCid] = useState<number | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const c = Number(q.get("cid") ?? "77") || 77;
    setLiveCompany(c);
    setCid(c);
  }, []);
  if (cid === null) return <p style={{ padding: 24, fontFamily: "monospace" }}>resolving company…</p>;
  return <Harness cid={cid} />;
}

function Harness({ cid }: { cid: number }) {
  // The SAME hooks the screens render from — these are the UI values.
  const inv = useInventoryData();
  const sales = useSalesData();
  const daybook = useDaybookData();
  const dash = useDashboardData();

  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const anchorRange = daybook.data?.ranges["anchor-month"];
  const anchorRows = daybook.data?.byRange["anchor-month"];

  const ready =
    !!inv.data && !!sales.data && !!daybook.data && !!dash.data && !!anchorRows && !running && rows === null;

  useEffect(() => {
    if (!ready) return;
    setRunning(true);
    void (async () => {
      try {
        const out: Row[] = [];
        const I = inv.data!;
        const S = sales.data!;
        const D = daybook.data!;
        const B = dash.data!;
        const AR = anchorRange!;

        /* ════ INVENTORY ════ */
        // Independent re-page of get_stock_items_paginated.
        const pageRows: { amount?: unknown; total_count?: unknown }[] = [];
        for (let p = 0; p < 5; p++) {
          const r = await post<{ amount?: unknown; total_count?: unknown }>("get_stock_items_paginated", {
            p_company_id: cid,
            p_limit: 400,
            p_offset: p * 400,
          });
          pageRows.push(...r);
          if (r.length < 400) break;
        }
        const dbSkus = pageRows.length ? n(pageRows[0].total_count) || pageRows.length : 0;
        const dbItemValue = pageRows.reduce((s, r) => s + n(r.amount), 0);
        const bal = await post<{ opening_stock?: unknown; closing_stock?: unknown }>(
          "get_stock_in_hand_balances",
          { p_company_id: cid, p_from_date: I.windowFrom, p_to_date: I.windowTo },
        );
        out.push(cmp("Inventory", "Total SKUs", I.totalSkus, dbSkus, { money: false, tol: 0, note: "get_stock_items_paginated.total_count" }));
        out.push(cmp("Inventory", "Σ item values", I.sumItemValue, dbItemValue, { note: "Σ amount over all pages" }));
        out.push(cmp("Inventory", "Books opening (signed)", I.booksOpening, bal[0] ? n(bal[0].opening_stock) : null, { note: "get_stock_in_hand_balances.opening_stock" }));
        out.push(cmp("Inventory", "Books closing (signed)", I.booksClosing, bal[0] ? n(bal[0].closing_stock) : null, { note: "get_stock_in_hand_balances.closing_stock" }));
        out.push({
          section: "Inventory",
          widget: "Σ item values vs books closing",
          ui: inr(I.sumItemValue),
          db: I.booksClosing === null ? "NA" : inr(I.booksClosing),
          status: "DOCUMENTED ≠",
          note: "item-master valuation ≠ ledger Stock-in-Hand on this dataset — known artifact, both shown in UI with their own sources",
        });

        /* ════ SALES ════ */
        const st = await post<{ total_sales?: unknown }>("get_sales_total", {
          p_company_id: cid, p_start_date: S.windowFrom, p_end_date: S.windowTo,
        });
        const dbSalesTotal = st[0] ? n(st[0].total_sales) : null;
        const mb = await post<{ total_sales?: unknown }>("get_monthly_sales_breakdown", {
          p_company_id: cid, p_start_date: S.windowFrom, p_end_date: S.windowTo,
        });
        const dbMonthlySum = mb.reduce((s, r) => s + n(r.total_sales), 0);
        const uiMonthlySum = S.monthly.reduce((s, r) => s + n(r.total_sales), 0);
        out.push(cmp("Sales", "Window sales", S.fyTotal, dbSalesTotal, { note: "get_sales_total.total_sales" }));
        out.push(cmp("Sales", "Σ monthly breakdown == window sales", uiMonthlySum, dbSalesTotal, { note: "cross-fn: get_monthly_sales_breakdown vs get_sales_total" }));
        out.push(cmp("Sales", "Σ monthly (UI) == Σ monthly (re-pull)", uiMonthlySum, dbMonthlySum, { note: "same fn re-pulled" }));
        out.push(cmp("Sales", "Credit notes (window)", S.creditNoteTotal, sc(await post("get_credit_note_total", { p_company_id: cid, p_start_date: S.windowFrom, p_end_date: S.windowTo })), { note: `UI source: ${S.creditNoteSource}` }));
        out.push(cmp("Sales", "Total customers (all-time)", S.totalCustomers, sc(await post("get_total_customers", { p_company_id: cid })), { money: false, tol: 0, note: "get_total_customers (raw scalar)" }));
        out.push(cmp("Sales", "Avg customer value", S.avgCustomerValue, sc(await post("get_average_customer_value", { p_company_id: cid })), { note: "get_average_customer_value (raw scalar)" }));

        /* ════ DAY BOOK ════ */
        // Re-pull every per-type total for the anchor month.
        for (const t of D.types) {
          const v = sc(await post("get_voucher_total_amount", {
            p_company_id: cid, p_voucher_type: t, p_start_date: AR.from, p_end_date: AR.to,
          })) ?? 0;
          const uiV = anchorRows!.find((x) => x.type === t)?.amount ?? null;
          out.push(cmp("Day Book", `${t} (${AR.label})`, uiV, v, { note: "get_voucher_total_amount" }));
        }
        // Cross-fn: anchor-month Sales == that month's row in the Sales screen breakdown.
        const anchorMonthRow = S.monthly.find((m) => m.month_start?.slice(0, 7) === AR.from.slice(0, 7));
        const dbSalesAnchor = anchorRows!.find((x) => x.type === "Sales")?.amount ?? null;
        out.push(cmp("Day Book", "Sales (anchor) == Sales-screen month row", dbSalesAnchor, anchorMonthRow ? n(anchorMonthRow.total_sales) : null, { note: "cross-fn: get_voucher_total_amount vs get_monthly_sales_breakdown" }));
        out.push({
          section: "Day Book",
          widget: "Per-voucher Dr == Cr",
          ui: "—", db: "—",
          status: "BLOCKED",
          note: "no fn lists vouchers or exposes voucher_ledger_entries legs — needs get_daybook_vouchers(p_company_id, p_start_date, p_end_date) in the catalog",
        });

        /* ════ DASHBOARD ════ */
        const pnl = await post<Record<string, unknown>>("get_profit_and_loss_statement", {
          start_date: B.windowFrom, end_date: B.windowTo, p_company_id: cid,
        });
        const cash = await post<Record<string, unknown>>("get_cash_bank_breakdown", { p_company_id: cid });
        const recv = await post<{ outstanding_amount?: unknown }>("get_receivables_from_ledger", { p_company_id: cid });
        const pay = await post<{ outstanding_amount?: unknown }>("get_payables_from_ledger", { p_company_id: cid });
        out.push(cmp("Dashboard", "Revenue (window) == Sales screen", B.salesTotal, S.fyTotal, { note: "same fn used by both screens" }));
        out.push(cmp("Dashboard", "Net P&L (window, signed)", B.pnl ? n(B.pnl.net_profit) : null, pnl[0] ? n(pnl[0].net_profit) : null, { note: "get_profit_and_loss_statement.net_profit" }));
        out.push(cmp("Dashboard", "Cash + bank", B.cash?.total ?? null, cash[0] ? n(cash[0].total_cash_bank) : null, { note: "get_cash_bank_breakdown (fn ABS caveat applies to both)" }));
        out.push(cmp("Dashboard", "Receivables Σ", B.receivablesTotal, recv.reduce((s, r) => s + n(r.outstanding_amount), 0), { note: `Σ ledger rows · UI ${B.receivableParties} parties vs DB ${recv.length}` }));
        out.push(cmp("Dashboard", "Receivable parties", B.receivableParties, recv.length, { money: false, tol: 0 }));
        out.push(cmp("Dashboard", "Payables Σ", B.payablesTotal, pay.reduce((s, r) => s + n(r.outstanding_amount), 0), { note: `Σ ledger rows · UI ${B.payableParties} parties vs DB ${pay.length}` }));
        out.push(cmp("Dashboard", "Payable parties", B.payableParties, pay.length, { money: false, tol: 0 }));
        // Cross-fn: cash-flow month inflow/outflow == Day Book Receipt/Payment.
        const cfAnchor = B.cashFlow.find((c) => String(c.period).slice(0, 7) === AR.from.slice(0, 7));
        const dbReceipt = anchorRows!.find((x) => x.type === "Receipt")?.amount ?? null;
        const dbPayment = anchorRows!.find((x) => x.type === "Payment")?.amount ?? null;
        out.push(cmp("Cross-check", "Cash-flow inflows == Day Book Receipt (anchor)", cfAnchor ? n(cfAnchor.total_inflows) : null, dbReceipt, { note: "get_comprehensive_cash_flow vs get_voucher_total_amount — independent fns" }));
        out.push(cmp("Cross-check", "Cash-flow outflows == Day Book Payment (anchor)", cfAnchor ? n(cfAnchor.total_outflows) : null, dbPayment, { note: "independent fns" }));
        // Documented divergences (expected ≠, shown with both values).
        out.push({
          section: "Cross-check",
          widget: "P&L revenue vs get_sales_total",
          ui: B.pnl ? inr(n(B.pnl.total_revenue)) : "NA",
          db: dbSalesTotal === null ? "NA" : inr(dbSalesTotal),
          status: "DOCUMENTED ≠",
          note: "P&L revenue is voucher-gross (GST not netted) — known fn caveat, labeled in the UI",
        });
        const billwise: { outstanding_amount?: unknown }[] = [];
        for (let p = 0; p < 5; p++) {
          const r = await post<{ outstanding_amount?: unknown }>("get_billwise_receivables", {
            p_company_id: cid, p_only_open: true, _limit: 5000, _offset: p * 5000,
          });
          billwise.push(...r);
          if (r.length < 5000) break;
        }
        out.push({
          section: "Cross-check",
          widget: "Billwise open Σ vs ledger Σ (receivables)",
          ui: inr(billwise.reduce((s, r) => s + n(r.outstanding_amount), 0)),
          db: inr(recv.reduce((s, r) => s + n(r.outstanding_amount), 0)),
          status: "DOCUMENTED ≠",
          note: "bill allocations don't fully tie to net ledger balances on this dataset (unallocated receipts/openings) — known artifact",
        });

        setRows(out);
      } catch (e) {
        setErr(e instanceof Error ? e.message : "validation failed");
      } finally {
        setRunning(false);
      }
    })();
  }, [ready, cid, inv.data, sales.data, daybook.data, dash.data, anchorRange, anchorRows]);

  const text = useMemo(() => {
    if (!rows) return "";
    const w = [12, 46, 16, 16, 14];
    const line = (c: string[]) => c.map((s, i) => s.padEnd(w[i]).slice(0, i === 1 ? 60 : w[i] + 8)).join(" | ");
    const head = line(["section", "widget", "UI value", "DB value", "match?"]);
    return [
      `VALIDATION RUN · company ${cid} · windows from the same anchored logic the UI uses`,
      head,
      "-".repeat(head.length),
      ...rows.map((r) => line([r.section, r.widget, r.ui, r.db, r.status]) + (r.note ? `  // ${r.note}` : "")),
      "",
      `${rows.filter((r) => r.status === "MATCH").length} MATCH · ${rows.filter((r) => r.status === "MISMATCH").length} MISMATCH · ${rows.filter((r) => r.status === "DOCUMENTED ≠").length} documented-divergence · ${rows.filter((r) => r.status === "BLOCKED").length} blocked`,
    ].join("\n");
  }, [rows, cid]);

  const wait = (label: string, s: { loading: boolean; error: string | null }) =>
    s.error ? `${label}: ERROR ${s.error}` : s.loading ? `${label}: loading…` : `${label}: ready`;

  return (
    <div style={{ padding: 24, fontFamily: "ui-monospace, monospace", fontSize: 12, color: "var(--text-1, #111)" }}>
      <h1 style={{ fontSize: 16, fontWeight: 700, marginBottom: 4 }}>Validation harness · company {cid}</h1>
      <p style={{ marginBottom: 12, color: "#666" }}>
        UI values come from the SAME live-lib hooks the screens render; DB values are independent
        re-pulls of the same curated functions. Hidden debug surface — not linked from nav.
      </p>
      {!rows && !err && (
        <ul>
          <li>{wait("inventory-live", inv)}</li>
          <li>{wait("sales-live", sales)}</li>
          <li>{wait("daybook-live", daybook)}</li>
          <li>{wait("dashboard-live", dash)}</li>
          <li>{running ? "independent re-pull: running…" : "independent re-pull: waiting for hooks"}</li>
        </ul>
      )}
      {err && <p style={{ color: "#b91c1c" }}>ERROR: {err}</p>}
      {rows && (
        <>
          <table style={{ borderCollapse: "collapse", marginBottom: 16 }}>
            <thead>
              <tr>
                {["section", "widget", "UI value", "DB value", "match?", "note"].map((h) => (
                  <th key={h} style={{ border: "1px solid #ccc", padding: "4px 8px", textAlign: "left", background: "#f5f5f5" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} style={{ background: r.status === "MISMATCH" ? "#fee2e2" : r.status === "MATCH" ? "#f0fdf4" : "#fffbeb" }}>
                  <td style={{ border: "1px solid #ddd", padding: "4px 8px" }}>{r.section}</td>
                  <td style={{ border: "1px solid #ddd", padding: "4px 8px" }}>{r.widget}</td>
                  <td style={{ border: "1px solid #ddd", padding: "4px 8px", textAlign: "right" }}>{r.ui}</td>
                  <td style={{ border: "1px solid #ddd", padding: "4px 8px", textAlign: "right" }}>{r.db}</td>
                  <td style={{ border: "1px solid #ddd", padding: "4px 8px", fontWeight: 700 }}>{r.status}</td>
                  <td style={{ border: "1px solid #ddd", padding: "4px 8px", color: "#666", maxWidth: 380 }}>{r.note ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <pre id="validation-text" style={{ whiteSpace: "pre", overflowX: "auto", background: "#0b1729", color: "#e5e7eb", padding: 12, borderRadius: 6 }}>{text}</pre>
        </>
      )}
    </div>
  );
}
