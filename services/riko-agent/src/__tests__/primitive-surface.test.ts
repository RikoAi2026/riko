/* The tool surface vs the deployed SQL, and the jsonb payload the model never saw.

   Both halves of one defect class, audited live against dev-RDS on 2026-08-05:

     • the input schemas and ARG_MAP had drifted 15 parameters and 4 modes behind the deployed
       functions, so capabilities that existed in SQL were unreachable from chat;
     • three primitives return their mode-specific content in a jsonb column and the digest
       dropped it, so e.g. get_stock(top_sold) ranked items the model could not NAME — the
       "top 10 items sold" question answered with amounts and no item names.

   These tests pin the closed surface and the hoisting, and — via compareSignatures — the
   invariant that keeps them closed. */

import { describe, it, expect } from "vitest";
import { CORE_TOOL_SPECS } from "../tools/primitives";
import { ARG_MAP, mapCall } from "../db";
import { compareSignatures, parseParamNames, pruneMissing } from "../tools/signature-lint";
import { digestRows, hoistJson } from "../digest";
import { emptyPools, harvestRaw } from "../provenance";
import { TableRegistry, columnUnit } from "../tables";
import type { CoreToolName, PrimitiveRow } from "../tools/types";

/** The live signatures as read from dev-RDS on 2026-08-06 (pg_get_function_arguments). */
const LIVE: Record<CoreToolName, string[]> = {
  get_nature: ["p_company_id", "p_from_date", "p_to_date", "p_nature", "p_grain", "p_mode", "p_filters"],
  get_group: ["p_company_id", "p_group_name", "p_from_date", "p_to_date", "p_party_name", "p_min_amount",
    "p_as_of", "p_limit", "p_mode", "p_max_amount", "p_min_days_overdue", "p_filters"],
  get_ledger: ["p_company_id", "p_ledger_name", "p_group", "p_from_date", "p_to_date", "p_as_of", "p_mode",
    "p_only_open", "p_limit", "p_ledger_id", "p_offset", "p_text", "p_filters"],
  get_voucher: ["p_company_id", "p_voucher_type", "p_from_date", "p_to_date", "p_group_by", "p_party_name",
    "p_state_name", "p_mode", "p_limit", "p_ref", "p_offset", "p_min_amount", "p_max_amount", "p_text",
    "p_filters"],
  get_stock: ["p_company_id", "p_from_date", "p_to_date", "p_mode", "p_limit", "p_item", "p_party_name",
    "p_group_by", "p_days", "p_stock_group", "p_filters"],
};

const liveMap = new Map<string, string[]>(Object.entries(LIVE));
const specOf = (name: string) => CORE_TOOL_SPECS.find((s) => s.name === name)!;
const propsOf = (name: string) =>
  Object.keys((specOf(name).inputSchema.json as { properties: Record<string, unknown> }).properties);
const enumOf = (name: string, prop: string) =>
  ((specOf(name).inputSchema.json as { properties: Record<string, { enum?: string[] }> }).properties[prop]
    .enum ?? []);

describe("tool surface matches the deployed SQL", () => {
  it("advertises and forwards nothing the live functions lack", () => {
    const report = compareSignatures(liveMap);
    expect(report.absent).toEqual([]);
    expect(report.missing).toEqual([]);
    expect(report.unwired).toEqual([]);
  });

  /* The gap this change closed. p_filters is the deliberate remainder: exposing it well needs a
     per-table column catalogue in the steering, which belongs with the query-spec work — but it
     must stay VISIBLE rather than quietly forgotten, which is what this assertion is for. */
  it("leaves only p_filters unexposed, and says so", () => {
    const report = compareSignatures(liveMap);
    for (const { tool, params } of report.unexposed) {
      expect(params, `${tool} has unexposed params beyond p_filters`).toEqual(["p_filters"]);
    }
    expect(report.unexposed.map((u) => u.tool).sort()).toEqual(
      ["get_group", "get_ledger", "get_nature", "get_stock", "get_voucher"],
    );
  });

  it("every schema property reaches SQL through ARG_MAP", () => {
    for (const spec of CORE_TOOL_SPECS) {
      const map = ARG_MAP[spec.name as CoreToolName];
      for (const prop of propsOf(spec.name)) {
        expect(map[prop], `${spec.name}.${prop} is offered to the model but not in ARG_MAP`).toBeDefined();
      }
    }
  });

  it("never exposes company_id — the tenant boundary is server-injected", () => {
    for (const spec of CORE_TOOL_SPECS) {
      expect(propsOf(spec.name)).not.toContain("company_id");
      expect(Object.values(ARG_MAP[spec.name as CoreToolName])).not.toContain("p_company_id");
    }
    const { sql, values } = mapCall("get_stock", { mode: "top_sold", company_id: 999 }, 77);
    expect(values[0]).toBe(77);
    expect(sql).toContain("p_company_id => $1");
    expect(sql).not.toContain("999");
  });

  it("exposes the modes and dimensions the SQL implements", () => {
    expect(enumOf("get_stock", "mode")).toEqual(
      ["value", "count", "list", "negative", "dead", "top_sold", "top_purchased", "price"]);
    expect(enumOf("get_stock", "group_by")).toEqual(["item", "party", "group"]);
    expect(enumOf("get_ledger", "mode")).toContain("bill_summary");
    expect(enumOf("get_voucher", "mode")).toContain("types");
    expect(enumOf("get_voucher", "group_by")).toContain("week");
  });

  it("maps each newly exposed argument onto its RPC parameter", () => {
    const cases: [CoreToolName, Record<string, unknown>, string[]][] = [
      ["get_group", { group_name: "Sundry Debtors", mode: "summary", max_amount: 5000, min_days_overdue: 60 },
        ["p_max_amount => $", "p_min_days_overdue => $"]],
      ["get_ledger", { mode: "transactions", ledger_name: "Acme", text: "advance", ledger_id: 42 },
        ["p_text => $", "p_ledger_id => $"]],
      ["get_voucher", { mode: "list", text: "HR/2025/0042", min_amount: 100000, max_amount: 500000 },
        ["p_text => $", "p_min_amount => $", "p_max_amount => $"]],
      ["get_stock", { mode: "top_sold", party_name: "Acme", stock_group: "Soaps", group_by: "party", days: 90 },
        ["p_party_name => $", "p_stock_group => $", "p_group_by => $", "p_days => $"]],
    ];
    for (const [tool, args, expected] of cases) {
      const { sql } = mapCall(tool, args, 77);
      for (const frag of expected) expect(sql, `${tool}: ${frag}`).toContain(frag);
    }
  });

  it("still drops an argument no tool declares", () => {
    const { sql } = mapCall("get_stock", { mode: "value", drop_table: "x" }, 77);
    expect(sql).not.toContain("drop_table");
  });
});

/* Drift is a fact of life here: the 5 RPCs deploy per-environment and prod has lagged dev before.
   The response must be to shed the unsupported capability and keep serving — never to refuse to
   boot, which would fail the deploy's health gate and roll back the whole release. */
describe("signature drift degrades gracefully", () => {
  /** dev's live signatures minus get_voucher's newest params — i.e. an older environment. */
  const stale = new Map(Object.entries({
    ...LIVE,
    get_voucher: LIVE.get_voucher.filter((p) => !["p_text", "p_min_amount", "p_max_amount"].includes(p)),
  }));

  it("reports exactly which forwarded params the older function cannot accept", () => {
    const r = compareSignatures(stale);
    expect(r.missing).toEqual([{ tool: "get_voucher", params: ["p_max_amount", "p_min_amount", "p_text"] }]);
    expect(r.absent).toEqual([]);
    // the other four are untouched by this environment's staleness
    expect(r.missing.map((m) => m.tool)).not.toContain("get_stock");
  });

  it("notices a function that is missing altogether rather than crashing", () => {
    const r = compareSignatures(new Map(Object.entries({ ...LIVE, get_stock: undefined as never })));
    expect(r.absent).toEqual(["get_stock"]);
  });

  it("never reports drift against the signatures this build targets", () => {
    const r = compareSignatures(liveMap);
    expect(r.missing).toEqual([]);
    expect(r.absent).toEqual([]);
  });

  /* Prunes COPIES — pruneMissing mutates the surface it is given, and the live singletons are
     shared by every other test in this file. */
  it("prunes the unsupported args from the schema and the ARG_MAP, and keeps the rest", () => {
    const specs = structuredClone(CORE_TOOL_SPECS);
    const argMap = structuredClone(ARG_MAP) as Record<string, Record<string, string>>;
    const pruned = pruneMissing(compareSignatures(stale).missing, specs, argMap);

    expect(pruned).toEqual([{ tool: "get_voucher", args: ["text", "min_amount", "max_amount"] }]);
    const voucher = specs.find((s) => s.name === "get_voucher")!;
    const props = (voucher.inputSchema.json as { properties: Record<string, unknown> }).properties;
    for (const gone of ["text", "min_amount", "max_amount"]) {
      expect(props[gone], `${gone} must not be offered to the model`).toBeUndefined();
      expect(argMap.get_voucher[gone], `${gone} must not be forwardable`).toBeUndefined();
    }
    // the capabilities the older function DOES support survive
    expect(props.voucher_type).toBeDefined();
    expect(props.group_by).toBeDefined();
    expect(argMap.get_voucher.mode).toBe("p_mode");
    // ...and the other tools are untouched
    expect(argMap.get_stock.days).toBe("p_days");
    expect(argMap.get_group.min_days_overdue).toBe("p_min_days_overdue");
  });

  it("keeps a pruned arg out of `required`, so a legal call is still formable", () => {
    const specs = structuredClone(CORE_TOOL_SPECS);
    const argMap = structuredClone(ARG_MAP) as Record<string, Record<string, string>>;
    // mode is REQUIRED on get_voucher; pretend this environment's function has no p_mode at all
    pruneMissing([{ tool: "get_voucher", params: ["p_mode"] }], specs, argMap);
    const json = specs.find((s) => s.name === "get_voucher")!.inputSchema.json as
      { properties: Record<string, unknown>; required: string[] };
    expect(json.properties.mode).toBeUndefined();
    expect(json.required).not.toContain("mode");
  });

  it("a pruned arg is no longer sent even if the model asks for it", () => {
    // mapCall reads the live ARG_MAP, so prune it here and restore straight after.
    const saved = { ...ARG_MAP.get_voucher };
    try {
      pruneMissing([{ tool: "get_voucher", params: ["p_text"] }]);
      const { sql } = mapCall("get_voucher", { mode: "list", text: "anything" }, 77);
      expect(sql).not.toContain("p_text");
      expect(sql).toContain("p_mode => $");
    } finally {
      ARG_MAP.get_voucher = saved;
    }
  });
});

describe("parseParamNames", () => {
  it("splits on top-level commas only, so a comma inside a DEFAULT does not create a param", () => {
    expect(parseParamNames(
      "p_company_id bigint, p_mode text DEFAULT 'a,b'::text, p_limit integer DEFAULT 10",
    )).toEqual(["p_company_id", "p_mode", "p_limit"]);
    expect(parseParamNames(
      "p_a text DEFAULT to_char(now(), 'YYYY,MM'), p_b jsonb DEFAULT NULL::jsonb",
    )).toEqual(["p_a", "p_b"]);
  });

  it("strips a parameter mode prefix", () => {
    expect(parseParamNames("IN p_a text, VARIADIC p_b text[]")).toEqual(["p_a", "p_b"]);
  });
});

describe("jsonb payload hoisting", () => {
  /** get_stock(top_sold): the measure rides in the scalar closing_stock, the identity in detail. */
  const topSold = (n: number): PrimitiveRow[] =>
    Array.from({ length: n }, (_, i) => ({
      company_id: 77, source: "top_sold", stock_ledger_count: 3,
      signed_amount: null, closing_stock: 10_000 - i * 100, as_of_date: null,
      detail: { item: `Soap ${i}`, party: null, stock_group: "Soaps",
        qty_sold: 20 - i, value_sold: 10_000 - i * 100, avg_rate: 500, sales_lines: 3 },
    }));

  it("names the items — the 'top 10 items sold' defect", () => {
    const { model } = digestRows("get_stock", hoistJson("get_stock", topSold(10)), "t1") as
      { model: Record<string, unknown> };
    const rows = model.rows as PrimitiveRow[];
    expect(rows[0].item).toBe("Soap 0");
    expect(rows[0].value_sold).toBe(10_000);
    expect(rows[0].qty_sold).toBe(20);
    expect(rows.every((r) => typeof r.item === "string")).toBe(true);
  });

  it("keeps the item name on a RANKED (truncated) sample", () => {
    const { model } = digestRows("get_stock", hoistJson("get_stock", topSold(40)), "t1") as
      { model: Record<string, unknown> };
    expect(model.truncated).toBe(true);
    const top = model.top_rows as PrimitiveRow[];
    expect(top).toHaveLength(12);
    expect(top[0].item).toBe("Soap 0");
    expect(top[0].stock_group).toBe("Soaps");
  });

  it("leaves a value-mode result exactly as it was", () => {
    const rows = [{ source: "ledger_closing_balance", closing_stock: 310_266, as_of_date: "2025-03-31", detail: null }];
    const { model, ui } = digestRows("get_stock", hoistJson("get_stock", rows), "t1") as
      { model: Record<string, unknown>; ui: string };
    expect((model.rows as PrimitiveRow[])[0]).toEqual(
      { row_ref: "t1.r0", source: "ledger_closing_balance", closing_stock: 310_266, as_of_date: "2025-03-31" });
    expect(ui).toContain("closing stock");
  });

  it("does not label an analysis mode's measure as closing stock", () => {
    const { ui } = digestRows("get_stock", hoistJson("get_stock", topSold(3)), "t1");
    expect(ui).not.toContain("closing stock");
    expect(ui).toContain("top_sold");
    // count mode reports the master's item count, not a rupee figure
    const counted = digestRows("get_stock", hoistJson("get_stock", [
      { source: "item_count", stock_ledger_count: 412, closing_stock: null, detail: { total_stock_items: 412 } },
    ]), "t2");
    expect(counted.ui).toBe("412 stock item(s) in the master");
  });

  it("gives a day book its party, date and type, and explains a text match", () => {
    const rows: PrimitiveRow[] = [{
      grp: "INV-001", voucher_count: 1, total_value: 250_000, gst_amount: 45_000, receivable: 295_000,
      document: {
        date: "2025-06-12", number: "INV-001", type: "Sales", party: "Acme Ltd", state: "Maharashtra",
        narration: "June supply", counts_in_totals: true,
        matched_on: { column: "irn", value: "22ABCDE1234F1Z5", quality: "exact" },
        header: { a: 1 },
      },
    }];
    const [row] = hoistJson("get_voucher", rows);
    expect(row.party).toBe("Acme Ltd");
    expect(row.type).toBe("Sales");
    expect(row.matched_on).toBe('irn = 22ABCDE1234F1Z5 (exact)');
    expect(row.header).toBeUndefined();   // objects other than the two handled stay in the payload
    const { model } = digestRows("get_voucher", [row], "t1") as { model: Record<string, unknown> };
    expect((model.rows as PrimitiveRow[])[0].party).toBe("Acme Ltd");
  });

  it("summarises an invoice's line items as quotable fields", () => {
    const [row] = hoistJson("get_voucher", [{
      grp: "INV-9", total_value: 900,
      document: { lines: [
        { stock_item_name: "Soap", billed_qty: 2, rate: 150, debit: 300, credit: 0, unit_name: "nos" },
        { stock_item_name: "Shampoo", billed_qty: 1, rate: 600, debit: 600, credit: 0 },
      ] },
    }]);
    expect(row.lines).toEqual([
      { item: "Soap", qty: 2, unit: "nos", rate: 150, amount: 300 },
      { item: "Shampoo", qty: 1, rate: 600, amount: 600 },
    ]);
    // the numbers must reach the guard pool, or the model could see a line it may not quote
    const pools = emptyPools();
    harvestRaw(pools, digestRows("get_voucher", [row], "t1").model);
    expect(pools.cur).toContain(300);
    expect(pools.cur).toContain(600);
  });

  /* gross_cost does NOT tie to qty × rate on real data (dev co-77 carries 3000.00 on lines whose
     true amounts are 1825.00 and 4050.00, and 4050 = 500 × 8.10 = debit). Reading it would hand the
     model a confident wrong figure — the failure mode this codebase ranks worst. */
  it("reads a line's amount from debit/credit, never gross_cost", () => {
    const [row] = hoistJson("get_voucher", [{
      grp: "INV-1",
      document: { lines: [{ stock_item_name: "Boxes", billed_qty: 500, rate: 8.1, debit: 4050, gross_cost: 3000 }] },
    }]);
    expect(row.lines).toEqual([{ item: "Boxes", qty: 500, rate: 8.1, amount: 4050 }]);
  });

  it("caps the lines it shows and says how many it dropped", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ stock_item_name: `Item ${i}`, billed_qty: 1, debit: 10 }));
    const [row] = hoistJson("get_voucher", [{ grp: "INV-2", document: { lines: many } }]);
    const lines = row.lines as Record<string, unknown>[];
    expect(lines).toHaveLength(7);                                   // 6 shown + the note
    expect(lines[6].item).toBe("(+14 more line(s) not shown)");
  });

  it("gives a statement line its counter-account and narration", () => {
    const [row] = hoistJson("get_ledger", [{
      row_kind: "txn", txn_date: "2025-04-02", ref: "V1", amount: 5000,
      detail: { particulars: "Bank of India", narration: "advance against PO 12", reference: "PO12" },
    }]);
    expect(row.particulars).toBe("Bank of India");
    expect(row.narration).toBe("advance against PO 12");
  });

  it("never shadows a real column, and caps long free text", () => {
    // get_ledger returns its own `ref`; a payload key must not overwrite it.
    const [row] = hoistJson("get_ledger", [{
      row_kind: "txn", ref: "V1", reference: "REAL",
      detail: { reference: "FROM-JSON", narration: "x".repeat(500) },
    }]);
    expect(row.reference).toBe("REAL");
    expect((row.narration as string).length).toBeLessThanOrEqual(160);
    expect(row.narration as string).toMatch(/…$/);
  });

  it("passes rows through untouched for a tool with nothing to hoist", () => {
    const rows: PrimitiveRow[] = [{ party_name: "Acme", closing: 100 }];
    expect(hoistJson("get_group", rows)).toEqual(rows);
    expect(hoistJson("get_nature", rows)).toEqual(rows);
  });
});

/* Hoisting makes these columns citable in `derive` (the digest tells the model to do exactly that),
   and columnUnit defaults everything to currency — so an un-classified quantity would come back
   formatted as rupees and land in the rupee guard pool. */
describe("hoisted columns carry the right unit", () => {
  it("classifies quantities and tallies as counts, ageing as days, rates as money", () => {
    for (const c of ["qty_sold", "qty_purchased", "closing_qty", "units_sold", "bill_count",
      "distinct_parties", "sales_lines", "total_stock_items", "txn_count"]) {
      expect(columnUnit(c), `${c} should not be money`).toBe("count");
    }
    for (const c of ["days_since_sold", "oldest_days"]) expect(columnUnit(c)).toBe("days");
    for (const c of ["value_sold", "closing_value", "rate", "avg_rate", "standard_selling_price"]) {
      expect(columnUnit(c), `${c} is money`).toBe("currency");
    }
  });

  it("resolves a hoisted measure as a derive operand, and refuses a non-numeric one", () => {
    const tables = new TableRegistry();
    const t = tables.add("get_stock", hoistJson("get_stock", [{
      source: "top_sold", closing_stock: 86_856,
      detail: { item: "Sticker", qty_sold: 7238, value_sold: 86_856 },
    }]));
    expect(tables.resolveRef(`${t.id}.r0.value_sold`)).toMatchObject({ value: 86_856, unit: "currency" });
    expect(tables.resolveRef(`${t.id}.r0.qty_sold`)).toMatchObject({ value: 7238, unit: "count" });
    expect(tables.resolveRef(`${t.id}.r0.item`)).toBeUndefined();          // a name is not an operand
  });

  it("does not let an invoice's line array be used as a number", () => {
    const tables = new TableRegistry();
    const t = tables.add("get_voucher", hoistJson("get_voucher", [{
      grp: "INV-1", document: { lines: [{ stock_item_name: "Soap", billed_qty: 2, debit: 300 }] },
    }]));
    expect(tables.resolveRef(`${t.id}.r0.lines`)).toBeUndefined();
  });
});
