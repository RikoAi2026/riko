/* The interpreter is the file that holds R1/R4: the model picks the SHAPE, code fills every VALUE.
 *
 * The headline test is "adding a column cannot move a total". That is the property which makes it
 * safe to let a model choose columns at all — if a projection could change the summary band, column
 * choice would be a way to change reported figures, and the whole design would be unsound.
 *
 * Fixtures are synthetic and hand-checkable, for the same reasons as the recipe fixture
 * (recipes/__tests__/synthetic-company.ts): a regression test wants fixed inputs, not real ones.
 */

import { describe, it, expect } from "vitest";
import { buildReport, formatCell, fmtDrCr, resolveColumns } from "../interpret";
import { LEDGER_ACCOUNT } from "../registry";
import type { PrimitiveRow } from "../../tools/types";

/** Opening 1,000 Dr, then +5,000 Dr and −2,000 Cr → closing 4,000 Dr. All hand-checkable. */
const ROWS = [
  { seq: "0", row_kind: "opening", txn_date: null, voucher_type: null, ref: null,
    debit: null, credit: null, running_balance: "1000.00", party_name: null },
  { seq: "1", row_kind: "txn", txn_date: "2025-04-10T00:00:00.000Z", voucher_type: "Sales", ref: "INV/1",
    debit: "5000.00", credit: null, running_balance: "6000.00", party_name: "Acme" },
  { seq: "2", row_kind: "txn", txn_date: "2025-05-20T00:00:00.000Z", voucher_type: "Receipt", ref: "RCP/9",
    debit: null, credit: "2000.00", running_balance: "4000.00", party_name: "Acme" },
] as unknown as PrimitiveRow[];

const build = (columns: string[]) =>
  buildReport({
    spec: LEDGER_ACCOUNT, rows: ROWS, columns,
    company: "Test Co", periodLabel: "2025-04-01 → 2026-03-31",
    generatedAt: "2026-07-30T00:00:00.000Z", id: "t1",
  });

describe("buildReport — the reference ledger shape", () => {
  it("produces opening → vouchers → totals → closing, in that order", () => {
    const { doc } = build(LEDGER_ACCOUNT.columns.default);
    const first = doc.sections[0].rows;
    expect(first[0][0]).toBe("Opening Balance");
    expect(first[first.length - 1][0]).toBe("Closing Balance");
    expect(first[first.length - 2][0]).toBe("Totals");
    expect(first).toHaveLength(2 + 3); // opening + 2 txns + totals + closing
  });

  it("computes the summary band from the rows", () => {
    const { doc } = build(LEDGER_ACCOUNT.columns.default);
    expect(doc.summary).toEqual([
      { label: "Opening", value: "1,000.00 Dr" },
      { label: "Total Debit", value: "5,000.00" },
      { label: "Total Credit", value: "2,000.00" },
      { label: "Closing", value: "4,000.00 Dr" },
    ]);
  });

  it("excludes the opening row from totals — it is a balance, not a transaction", () => {
    const { doc } = build(LEDGER_ACCOUNT.columns.default);
    // 5,000 not 6,000: the opening row's running_balance must not be summed into debit.
    expect(doc.summary.find((s) => s.label === "Total Debit")!.value).toBe("5,000.00");
    expect(doc.sections[0].rows.filter((r) => r[0] === "Opening Balance")).toHaveLength(1);
  });

  it("renders headers from the catalogue, not from the field names", () => {
    const { doc } = build(["txn_date", "voucher_type", "ref", "debit", "credit"]);
    expect(doc.sections[0].columns).toEqual(["Date", "Voucher", "Vch #", "Debit", "Credit"]);
  });
});

describe("buildReport — column choice cannot move a figure (R1/R4)", () => {
  it("gives an identical summary band whichever columns are chosen", () => {
    const base = build(["txn_date", "debit", "credit"]);
    const wide = build(["txn_date", "voucher_type", "ref", "party_name", "debit", "credit", "running_balance"]);
    const narrow = build(["txn_date"]);
    expect(wide.doc.summary).toEqual(base.doc.summary);
    expect(narrow.doc.summary).toEqual(base.doc.summary);
  });

  it("keeps the closing figure stable when a column is added", () => {
    const a = build(["txn_date", "debit", "credit"]).doc;
    const b = build(["txn_date", "debit", "credit", "running_balance"]).doc;
    const closing = (d: typeof a) => d.sections[0].rows.find((r) => r[0] === "Closing Balance");
    expect(closing(b)!.slice(-1)).toEqual(closing(a)!.slice(-1));
  });

  it("omits the totals row rather than misattributing it when its columns are hidden", () => {
    // Showing "Totals: 5,000" under a Date column would attach a figure to the wrong header.
    const { doc } = build(["txn_date", "voucher_type"]);
    expect(doc.sections[0].rows.some((r) => r[0] === "Totals")).toBe(false);
    // The summary band still reports the totals — they are simply not placed in the table.
    expect(doc.summary.find((s) => s.label === "Total Debit")!.value).toBe("5,000.00");
  });

  it("ignores a field that is not in the catalogue instead of rendering a blank column", () => {
    const { doc } = build(["txn_date", "not_a_field", "debit"]);
    expect(doc.sections[0].columns).toEqual(["Date", "Debit"]);
  });
});

describe("buildReport — figure harvesting", () => {
  it("harvests the numbers a narrative could cite", () => {
    const { figures } = build(LEDGER_ACCOUNT.columns.default);
    for (const n of [1000, 5000, 2000, 4000]) expect(figures).toContain(n);
  });

  it("harvests the same figures regardless of columns, so citing does not depend on the view", () => {
    const wide = build(["txn_date", "debit", "credit", "running_balance"]).figures;
    for (const n of [1000, 5000, 2000, 4000]) expect(wide).toContain(n);
  });
});

describe("buildReport — the ReportDoc contract the web exporters require", () => {
  it("summary values are STRINGS and cells are string|number", () => {
    // src/lib/report-export.ts renders these directly into HTML/XLSX; a nested object would
    // stringify to [object Object] in a customer-facing PDF.
    const { doc } = build(LEDGER_ACCOUNT.columns.default);
    for (const kv of doc.summary) expect(typeof kv.value).toBe("string");
    for (const row of doc.sections[0].rows) {
      for (const cell of row) expect(["string", "number"]).toContain(typeof cell);
    }
  });

  it("carries the identity fields the exporters print", () => {
    const { doc } = build(LEDGER_ACCOUNT.columns.default);
    expect(doc).toMatchObject({
      id: "t1", company: "Test Co",
      periodLabel: "2025-04-01 → 2026-03-31",
      title: "Ledger Account",
    });
    expect(doc.sections[0].name).toBe("Voucher trail");
    expect(doc.sections[0].note).toContain("opening → vouchers → closing");
  });

  it("uses a model-supplied title as TEXT, and falls back to the label when blank", () => {
    const titled = buildReport({
      spec: LEDGER_ACCOUNT, rows: ROWS, columns: LEDGER_ACCOUNT.columns.default,
      company: "Test Co", periodLabel: "p", generatedAt: "g", id: "i",
      title: "Acme — ledger with running balance",
    });
    expect(titled.doc.title).toBe("Acme — ledger with running balance");
    const blank = buildReport({
      spec: LEDGER_ACCOUNT, rows: ROWS, columns: LEDGER_ACCOUNT.columns.default,
      company: "Test Co", periodLabel: "p", generatedAt: "g", id: "i", title: "   ",
    });
    expect(blank.doc.title).toBe("Ledger Account");
  });
});

describe("formatting", () => {
  it("fmtDrCr matches the ledger screen's convention", () => {
    expect(fmtDrCr(572376.72)).toBe("5,72,376.72 Dr");
    expect(fmtDrCr(-1234.5)).toBe("1,234.50 Cr");
    expect(fmtDrCr(0)).toBe("0.00");
    expect(fmtDrCr(0.001)).toBe("0.00"); // rounds to zero → no Dr/Cr suffix
  });

  it("renders an empty money cell as an em-dash, like the reference statement", () => {
    expect(formatCell(null, "inr")).toBe("—");
    expect(formatCell("0.00", "inr")).toBe("—");
    expect(formatCell("5000.00", "inr")).toBe("5,000.00");
  });

  it("trims a timestamp string to a date", () => {
    expect(formatCell("2025-04-10T00:00:00.000Z", "date")).toBe("2025-04-10");
    expect(formatCell(null, "date")).toBe("");
  });

  it("renders a pg Date OBJECT as YYYY-MM-DD, not as a human string", () => {
    // node-pg parses a Postgres `date` into a Date at LOCAL midnight. String(v).slice(0,10) gave
    // "Thu Aug 31" against real books — caught only by running it, not by the ISO-string fixtures.
    expect(formatCell(new Date(2023, 7, 31), "date")).toBe("2023-08-31");
  });

  it("does NOT shift the day via UTC — the off-by-one trap", () => {
    // toISOString() on a local-midnight date moves it back a day at any positive offset, which
    // would silently mis-date every row of a statement.
    for (const [y, m, d] of [[2023, 7, 31], [2024, 0, 1], [2025, 11, 31]] as const) {
      expect(formatCell(new Date(y, m, d), "date")).toBe(
        `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      );
    }
  });

  it("renders an unparseable date as empty rather than 'Invalid Date'", () => {
    expect(formatCell(new Date("nonsense"), "date")).toBe("");
  });

  it("coerces pg numeric strings, so a column is never NaN", () => {
    expect(formatCell("1,234.50", "inr")).toBe("1,234.50");
    expect(formatCell("12", "int")).toBe(12);
  });
});

describe("empty and degenerate books", () => {
  it("builds a valid document from no rows at all", () => {
    const { doc } = buildReport({
      spec: LEDGER_ACCOUNT, rows: [], columns: LEDGER_ACCOUNT.columns.default,
      company: "Empty Co", periodLabel: "p", generatedAt: "g", id: "i",
    });
    expect(doc.summary.find((s) => s.label === "Total Debit")!.value).toBe("—");
    // No opening row in the data → no opening pseudo-row invented.
    expect(doc.sections[0].rows.some((r) => r[0] === "Opening Balance")).toBe(false);
  });

  it("falls back to the opening balance for closing when there is no movement", () => {
    const openingOnly = [ROWS[0]];
    const { doc } = buildReport({
      spec: LEDGER_ACCOUNT, rows: openingOnly, columns: LEDGER_ACCOUNT.columns.default,
      company: "c", periodLabel: "p", generatedAt: "g", id: "i",
    });
    expect(doc.summary.find((s) => s.label === "Closing")!.value).toBe("1,000.00 Dr");
  });
});

describe("resolveColumns — how a request becomes a column list", () => {
  const spec = LEDGER_ACCOUNT;

  it("nothing asked → the conventional five-column statement (the PDF's shape)", () => {
    expect(resolveColumns(spec, {})).toEqual(["txn_date", "voucher_type", "ref", "debit", "credit"]);
  });

  it('"also show me the due dates" → defaults PLUS the extras, defaults intact', () => {
    // The point of `add`: the model must not have to re-list the defaults, because re-listing is
    // how one gets silently dropped — and a missing column reads as missing data.
    expect(resolveColumns(spec, { add: ["due_date", "days_overdue"] })).toEqual([
      "txn_date", "voucher_type", "ref", "debit", "credit", "due_date", "days_overdue",
    ]);
  });

  it('"just show me date and balance" → an explicit replacement', () => {
    expect(resolveColumns(spec, { replace: ["txn_date", "running_balance"] }))
      .toEqual(["txn_date", "running_balance"]);
  });

  it("replace wins over add when both arrive, rather than merging into a surprise", () => {
    expect(resolveColumns(spec, { replace: ["txn_date"], add: ["debit"] })).toEqual(["txn_date"]);
  });

  it("de-duplicates, so adding a column that is already default does not repeat it", () => {
    expect(resolveColumns(spec, { add: ["debit", "running_balance"] })).toEqual([
      "txn_date", "voucher_type", "ref", "debit", "credit", "running_balance",
    ]);
  });

  it("an added column still cannot move a total", () => {
    const base = build(resolveColumns(spec, {}));
    const added = build(resolveColumns(spec, { add: ["running_balance"] }));
    expect(added.doc.summary).toEqual(base.doc.summary);
  });
});
