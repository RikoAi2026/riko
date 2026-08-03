/* Pure row→value extractors — the per-term reducers that turn a primitive's
   returned rows into the single number a recipe term contributes.

   Every sign/pick rule here is verified live against co-77 (dev-RDS 2026-07-20,
   docs/architecture/rpc-semantics.md). These are pure and unit-tested with
   representative rows — no network. */

import { num, type PrimitiveRow } from "../tools/types";

const ci = (v: unknown) => String(v ?? "").trim().toLowerCase();

/** Σ closing over all returned rows (the deterministic total — never a model hand-add).
 *  Used for balance_sheet_size (Σ of bs_side rows) and group subtree totals. */
export function sumClosing(rows: PrimitiveRow[]): number {
  return rows.reduce((s, r) => s + num(r.closing), 0);
}

/** Signed Σ closing, negated — for Cr-natured totals (Income, Sundry Creditors) so
 *  the metric reads positive. Income/liability closings are stored negative (Cr). */
export function sumClosingNeg(rows: PrimitiveRow[]): number {
  return -sumClosing(rows);
}

/* ── period FLOW, for P&L terms ────────────────────────────────────────────────
   `closing` is a running balance: ledger opening + EVERY posting up to to_date. For a
   balance-sheet figure that is exactly right. For a P&L figure over a window it is not —
   it silently answers "since the books began" to a question about one year. On a book
   holding six financial years (dev co-77) net sales for FY24-25 came back as ₹9.23Cr,
   the 2020→2025 total, against ₹62.5L actually posted that year.

   The window-only movement is what a P&L means, and both primitives expose it:
   get_nature returns `period_net` (Dr − Cr inside the window); get_group returns the two
   sides. Dr-positive, so an Income/Sales flow is negative and gets negated below —
   the same convention as sumClosing/sumClosingNeg.

   These agree with the closing-based figures whenever the window spans the whole book,
   which is why the change is invisible on single-FY tenants. */

/** One row's period movement, Dr-positive. Prefers the RPC's own `period_net` and falls
 *  back to the debit/credit pair, so it reads get_nature and get_group rows alike. */
function periodNet(r: PrimitiveRow): number {
  const own = (r as { period_net?: unknown }).period_net;
  return own === null || own === undefined ? num(r.period_debit) - num(r.period_credit) : num(own);
}

/** Σ the period movement (Dr-positive) — for Dr-natured P&L flows (Expenses, Purchases). */
export function sumPeriodNet(rows: PrimitiveRow[]): number {
  return rows.reduce((s, r) => s + periodNet(r), 0);
}

/** Σ the period movement, negated — for Cr-natured P&L flows (Income, Sales) so the
 *  metric reads positive. */
export function sumPeriodNetNeg(rows: PrimitiveRow[]): number {
  return -sumPeriodNet(rows);
}

/** The `closing` of the single row matching a nature_of_group (case-insensitive).
 *  For nature-grain P&L totals (Expenses is Dr → positive; sign handled by caller). */
export function natureClosing(nature: string): (rows: PrimitiveRow[]) => number {
  const want = ci(nature);
  return (rows) => sumClosing(rows.filter((r) => ci(r.nature_of_group) === want));
}

/** natureClosing negated (Income/Sales → revenue-positive). */
export function natureClosingNeg(nature: string): (rows: PrimitiveRow[]) => number {
  const f = natureClosing(nature);
  return (rows) => -f(rows);
}

/** A bs_side row's `closing`, picked by primary_group (case-insensitive), signed as the
 *  RPC returns it (Assets side +Dr, Liabilities side −Cr). Caller applies abs/neg.
 *
 *  ⚠️ bs_side rows are obtained by calling get_nature(grain='bs_side', p_nature=SIDE)
 *  where SIDE ∈ {'Assets','Liabilities'} — p_nature is the SIDE, NOT the group name
 *  (RPC body line 164). This picker then selects the group row from that side. */
export function bsSideGroup(primaryGroup: string): (rows: PrimitiveRow[]) => number {
  const want = ci(primaryGroup);
  return (rows) => {
    const row = rows.find((r) => ci(r.primary_group) === want);
    return row ? num(row.closing) : 0;
  };
}

/** A bs_side group value as a positive magnitude (abs) — for Liabilities-side figures
 *  (Current Liabilities) that come back negative (Cr). */
export function bsSideGroupAbs(primaryGroup: string): (rows: PrimitiveRow[]) => number {
  const f = bsSideGroup(primaryGroup);
  return (rows) => Math.abs(f(rows));
}

/** Σ signed `closing` of bs_side rows whose primary_group is in a SET (case-insensitive).
 *  For figures that span several top-level groups AND can land on either side — notably
 *  equity, where "Profit & Loss A/c" (retained earnings) sits on the Liabilities side when
 *  cumulative profit but the Assets side when cumulative loss. Keeping the sign lets a
 *  caller sum both sides and negate once (Cr → positive net worth). Generic across
 *  tenants: matches only Tally's reserved equity group names, whichever side they fall on. */
export function bsSideGroupsSum(primaryGroups: string[]): (rows: PrimitiveRow[]) => number {
  const want = new Set(primaryGroups.map(ci));
  return (rows) => rows.filter((r) => want.has(ci(r.primary_group))).reduce((s, r) => s + num(r.closing), 0);
}

/** get_stock closing_stock (value mode → always ≥ 0). Reads the first row. */
export function stockClosing(rows: PrimitiveRow[]): number {
  return rows.length ? num(rows[0].closing_stock) : 0;
}

/** Σ closing of Asset-nature rows whose primary_group names cash/bank — from a
 *  get_nature(nature='Assets', grain='primary_group') call. The Assets-nature filter
 *  excludes any Bank-OD LIABILITY, so this never nets an overdraft against real cash.
 *  Tenant-agnostic to the common Tally schemes ("Cash and Bank", "Cash-in-Hand" +
 *  "Bank Accounts"). */
const CASH_BANK = /cash|bank/i;
export function cashBankClosing(rows: PrimitiveRow[]): number {
  return rows
    .filter((r) => CASH_BANK.test(String(r.primary_group ?? "")))
    .reduce((s, r) => s + num(r.closing), 0);
}
