/* The report specs the service ships with — the SEED for agent.registry (kind='report').
   Same stance as recipes: code is where a spec starts, the DB is authoritative after first boot.
   See registry-store.ts for why these are a seed and never a fallback. */

import type { ReportSpec } from "./types";

/**
 * `ledger_account` — one ledger's voucher trail.
 *
 * Modelled on the Ledger Statement the app already produces (src/components/screens/ledger-report.tsx
 * and the sample PDF): a four-figure summary band, then Opening Balance → vouchers → Totals →
 * Closing Balance. Reproducing that exactly is the v1 acceptance test
 * (docs/REPORTS-ARCHITECTURE.md §6).
 *
 * `offerable` is deliberately wider than `default`. The default five columns are the conventional
 * statement; the extra seven are what let the model answer a SPECIFIC question well — due_date and
 * days_overdue for collection, running_balance for reconciliation, party_name and ledger_name when
 * the report spans a group rather than one ledger.
 */
export const LEDGER_ACCOUNT: ReportSpec = {
  name: "ledger_account",
  label: "Ledger Account",
  description:
    "One ledger's full voucher trail with opening balance, movement and closing — the statement a CA or an auditor asks for. Build this when the user wants a party's HISTORY or a document they can send on, not a single balance (a balance is compute_metric). Choose columns from the request: include due_date and days_overdue for anything about overdue money or collection; include running_balance when they want to reconcile or tie to a closing figure; include party_name or ledger_name only when the report covers a whole group rather than one ledger.",
  source: {
    tool: "get_ledger",
    // transactions mode returns the voucher trail plus the opening row; only_open=false because a
    // statement shows settled vouchers too, not just outstanding bills.
    fixedArgs: { mode: "transactions", only_open: false },
  },
  /* `group` is deliberately absent. With ledger_name required it adds nothing — the ledger already
     scopes the query — and offering it invites exactly the group-scoped shape that cannot be
     bounded. Leaving it out keeps the unbounded call unreachable rather than merely discouraged. */
  params: ["ledger_name", "from", "to"],
  /* Unstated period → the trailing FY, consistent with the rule the rest of the agent follows: it is
     what someone means by "show me the ledger". The reference PDF is all-time, but that was an
     explicit export, not an unstated ask. Always disclosed in the document header. */
  defaultPeriod: "fy",
  /* One account, always. A group-scoped transactions query cannot be bounded by period or limit and
     runs indefinitely; it is also not a coherent statement. Refused with a reason the model can act on. */
  requiredParams: ["ledger_name"],
  columns: {
    offerable: [
      "txn_date", "voucher_type", "ref", "party_name", "ledger_name",
      "debit", "credit", "amount", "running_balance",
      "due_date", "days_overdue", "bill_type",
    ],
    default: ["txn_date", "voucher_type", "ref", "debit", "credit"],
  },
  openingRow: {
    whenRowKind: "opening",
    label: "Opening Balance",
    valueFrom: "running_balance",
    format: "drcr",
  },
  totalsRow: { label: "Totals", sum: ["debit", "credit"] },
  closingRow: { label: "Closing Balance", valueFrom: "last:running_balance", format: "drcr" },
  summary: [
    { label: "Opening", from: "opening", format: "drcr" },
    { label: "Total Debit", from: "sum:debit", format: "inr" },
    { label: "Total Credit", from: "sum:credit", format: "inr" },
    { label: "Closing", from: "closing", format: "drcr" },
  ],
  sectionName: "Voucher trail",
  note: "All voucher types · opening → vouchers → closing, as filtered.",
};

export const REPORT_SPECS: ReportSpec[] = [LEDGER_ACCOUNT];

export function reportByName(name: string): ReportSpec | undefined {
  return REPORT_SPECS.find((r) => r.name === name);
}

export function reportNames(): string[] {
  return REPORT_SPECS.map((r) => r.name);
}
