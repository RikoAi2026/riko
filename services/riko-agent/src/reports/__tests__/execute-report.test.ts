/* The build_report executor branch.
 *
 * Tested at the executor level rather than through a live model run, because what matters here is
 * the CONTRACT with the model: which arguments it may send, what it gets back, and what it is
 * prevented from doing. A model run would exercise the same branch with less control and more cost.
 *
 * The three properties worth pinning:
 *   1. an unofferable column is an ERROR the model can correct, not a silent drop;
 *   2. the model receives a SUMMARY, not the whole table (the rows go to the user);
 *   3. the figures reach the guard pool, so the narrative may cite the statement.
 */

import { describe, it, expect } from "vitest";
import { executeTool, type ToolContext } from "../../tools/execute";
import { LEDGER_ACCOUNT } from "../registry";
import { CellPool } from "../../cells";
import { TableRegistry } from "../../tables";
import { emptyPools, validateFigures } from "../../provenance";
import type { PrimitiveRow, CoreToolName } from "../../tools/types";
import type { ReportDoc } from "../types";

const ROWS = [
  { seq: "0", row_kind: "opening", running_balance: "1000.00" },
  { seq: "1", row_kind: "txn", txn_date: "2025-04-10", ledger_name: "Amazon", voucher_type: "Sales", ref: "INV/1",
    debit: "5000.00", credit: null, running_balance: "6000.00", due_date: "2025-05-10", days_overdue: "30" },
  { seq: "2", row_kind: "txn", txn_date: "2025-05-20", ledger_name: "Amazon", voucher_type: "Receipt", ref: "RCP/9",
    debit: null, credit: "2000.00", running_balance: "4000.00", due_date: null, days_overdue: null },
] as unknown as PrimitiveRow[];

function ctx(): ToolContext & { reports: ReportDoc[]; calls: Array<{ tool: string; args: Record<string, unknown> }> } {
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = [];
  return {
    companyId: 77,
    companyName: "Bandra Soap Pvt Ltd",
    runTool: async (tool: CoreToolName, args: Record<string, unknown>) => { calls.push({ tool, args }); return ROWS; },
    cells: new CellPool(),
    tables: new TableRegistry(),
    pool: emptyPools(),
    today: "2026-03-31",
    resolveReport: (n: string) => (n === LEDGER_ACCOUNT.name ? LEDGER_ACCOUNT : undefined),
    reports: [],
    calls,
  } as unknown as ToolContext & { reports: ReportDoc[]; calls: Array<{ tool: string; args: Record<string, unknown> }> };
}

const run = (input: Record<string, unknown>, c = ctx()) => executeTool("build_report", input, c).then((r) => ({ r, c }));

describe("build_report — the default statement", () => {
  it("builds the conventional five columns when none are asked for", async () => {
    const { r, c } = await run({ report: "ledger_account", ledger_name: "Acme" });
    expect(r.isError).toBeFalsy();
    expect(c.reports).toHaveLength(1);
    expect(c.reports[0].sections[0].columns).toEqual(["Date", "Voucher", "Vch #", "Debit", "Credit"]);
  });

  it("forwards only the params the spec declares, and never a company id", async () => {
    const { c } = await run({ report: "ledger_account", ledger_name: "Acme", voucher_type: "Sales", p_company_id: 1 });
    expect(c.calls).toHaveLength(1);
    const args = c.calls[0].args;
    expect(args.ledger_name).toBe("Acme");
    // Not declared in spec.params → must not reach the RPC, even though the model sent it.
    expect(args.voucher_type).toBeUndefined();
    expect(Object.keys(args).some((k) => /company/i.test(k))).toBe(false);
    // fixedArgs from the spec are applied.
    expect(args.mode).toBe("transactions");
    expect(args.only_open).toBe(false);
  });

  it("an UNSTATED period means the CURRENT financial year, not a one-day window", async () => {
    /* Two bugs sit behind this one assertion.
       resolvePeriod() defaults to from = to = today, so "show me the ledger statement for Buy More"
       queried a SINGLE DAY, found no vouchers, and rendered opening + totals + closing with a
       correct-looking closing balance and nothing between — it read as "no activity", not as broken.
       The first fix defaulted to the whole account; that was changed to the trailing twelve months
       because an unstated period means the current year everywhere else in the agent, and that is
       what someone asking for "the ledger" intends. */
    const { c } = await run({ report: "ledger_account", ledger_name: "Acme" });
    // ctx.today is 2026-03-31, which falls in FY 25-26 → snapped to its real boundaries.
    expect(c.calls[0].args.from_date).toBe("2025-04-01");
    expect(c.calls[0].args.to_date).toBe("2026-03-31");
    // The span is stated, never implied.
    expect(c.reports[0].periodLabel).toBe("FY 25-26");
  });

  it('defaultPeriod "all" still covers the whole account, named by the FYs the vouchers span', async () => {
    /* The option remains for reports where a whole-book span IS the intent. Labelled with the years
       the rows actually cover, because that is a claim a reader can check against the rows. */
    const wholeAccount = { ...LEDGER_ACCOUNT, defaultPeriod: "all" as const };
    const long = [
      { seq: "0", row_kind: "opening", running_balance: "0.00" },
      { seq: "1", row_kind: "txn", txn_date: "2020-06-01", debit: "100.00", running_balance: "100.00" },
      { seq: "2", row_kind: "txn", txn_date: "2025-01-10", debit: "100.00", running_balance: "200.00" },
    ] as unknown as PrimitiveRow[];
    const c = ctx();
    // keep recording — a bare override drops the call recorder and `calls` reads empty
    c.runTool = async (tool, args) => { c.calls.push({ tool, args: args as Record<string, unknown> }); return long; };
    c.resolveReport = () => wholeAccount;
    await run({ report: "ledger_account", ledger_name: "Acme" }, c);
    expect(c.calls).toHaveLength(1);
    expect(c.calls[0].args.from_date).toBe("1900-01-01");
    expect(c.reports[0].periodLabel).toBe("FY 20-25");
  });

  it('falls back to "All time" only when defaultPeriod is "all" AND no voucher carries a date', async () => {
    const wholeAccount = { ...LEDGER_ACCOUNT, defaultPeriod: "all" as const };
    const undated = [{ seq: "0", row_kind: "opening", running_balance: "0.00" }] as unknown as PrimitiveRow[];
    const c = ctx();
    c.runTool = async () => undated;
    c.resolveReport = () => wholeAccount;
    await run({ report: "ledger_account", ledger_name: "Acme" }, c);
    expect(c.reports[0].periodLabel).toBe("All time");
  });

  it("honours a stated period and names it as a financial year", async () => {
    const { c } = await run({ report: "ledger_account", ledger_name: "Acme", from_date: "2025-04-01", to_date: "2026-03-31" });
    expect(c.calls[0].args.from_date).toBe("2025-04-01");
    expect(c.reports[0].periodLabel).toBe("FY 25-26");
  });

  it("labels a stated window that is NOT a financial year by its dates, never widened to the FY", async () => {
    const { c } = await run({ report: "ledger_account", ledger_name: "Acme", from_date: "2025-04-01", to_date: "2025-06-30" });
    expect(c.reports[0].periodLabel).toBe("1 Apr 2025 – 30 Jun 2025");
  });

  it("a single as_of still narrows the window rather than silently widening to all time", async () => {
    const { c } = await run({ report: "ledger_account", ledger_name: "Acme", as_of: "2025-12-31" });
    expect(c.reports[0].periodLabel).not.toBe("All time");
  });
});

describe("build_report — the header", () => {
  it("titles the statement with the ledger the BOOKS name, not the report's kind", async () => {
    /* The bug: the panel read "Ledger Account / company 77 · All time" — nothing said whose ledger,
       whose books, or which years. The account name is on the rows; it belongs in the title. */
    const { c } = await run({ report: "ledger_account", ledger_name: "amazon" });
    expect(c.reports[0].title).toBe("Amazon — Ledger Account");
  });

  it("prefers the rows' name over a model-supplied title", async () => {
    const { c } = await run({ report: "ledger_account", ledger_name: "Amazon", title: "Ledger Account" });
    expect(c.reports[0].title).toBe("Amazon — Ledger Account");
  });

  it("REFUSES a group-level statement without running anything", async () => {
    /* This capability was removed on purpose (2026-07-30). A group-scoped get_ledger in
       `transactions` mode cannot be bounded: measured on dev it times out at ANY window — one FY is
       exactly as slow as all time — and p_limit does not help because the limit is applied after the
       work. Three such queries held a 2-vCPU RDS instance at 99.7% CPU for 1h38m, blocking VACUUM
       across every table, before they were cancelled.

       It is also not a coherent document: a statement has one opening and one closing balance, and a
       group has neither. So `ledger_name` is required and the shape is unreachable. */
    const c = ctx();
    const { r } = await run({ report: "ledger_account", group: "Sundry Debtors" }, c);
    expect(r.isError).toBe(true);
    expect(String((r.model as { error: string }).error)).toContain("ledger_name");
    expect((r.model as { missing: string }).missing).toBe("ledger_name");
    // Nothing was queried — the refusal happens before any cost is incurred.
    expect(c.calls).toHaveLength(0);
    expect(c.reports).toHaveLength(0);
  });

  /* The "nothing names the subject" fallback in subjectOf() is no longer reachable through
     ledger_account: `ledger_name` is required, so a subject always exists. The fallback still
     matters for future reports whose subject is optional, but it is currently UNCOVERED — there is no
     labels test file yet. Noting that honestly rather than asserting it here through a path that
     cannot occur. */
});

describe("build_report — column requests", () => {
  it('"also show the due dates" keeps the defaults and appends', async () => {
    const { c } = await run({ report: "ledger_account", ledger_name: "Acme", add_columns: ["due_date", "days_overdue"] });
    expect(c.reports[0].sections[0].columns).toEqual(
      ["Date", "Voucher", "Vch #", "Debit", "Credit", "Due", "Days overdue"],
    );
  });

  it("an explicit `columns` replaces the default view", async () => {
    const { c } = await run({ report: "ledger_account", ledger_name: "Acme", columns: ["txn_date", "running_balance"] });
    expect(c.reports[0].sections[0].columns).toEqual(["Date", "Balance"]);
  });

  it("REFUSES an unofferable column and names the alternatives, so the retry can succeed", async () => {
    const { r, c } = await run({ report: "ledger_account", ledger_name: "Acme", add_columns: ["detail", "gst_rate"] });
    expect(r.isError).toBe(true);
    const m = r.model as { error: string; available: string[] };
    expect(m.error).toContain("detail");
    expect(m.error).toContain("gst_rate");
    expect(m.available).toEqual(LEDGER_ACCOUNT.columns.offerable);
    // Nothing was built or shown — a refusal must not half-produce a statement.
    expect(c.reports).toHaveLength(0);
  });

  it("adding a column does not change the summary the model is told", async () => {
    const { r: plain } = await run({ report: "ledger_account", ledger_name: "Acme" });
    const { r: wide } = await run({ report: "ledger_account", ledger_name: "Acme", add_columns: ["running_balance"] });
    expect((wide.model as { summary: unknown }).summary).toEqual((plain.model as { summary: unknown }).summary);
  });
});

describe("build_report — what the model is told", () => {
  it("returns a summary and a ROW COUNT, never the table itself", async () => {
    const { r } = await run({ report: "ledger_account", ledger_name: "Acme" });
    const m = r.model as Record<string, unknown>;
    // The rows are already going to the user; replaying them into context crowds out reasoning and
    // invites the model to re-type cells.
    expect(m.rows).toBe(2);
    expect(JSON.stringify(m)).not.toContain("INV/1");
    expect(m.summary).toEqual({
      Opening: "1,000.00 Dr", "Total Debit": "5,000.00",
      "Total Credit": "2,000.00", Closing: "4,000.00 Dr",
    });
    expect(String(m.note)).toContain("do not re-type the table");
  });

  it("names the company on the document, not just the id", async () => {
    const { c } = await run({ report: "ledger_account", ledger_name: "Acme" });
    expect(c.reports[0].company).toBe("Bandra Soap Pvt Ltd");
  });

  it("errors clearly on an unknown report instead of building nothing silently", async () => {
    const { r, c } = await run({ report: "cash_flow_statement" });
    expect(r.isError).toBe(true);
    expect(String((r.model as { error: string }).error)).toContain("unknown report");
    expect(c.reports).toHaveLength(0);
  });
});

describe("build_report — grounding", () => {
  it("harvests the statement's figures so a narrative may cite them", async () => {
    const { c } = await run({ report: "ledger_account", ledger_name: "Acme" });
    // A figure taken off the statement passes the guard…
    expect(validateFigures("Total debits were ₹5,000.00 and the balance closed at ₹4,000.00.", c.pool)).toEqual([]);
    // …and one that was never on it still fails.
    expect(validateFigures("Total debits were ₹9,999.00.", c.pool).length).toBeGreaterThan(0);
  });

  it("emits the summary as figures with NUMERIC values, not formatted strings", async () => {
    const { r } = await run({ report: "ledger_account", ledger_name: "Acme" });
    const figs = r.figures ?? [];
    expect(figs.length).toBe(4);
    for (const f of figs) expect(typeof f.value).toBe("number");
    expect(figs.find((f) => f.label === "Total Debit")).toMatchObject({ value: 5000, display: "5,000.00" });
  });
});
