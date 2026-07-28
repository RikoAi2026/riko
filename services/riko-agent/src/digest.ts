/* Tool-result digests. Two audiences per the doc (§4, §6):
     • `model`  — a COMPACT payload sent back as the toolResult (headline values + a
                  bounded row sample, typed columns), so iterations stay cheap;
     • `ui`     — a one-line human summary for the timeline (rows_ref carries the full
                  table in the journal).
   Never dumps full rows into the model context. */

import { num, type CoreToolName, type PrimitiveRow } from "./tools/types";
import type { Canonical } from "./recipes/types";

const MAX_MODEL_ROWS = 12;
const inr = (n: number) =>
  "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 0 });

export interface Digest {
  model: unknown;
  ui: string;
}

/** Columns worth showing the model, per primitive (keeps the payload tight). */
const KEY_COLS: Record<CoreToolName, string[]> = {
  get_nature: ["nature_of_group", "primary_group", "ledger_name", "closing", "balance_type"],
  get_group: ["party_name", "closing", "open_bills", "max_days_overdue", "total_open"],
  get_ledger: ["row_kind", "txn_date", "voucher_type", "ref", "amount", "running_balance", "closing"],
  get_voucher: ["grp", "voucher_count", "total_value", "gst_amount", "receivable"],
  get_stock: ["source", "closing_stock", "as_of_date"],
};

function pick(row: PrimitiveRow, cols: string[]): PrimitiveRow {
  const out: PrimitiveRow = {};
  for (const c of cols) if (row[c] !== undefined) out[c] = row[c];
  return out;
}

/** Digest a primitive's rows. Chooses a headline currency column when present. */
export function digestRows(tool: CoreToolName, rows: PrimitiveRow[]): Digest {
  const cols = KEY_COLS[tool] ?? Object.keys(rows[0] ?? {});
  const sample = rows.slice(0, MAX_MODEL_ROWS).map((r) => pick(r, cols));
  const truncated = rows.length > MAX_MODEL_ROWS;

  // headline: sum of the dominant currency column if the tool has one
  let ui: string;
  if (tool === "get_stock") {
    ui = rows.length ? `closing stock ${inr(num(rows[0].closing_stock))} (${rows[0].source})` : "no stock";
  } else if (tool === "get_voucher") {
    const total = rows.reduce((s, r) => s + num(r.total_value), 0);
    const count = rows.reduce((s, r) => s + num(r.voucher_count), 0);
    ui = `${rows.length} group(s), ${count} vouchers, ${inr(total)}`;
  } else {
    const total = rows.reduce((s, r) => s + num(r.closing), 0);
    const overdue = rows.reduce((s, r) => Math.max(s, num(r.max_days_overdue)), 0);
    ui = `${rows.length} row(s), Σclosing ${inr(total)}` + (overdue ? `, oldest ${overdue}d` : "");
  }

  return {
    model: { row_count: rows.length, truncated, rows: sample },
    ui,
  };
}

/** Round a canonical value to a clean, quotable precision by unit — so the model quotes
 *  "0.61" / "75.2%" / "₹19,39,478", never a raw 17-dp float. The guard's tolerance
 *  accepts the rounded form against the raw pool value. */
function roundByUnit(value: number, unit: string): number {
  if (unit === "ratio") return Math.round(value * 100) / 100;
  if (unit === "percent") return Math.round(value * 10) / 10;
  if (unit === "currency") return Math.round(value);
  return value;
}

/** Digest a compute_metric canonical (its value + term provenance). */
export function digestMetric(c: Canonical): Digest {
  const value = roundByUnit(c.value, c.unit);
  const fmt =
    c.unit === "ratio" ? value.toFixed(2)
    : c.unit === "percent" ? value.toFixed(1) + "%"
    : c.unit === "currency" ? inr(value)
    : String(value);
  const terms = Object.fromEntries(
    Object.entries(c.terms).map(([k, cell]) => [k, roundByUnit(cell.value, "currency")]),
  );
  return {
    // `value` is the clean number to quote; `display` is the formatted string.
    model: { metric: c.metric, value, display: fmt, unit: c.unit, terms },
    ui: `${c.metric} = ${fmt}`,
  };
}
