"use client";

/* ═══════════════════════════════════════════════════════════════
   ledger-statement-live — data layer for the Ledger drill-down +
   the first-class "Ledger Report".

   Two hooks, both reuse the proven primitives:
     - useLedgerList(window): the searchable catalogue of every
       ledger/party for the period. Sourced from Tally's OWN computed
       statements (get_financial_snapshot_lines for BOTH P&L and
       Balance Sheet), flattening the level-1 ledger lines so the list
       is exactly the ledgers Tally itself reports — no separate RPC.
     - useLedgerStatement(...): one ledger's transactions with a
       running balance, paged via fetchLedgerTransactions (the same
       RPC the dashboard drill uses).

   All money math stays consistent with reports-live.ts (num, iso).
   Degrades to empty on error — never fabricates.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { rpc, num } from "./founder-briefing-live";
import { fetchLedgerTransactions } from "./drilldown-live";
import { useLiveMode, useLiveCompany } from "./live-data";

/* ── A single ledger/party in the catalogue ── */
export interface LedgerRef {
  name: string;
  group: string | null;
  side: string | null;
  closing: number;
}

interface RawLine {
  level: number;
  sort_order: number;
  line_name: string;
  line_kind: string;
  side: string | null;
  amount: unknown;
  display_amount: unknown;
}

/* ── ledger list cache (keyed by company|period), mirroring reports-live.ts ── */
const listCache = new Map<string, LedgerRef[]>();
const listPending = new Set<string>();
const listSubs = new Set<() => void>();
const notifyList = () => listSubs.forEach((f) => f());
const listKey = (cid: number, label: string) => `${cid}|${label}`;

/* Flatten a snapshot's level-1 ledger lines, tagging each with its
   nearest preceding level-0 group name. */
function ledgersFromLines(rows: RawLine[]): LedgerRef[] {
  const out: LedgerRef[] = [];
  let group: string | null = null;
  for (const l of [...rows].sort((a, b) => a.sort_order - b.sort_order)) {
    if (l.level === 0) {
      group = l.line_name;
    } else if (l.level === 1) {
      out.push({
        name: l.line_name,
        group,
        side: l.side,
        closing: num(l.display_amount ?? l.amount),
      });
    }
  }
  return out;
}

/* Tally's snapshot flattens to 2 levels and mislabels sub-GROUPS as
   level-1 "ledger" lines (e.g. "Sundry Creditors", "Duties & Taxes"). These
   are groups, not ledgers — they never drill to transactions. We exclude the
   standard Tally primary + common sub-group names so the catalogue stays a
   list of ledgers. (A proper get_ledgers RPC would remove the need for this.) */
const TALLY_GROUPS = new Set(
  [
    "Capital Account", "Reserves & Surplus", "Loans (Liability)", "Bank OD A/c", "Bank OCC A/c",
    "Secured Loans", "Unsecured Loans", "Current Liabilities", "Duties & Taxes", "Provisions",
    "Sundry Creditors", "Current Assets", "Bank Accounts", "Cash-in-Hand", "Cash and Bank",
    "Deposits (Asset)", "Loans & Advances (Asset)", "Stock-in-Hand", "Sundry Debtors",
    "Fixed Assets", "Investments", "Misc. Expenses (Asset)", "Suspense A/c", "Branch / Divisions",
    "Sales Accounts", "Purchase Accounts", "Direct Incomes", "Indirect Incomes",
    "Direct Expenses", "Indirect Expenses", "Income (Direct)", "Income (Indirect)",
    "Expenses (Direct)", "Expenses (Indirect)", "Profit & Loss A/c",
  ].map((g) => g.toLowerCase()),
);

/* The catalogue is assembled from the RPCs that actually enumerate LEAF
   ledgers — the P&L snapshot only carries a 4-line trading summary, so the
   transactional ledgers (expenses, parties) must come from elsewhere:
     - get_expense_breakdown_by_ledger → expense ledgers (these DO drill to
       transactions, e.g. "Rent Expenses", "CAC - Facebook").
     - get_receivables_from_ledger / get_payables_from_ledger → party balances.
     - get_drill_cash_bank_accounts → cash/bank leaf ledgers.
     - get_financial_snapshot_lines (Balance Sheet) → the remaining BS ledgers.
   Deduped by name (expenses win so they keep their drillable P&L identity). */
/* get_financial_snapshot_lines only accepts the 5 fixed snapshot keys. The
   period picker for ledger/rich reports is the dashboard FY control, whose label
   is e.g. "FY 2025-26" — not a snapshot key — so we map any non-snapshot label
   to a valid one (the BS list is the stable chart-of-accounts; balances are
   re-derived per window when a ledger is opened). Expense/party/cash sources use
   the actual from/to window. */
const SNAP_KEYS = new Set(["this_month", "last_month", "this_quarter", "this_year", "last_year"]);
async function fetchLedgerList(cid: number, label: string, from: string, to: string): Promise<void> {
  const key = listKey(cid, label);
  if (listCache.has(key) || listPending.has(key)) return;
  listPending.add(key);
  try {
    const snapKey = SNAP_KEYS.has(label) ? label : "this_year";
    const [expRes, recv, pay, cashBank, bs] = await Promise.all([
      rpc<{ breakdown?: unknown }>("get_expense_breakdown_by_ledger", { p_company_id: cid, start_date: from, end_date: to }).catch(() => [] as { breakdown?: unknown }[]),
      rpc<Record<string, unknown>>("get_receivables_from_ledger", { p_company_id: cid }).catch(() => [] as Record<string, unknown>[]),
      rpc<Record<string, unknown>>("get_payables_from_ledger", { p_company_id: cid }).catch(() => [] as Record<string, unknown>[]),
      rpc<Record<string, unknown>>("get_drill_cash_bank_accounts", { p_company_id: cid }).catch(() => [] as Record<string, unknown>[]),
      rpc<RawLine>("get_financial_snapshot_lines", { p_company_id: cid, p_report_type: "balance_sheet", p_period_key: snapKey }).catch(() => [] as RawLine[]),
    ]);

    const bd = (expRes[0]?.breakdown);
    const expenses: LedgerRef[] = Array.isArray(bd)
      ? (bd as Record<string, unknown>[])
          .map((b) => ({ name: String(b.ledger_name ?? ""), group: b.ledger_group != null ? String(b.ledger_group) : "Expenses", side: "expense" as string, closing: num(b.total_amount) }))
          .filter((l) => l.name && l.closing !== 0)
      : [];
    const debtors: LedgerRef[] = recv
      .map((r) => ({ name: String(r.party_name ?? ""), group: "Sundry Debtors", side: "asset" as string, closing: num(r.outstanding_amount) }))
      .filter((l) => l.name);
    const creditors: LedgerRef[] = pay
      .map((r) => ({ name: String(r.party_name ?? ""), group: "Sundry Creditors", side: "liability" as string, closing: num(r.outstanding_amount) }))
      .filter((l) => l.name);
    const banks: LedgerRef[] = cashBank
      .map((r) => ({ name: String(r.ledger_name ?? ""), group: r.ledger_group != null ? String(r.ledger_group) : "Cash & Bank", side: "asset" as string, closing: num(r.balance) }))
      .filter((l) => l.name && !/^total/i.test(l.name));
    const bsLedgers = ledgersFromLines(bs);

    // Leaf transactional ledgers first (expenses, parties, banks) so they win
    // on dedup; BS snapshot lines fill in the rest.
    const seen = new Set<string>();
    const merged: LedgerRef[] = [];
    for (const l of [...expenses, ...debtors, ...creditors, ...banks, ...bsLedgers]) {
      const n = l.name.trim();
      const k = n.toLowerCase();
      if (!n || seen.has(k) || TALLY_GROUPS.has(k)) continue; // drop groups + dupes
      seen.add(k);
      merged.push({ ...l, name: n });
    }
    merged.sort((a, b) => a.name.localeCompare(b.name));
    listCache.set(key, merged);
  } catch {
    listCache.set(key, []);
  } finally {
    listPending.delete(key);
    notifyList();
  }
}

export function useLedgerList(
  window: { label: string; from: string; to: string } | null,
): { ledgers: LedgerRef[]; loading: boolean } {
  const live = useLiveMode();
  const cid = useLiveCompany();
  const [, setTick] = useState(0);

  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    listSubs.add(bump);
    return () => {
      listSubs.delete(bump);
    };
  }, []);

  const label = window?.label ?? null;
  const from = window?.from ?? null;
  const to = window?.to ?? null;
  useEffect(() => {
    if (live && cid && label && from && to) void fetchLedgerList(cid, label, from, to);
  }, [live, cid, label, from, to]);

  const ledgers = live && cid && label ? listCache.get(listKey(cid, label)) ?? null : null;
  return { ledgers: ledgers ?? [], loading: live === true && !!label && ledgers === null };
}

/** Clear the ledger-list cache (e.g. on a global reports retry). */
export function retryLedgerList(): void {
  listCache.clear();
  notifyList();
}

/* ── One ledger's running statement ── */
export interface LedgerTxn {
  tally_id: number;
  date: string | null;
  vchType: string;
  party: string | null;
  vchNo: string | null;
  debit: number;
  credit: number;
  running: number;
}

const PAGE = 50;

export function useLedgerStatement(
  ledgerName: string | null,
  window: { from: string; to: string } | null,
  closing: number,
): {
  opening: number;
  rows: LedgerTxn[];
  closing: number;
  total: number;
  loading: boolean;
  error: string | null;
  loadMore: () => void;
  hasMore: boolean;
} {
  const live = useLiveMode();
  const cid = useLiveCompany();
  const from = window?.from ?? null;
  const to = window?.to ?? null;

  // Raw (signed) txn rows accumulated across pages, oldest→newest as the RPC returns.
  const [raw, setRaw] = useState<
    { tally_id: number; date: string | null; vchType: string; party: string | null; vchNo: string | null; debit: number; credit: number }[]
  >([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset when the target ledger / window changes.
  useEffect(() => {
    setRaw([]);
    setTotal(0);
    setOffset(0);
    setError(null);
  }, [ledgerName, from, to, cid]);

  // Fetch the page at the current offset.
  useEffect(() => {
    if (!live || !cid || !ledgerName) return;
    let alive = true;
    setLoading(true);
    setError(null);
    fetchLedgerTransactions(cid, ledgerName, from, to, PAGE, offset)
      .then(({ rows, total: t }) => {
        if (!alive) return;
        const mapped = rows.map((r) => ({
          tally_id: r.tally_id,
          date: r.invoice_date,
          vchType: r.voucher_type_name,
          party: r.party_name,
          vchNo: r.invoice_number,
          debit: r.debit,
          credit: r.credit,
        }));
        setTotal(t);
        setRaw((prev) => (offset === 0 ? mapped : [...prev, ...mapped]));
        setLoading(false);
      })
      .catch((e) => {
        if (!alive) return;
        setError(e instanceof Error ? e.message : "Could not load ledger statement");
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [live, cid, ledgerName, from, to, offset]);

  // opening = closing − Σ(debit − credit) over the period's loaded movement.
  // When all rows are loaded this is exact; while paging it tracks the loaded
  // slice (the running balances stay internally consistent regardless).
  const netMovement = raw.reduce((s, r) => s + (r.debit - r.credit), 0);
  const opening = closing - netMovement;

  let bal = opening;
  const rows: LedgerTxn[] = raw.map((r) => {
    bal = bal + r.debit - r.credit;
    return {
      tally_id: r.tally_id,
      date: r.date,
      vchType: r.vchType,
      party: r.party,
      vchNo: r.vchNo,
      debit: r.debit,
      credit: r.credit,
      running: bal,
    };
  });

  const hasMore = raw.length < total;
  const loadMore = () => {
    if (!loading && hasMore) setOffset((o) => o + PAGE);
  };

  return { opening, rows, closing, total, loading, error, loadMore, hasMore };
}
