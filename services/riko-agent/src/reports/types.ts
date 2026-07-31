/* Report spec + the document shape the interpreter produces.
   See docs/REPORTS-ARCHITECTURE.md §3. */

import type { ColumnFormat } from "./columns";

/* ── the output IR ────────────────────────────────────────────────────────────
   ⚠️ ReportDoc is a DUPLICATE of the interface in src/lib/report-export.ts (web tier), on purpose:
   the service and the app are separate packages, so this shape crosses a process boundary as JSON
   and cannot be imported. It is duplicated rather than re-derived because the web copy is already
   in production driving PDF / XLSX / DOCX / WhatsApp export, and that is the contract — this side
   conforms to it, not the other way round.

   If you change either copy, change both. reports/__tests__/interpret.test.ts asserts the shape the
   web exporters require (summary[].value is a STRING, rows are string|number), which is the part
   that actually breaks silently if they drift. */

export interface ReportKV { label: string; value: string }

export interface ReportSection {
  name: string;
  columns: string[];
  /** Cell values; first column left-aligned, the rest right-aligned by the renderer. */
  rows: (string | number)[][];
  note?: string;
}

export interface ReportDoc {
  id: string;
  title: string;
  company: string;
  periodLabel: string;
  generatedAt: string;
  summary: ReportKV[];
  sections: ReportSection[];
}

/* ── the spec ─────────────────────────────────────────────────────────────── */

/** Where a summary figure comes from. Deliberately a tiny closed vocabulary rather than an
 *  expression language: a report's KPI band is opening, closing, or a column total. Anything more
 *  arithmetic belongs in a recipe, which is already built for it and already guarded. */
export type SummarySource =
  | "opening"
  | "closing"
  | `sum:${string}`      // sum:debit — the field must be summable (see isSummable)
  | `count:rows`;

export interface SummarySpec {
  label: string;
  from: SummarySource;
  format: ColumnFormat;
}

/** The opening pseudo-row: Tally statements lead with the balance brought forward. */
export interface OpeningRowSpec {
  /** Which row_kind marks the opening row in the primitive's output. */
  whenRowKind: string;
  label: string;
  /** Field to read the opening figure from. */
  valueFrom: string;
  format: ColumnFormat;
}

export interface TotalsRowSpec {
  label: string;
  /** Fields to sum. Each must be summable per the catalogue. */
  sum: string[];
}

export interface ClosingRowSpec {
  label: string;
  /** "last:<field>" — the field's value on the final movement row. */
  valueFrom: string;
  format: ColumnFormat;
}

export interface ReportSpec {
  /** lower_snake_case; the key the model selects by. */
  name: string;
  label: string;
  /** Read by the model: what this report is and when to build it. */
  description: string;

  source: {
    /** A core primitive name. */
    tool: string;
    /** Args fixed by the report (mode, only_open…). Never a company id. */
    fixedArgs?: Record<string, unknown>;
  };

  /** Params the model may supply. Validated against a known set. */
  params: string[];

  /**
   * What an UNSTATED period means for this report.
   *
   * This exists because the generic default is wrong for a statement. resolvePeriod() falls back to
   * from = to = today, which is right for a point-in-time metric and useless for a voucher trail:
   * a one-day window contains no transactions, so the report renders opening + totals + closing and
   * nothing in between. A live run did exactly that — "show me the ledger statement for Buy More"
   * produced an empty statement with a correct-looking closing balance.
   *
   *   "fy"  — the trailing twelve months. THE DEFAULT, and it matches the rule the rest of the agent
   *           already follows for an unstated period: what someone means by "show me the ledger" is
   *           the current year, not the whole book. Always DISCLOSED via periodLabel.
   *   "all" — the full account history, where a whole-book span is genuinely the intent.
   *
   * NOTE this is about INTENT, not cost. It does not bound anything: get_ledger in `transactions`
   * mode scoped to a GROUP times out at ANY window — measured on dev, one FY is exactly as slow as
   * all time. `requiredParams` is the guard that bounds cost; this decides what the user gets asked.
   */
  defaultPeriod?: "all" | "fy";

  /**
   * Params the model MUST supply, or the call is refused with a reason it can act on.
   *
   * This is the guard that actually bounds cost. `ledger_account` requires `ledger_name`: a ledger
   * statement is one account's history, and a group-wide "statement" is not a coherent document
   * anyway (whose opening balance?). It is also the only shape that performs — one named ledger over
   * ALL TIME returns 119 rows in 2.6s, while the same call scoped to a group runs indefinitely.
   * Three such queries saturated a 2-vCPU instance at 99.7% CPU for 1h38m before being cancelled,
   * and neither a period nor a row limit bounds them, so the shape has to be unreachable.
   */
  requiredParams?: string[];

  columns: {
    /** The subset of the catalogue this report may show. */
    offerable: string[];
    /** Used when the model does not choose. */
    default: string[];
  };

  openingRow?: OpeningRowSpec;
  totalsRow?: TotalsRowSpec;
  closingRow?: ClosingRowSpec;
  summary: SummarySpec[];

  sectionName: string;
  note?: string;
}

/** Params a report is allowed to declare — each maps to a primitive arg the executor injects. */
export const KNOWN_PARAMS = ["ledger_name", "group", "from", "to", "as_of", "party_name", "text"] as const;
