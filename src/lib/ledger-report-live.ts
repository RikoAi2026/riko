"use client";

/* ═══════════════════════════════════════════════════════════════
   ledger-report-live — data hooks for the Ledger Report screen (dev).

   - useLedgerList(search, page): paginated + AJAX-searchable ledger list
     for the live company (get_company_ledgers). Stale responses are dropped
     so fast typing never shows an out-of-order page.
   - useLedgerReport(ledgerTallyId): the per-ledger voucher report
     (get_ledger_transactions) — opening-seeded Dr-positive running balance.

   Backend: get_company_ledgers / get_ledger_transactions on the dev gateway
   over the migrated books. Ledger key = ledger.tally_id (what
   voucher_ledger_entries.ledger_id stores). No client-side date math.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useRef, useState } from "react";
import { rpc, num } from "./founder-briefing-live";
import { useLiveCompany, useLiveMode } from "./live-data";

export const LEDGER_PAGE_SIZE = 25;

export interface LedgerRow {
  ledger_tally_id: number;
  ledger_name: string;
  primary_group: string;
  opening_balance: number;
  opening_balance_type: string; // 'Dr' | 'Cr'
  total_count: number;
}

export interface LedgerTxn {
  seq: number;
  invoice_date: string;
  voucher_type_name: string;
  invoice_number: string;
  particulars: string;
  debit: number;
  credit: number;
  running_balance: number; // Dr-positive (Dr = +, Cr = -)
}

/** Paginated, search-filtered ledger list for the live company. */
export function useLedgerList(search: string, page: number) {
  const live = useLiveMode();
  const cid = useLiveCompany();
  const [rows, setRows] = useState<LedgerRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqId = useRef(0);

  useEffect(() => {
    if (live !== true || !cid) {
      setRows(live === true ? [] : null);
      setTotal(0);
      return;
    }
    const myReq = ++reqId.current;
    setLoading(true);
    setError(null);
    rpc<LedgerRow>("get_company_ledgers", {
      p_company_id: cid,
      p_search: search.trim() || null,
      p_limit: LEDGER_PAGE_SIZE,
      p_offset: page * LEDGER_PAGE_SIZE,
    })
      .then((r) => {
        if (myReq !== reqId.current) return; // a newer query superseded this one
        setRows(
          r.map((x) => ({
            ledger_tally_id: num(x.ledger_tally_id),
            ledger_name: x.ledger_name,
            primary_group: x.primary_group,
            opening_balance: num(x.opening_balance),
            opening_balance_type: x.opening_balance_type,
            total_count: num(x.total_count),
          })),
        );
        setTotal(r[0] ? num(r[0].total_count) : 0);
      })
      .catch((e) => {
        if (myReq === reqId.current) setError(e instanceof Error ? e.message : "Failed to load ledgers");
      })
      .finally(() => {
        if (myReq === reqId.current) setLoading(false);
      });
  }, [live, cid, search, page]);

  return { rows, total, loading, error };
}

/** The selected ledger's voucher report (opening already known from the list row). */
export function useLedgerReport(ledgerTallyId: number | null) {
  const cid = useLiveCompany();
  const [txns, setTxns] = useState<LedgerTxn[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!ledgerTallyId || !cid) {
      setTxns(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setError(null);
    rpc<LedgerTxn>("get_ledger_transactions", { p_company_id: cid, p_ledger_tally_id: ledgerTallyId })
      .then((r) => {
        if (!alive) return;
        setTxns(
          r.map((x) => ({
            seq: num(x.seq),
            invoice_date: x.invoice_date,
            voucher_type_name: x.voucher_type_name,
            invoice_number: x.invoice_number,
            particulars: x.particulars,
            debit: num(x.debit),
            credit: num(x.credit),
            running_balance: num(x.running_balance),
          })),
        );
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : "Failed to load ledger report");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [ledgerTallyId, cid]);

  return { txns, loading, error };
}

/** Signed (Dr-positive) opening balance from a list row. */
export function signedOpening(r: LedgerRow): number {
  return r.opening_balance_type === "Dr" ? r.opening_balance : -r.opening_balance;
}

/** Format a Dr-positive signed amount as "1,234.00 Dr" / "… Cr" / "0.00". */
export function fmtDrCr(n: number): string {
  const abs = Math.abs(n);
  const s = abs.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (Math.round(n * 100) === 0) return "0.00";
  return `${s} ${n > 0 ? "Dr" : "Cr"}`;
}
