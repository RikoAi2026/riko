"use client";

import { clientSafe } from "./feature-flags";
import { num, resolveLiveCompany, rpc } from "./founder-briefing-live";
import {
  iso,
  money,
  resolveLiveProcedurePeriod,
  type LiveProcedureResult,
} from "./live-procedure";

interface GstBifurcationRow {
  total_cgst: number;
  total_sgst: number;
  total_igst: number;
  total_gst: number;
  voucher_count: number;
}

const stamp = (): string =>
  new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });

function gstRows(label: string, r: GstBifurcationRow | undefined): (string | number)[][] {
  return [
    [label, "CGST", money(num(r?.total_cgst))],
    [label, "SGST", money(num(r?.total_sgst))],
    [label, "IGST", money(num(r?.total_igst))],
    [label, "Total GST", money(num(r?.total_gst))],
    [label, "Voucher count", num(r?.voucher_count)],
  ];
}

export async function fetchLiveGstr3b(period?: string): Promise<LiveProcedureResult | null> {
  try {
    const company = await resolveLiveCompany();
    if (!company) return null;

    const reportPeriod = await resolveLiveProcedurePeriod(company.id, period, {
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

    const [salesRows, purchaseRows] = await Promise.all([
      safe(
        "output GST",
        rpc<GstBifurcationRow>("get_gst_bifurcation", {
          p_company_id: company.id,
          p_start_date: iso(reportPeriod.start),
          p_end_date: iso(reportPeriod.end),
          p_party_name: null,
          p_voucher_type: "Sales",
        }),
      ),
      safe(
        "purchase GST",
        rpc<GstBifurcationRow>("get_gst_bifurcation", {
          p_company_id: company.id,
          p_start_date: iso(reportPeriod.start),
          p_end_date: iso(reportPeriod.end),
          p_party_name: null,
          p_voucher_type: "Purchase",
        }),
      ),
    ]);

    const output = salesRows[0];
    const itc = purchaseRows[0];
    const outputGst = num(output?.total_gst);
    const inputGst = num(itc?.total_gst);
    const net = outputGst - inputGst;
    const netLabel = net >= 0 ? "Net payable" : "Net refund/credit";
    const generatedAt = stamp();

    const assumptions = [
      clientSafe(
        `Live numbers: read from the AWS migration copy of ${company.name}'s Tally vouchers at ${generatedAt}.`,
        `Live numbers: read from ${company.name}'s Tally vouchers at ${generatedAt}.`,
      ),
      `This GSTR-3B draft covers ${reportPeriod.label}${reportPeriod.usedFallback && reportPeriod.requestedLabel ? ` because ${reportPeriod.requestedLabel} is beyond the latest synced sales month` : ""}.`,
      "Output tax is GST on Sales vouchers. ITC is GST on Purchase vouchers per books.",
      "This is a books-side 3B working. It does not validate GST portal 2B, blocked credits, reverse charge, late fees, interest, or final filing eligibility.",
      ...(errors.length ? [`Partial read: ${errors[0]}. Affected sections may be empty.`] : []),
    ];

    return {
      procedureSlug: "gstr-3b-summary-prep",
      procedureName: "GSTR-3B Summary Prep",
      companyId: company.id,
      companyName: company.name,
      generatedAt,
      anchorLabel: reportPeriod.label,
      keyResults: [
        { label: "Output tax", value: money(outputGst) },
        { label: "ITC per books", value: money(inputGst) },
        { label: netLabel, value: money(Math.abs(net)) },
        { label: "Sales / Purchase vouchers", value: `${num(output?.voucher_count)} / ${num(itc?.voucher_count)}` },
      ],
      summary:
        net >= 0
          ? `GSTR-3B books-side draft for ${reportPeriod.label}: output tax is ${money(outputGst)}, purchase GST/ITC per books is ${money(inputGst)}, leaving an indicative net payable of ${money(net)} before portal and blocked-credit checks.`
          : `GSTR-3B books-side draft for ${reportPeriod.label}: output tax is ${money(outputGst)}, purchase GST/ITC per books is ${money(inputGst)}, leaving an indicative credit/refund position of ${money(Math.abs(net))} before portal and blocked-credit checks.`,
      assumptions,
      tables: [
        {
          name: "OUTPUT TAX",
          columns: ["Source", "Component", "Amount"],
          rows: gstRows("Sales vouchers", output),
          note: "GST recorded on outward/sales vouchers.",
        },
        {
          name: "ITC",
          columns: ["Source", "Component", "Amount"],
          rows: gstRows("Purchase vouchers", itc),
          note: "GST recorded on inward/purchase vouchers per books.",
        },
        {
          name: "NET POSITION",
          columns: ["Line", "Amount"],
          rows: [
            ["Output tax", money(outputGst)],
            ["Less: ITC per books", money(inputGst)],
            [netLabel, money(Math.abs(net))],
          ],
          note: "Indicative books-side net position before filing checks.",
        },
      ],
    };
  } catch {
    return null;
  }
}
