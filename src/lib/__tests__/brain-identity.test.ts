import { describe, expect, it } from "vitest";
import { extractBrainPeriod, fmtAmount, fmtINR, identityFacts, isRecordLookup, wantsLifetimeWindow } from "../riko-brain";
import type { ToolRun } from "../riko-brain";

/* Row shapes below are COPIED FROM LIVE dev-RDS output (company 77, 2026-07-16),
 * not invented: get_ledger(mode:'master') nests the ledger master under
 * detail.master, get_voucher(mode:'detail') nests the invoice header under
 * document.header. That nesting is the whole reason identity never reached the
 * model — the digest drops jsonb columns. */

const run = (rows: Record<string, unknown>[]): ToolRun =>
  ({ rows } as unknown as ToolRun);

const LEDGER_MASTER_ROW = {
  seq: 1,
  row_kind: "master",
  ledger_name: "Jyotismita Das-9619636926-Maharashtra",
  detail: {
    master: {
      parent: "Trade Receivable",
      email: "jd300487@gmail.com",
      state_name: "Maharashtra",
      ledger_group: "Trade Receivable",
      primary_group: "Sundry Debtors",
      mobile_number: "9619636926",
      gstin_number: null,
      is_related_party: false,
      opening_balance: 0.0,
    },
    address: ["Maharashtra"],
  },
};

const VOUCHER_DETAIL_ROW = {
  grp: "BSPLP/001/25-26",
  voucher_count: 1,
  total_value: 223784.64,
  document: {
    header: {
      party_name: "Prodsol Biotech Pvt Ltd",
      buyer_name: "Prodsol Biotech Pvt Ltd",
      buyer_gstin: "03AALCP9554C1ZD",
      buyer_state: "Punjab",
      is_invoice: "1",
      cgst_amount: 17068.46,
    },
    lines: [{ stock_item_name: "5ML 25MM X 76MM PAPER TUBE" }],
    bills: [{ name: "BSPLP/001/25-26" }],
  },
};

describe("fmtAmount — exact figures reach the model", () => {
  it("keeps every digit of a crore-scale amount", () => {
    // fmtINR quantises this to ₹1.23Cr — a ₹45,678.50 loss, unrecoverable.
    expect(fmtAmount(12345678.5)).toBe("₹1,23,45,678.50");
  });

  it("keeps every digit of the real BSPLP/001/25-26 invoice total", () => {
    expect(fmtAmount(223784.64)).toBe("₹2,23,784.64");
    expect(fmtINR(223784.64)).toBe("₹2.24L"); // what the user was shown before
  });

  it("renders negatives and sub-lakh amounts exactly", () => {
    expect(fmtAmount(-98765.4)).toBe("-₹98,765.40");
    expect(fmtAmount(0)).toBe("₹0.00");
  });

  it("still compacts for charts — fmtINR is unchanged", () => {
    expect(fmtINR(12345678.5)).toBe("₹1.23Cr");
  });
});

describe("identityFacts — the qualitative half of an answer", () => {
  it("classifies a party from get_ledger master (the 'who is X' fix)", () => {
    const [line, ...rest] = identityFacts([run([LEDGER_MASTER_ROW])]);
    expect(rest).toEqual([]);
    expect(line).toContain("Jyotismita Das-9619636926-Maharashtra —");
    expect(line).toContain("Classification: Sundry Debtors");
    expect(line).toContain("Ledger group: Trade Receivable");
    expect(line).toContain("State: Maharashtra");
  });

  it("names the party behind an invoice number (the 'who is invoice X' fix)", () => {
    const [line] = identityFacts([run([VOUCHER_DETAIL_ROW])]);
    expect(line).toContain("Prodsol Biotech Pvt Ltd —");
    expect(line).toContain("GSTIN: 03AALCP9554C1ZD");
    expect(line).toContain("State: Punjab");
  });

  it("keeps two fuzzy-matched parties APART — never blends their attributes", () => {
    // The live regression: "who is Smitha Das" also matches "Anushree Biswas-…",
    // and a column-wise fact list ("State: West Bengal, Maharashtra") led the model
    // to report Anushree's West Bengal as Smitha's. Each subject owns its own line.
    const anushree = {
      ledger_name: "Anushree Biswas-9933105611-West Bengal",
      detail: { master: { primary_group: "Sundry Debtors", state_name: "West Bengal" } },
    };
    const facts = identityFacts([run([anushree, LEDGER_MASTER_ROW])]);
    expect(facts).toHaveLength(2);
    const bengal = facts.find((f) => f.includes("West Bengal"))!;
    const maha = facts.find((f) => f.includes("Maharashtra"))!;
    expect(bengal).toContain("Anushree Biswas");
    expect(bengal).not.toContain("Maharashtra");
    expect(maha).toContain("Jyotismita Das");
    expect(maha).not.toContain("West Bengal");
  });

  it("reports the shared subject of a multi-row statement, not each row", () => {
    // A ledger statement: many rows, one subject → every row agrees → a fact.
    const rows = Array.from({ length: 40 }, (_, i) => ({
      ledger_name: "Jyotismita Das",
      primary_group: "Sundry Debtors",
      amount: i * 100,
    }));
    const facts = identityFacts([run(rows)]);
    expect(facts).toContain("- Classification: Sundry Debtors");
    expect(facts).toContain("- Ledger: Jyotismita Das");
  });

  it("suppresses a DIMENSION — 40 party names is a table column, not an identity", () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({
      party_name: `Party ${i}`,
      primary_group: "Sundry Debtors",
      outstanding_amount: i * 1000,
    }));
    const facts = identityFacts([run(rows)]);
    expect(facts.some((f) => f.startsWith("- Party:"))).toBe(false);
    // the shared classification still describes the list as a whole
    expect(facts).toContain("- Classification: Sundry Debtors");
  });

  it("drops nulls, false booleans and empties rather than asserting them", () => {
    const [line] = identityFacts([run([LEDGER_MASTER_ROW])]);
    expect(line).not.toContain("GSTIN"); // null in the record
    expect(line).not.toContain("Related party"); // false
  });

  it("dedupes across runs and returns nothing for a purely numeric result", () => {
    const both = identityFacts([run([LEDGER_MASTER_ROW]), run([LEDGER_MASTER_ROW])]);
    expect(both).toHaveLength(1);
    expect(identityFacts([run([{ total_sales: 500000, month: "2025-04" }])])).toEqual([]);
    expect(identityFacts([run([])])).toEqual([]);
  });
});

describe("period parsing — an identifier is not a fiscal year", () => {
  const now = new Date(2026, 6, 16);

  it("does not read FY 2025-26 out of an invoice number", () => {
    // The '25-26' here is a fragment of BSPLP/001/25-26, not a period.
    const p = extractBrainPeriod("who is invoice number BSPLP/001/25-26", now);
    expect(p.label).not.toMatch(/FY 2025/);
  });

  it("does not invent FY 2007-08 from INV/2024/07-19", () => {
    const p = extractBrainPeriod("who is invoice INV/2024/07-19", now);
    expect(p.label).not.toMatch(/FY 2007/);
  });

  it("still reads a standalone FY the user actually asked for", () => {
    expect(extractBrainPeriod("best month of sale in fy 20-21", now).label).toMatch(/FY 2020/);
    expect(extractBrainPeriod("sales in 24-25", now).label).toMatch(/FY 2024/);
    expect(extractBrainPeriod("revenue for FY 2023-24", now).label).toMatch(/FY 2023/);
  });
});

describe("unstated period → latest-FY default (locked 2026-07-16)", () => {
  it("treats a bare metric question as NOT lifetime → gets the FY default", () => {
    expect(wantsLifetimeWindow("what were my total sales")).toBe(false);
    expect(wantsLifetimeWindow("who is my biggest customer")).toBe(false);
    expect(wantsLifetimeWindow("show me my expenses")).toBe(false);
  });

  it("recognises an explicit whole-book ask → stays all-time", () => {
    expect(wantsLifetimeWindow("who is my biggest customer of all time")).toBe(true);
    expect(wantsLifetimeWindow("total sales ever")).toBe(true);
    expect(wantsLifetimeWindow("lifetime value of my customers")).toBe(true);
    expect(wantsLifetimeWindow("sales so far")).toBe(true);
    expect(wantsLifetimeWindow("revenue to date")).toBe(true);
  });

  it("does NOT treat 'overall' as all-time — it means holistically", () => {
    expect(wantsLifetimeWindow("how is my business doing overall")).toBe(false);
  });

  it("never imposes a window on an identity / record lookup", () => {
    expect(isRecordLookup({ ledger_name: "Smita Das", mode: "master" })).toBe(true);
    expect(isRecordLookup({ ref: "BSPLP/001/25-26", mode: "detail" })).toBe(true);
    expect(isRecordLookup({ invoice_number: "INV-42" })).toBe(true);
    expect(isRecordLookup({ ledger_id: 4673 })).toBe(true);
    expect(isRecordLookup({ mode: "billwise" })).toBe(true);
  });

  it("DOES allow the FY default on a period metric call", () => {
    expect(isRecordLookup({})).toBe(false);
    expect(isRecordLookup(undefined)).toBe(false);
    expect(isRecordLookup({ start_date: "2025-04-01" })).toBe(false);
    expect(isRecordLookup({ mode: "aggregate" })).toBe(false); // get_voucher flow mode
  });
});
