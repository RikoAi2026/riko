/* Report-spec validation.
 *
 * The rules that matter are the ones an author cannot check from the edit box: whether a field
 * exists in the primitive's output, and whether it is safe to SUM. Both fail silently otherwise —
 * an unknown field renders as an empty column, and a summed running balance or day-count produces a
 * real-looking number that means nothing. Everything here is about that boundary.
 */

import { describe, it, expect } from "vitest";
import { validateReportSpec } from "../validate";
import { LEDGER_ACCOUNT, REPORT_SPECS } from "../registry";
import { offerableFields } from "../columns";

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

describe("the shipped specs", () => {
  it("every seeded report spec validates", () => {
    for (const spec of REPORT_SPECS) {
      expect(validateReportSpec(spec), spec.name).toEqual([]);
    }
  });

  it("ledger_account offers a strict superset of its defaults, all catalogued", () => {
    const catalogued = offerableFields(LEDGER_ACCOUNT.source.tool);
    for (const f of LEDGER_ACCOUNT.columns.offerable) expect(catalogued, f).toContain(f);
    for (const f of LEDGER_ACCOUNT.columns.default) expect(LEDGER_ACCOUNT.columns.offerable).toContain(f);
    expect(LEDGER_ACCOUNT.columns.offerable.length).toBeGreaterThan(LEDGER_ACCOUNT.columns.default.length);
  });
});

describe("the catalogue boundary", () => {
  it("rejects a column the primitive does not return", () => {
    const s = clone(LEDGER_ACCOUNT);
    s.columns.offerable.push("gst_rate");
    expect(validateReportSpec(s).join(" ")).toContain("'gst_rate' is not declared for get_ledger");
  });

  it("rejects an internal field — plumbing is not a statement column", () => {
    const s = clone(LEDGER_ACCOUNT);
    s.columns.offerable.push("detail");
    expect(validateReportSpec(s).join(" ")).toContain("internal field");
  });

  it("rejects a default that is not offerable — the model could never ask for it", () => {
    const s = clone(LEDGER_ACCOUNT);
    s.columns.default.push("days_overdue");
    s.columns.offerable = s.columns.offerable.filter((f) => f !== "days_overdue");
    expect(validateReportSpec(s).join(" ")).toContain("must also be in columns.offerable");
  });

  it("rejects an unknown source tool, and stops rather than cascading", () => {
    const s = clone(LEDGER_ACCOUNT);
    s.source.tool = "get_gst";
    const errs = validateReportSpec(s);
    expect(errs.join(" ")).toContain("is not one of the primitives");
    expect(errs).toHaveLength(1); // no confusing follow-on errors about columns
  });

  it("rejects a company id in fixedArgs — it is injected per run", () => {
    const s = clone(LEDGER_ACCOUNT);
    (s.source.fixedArgs as Record<string, unknown>).p_company_id = 77;
    expect(validateReportSpec(s).join(" ")).toContain("must not set a company id");
  });

  it("flags duplicate offerable fields", () => {
    const s = clone(LEDGER_ACCOUNT);
    s.columns.offerable.push("debit");
    expect(validateReportSpec(s).join(" ")).toContain("duplicate field");
  });
});

describe("summable-only totals", () => {
  it("refuses to total a running balance", () => {
    const s = clone(LEDGER_ACCOUNT);
    s.totalsRow!.sum = ["running_balance"];
    const msg = validateReportSpec(s).join(" ");
    expect(msg).toContain("not summable");
    expect(msg).toContain("means nothing");
  });

  it("refuses to total a day-count", () => {
    const s = clone(LEDGER_ACCOUNT);
    s.totalsRow!.sum = ["days_overdue"];
    expect(validateReportSpec(s).join(" ")).toContain("not summable");
  });

  it("refuses to total a date or a text column", () => {
    for (const f of ["txn_date", "voucher_type"]) {
      const s = clone(LEDGER_ACCOUNT);
      s.totalsRow!.sum = [f];
      expect(validateReportSpec(s).join(" "), f).toContain("not summable");
    }
  });

  it("allows the money columns", () => {
    const s = clone(LEDGER_ACCOUNT);
    s.totalsRow!.sum = ["debit", "credit", "amount"];
    expect(validateReportSpec(s)).toEqual([]);
  });
});

describe("summary band references must resolve", () => {
  it("rejects sum: of a non-summable field", () => {
    const s = clone(LEDGER_ACCOUNT);
    s.summary[1].from = "sum:days_overdue";
    expect(validateReportSpec(s).join(" ")).toContain("not summable");
  });

  it("rejects an unparseable source", () => {
    const s = clone(LEDGER_ACCOUNT);
    s.summary[0].from = "average:debit" as never;
    expect(validateReportSpec(s).join(" ")).toContain('must be "opening", "closing"');
  });

  it('rejects "opening" when the report has no opening row to read', () => {
    const s = clone(LEDGER_ACCOUNT);
    delete s.openingRow;
    expect(validateReportSpec(s).join(" ")).toContain('"opening" needs an openingRow');
  });

  it('rejects "closing" when the report has no closing row', () => {
    const s = clone(LEDGER_ACCOUNT);
    delete s.closingRow;
    expect(validateReportSpec(s).join(" ")).toContain('"closing" needs a closingRow');
  });

  it("accepts count:rows without extra machinery", () => {
    const s = clone(LEDGER_ACCOUNT);
    s.summary.push({ label: "Vouchers", from: "count:rows", format: "int" });
    expect(validateReportSpec(s)).toEqual([]);
  });

  it("rejects an unknown format", () => {
    const s = clone(LEDGER_ACCOUNT);
    s.summary[0].format = "money" as never;
    expect(validateReportSpec(s).join(" ")).toContain("format: must be one of");
  });
});

describe("pseudo-row shapes", () => {
  it("rejects a closingRow that is not last:<field>", () => {
    const s = clone(LEDGER_ACCOUNT);
    s.closingRow!.valueFrom = "running_balance";
    expect(validateReportSpec(s).join(" ")).toContain('must be "last:<field>"');
  });

  it("rejects last:<field> where the field does not exist", () => {
    const s = clone(LEDGER_ACCOUNT);
    s.closingRow!.valueFrom = "last:balance_after";
    expect(validateReportSpec(s).join(" ")).toContain("'balance_after' is not a field of get_ledger");
  });

  it("rejects an openingRow reading a field the primitive lacks", () => {
    const s = clone(LEDGER_ACCOUNT);
    s.openingRow!.valueFrom = "brought_forward";
    expect(validateReportSpec(s).join(" ")).toContain("'brought_forward' is not a field of get_ledger");
  });
});

describe("identity and params", () => {
  it("requires lower_snake_case name and a real description", () => {
    const s = clone(LEDGER_ACCOUNT);
    s.name = "LedgerAccount";
    s.description = "too short";
    const msg = validateReportSpec(s).join(" ");
    expect(msg).toContain("lower_snake_case");
    expect(msg).toContain("description");
  });

  it("rejects a param the executor cannot inject", () => {
    const s = clone(LEDGER_ACCOUNT);
    s.params.push("voucher_type");
    expect(validateReportSpec(s).join(" ")).toContain("is not a known param");
  });

  it("rejects a non-object outright", () => {
    expect(validateReportSpec(null)).toEqual(["report spec must be an object"]);
    expect(validateReportSpec("x")).toEqual(["report spec must be an object"]);
  });
});
