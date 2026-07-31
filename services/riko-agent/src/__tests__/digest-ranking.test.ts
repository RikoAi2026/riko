/* The digest is what the model actually SEES of a tool result, and it used to be
   `rows.slice(0, 12)` in the primitive's own order with no ranking and no totals.

   That made a whole class of question unanswerable regardless of how well the model planned:
   "what caused the large cash inflow in April?" needs the biggest receipt in a 416-row bank
   statement, which is DATE-ordered, so the twelve rows on offer were the earliest twelve. No
   primitive takes a sort argument, and `limit` sizes the RPC result rather than this window, so
   there was no way out. These tests pin the ranked-plus-aggregated behaviour that replaced it. */

import { describe, it, expect } from "vitest";
import { digestRows } from "../digest";
import { TableRegistry } from "../tables";
import { executeTool, type ToolContext } from "../tools/execute";
import { CellPool } from "../cells";
import { emptyPools } from "../provenance";
import type { PrimitiveRow } from "../tools/types";

/** A bank statement whose one big receipt sits well outside the first twelve rows. */
function statement(n = 400, bigAt = 300): PrimitiveRow[] {
  return Array.from({ length: n }, (_, i) => ({
    row_kind: "txn",
    txn_date: `2025-04-${String((i % 30) + 1).padStart(2, "0")}`,
    voucher_type: i === bigAt ? "Receipt" : "Payment",
    ref: `V${i}`,
    ledger_name: i === bigAt ? "Acme Ltd" : `Party ${i}`,
    amount: i === bigAt ? 1_980_000 : 100 + i,
    debit: i === bigAt ? 1_980_000 : 0,
    credit: i === bigAt ? 0 : 100 + i,
    running_balance: 1000 + i,
  }));
}

describe("ranked digest", () => {
  it("surfaces the largest row even when it is far outside the first page", () => {
    const rows = statement();
    const { model } = digestRows("get_ledger", rows, "t1") as { model: Record<string, unknown> };
    const top = model.top_rows as PrimitiveRow[];

    expect(model.truncated).toBe(true);
    // The whole point: row 300 is visible, where slice(0, 12) would have shown rows 0–11.
    expect(top[0].ledger_name).toBe("Acme Ltd");
    expect(top[0].amount).toBe(1_980_000);
    expect(top[0].ref).toBe("V300");
  });

  it("addresses rows by their registry index, not their rank", () => {
    const { model } = digestRows("get_ledger", statement(), "t1") as { model: Record<string, unknown> };
    const top = model.top_rows as PrimitiveRow[];
    // Ranked first, but the ref must still point at row 300 of the TABLE — a ref that moved with
    // the sort would silently cite the wrong transaction.
    expect(top[0].row_ref).toBe("t1.r300");
    // and the row's own `ref` column survives alongside it, unclobbered
    expect(top[0].ref).toBe("V300");
    expect(model.top_rows_note).toContain("t1.r");
  });

  it("carries deterministic totals so a sum needs no mental arithmetic", () => {
    const rows: PrimitiveRow[] = [
      { ledger_name: "A", closing: 100 },
      { ledger_name: "B", closing: 250 },
      { ledger_name: "C", closing: -50 },
    ];
    const { model } = digestRows("get_nature", rows, "t2") as { model: Record<string, unknown> };
    expect(model).toMatchObject({ measure: "closing", sum: 300, min: -50, max: 250 });
  });

  it("shows every row when the result is small, and no ranked block", () => {
    const rows: PrimitiveRow[] = [{ ledger_name: "A", closing: 1 }, { ledger_name: "B", closing: 2 }];
    const { model } = digestRows("get_nature", rows, "t3") as { model: Record<string, unknown> };
    expect(model.truncated).toBe(false);
    expect((model.rows as unknown[]).length).toBe(2);
    expect(model.top_rows).toBeUndefined();
  });

  it("keeps a little chronological context for a statement", () => {
    const { model } = digestRows("get_ledger", statement(), "t1") as { model: Record<string, unknown> };
    const first = (model.first_rows as PrimitiveRow[])[0];
    expect(first.ref).toBe("V0");
    expect(first.row_ref).toBe("t1.r0");
  });
});

describe("headline summary", () => {
  it("reports debits and credits for a statement instead of a phantom closing total", () => {
    // Regression: transaction rows carry debit/credit/amount and no `closing`, so the old
    // sum-`closing` headline rendered a 416-row month as "Σclosing ₹0" — i.e. "account empty".
    const { ui } = digestRows("get_ledger", statement(20, 5), "t1");
    expect(ui).not.toContain("Σclosing ₹0");
    expect(ui).toMatch(/20 txn\(s\), Dr ₹[\d,]+, Cr ₹[\d,]+/);
  });

  it("still totals closing where rows actually have one", () => {
    const rows: PrimitiveRow[] = [{ ledger_name: "A", closing: 2_259_635 }];
    expect(digestRows("get_nature", rows, "t1").ui).toContain("Σclosing ₹22,59,635");
  });
});

/* ── derive over table rows ──────────────────────────────────────── */

function ctxWith(rows: PrimitiveRow[]): ToolContext {
  const tables = new TableRegistry();
  tables.add("get_ledger", rows);
  return {
    companyId: 77,
    runTool: async () => [],
    cells: new CellPool(),
    tables,
    pool: emptyPools(),
    today: "2025-04-30",
  };
}

describe("derive over table refs", () => {
  const rows: PrimitiveRow[] = [
    { ledger_name: "Acme Ltd", amount: 1_980_000 },
    { ledger_name: "Beta LLP", amount: 20_000 },
  ];

  it("adds two rows the model was shown", async () => {
    const r = await executeTool(
      "derive",
      { op: "add", operands: ["t1.r0.amount", "t1.r1.amount"], label: "Total April receipts" },
      ctxWith(rows),
    );
    expect(r.isError).toBeFalsy();
    expect((r.model as { value: number }).value).toBe(2_000_000);
    // The formula names the rows, so a mislabelled derive stays visible.
    expect((r.model as { formula: string }).formula).toBe("amount of Acme Ltd + amount of Beta LLP");
  });

  it("mixes a table ref with a computed cell", async () => {
    const ctx = ctxWith(rows);
    const c = ctx.cells.add(2_000_000, "currency", "Opening cash", {});
    const r = await executeTool(
      "derive",
      { op: "subtract", operands: [c.id, "t1.r0.amount"], label: "Cash net of the Acme receipt" },
      ctx,
    );
    expect((r.model as { value: number }).value).toBe(20_000);
  });

  it("rejects the invented ref shape with a message that teaches the right one", async () => {
    // The live failure was `derive: unknown cell t20_row0,...` with no hint of the real syntax.
    const r = await executeTool("derive", { op: "add", operands: ["t1_row0", "t1_row1"], label: "Total" }, ctxWith(rows));
    expect(r.isError).toBe(true);
    expect(String((r.model as { error: string }).error)).toContain("t3.r7.amount");
  });

  it("rejects a ref that points off the end of the table", async () => {
    const r = await executeTool("derive", { op: "add", operands: ["t1.r0.amount", "t1.r9.amount"], label: "Total" }, ctxWith(rows));
    expect(r.isError).toBe(true);
    expect(String((r.model as { error: string }).error)).toContain("t1.r9.amount");
  });

  it("still refuses a raw number as an operand", async () => {
    const r = await executeTool("derive", { op: "add", operands: ["1980000", "20000"], label: "Total" }, ctxWith(rows));
    expect(r.isError).toBe(true);
  });
});

/* ── truncated tool-call arguments ───────────────────────────────── */

describe("truncated tool-call arguments", () => {
  it("refuses to run a call whose arguments were cut off", async () => {
    let ran = false;
    const ctx = { ...ctxWith([]), runTool: async () => { ran = true; return []; } };
    const r = await executeTool("get_ledger", { __parse_error: '{"ledger_name":"HDFC' }, ctx);

    // Previously this reached the RPC, where the allowlist dropped the unknown key and the query
    // ran with every parameter defaulted — returning confident rows for a call never made.
    expect(ran).toBe(false);
    expect(r.isError).toBe(true);
    expect(r.ui).toContain("truncated");
  });
});

/* ── the admin knob is real ───────────────────────────────────────
   `digest_max_rows` was seeded into the registry and rendered in the admin console with a
   3–50 range and help text about trading reasoning quality against tokens — while digest.ts
   hardcoded 12 and nothing read the setting. An admin widening it changed nothing. */

describe("digest_max_rows is honoured", () => {
  it("widens the window the model sees", () => {
    const { model } = digestRows("get_ledger", statement(40, 30), "t1", 30) as { model: Record<string, unknown> };
    expect(model.truncated).toBe(true);
    expect((model.top_rows as unknown[]).length).toBe(30);
  });

  it("narrows it too, and stops truncating once everything fits", () => {
    const rows = statement(5, 2);
    expect((digestRows("get_ledger", rows, "t1", 3).model as Record<string, unknown>).truncated).toBe(true);
    expect((digestRows("get_ledger", rows, "t1", 10).model as Record<string, unknown>).truncated).toBe(false);
  });

  it("falls back to the shipped default when unset", () => {
    const { model } = digestRows("get_ledger", statement(40, 30), "t1") as { model: Record<string, unknown> };
    expect((model.top_rows as unknown[]).length).toBe(12);
  });
});
