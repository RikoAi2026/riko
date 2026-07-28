/* Shared types for the Tier-0 primitives and the Tier-1 recipe layer.
   Row shapes mirror the live RETURNS clauses of the 5 RPCs (verified on dev-RDS
   2026-07-20 — see docs/backend/rpc-semantics-2026-07-20.md). */

export type Unit = "currency" | "ratio" | "percent" | "count" | "days";

export type CoreToolName =
  | "get_nature"
  | "get_group"
  | "get_ledger"
  | "get_voucher"
  | "get_stock";

/** get_nature — trial-balance / P&L / balance-sheet engine. */
export interface NatureRow {
  nature_of_group: string;
  primary_group: string;
  ledger_group: string | null;
  ledger_name: string | null;
  opening: number | null;
  period_debit: number | null;
  period_credit: number | null;
  closing: number | null;
  period_net: number | null;
  balance_type: string | null;
  detail: unknown;
}

/** get_group — one group's subtree: parties/ledgers + ageing (leaf rows, NO total row). */
export interface GroupRow {
  party_name: string;
  ledger_group: string | null;
  primary_group: string | null;
  opening: number | null;
  period_debit: number | null;
  period_credit: number | null;
  closing: number | null;
  balance_type: string | null;
  nature: string | null;
  credit_limit: number | null;
  contact: string | null;
  email: string | null;
  gstin: string | null;
  open_bills: number | null;
  max_days_overdue: number | null;
  total_open: number | null;
  on_account: number | null;
}

/** get_stock — inventory-computed closing stock (value mode: closing_stock ≥ 0). */
export interface StockRow {
  company_id: number;
  from_date: string;
  to_date: string;
  as_of_date: string | null;
  source: string;
  stock_ledger_count: number | null;
  signed_amount: number | null;
  closing_stock: number | null;
  detail: unknown;
}

/** Loose row bag — a primitive returns an array of one of the above row shapes. */
export type PrimitiveRow = Record<string, unknown>;

/** Numeric coercion that tolerates the string-numerics pg drivers sometimes return. */
export function num(v: unknown): number {
  if (v == null) return 0;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}
