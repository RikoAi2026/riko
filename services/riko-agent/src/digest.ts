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

/* ── the jsonb payload the model never saw ─────────────────────────────────────
   Three primitives return their mode-specific content in a jsonb column — get_stock in
   `detail`, get_voucher in `document`, get_ledger in `detail` — and KEY_COLS above lists only
   the scalar columns, so ALL of it was dropped before the model ever read a row.

   That is why "top 10 items sold" came back without item NAMES: get_stock(top_sold) puts the
   name in `detail.item`, the digest kept `source`/`closing_stock`, and the model could not name
   a single item it had just ranked. Same shape of hole on a day book (party/date/type live in
   `document`) and on a statement line (the counter-account — a Tally statement's "Particulars"
   — lives in `detail.particulars`).

   So hoist the scalars OUT of the payload onto the row. Curated per tool rather than "every
   key", for two reasons: the payload budget (get_voucher's `document` carries ~20 header fields
   and whole child arrays, which would crowd out reasoning), and provenance — execute.ts harvests
   this digest into the guard pool, so every NUMBER lifted here becomes a figure the model may
   legitimately quote. Both are deliberate calls, not accidents of the list.

   Emitted column name == source key, so this list is also exactly what may appear on a row. */
const HOIST: Partial<Record<CoreToolName, { col: string; keys: string[] }>> = {
  get_stock: {
    col: "detail",
    // Generous on purpose: get_stock has 8 modes and everything item-level is in `detail`,
    // but only ~6 keys exist per mode, so a row stays small.
    keys: [
      "item", "party", "stock_group",
      "qty", "value", "qty_sold", "value_sold", "qty_purchased", "value_purchased",
      "closing_qty", "closing_value",
      "avg_rate", "last_rate", "min_rate", "max_rate", "standard_selling_price", "master_mrp_rate",
      "units_sold", "sales_lines", "purchase_lines",
      "last_sold", "days_since_sold", "total_stock_items",
      "note", "error",
    ],
  },
  get_voucher: {
    col: "document",
    // list mode: who/when/what — without these a day-book digest is invoice numbers and amounts
    // with no party. `matched_on` explains WHY a text search hit. `lines` = the invoice's items.
    keys: ["date", "type", "party", "state", "reference", "narration", "party_gstin",
           "counts_in_totals", "matched_on", "lines"],
  },
  get_ledger: {
    col: "detail",
    keys: [
      "particulars", "narration", "reference",        // transactions: what the line was FOR
      "txn_count", "other_matches",                   // summary: incl. the fuzzy-match warning
      "bill_count", "distinct_bills", "distinct_parties", "outstanding_net", "oldest_days", "note",
      "ledger_group", "primary_group",                // list: browse context
    ],
  },
};

/** Long free text (a narration, a particulars list) is context, not a payload — cap it. */
const CAP = 160;
const capped = (s: string) => (s.length <= CAP ? s : s.slice(0, CAP - 1) + "…");

/** An invoice's inventory lines, trimmed to what answers "what was on this document".
 *
 *  Structured rather than a formatted string, on purpose: execute.ts harvests this digest into the
 *  provenance pool, and harvestRaw walks numbers — a string like "Boxes ×510 @9 = 4590" harvests
 *  NOTHING (Number() of it is NaN), so the model could see a line amount and then have it stripped
 *  from its own answer as unproven. Numbers in fields are quotable; numbers in prose are not.
 *
 *  ⚠️ `amount` reads debit/credit, NEVER gross_cost. On dev co-77 two lines of the same item carry
 *  gross_cost 3000.00 while their real amounts are 1825.00 and 4050.00 — and 4050 = 500 × 8.10,
 *  i.e. debit ties to qty × rate and gross_cost does not tie to anything. Preferring it would have
 *  put a confident wrong figure in front of the model. */
const MAX_LINES = 6;

function lineItems(lines: unknown): Record<string, unknown>[] | undefined {
  if (!Array.isArray(lines) || !lines.length) return undefined;
  const out = lines.slice(0, MAX_LINES).map((l) => {
    const r = (l ?? {}) as Record<string, unknown>;
    const qty = num(r.billed_qty) || num(r.actual_qty) || undefined;
    const amount = num(r.debit) || num(r.credit) || undefined;
    return {
      item: capped(String(r.stock_item_name ?? "(unnamed item)")),
      ...(qty !== undefined ? { qty } : {}),
      ...(r.unit_name ? { unit: String(r.unit_name) } : {}),
      ...(num(r.rate) ? { rate: num(r.rate) } : {}),
      ...(amount !== undefined ? { amount } : {}),
    };
  });
  if (lines.length > out.length) out.push({ item: `(+${lines.length - out.length} more line(s) not shown)` });
  return out;
}

/** "irn = 22ABC… (exact)" — which field a `text` search matched, and how well. */
function matchSummary(m: Record<string, unknown>): string {
  const col = String(m.column ?? "?");
  const q = m.quality ? ` (${m.quality})` : "";
  return m.value != null ? capped(`${col} = ${String(m.value)}${q}`) : capped(`${col}${q}${m.note ? ` — ${m.note}` : ""}`);
}

/** Lift the curated scalars out of a primitive's jsonb payload onto the row itself.
 *  Applied in execute.ts BEFORE the table registry is built, so a hoisted column is also
 *  addressable by `derive` as t3.r7.value_sold and bindable by a chart — not just visible. */
export function hoistJson(tool: CoreToolName, rows: PrimitiveRow[]): PrimitiveRow[] {
  const cfg = HOIST[tool];
  if (!cfg) return rows;
  return rows.map((row) => {
    const payload = row[cfg.col];
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return row;
    const src = payload as Record<string, unknown>;
    const out = { ...row };
    for (const key of cfg.keys) {
      // Never shadow a real column the primitive already returned.
      if (src[key] == null || out[key] !== undefined) continue;
      const v = src[key];
      if (key === "lines") {
        const items = lineItems(v);
        if (items) out.lines = items;
      } else if (key === "matched_on") {
        if (typeof v === "object" && !Array.isArray(v)) out.matched_on = matchSummary(v as Record<string, unknown>);
      } else if (typeof v === "string") {
        out[key] = capped(v);
      } else if (typeof v === "number" || typeof v === "boolean") {
        out[key] = v;
      }
      // objects/arrays other than the two handled above stay in the payload — the journal keeps
      // the raw row, so nothing is lost, it just isn't spent on context.
    }
    return out;
  });
}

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
  /* The hoisted measures come FIRST. get_stock parks whatever the mode measures in the scalar
     `closing_stock` column, so ranking was already right but every headline read "Σclosing_stock"
     — on a top_sold call that names a sales figure after a balance-sheet one. Preferring the
     semantic column makes the aggregate, the ranking note and the row_ref hint the model is given
     (`t1.r4.value_sold`) all say what the number actually is. */
  get_stock: ["value_sold", "value_purchased", "value", "closing_value", "closing_stock"],
};

/** Identity columns that must survive into a ranked row so the model can NAME the driver.
 *  `item`/`party`/`stock_group` are hoisted out of jsonb (see HOIST) — without them a ranked
 *  get_stock sample is a list of amounts with nothing to call them. */
const ID_COLS = [
  "ledger_name", "party_name", "grp", "ref", "txn_date", "voucher_type",
  "primary_group", "nature_of_group", "row_kind", "source",
  "item", "party", "stock_group",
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

/** The `source` values that mean "this row is a company-wide stock VALUATION" — the 5-tier
 *  cascade plus its no-data outcome (docs/architecture/rpc-semantics.md §4). Any other source
 *  is an analysis mode returning item/party rows. */
const STOCK_VALUATION_SOURCES = new Set([
  "ledger_closing_balance", "computed_fy_avg", "financial_snapshot", "stock_items", "ledger_master", "none",
]);

/** A one-line headline that reflects what the rows ACTUALLY hold.
 *  Previously every non-voucher tool summed `closing`, so a ledger statement — whose rows carry
 *  debit/credit/amount and no `closing` at all — always read "Σclosing ₹0", i.e. "this account
 *  is empty", on a 416-row month. */
function headline(tool: CoreToolName, rows: PrimitiveRow[], agg: ReturnType<typeof aggregates>): string {
  if (!rows.length) return "no rows";
  if (tool === "get_stock") {
    /* `source` names either the tier that produced a VALUATION or the analysis mode that produced
       item rows — and only the first kind is a closing-stock figure. Every other mode parks its own
       measure in the same `closing_stock` column (top_sold puts sales value there), so the old
       one-liner announced a top seller's revenue, a dead item's holding value or a selling price
       as "closing stock ₹X" — a wrong label on a right number, for 7 of the 8 modes. */
    const source = String(rows[0].source ?? "");
    if (STOCK_VALUATION_SOURCES.has(source)) return `closing stock ${inr(num(rows[0].closing_stock))} (${source})`;
    if (source === "item_count") return `${num(rows[0].stock_ledger_count)} stock item(s) in the master`;
    return agg
      ? `${source}: ${rows.length} row(s), Σ${agg.measure} ${inr(agg.sum)}`
      : `${source}: ${rows.length} row(s)`;
  }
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
  /* Hoisted columns join KEY_COLS, read off HOIST rather than duplicated into it — one list to
     keep in step with the SQL instead of two. Only keys the rows actually carry are added, so a
     `value` call still shows three columns while a `top_sold` call shows the item and its sales. */
  const hoisted = (HOIST[tool]?.keys ?? []).filter((k) => rows.some((r) => r[k] !== undefined));
  const cols = [...(KEY_COLS[tool] ?? Object.keys(rows[0] ?? {})), ...hoisted];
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
