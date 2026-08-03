/* Tool-result digests. Two audiences per the doc (§4, §6):
     • `model`  — a COMPACT payload sent back as the toolResult (headline values + a
                  bounded row sample, typed columns), so iterations stay cheap;
     • `ui`     — a one-line human summary for the timeline (rows_ref carries the full
                  table in the journal).
   Never dumps full rows into the model context. */

import { num, type CoreToolName, type PrimitiveRow } from "./tools/types";
import type { Canonical } from "./recipes/types";

/** Default rows shown to the model per result. Overridable per run via the admin registry's
 *  `digest_max_rows` — see digestRows' maxRows parameter. */
const MAX_MODEL_ROWS = 12;
/** When a result is truncated we lead with the RANKED rows; chronological context is still
 *  worth a few rows for a statement, but not twelve of them. */
const MAX_SEQUENCE_ROWS = 4;
/* Money is rendered to the PAISA. Tally holds real paisa (verified on dev: 572376.72, 342054.81,
   -140528.09), and reports/interpret.ts + the chat card's raw table already showed them — only this
   lane rounded to whole rupees, so the same figure read differently in a statement and in an answer.
   Always two decimals, so a clean amount still lines up with a paisa one in a column. */
const inr = (n: number) =>
  "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export interface Digest {
  model: unknown;
  ui: string;
}

/** Columns worth showing the model, per primitive (keeps the payload tight). */
const KEY_COLS: Record<CoreToolName, string[]> = {
  get_nature: ["nature_of_group", "primary_group", "ledger_name", "closing", "period_net", "balance_type"],
  get_group: ["party_name", "closing", "period_net", "open_bills", "max_days_overdue", "total_open"],
  get_ledger: ["row_kind", "txn_date", "voucher_type", "ref", "amount", "running_balance", "closing"],
  get_voucher: ["grp", "voucher_count", "total_value", "gst_amount", "receivable"],
  get_stock: ["source", "closing_stock", "as_of_date"],
};

/* The column whose MAGNITUDE ranks a row, per primitive — first one actually present wins.
   This is the fix for the defect that made "what caused the large cash inflow?" unanswerable:
   the digest used to hand the model `rows.slice(0, 12)` in the primitive's own order, which for
   a ledger statement is DATE order. A 416-row April bank statement therefore showed twelve
   early, small transactions and hid the large receipt the question was about — and no primitive
   accepts a sort argument, while `limit` sizes the RPC result, not this window. The model can
   plan perfectly and still never see the evidence. Ranking by magnitude, plus the aggregates
   below, answers the whole "largest / top / who drove this" family in ONE call. */
const RANK_COLS: Record<CoreToolName, string[]> = {
  get_nature: ["closing", "period_net"],
  get_group: ["closing", "total_open"],
  get_ledger: ["amount", "debit", "credit", "closing"],
  get_voucher: ["total_value", "receivable", "gst_amount"],
  get_stock: ["closing_stock"],
};

/** Identity columns that must survive into a ranked row so the model can NAME the driver. */
const ID_COLS = [
  "ledger_name", "party_name", "grp", "ref", "txn_date", "voucher_type",
  "primary_group", "nature_of_group", "row_kind", "source",
];

function pick(row: PrimitiveRow, cols: string[]): PrimitiveRow {
  const out: PrimitiveRow = {};
  for (const c of cols) if (row[c] !== undefined) out[c] = row[c];
  return out;
}

/** The first rank column this result actually carries a usable number in. */
function measureCol(tool: CoreToolName, rows: PrimitiveRow[]): string | undefined {
  return (RANK_COLS[tool] ?? []).find((c) => rows.some((r) => r[c] != null && Number.isFinite(Number(r[c]))));
}

/** Deterministic aggregates over the measure — the model may quote these directly, and
 *  harvestRaw puts them in the guard pool, so a total no longer needs mental arithmetic. */
function aggregates(rows: PrimitiveRow[], col: string) {
  const vals = rows.map((r) => num(r[col])).filter((n) => Number.isFinite(n));
  if (!vals.length) return undefined;
  return {
    measure: col,
    sum: vals.reduce((s, n) => s + n, 0),
    min: Math.min(...vals),
    max: Math.max(...vals),
  };
}

/** A one-line headline that reflects what the rows ACTUALLY hold.
 *  Previously every non-voucher tool summed `closing`, so a ledger statement — whose rows carry
 *  debit/credit/amount and no `closing` at all — always read "Σclosing ₹0", i.e. "this account
 *  is empty", on a 416-row month. */
function headline(tool: CoreToolName, rows: PrimitiveRow[], agg: ReturnType<typeof aggregates>): string {
  if (!rows.length) return "no rows";
  if (tool === "get_stock") return `closing stock ${inr(num(rows[0].closing_stock))} (${rows[0].source})`;
  if (tool === "get_voucher") {
    const total = rows.reduce((s, r) => s + num(r.total_value), 0);
    const count = rows.reduce((s, r) => s + num(r.voucher_count), 0);
    return `${rows.length} group(s), ${count} vouchers, ${inr(total)}`;
  }
  if (tool === "get_ledger" && rows.some((r) => r.debit != null || r.credit != null)) {
    const dr = rows.reduce((s, r) => s + num(r.debit), 0);
    const cr = rows.reduce((s, r) => s + num(r.credit), 0);
    return `${rows.length} txn(s), Dr ${inr(dr)}, Cr ${inr(cr)}`;
  }
  const overdue = rows.reduce((s, r) => Math.max(s, num(r.max_days_overdue)), 0);
  // No measure column → just the count. The fallback used to repeat it, printing "1 row(s), 1 row(s)"
  // (seen in a live trail on 2026-07-31).
  const head = agg ? `${rows.length} row(s), Σ${agg.measure} ${inr(agg.sum)}` : `${rows.length} row(s)`;
  return head + (overdue ? `, oldest ${overdue}d` : "");
}

/* A P&L figure for a window IS the period movement; `closing` is the running balance since the
   books began, and on a multi-FY company file the two differ by years (dev co-77: ₹9.23Cr vs the
   ₹62.5L actually posted in FY24-25). get_nature returns `period_net` outright, get_group returns
   only the two sides of it — so derive it wherever it is missing and show the model both numbers.
   Two things depend on this: the model can SEE the flow rather than inferring it from a running
   balance, and — because execute.ts harvests this digest into the provenance pool — the flow is a
   quotable figure at all. Deriving it here rather than in the RPC keeps the UI's tables and
   exports exactly as the primitive returned them. */
const withPeriodNet = (rows: PrimitiveRow[]): PrimitiveRow[] =>
  rows.map((r) =>
    r.period_net == null && (r.period_debit != null || r.period_credit != null)
      ? { ...r, period_net: num(r.period_debit) - num(r.period_credit) }
      : r);

/** Digest a primitive's rows: aggregates over the measure, plus a sample the model can act on.
 *  `tableId` makes every shown row addressable as `t3.r7`, which is what lets `derive` do
 *  arithmetic over real rows instead of the model doing it in its head. */
export function digestRows(tool: CoreToolName, tool_rows: PrimitiveRow[], tableId?: string, maxRows = MAX_MODEL_ROWS): Digest {
  const rows = withPeriodNet(tool_rows);
  const cols = KEY_COLS[tool] ?? Object.keys(rows[0] ?? {});
  const limit = Math.max(1, Math.floor(maxRows));
  const truncated = rows.length > limit;
  const mcol = measureCol(tool, rows);
  const agg = mcol ? aggregates(rows, mcol) : undefined;

  // Carry the row's registry index, never the sample index — a ranked sample reorders rows,
  // and a ref that shifted with the sort would silently point at the wrong transaction.
  // `row_ref`, not `ref`: get_ledger rows carry their OWN `ref` column (the voucher number), and
  // an injected `ref` was silently overwritten by it — losing the handle on exactly the tool where
  // row-level arithmetic matters most.
  const shown = (r: PrimitiveRow, i: number, extra: string[] = []): PrimitiveRow => ({
    ...(tableId ? { row_ref: `${tableId}.r${i}` } : {}),
    ...pick(r, [...new Set([...cols, ...extra])]),
  });
  const indexed = rows.map((r, i) => ({ r, i }));

  const model: Record<string, unknown> = { row_count: rows.length, truncated, ...(agg ?? {}) };

  if (!truncated) {
    model.rows = indexed.map(({ r, i }) => shown(r, i));
  } else if (mcol) {
    /* Ranked first — this is the part the model was missing. `top_rows` carries identity columns
       so it can say WHICH party/voucher, not just how much. */
    model.top_rows = [...indexed]
      .sort((a, b) => Math.abs(num(b.r[mcol])) - Math.abs(num(a.r[mcol])))
      .slice(0, limit)
      .map(({ r, i }) => shown(r, i, ID_COLS));
    model.top_rows_note =
      `The ${rows.length} rows are ranked by |${mcol}| — these are the largest. ` +
      `Use sum/min/max above for totals; cite a row in 'derive' by its row_ref plus a column (e.g. "${tableId}.r4.${mcol}").`;
    if (tool === "get_ledger") model.first_rows = indexed.slice(0, MAX_SEQUENCE_ROWS).map(({ r, i }) => shown(r, i));
  } else {
    model.rows = indexed.slice(0, limit).map(({ r, i }) => shown(r, i));
  }

  return { model, ui: headline(tool, rows, agg) };
}

/** Round a canonical value to a clean, quotable precision by unit — so the model quotes
 *  "0.61" / "75.2%" / "₹19,39,478.42", never a raw 17-dp float. The guard's tolerance
 *  accepts the rounded form against the raw pool value.
 *  Currency keeps the PAISA: this used to be Math.round, which is why an answer could never quote
 *  ₹5,72,376.72 — the model was handed 572377 and had nothing more precise to say. Snapping to 2dp
 *  still removes float noise, which was the only thing the integer round was there for. */
function roundByUnit(value: number, unit: string): number {
  if (unit === "ratio") return Math.round(value * 100) / 100;
  if (unit === "percent") return Math.round(value * 10) / 10;
  if (unit === "currency") return Math.round(value * 100) / 100;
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
  /* Each term rounds by ITS OWN unit. The unit was hardcoded to "currency", so a ratio term of 0.61
     reached the model as 1 and a percent term of 4.7 as 5 — not a rounding nicety but a wrong
     number. Latent in the shipped recipes (none refs a non-currency metric today) yet reachable the
     moment someone adds one in the admin console, since evaluate.ts gives a ref-sourced term the
     referenced metric's unit and six ref-able metrics are ratio/percent/days. */
  const terms = Object.fromEntries(
    Object.entries(c.terms).map(([k, cell]) => [k, roundByUnit(cell.value, cell.unit)]),
  );
  return {
    // `value` is the clean number to quote; `display` is the formatted string.
    model: { metric: c.metric, value, display: fmt, unit: c.unit, terms },
    ui: `${c.metric} = ${fmt}`,
  };
}
