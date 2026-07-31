/* ═══════════════════════════════════════════════════════════════
   The COLUMN CATALOGUE — the only fields a report may show.

   WHY THIS IS THE LOAD-BEARING FILE (see docs/REPORTS-ARCHITECTURE.md §2):

   The whole point of agent-built reports is that the model picks columns from the user's REQUEST —
   an overdue question should surface due_date and days_overdue, a reconciliation should surface
   running_balance — rather than every report looking the same. That is only safe if the model
   chooses from a CLOSED set, by field NAME, and never supplies a value or a label.

   So: every field a primitive returns is declared here exactly once, with how to render it and one
   line on when it is worth including. The model sends names; anything not in this file is rejected
   before a query runs. It cannot invent a column, rename a value, or reach a field the RPC does not
   return.

   Declared PER PRIMITIVE, not per report, because a field means the same thing whichever report
   uses it — `running_balance` is the running balance in a ledger statement and in an ageing report.
   A report spec then declares which subset it offers (see reports/types.ts).

   KEEPING THIS HONEST: the field list mirrors what the RPC actually returns. get_ledger returns the
   same 19 columns in every mode (verified against dev 2026-07-29). A field added here that the RPC
   does not return would render as an empty column, which is worse than not offering it — so
   reports/validate.ts checks specs against this catalogue, and the catalogue against nothing. It is
   the boundary; it has to be right by inspection.
   ═══════════════════════════════════════════════════════════════ */

import type { CoreToolName } from "../tools/types";

/** How a cell is rendered. The model never chooses this — it belongs to the field. */
export type ColumnFormat =
  | "text"    // as-is
  | "date"    // YYYY-MM-DD (trimmed from a timestamp)
  | "inr"     // 1,23,456.78 — Indian grouping, 2dp, blank-as-em-dash
  | "drcr"    // 1,23,456.78 Dr / Cr — a SIGNED balance, Dr-positive
  | "int";    // 42

export interface ColumnDef {
  /** Must be a key the primitive actually returns. */
  field: string;
  /** Header text. Fixed here so two reports cannot label the same field differently. */
  label: string;
  align: "left" | "right";
  format: ColumnFormat;
  /** One line the model reads: when is this column worth including? */
  describe: string;
  /**
   * Plumbing, not a statement column. Catalogued so the interpreter can read it, but a report may
   * not offer it — `seq` and `total_count` are pagination internals, `detail` is a nested blob.
   */
  internal?: boolean;
}

/* ── get_ledger ───────────────────────────────────────────────────────────────
   19 fields. The reference ledger PDF uses five of them; the rest are the reason this design
   exists. Ordered roughly as a statement reads: when → what → how much → where it leaves you. */
const GET_LEDGER: ColumnDef[] = [
  { field: "txn_date", label: "Date", align: "left", format: "date",
    describe: "Voucher date. Include in almost every report — a statement without dates is not a statement." },
  { field: "voucher_type", label: "Voucher", align: "left", format: "text",
    describe: "Sales / Receipt / Journal / Credit Note etc. Include when the user asks what KIND of activity happened." },
  { field: "ref", label: "Vch #", align: "left", format: "text",
    describe: "Voucher or invoice number. Include when the user needs to look a document up in Tally." },
  { field: "party_name", label: "Party", align: "left", format: "text",
    describe: "The counterparty. Include when the report spans MORE than one ledger (a group-level statement); redundant for a single-party ledger." },
  { field: "debit", label: "Debit", align: "right", format: "inr",
    describe: "Debit amount. Include with credit for a conventional two-column statement." },
  { field: "credit", label: "Credit", align: "right", format: "inr",
    describe: "Credit amount. Include with debit for a conventional two-column statement." },
  { field: "amount", label: "Amount", align: "right", format: "inr",
    describe: "Single signed amount. Use INSTEAD of debit+credit when the user wants a compact one-column view." },
  { field: "running_balance", label: "Balance", align: "right", format: "drcr",
    describe: "Balance after each voucher. Include for reconciliation — it is what lets someone tie the statement to a closing figure." },
  { field: "balance_type", label: "Dr/Cr", align: "left", format: "text",
    describe: "Whether the balance is Dr or Cr. Usually unnecessary because `running_balance` already renders it." },
  { field: "due_date", label: "Due", align: "left", format: "date",
    describe: "Bill due date. Include for anything about overdue money or collection." },
  { field: "days_overdue", label: "Days overdue", align: "right", format: "int",
    describe: "Days past due. Include whenever the user asks what is late, ageing, or collection risk." },
  { field: "bill_type", label: "Bill type", align: "left", format: "text",
    describe: "Bill-wise classification (e.g. agst ref / new ref). Include only for bill-level receivables work." },
  { field: "opening", label: "Opening", align: "right", format: "drcr",
    describe: "Opening balance on the row. Normally consumed by the report's opening ROW rather than shown as a column." },
  { field: "closing", label: "Closing", align: "right", format: "drcr",
    describe: "Closing balance on the row. Normally consumed by the report's closing ROW rather than shown as a column." },
  { field: "ledger_name", label: "Ledger", align: "left", format: "text",
    describe: "The ledger this row belongs to. Include for a group-level statement covering many ledgers." },
  { field: "row_kind", label: "Row kind", align: "left", format: "text",
    describe: "'opening' vs a transaction row. The interpreter uses this to build the opening row; rarely worth showing." },
  // ── internals ──
  { field: "seq", label: "#", align: "right", format: "int", internal: true,
    describe: "Ordering key. Internal." },
  { field: "total_count", label: "Total rows", align: "right", format: "int", internal: true,
    describe: "Pagination total. Internal." },
  { field: "detail", label: "Detail", align: "left", format: "text", internal: true,
    describe: "Nested payload. Internal — not renderable as a table cell." },
];

/** Catalogue by primitive. Only get_ledger is populated: v1 ships one report over it. Adding
 *  `ageing` later means declaring overdue_bills' fields here, not changing the interpreter. */
export const COLUMNS: Partial<Record<CoreToolName, ColumnDef[]>> = {
  get_ledger: GET_LEDGER,
};

/** Fields a report over `tool` is ALLOWED to offer (everything catalogued, minus internals). */
export function offerableFields(tool: string): string[] {
  return (COLUMNS[tool as CoreToolName] ?? []).filter((c) => !c.internal).map((c) => c.field);
}

export function columnDef(tool: string, field: string): ColumnDef | undefined {
  return (COLUMNS[tool as CoreToolName] ?? []).find((c) => c.field === field);
}

/** Which fields can be summed into a totals row. Only true money columns — summing a date,
 *  a running balance or a day-count produces a number that looks real and means nothing. */
export function isSummable(tool: string, field: string): boolean {
  const d = columnDef(tool, field);
  return Boolean(d && d.format === "inr" && !d.internal);
}
