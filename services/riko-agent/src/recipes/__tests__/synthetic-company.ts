/* ═══════════════════════════════════════════════════════════════
   SYNTHETIC books — the fixture the golden recipe snapshot runs against.

   WHY SYNTHETIC, and not a real company (this replaced a co-77 recording on 2026-07-28):

     • Company ids are per-ENVIRONMENT. Bandra Soap is 77 on dev and 3 on prod, so a fixture
       named after a company id invites the belief that the test validates that company. It does
       not — the snapshot never touches a database.
     • A regression snapshot does not WANT real data. Its only job is "did the arithmetic change
       without me meaning to change it?", which needs fixed inputs and fixed outputs, nothing
       more. Realism buys nothing here.
     • A real company's books are incomplete, drift as it re-syncs, and drag that customer's
       aggregate financials into git permanently for no test benefit.
     • Synthetic data is strictly BETTER for this job, because the shapes can be chosen. co-77
       happens to be loss-making with no meaningful stock movement, so the profitable path and
       the stock-movement path were never exercised. Here they are, deliberately.

   WHAT THIS FIXTURE DOES *NOT* DO: prove a recipe is financially correct. Correctness is
   established per-company against Tally by an admin (Admin → Agent → Recipes → Validate), and by
   the company-independent rules in ../invariants.ts. Those two are the real correctness story;
   this file only pins behaviour so an unintended change fails loudly in CI.

   The numbers are round and obviously fake ON PURPOSE — if a value ever shows up in a UI or a
   support conversation, it should be instantly recognisable as test data.
   ═══════════════════════════════════════════════════════════════ */

import type { PrimitiveRow, CoreToolName } from "../../tools/types";
import type { RunTool, PeriodContext } from "../evaluate";
import { dayBefore } from "../evaluate";

/** The period the snapshot evaluates. A full FY, so period metrics have a real window. */
export const SYNTH_PERIOD: PeriodContext = { from: "2025-04-01", to: "2026-03-31" };

/* ── the books ────────────────────────────────────────────────────────────────
   Designed to satisfy every invariant in ../invariants.ts, and to balance exactly:

     assets  = Fixed 5,000,000 + Current 4,000,000            =  9,000,000
     liabs   = Capital 4,000,000 + Loans 3,000,000 + CL 2,000,000 = 9,000,000

   Current Assets decomposes exactly: 1,200,000 cash + 2,000,000 debtors + 800,000 stock.
   Cash FALLS over the period (1,800,000 → 1,200,000) so burn-rate and runway metrics have a
   real, non-zero rate to compute — the case co-77 could not exercise, where cash happened not
   to move and every runway metric came back "not computable". */

const CLOSING = {
  cashAndBank: 1_200_000,
  sundryDebtors: 2_000_000,
  stockInHand: 800_000,
  fixedAssets: 5_000_000,
  currentAssets: 4_000_000,        // = cash + debtors + stock
  currentLiabilities: 2_000_000,
  capitalAccount: 4_000_000,
  loans: 3_000_000,
  sundryCreditors: 1_200_000,
} as const;

/** The same books one day BEFORE the period opens. Cash is higher, so the period shows a burn. */
const OPENING = {
  cashAndBank: 1_800_000,
  sundryDebtors: 1_500_000,
  stockInHand: 600_000,
  fixedAssets: 5_200_000,
} as const;

/* P&L flows — the movement INSIDE SYNTH_PERIOD. Dr-positive, so Income and Sales are negative.
   Every P&L recipe must read these and not the closing balances built from them below. */
const FLOWS = {
  income: -10_000_000,
  salesAccounts: -8_000_000,
  expenses: 7_000_000,
  purchaseAccounts: 4_500_000,
  currentTax: 150_000,
  indirectExpenses: 3_000_000,
} as const;

/* Balances brought forward from BEFORE the period — the books hold earlier years too.
   This is the whole point of these numbers: they make `closing` (= opening + flow) DIFFER
   from the flow, so the golden snapshot can tell the two apart. The fixture used to set
   opening = 0, which made them identical and left the difference untestable — and a
   recipe reading the running balance where it meant the period's movement shipped exactly
   that way, reporting six years of sales as one year's revenue on a multi-FY book. */
const BROUGHT_FORWARD = {
  income: -6_000_000,
  salesAccounts: -5_000_000,
  expenses: 4_000_000,
  purchaseAccounts: 2_500_000,
  currentTax: 90_000,
  indirectExpenses: 1_800_000,
} as const;

/** Dr row (assets, expenses): positive closing. */
const dr = (primary_group: string, closing: number): PrimitiveRow =>
  ({ primary_group, closing, balance_type: "Dr" }) as unknown as PrimitiveRow;

/** Cr row (liabilities, income): negative closing. */
const cr = (primary_group: string, closing: number): PrimitiveRow =>
  ({ primary_group, closing: -Math.abs(closing), balance_type: "Cr" }) as unknown as PrimitiveRow;

/** A get_nature P&L row: `closing` is the RUNNING balance (brought-forward + this period's
 *  movement), `period_net` is the movement alone. Mirrors the RPC's own arithmetic. */
const flow = (key: keyof typeof FLOWS, groupKey: "nature_of_group" | "primary_group", name: string): PrimitiveRow =>
  ({
    [groupKey]: name,
    opening: BROUGHT_FORWARD[key],
    period_net: FLOWS[key],
    closing: BROUGHT_FORWARD[key] + FLOWS[key],
  }) as unknown as PrimitiveRow;

/** A get_group summary row: ONE synthesized TOTAL for the subtree. get_group has no
 *  `period_net` column — the flow has to be read off the debit/credit pair, which is the
 *  other half of the extractor this fixture needs to exercise. */
const groupTotal = (key: keyof typeof FLOWS, label: string): PrimitiveRow => {
  const net = FLOWS[key];   // Dr-positive
  return {
    party_name: label,
    opening: BROUGHT_FORWARD[key],
    period_debit: net > 0 ? net : 0,
    period_credit: net < 0 ? -net : 0,
    closing: BROUGHT_FORWARD[key] + net,
    period_net: null,       // absent on get_group rows, exactly as the RPC returns them
  } as unknown as PrimitiveRow;
};

const stockRow = (closing_stock: number): PrimitiveRow =>
  ({ closing_stock, signed_amount: -closing_stock, source: "ledger_closing_balance" }) as unknown as PrimitiveRow;

export const SYNTH = {
  bsAssets: [
    dr("Fixed Assets", CLOSING.fixedAssets),
    dr("Current Assets", CLOSING.currentAssets),
  ],
  bsLiabilities: [
    cr("Capital Account", CLOSING.capitalAccount),
    cr("Loans (Liability)", CLOSING.loans),
    cr("Current Liabilities", CLOSING.currentLiabilities),
  ],
  assetsByGroupClosing: [
    dr("Cash and Bank", CLOSING.cashAndBank),
    dr("Sundry Debtors", CLOSING.sundryDebtors),
    dr("Stock-in-Hand", CLOSING.stockInHand),
    dr("Fixed Assets", CLOSING.fixedAssets),
  ],
  assetsByGroupOpening: [
    dr("Cash and Bank", OPENING.cashAndBank),
    dr("Sundry Debtors", OPENING.sundryDebtors),
    dr("Stock-in-Hand", OPENING.stockInHand),
    dr("Fixed Assets", OPENING.fixedAssets),
  ],
  sundryDebtors: [dr("Sundry Debtors", CLOSING.sundryDebtors)],
  sundryDebtorsOpening: [dr("Sundry Debtors", OPENING.sundryDebtors)],
  sundryCreditors: [cr("Sundry Creditors", CLOSING.sundryCreditors)],
  // Current Tax is the P&L tax-expense group, NOT a balance-sheet provision — so it is a Dr
  // (positive) FLOW, not a balance. Modelling it as a credit liability made pbt come out BELOW pat, which is what
  // gave it away on a read-through of the computed values. Worth knowing: the invariant checker
  // would NOT have caught it, because `pbt >= pat` is guarded on a positive tax charge (a real
  // refund inverts it legitimately) and the pbt identity still held. Sign errors on a single
  // source group remain a gap that only per-company validation against Tally closes.
  currentTax: [flow("currentTax", "primary_group", "Current Tax")],
  indirectExpenses: [flow("indirectExpenses", "primary_group", "Indirect Expenses")],
  income: [flow("income", "nature_of_group", "Income")],
  salesAccounts: [groupTotal("salesAccounts", "TOTAL — Sales Accounts (4 ledgers)")],
  expenses: [flow("expenses", "nature_of_group", "Expenses")],
  purchaseAccounts: [flow("purchaseAccounts", "nature_of_group", "Purchase Accounts")],
  stockClosing: [stockRow(CLOSING.stockInHand)],
  stockOpening: [stockRow(OPENING.stockInHand)],
};

/** Headline values a human can verify by hand, so the fixture is auditable without the engine. */
export const SYNTH_EXPECT = {
  currentAssets: 4_000_000,
  currentLiabilities: 2_000_000,
  currentRatio: 2.0,                                  // 4,000,000 ÷ 2,000,000
  quickRatio: 1.6,                                    // (4,000,000 − 800,000) ÷ 2,000,000
  workingCapital: 2_000_000,
  balanceSheetSize: 9_000_000,
  netProfit: 3_000_000,                               // 10,000,000 − 7,000,000
  cashPosition: 1_200_000,
  cashFallOverPeriod: 600_000,                         // 1,800,000 → 1,200,000
} as const;

/**
 * A stub RunTool that serves the synthetic books SEMANTICALLY — by (tool, grain, nature, window)
 * rather than by an exact recorded (tool, args) key.
 *
 * Why semantic and not exact-key replay: an exact-key fixture breaks whenever an unrelated
 * argument changes, which teaches people to re-record it — and re-recording is exactly how a
 * genuine behaviour change gets waved through. The call SET is still pinned (see `seen`), so a
 * recipe that starts asking for different data still fails loudly; it just fails on the thing
 * that matters instead of on a date format.
 *
 * An unhandled combination THROWS rather than returning [] — a silent empty result would compute
 * as 0 and read as a real answer.
 */
export function syntheticRunTool(seen?: Set<string>): RunTool {
  const openingAsOf = dayBefore(SYNTH_PERIOD.from);
  return async (tool: CoreToolName, args: Record<string, unknown>): Promise<PrimitiveRow[]> => {
    const nature = String(args.nature ?? "").toLowerCase();
    const grain = String(args.grain ?? "");
    const asOf = String(args.as_of ?? "");
    // get_group names its subject `group_name`, get_nature names it `nature`. Both are "which
    // slice of the books" — fold them into one key so the pinned call set stays readable.
    const subject = nature || String(args.group_name ?? "").toLowerCase();
    // period_open resolves as_of to the day before the period starts; that is how an OPENING
    // balance is requested, and it is the only way to tell the two windows apart here.
    const isOpening = asOf === openingAsOf;
    // get_group has no grain; its mode is the equivalent "which shape of rows" knob. Only
    // get_group substitutes it, so get_stock's key stays `get_stock|||…` as before.
    const shape = tool === "get_group" ? String(args.mode ?? "") : grain;
    seen?.add(`${tool}|${shape}|${subject}|${isOpening ? "opening" : "closing"}`);

    if (tool === "get_stock") return isOpening ? SYNTH.stockOpening : SYNTH.stockClosing;

    // get_group summary returns ONE synthesized TOTAL row for the whole subtree, so the fixture
    // models it the same way a single-row group total behaves: Σclosing over one row.
    if (tool === "get_group") {
      if (subject === "sales accounts") return SYNTH.salesAccounts;
    }

    if (tool === "get_nature") {
      if (grain === "bs_side") {
        if (nature === "assets") return SYNTH.bsAssets;
        if (nature === "liabilities") return SYNTH.bsLiabilities;
      }
      if (grain === "primary_group") {
        if (nature === "assets") return isOpening ? SYNTH.assetsByGroupOpening : SYNTH.assetsByGroupClosing;
        if (nature === "sundry debtors") return isOpening ? SYNTH.sundryDebtorsOpening : SYNTH.sundryDebtors;
        if (nature === "sundry creditors") return SYNTH.sundryCreditors;
        if (nature === "current tax") return SYNTH.currentTax;
        if (nature === "indirect expenses") return SYNTH.indirectExpenses;
      }
      if (grain === "nature") {
        if (nature === "income") return SYNTH.income;
        if (nature === "sales accounts") return SYNTH.salesAccounts;
        if (nature === "expenses") return SYNTH.expenses;
        if (nature === "purchase accounts") return SYNTH.purchaseAccounts;
      }
    }

    throw new Error(
      `synthetic fixture has no rows for ${tool} grain=${grain || "-"} subject=${subject || "-"} ` +
        `(${isOpening ? "opening" : "closing"}). A recipe is asking for data this fixture does not ` +
        `model — add it here deliberately rather than letting the call return [] and compute as 0.`,
    );
  };
}
