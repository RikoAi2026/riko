"use client";

import { clientSafe } from "./feature-flags";
import { num, resolveLiveCompany, rpc } from "./founder-briefing-live";
import {
  iso,
  money,
  percent,
  resolveLiveProcedurePeriod,
  type LiveProcedureResult,
} from "./live-procedure";

interface TopCustomerRow {
  party_name: string;
  total_sales: number;
  invoice_count: number;
  first_sale_date: string | null;
  last_sale_date: string | null;
  avg_invoice_value: number;
}

interface ReceivableRow {
  party_name: string;
  outstanding_amount: number;
  contact_number?: string | null;
  email?: string | null;
}

const key = (s: string): string => s.trim().toLowerCase();

function daysBetween(a: Date, b: string | null): number | null {
  if (!b) return null;
  const d = new Date(`${b}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  return Math.max(0, Math.round((a.getTime() - d.getTime()) / 86400_000));
}

export async function fetchLiveTopCustomerHealth(period?: string): Promise<LiveProcedureResult | null> {
  try {
    const company = await resolveLiveCompany();
    if (!company) return null;

    const reportPeriod = await resolveLiveProcedurePeriod(company.id, period, {
      trailingDays: 365,
      fallbackWhenAfterLatest: true,
    });
    if (!reportPeriod) return null;

    const errors: string[] = [];
    const safe = async <T,>(label: string, p: Promise<T[]>): Promise<T[]> => {
      try {
        return await p;
      } catch (e) {
        errors.push(`${label}: ${e instanceof Error ? e.message : "failed"}`);
        return [];
      }
    };

    const [customers, receivables] = await Promise.all([
      safe(
        "top customers",
        rpc<TopCustomerRow>("get_top_customers_by_sales", {
          p_company_id: company.id,
          p_limit: 20,
          p_start_date: iso(reportPeriod.start),
          p_end_date: iso(reportPeriod.end),
        }),
      ),
      safe("receivables", rpc<ReceivableRow>("get_receivables_from_ledger", { p_company_id: company.id })),
    ]);

    const recv = new Map(receivables.map((r) => [key(r.party_name), r]));
    const total = customers.reduce((acc, r) => acc + num(r.total_sales), 0);
    const top = customers[0] ?? null;
    const enriched = customers.map((c) => {
      const outstanding = num(recv.get(key(c.party_name))?.outstanding_amount);
      const idleDays = daysBetween(reportPeriod.end, c.last_sale_date);
      const risk =
        outstanding > 0 && idleDays !== null && idleDays > 90
          ? "Silent + owes money"
          : outstanding > 0
            ? "Open receivable"
            : idleDays !== null && idleDays > 90
              ? "No recent sale"
              : "Healthy";
      return { ...c, outstanding, idleDays, risk };
    });
    const atRisk = enriched.filter((c) => c.risk !== "Healthy");
    const opportunity = enriched
      .filter((c) => c.risk === "Healthy" && num(c.invoice_count) >= 2)
      .slice(0, 8);

    const keyResults = [
      { label: "Top-customer sales", value: money(total) },
      { label: "Customers ranked", value: String(customers.length) },
      { label: "Top customer", value: top ? `${top.party_name} (${money(num(top.total_sales))})` : "-" },
      { label: "Needs attention", value: String(atRisk.length) },
    ];

    const assumptions = [
      clientSafe(
        `Live numbers: read from the AWS migration copy of ${company.name}'s Tally books at ${new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}.`,
        `Live numbers: read from ${company.name}'s Tally books at ${new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}.`,
      ),
      `Sales ranking covers ${reportPeriod.label}${reportPeriod.usedFallback && reportPeriod.requestedLabel ? ` because ${reportPeriod.requestedLabel} is beyond the latest synced sales month` : ""}.`,
      "Risk labels are deterministic: recent sales activity plus whether the customer also has an open receivable. They are not a CRM churn model.",
      "Receivables come from the current debtor ledger, so they are an as-of position, not a historical balance for the sales window.",
      ...(errors.length ? [`Partial read: ${errors[0]}. Affected sections may be empty.`] : []),
    ];

    return {
      procedureSlug: "top-customer-health-scan",
      procedureName: "Top Customer Health Scan",
      companyId: company.id,
      companyName: company.name,
      generatedAt: new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
      anchorLabel: reportPeriod.label,
      keyResults,
      summary: top
        ? `${top.party_name} is the largest customer in ${reportPeriod.label} with ${money(num(top.total_sales))} of sales${total > 0 ? ` (${percent((num(top.total_sales) / total) * 100)} of the ranked top-${customers.length})` : ""}. ${atRisk.length} ranked customer${atRisk.length === 1 ? "" : "s"} need attention based on inactivity or open receivables.`
        : `No customer sales were found for ${reportPeriod.label}.`,
      assumptions,
      tables: [
        {
          name: "TOP CUSTOMERS",
          columns: ["Customer", "Sales", "Invoices", "Avg invoice", "Last sale", "Open receivable", "Signal"],
          rows: enriched.map((c) => [
            c.party_name,
            money(num(c.total_sales)),
            num(c.invoice_count),
            money(num(c.avg_invoice_value)),
            c.last_sale_date ?? "-",
            c.outstanding ? money(c.outstanding) : "-",
            c.risk,
          ]),
          note: "Ranked by sales value in the selected live period.",
        },
        {
          name: "AT-RISK",
          columns: ["Customer", "Sales", "Days since sale", "Open receivable", "Reason"],
          rows: atRisk.map((c) => [
            c.party_name,
            money(num(c.total_sales)),
            c.idleDays ?? "-",
            c.outstanding ? money(c.outstanding) : "-",
            c.risk,
          ]),
          note: "Customers with open receivables or no sale in 90+ days.",
        },
        {
          name: "OPPORTUNITY",
          columns: ["Customer", "Sales", "Invoices", "Avg invoice", "Next move"],
          rows: opportunity.map((c) => [
            c.party_name,
            money(num(c.total_sales)),
            num(c.invoice_count),
            money(num(c.avg_invoice_value)),
            "Review reorder/cross-sell cadence",
          ]),
          note: "Healthy repeat buyers worth reviewing for expansion.",
        },
      ],
    };
  } catch {
    return null;
  }
}
