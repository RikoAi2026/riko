/* Table registry — each primitive tool result's rows are registered as a table with a
   stable id (t1, t2, …) surfaced to the model in the digest. final_answer.charts
   reference a table by id; the chart binder aggregates values straight from these rows
   (never model-supplied). Parallel to the cell pool but for tabular chart data. */

import { num, type PrimitiveRow } from "./tools/types";
import type { Unit } from "./tools/types";

export interface RegisteredTable {
  id: string;
  tool: string;
  columns: string[];
  rows: PrimitiveRow[];
}

/** A reference to one value in a registered table, as the digest advertises it: "t3.r7.amount".
 *  Cell ids (c1, c2) address a computed figure; this addresses a row the model was SHOWN. */
export interface TableRef { tableId: string; rowIndex: number; column: string }

const TABLE_REF_RE = /^(t\d+)\.r(\d+)\.([A-Za-z_][A-Za-z0-9_]*)$/;

export function parseTableRef(id: string): TableRef | null {
  const m = TABLE_REF_RE.exec(id.trim());
  return m ? { tableId: m[1], rowIndex: Number(m[2]), column: m[3] } : null;
}

/* A column's unit, so a derived figure lands in the right guard pool and formats correctly.
   Everything a primitive returns that isn't explicitly a day-count or an entity count is money —
   these RPCs have no other numeric kind. */
const DAY_COLS = new Set([
  "max_days_overdue", "days_overdue",
  // hoisted out of jsonb (digest.ts HOIST)
  "days_since_sold", "oldest_days", "newest_days",
]);
/* Quantities and tallies. The hoisted entries matter as much as the original ones: the digest now
   invites the model to cite a row column in `derive` ("t1.r4.value_sold"), so an inventory QUANTITY
   or a bill COUNT is reachable as an operand — and everything not listed here falls through to
   currency, which would format 7,238 units sold as ₹7,238 and file it in the rupee guard pool.
   Rates (rate, avg_rate, standard_selling_price, master_mrp_rate…) are money and belong there. */
const COUNT_COLS = new Set([
  "open_bills", "voucher_count", "stock_ledger_count", "total_count", "row_count",
  // hoisted out of jsonb (digest.ts HOIST)
  "qty", "qty_sold", "qty_purchased", "closing_qty", "units_sold",
  "sales_lines", "purchase_lines", "total_stock_items",
  "bill_count", "distinct_bills", "distinct_parties", "txn_count", "other_matches",
]);

export function columnUnit(column: string): Unit {
  if (DAY_COLS.has(column)) return "days";
  if (COUNT_COLS.has(column)) return "count";
  return "currency";
}

/** Name a table cell the way a reader would: "amount of INV/1", not "t3.r7.amount". */
const LABEL_COLS = ["ledger_name", "party_name", "grp", "ref", "voucher_type", "primary_group", "nature_of_group"];

export function describeTableCell(ref: TableRef, row: PrimitiveRow): string {
  const who = LABEL_COLS.map((c) => row[c]).find((v) => typeof v === "string" && v.trim());
  return who ? `${ref.column} of ${who}` : `${ref.tableId}.r${ref.rowIndex}.${ref.column}`;
}

export class TableRegistry {
  private tables: RegisteredTable[] = [];

  add(tool: string, rows: PrimitiveRow[]): RegisteredTable {
    const columns = rows.length ? Object.keys(rows[0]) : [];
    const t: RegisteredTable = { id: `t${this.tables.length + 1}`, tool, columns, rows };
    this.tables.push(t);
    return t;
  }

  get(id: string): RegisteredTable | undefined {
    return this.tables.find((t) => t.id === id);
  }

  all(): RegisteredTable[] {
    return [...this.tables];
  }

  /** Resolve "t3.r7.amount" → a numeric operand. Returns undefined (never throws) when the ref
   *  is malformed or points outside the table, so the caller can report it to the model. */
  resolveRef(id: string): { value: number; unit: Unit; label: string } | undefined {
    const ref = parseTableRef(id);
    if (!ref) return undefined;
    const row = this.get(ref.tableId)?.rows[ref.rowIndex];
    const raw = row?.[ref.column];
    if (raw == null || !Number.isFinite(Number(raw))) return undefined;
    return { value: num(raw), unit: columnUnit(ref.column), label: describeTableCell(ref, row!) };
  }
}
