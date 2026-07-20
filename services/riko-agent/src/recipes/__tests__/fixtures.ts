/* Real co-77 (Bandra) rows captured live from dev-RDS on 2026-07-20, as-of 2026-03-31
   (FY24-25 for P&L flows). These let the reducer tests tie to Tally ground truth
   deterministically, with no network. Source: docs/backend/rpc-semantics-2026-07-20.md. */

import type { PrimitiveRow, CoreToolName } from "../../tools/types";
import type { RunTool } from "../evaluate";

export const CO77 = {
  bsAssets: [
    { primary_group: "Profit & Loss A/c", closing: 20135431.47, balance_type: "Dr" },
    { primary_group: "Branch / Divisions", closing: 6369618.23, balance_type: "Dr" },
    { primary_group: "Current Assets", closing: 1939478.27, balance_type: "Dr" },
    { primary_group: "Fixed Assets", closing: 19836.37, balance_type: "Dr" },
    { primary_group: "Suspense A/c", closing: 0.0, balance_type: "Dr" },
  ] as PrimitiveRow[],
  bsLiabilities: [
    { primary_group: "Capital Account", closing: -19319644.06, balance_type: "Cr" },
    { primary_group: "Loans (Liability)", closing: -5816355.66, balance_type: "Cr" },
    { primary_group: "Current Liabilities", closing: -3190287.35, balance_type: "Cr" },
    { primary_group: "Investments", closing: -135028.09, balance_type: "Cr" },
  ] as PrimitiveRow[],
  salesAccounts: [{ nature_of_group: "Income", closing: -92331101.25 }] as PrimitiveRow[],
  income: [{ nature_of_group: "Income", closing: -94152449.04 }] as PrimitiveRow[],
  expenses: [{ nature_of_group: "Expenses", closing: 122564961.76 }] as PrimitiveRow[],
  purchaseAccounts: [{ nature_of_group: "Expenses", closing: 22164062.64 }] as PrimitiveRow[],
  sundryDebtors: [{ primary_group: "Sundry Debtors", closing: 867461.15 }] as PrimitiveRow[],
  sundryCreditors: [{ primary_group: "Sundry Creditors", closing: -3427107.48 }] as PrimitiveRow[],
  // get_nature(nature='Assets', grain='primary_group') — cash_position sums the cash/bank rows
  assetsPrimaryGroups: [
    { primary_group: "Cash and Bank", closing: 559740.07 },
    { primary_group: "Sundry Debtors", closing: 867461.15 },
    { primary_group: "Stock-in-Hand", closing: 310266.0 },
    { primary_group: "Fixed Assets", closing: 19836.37 },
  ] as PrimitiveRow[],
  stock: [
    { closing_stock: 310266.0, signed_amount: -310266.0, source: "ledger_closing_balance" },
  ] as PrimitiveRow[],
};

/** Ground-truth headline values (for assertions). */
export const GROUND_TRUTH = {
  balanceSheetSize: 28464364.34,
  currentAssets: 1939478.27,
  currentLiabilities: 3190287.35,
  currentRatio: 0.6079,
  quickRatio: 0.5107,
  workingCapital: 1939478.27 - 3190287.35,
  netSales: 92331101.25,
  totalIncome: 94152449.04,
  totalExpenses: 122564961.76,
  netProfit: 94152449.04 - 122564961.76, // −28,412,512.72 (net loss)
  receivables: 867461.15,
  payables: 3427107.48,
  closingStock: 310266.0,
  cashPosition: 559740.07,
};

/** A stub runTool that serves the co-77 fixtures by (tool, grain, nature). */
export function co77RunTool(): RunTool {
  return async (tool: CoreToolName, args: Record<string, unknown>): Promise<PrimitiveRow[]> => {
    const nature = String(args.nature ?? "").toLowerCase();
    const grain = String(args.grain ?? "");
    if (tool === "get_stock") return CO77.stock;
    if (tool === "get_nature") {
      if (grain === "bs_side") return nature === "assets" ? CO77.bsAssets : CO77.bsLiabilities;
      if (grain === "primary_group" && nature === "assets") return CO77.assetsPrimaryGroups;
      if (nature === "sales accounts") return CO77.salesAccounts;
      if (nature === "income") return CO77.income;
      if (nature === "expenses") return CO77.expenses;
      if (nature === "purchase accounts") return CO77.purchaseAccounts;
      if (nature === "sundry debtors") return CO77.sundryDebtors;
      if (nature === "sundry creditors") return CO77.sundryCreditors;
    }
    return [];
  };
}
