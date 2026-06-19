"use client";

import { clientSafe } from "./feature-flags";
import { num, resolveLiveCompany, rpc } from "./founder-briefing-live";
import { money, type LiveProcedureResult } from "./live-procedure";

interface ReceivableRow {
  party_name: string;
  outstanding_amount: number;
  ledger_group?: string | null;
  contact_number?: string | null;
  email?: string | null;
  overdue?: number | null;
  total_outstanding?: number | null;
}

interface UpcomingBillRow {
  customer_name: string;
  bill_reference: string;
  due_date: string | null;
  amount_due: number;
}

const generatedAt = (): string =>
  new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });

export async function fetchLiveReceivablesDunning(_period?: string): Promise<LiveProcedureResult | null> {
  try {
    const company = await resolveLiveCompany();
    if (!company) return null;

    const errors: string[] = [];
    const safe = async <T,>(label: string, p: Promise<T[]>): Promise<T[]> => {
      try {
        return await p;
      } catch (e) {
        errors.push(`${label}: ${e instanceof Error ? e.message : "failed"}`);
        return [];
      }
    };

    const [receivables, upcoming] = await Promise.all([
      safe("receivables", rpc<ReceivableRow>("get_receivables_from_ledger", { p_company_id: company.id })),
      safe(
        "upcoming bills",
        rpc<UpcomingBillRow>("get_upcoming_receivable_bills", {
          p_company_id: company.id,
          p_days_ahead: 30,
          p_party_name: null,
          p_limit: 100,
        }),
      ),
    ]);

    const rows = receivables
      .map((r) => ({ ...r, outstanding: num(r.outstanding_amount) }))
      .filter((r) => r.outstanding > 0)
      .sort((a, b) => b.outstanding - a.outstanding);
    const total = rows.reduce((acc, r) => acc + r.outstanding, 0) || num(rows[0]?.total_outstanding);
    const largest = rows[0] ?? null;
    const withContact = rows.filter((r) => r.contact_number || r.email).length;
    const topReminder = rows.slice(0, 25);
    const stamp = generatedAt();

    const assumptions = [
      clientSafe(
        `Live numbers: read from the AWS migration copy of ${company.name}'s Tally debtor ledger at ${stamp}.`,
        `Live numbers: read from ${company.name}'s Tally debtor ledger at ${stamp}.`,
      ),
      "Outstanding amounts come from the current Sundry Debtors ledger. They are the collection book as of the synced data, not a historical aging snapshot.",
      "Upcoming bills are shown only when bill allocation due dates exist in Tally. Missing bill allocations are not invented.",
      "Reminder priority is deterministic: largest open debtor first, with contact availability shown for follow-up.",
      ...(errors.length ? [`Partial read: ${errors[0]}. Affected sections may be empty.`] : []),
    ];

    return {
      procedureSlug: "monthly-receivables-dunning",
      procedureName: "Monthly Receivables Dunning",
      companyId: company.id,
      companyName: company.name,
      generatedAt: stamp,
      anchorLabel: "Current ledger position",
      keyResults: [
        { label: "Total outstanding", value: money(total) },
        { label: "Parties to remind", value: String(rows.length) },
        { label: "Largest debtor", value: largest ? `${largest.party_name} (${money(largest.outstanding)})` : "-" },
        { label: "Contacts found", value: `${withContact}/${rows.length}` },
      ],
      summary: largest
        ? `${company.name} has ${money(total)} outstanding across ${rows.length} debtor${rows.length === 1 ? "" : "s"}. Start with ${largest.party_name}, the largest open balance at ${money(largest.outstanding)}; ${withContact} debtor${withContact === 1 ? "" : "s"} have a phone number or email available for follow-up.`
        : `No open debtor balances were found for ${company.name}.`,
      assumptions,
      tables: [
        {
          name: "AGED DEBTORS",
          columns: ["Party", "Outstanding", "Phone", "Email", "Suggested reminder"],
          rows: topReminder.map((r, i) => [
            r.party_name,
            money(r.outstanding),
            r.contact_number || "-",
            r.email || "-",
            i < 5 ? "Call + written reminder" : "Written reminder",
          ]),
          note: "Sorted by current outstanding balance.",
        },
        {
          name: "UPCOMING BILLS",
          columns: ["Customer", "Bill", "Due date", "Amount due"],
          rows: upcoming.map((r) => [
            r.customer_name,
            r.bill_reference,
            r.due_date ?? "-",
            money(num(r.amount_due)),
          ]),
          note: "Bills due in the next 30 days when due dates exist in Tally.",
        },
        {
          name: "DUNNING QUEUE",
          columns: ["Priority", "Party", "Outstanding", "Channel", "Action"],
          rows: topReminder.map((r, i) => [
            i + 1,
            r.party_name,
            money(r.outstanding),
            r.contact_number ? "Phone" : r.email ? "Email" : "No contact on ledger",
            i < 5 ? "Escalate this week" : "Send reminder",
          ]),
          note: "Operational queue for the current reminder cycle.",
        },
      ],
    };
  } catch {
    return null;
  }
}
