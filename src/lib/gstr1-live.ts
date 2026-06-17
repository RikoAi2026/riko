"use client";

/* ═══════════════════════════════════════════════════════════════
   gstr1-live — the GSTR-1 Outward Supplies Prep skill's REAL data.

   When live mode is configured (the EC2 dev box), running the skill
   computes GSTR-1 from the company's own sales register in RDS via
   one deterministic RPC, get_gstr1_outward_detail(company, start, end):
     - B2B   = sales invoices WITH a recipient GSTIN, per party
     - B2C   = sales invoices WITHOUT a GSTIN, per place-of-supply state
     - CDNR  = sales-side Credit Notes (Tally Debit-Note vouchers are
               purchase returns → excluded; shown as dnExcluded)
     - HSN   = goods lines (voucher_inventory_entries) per HSN code
     - EXPORTS = sales to a non-India buyer country
   Validated to tie to the raw register to the paisa (company 77,
   April 2024). The model never touches these numbers — pure SQL.

   The MONTH is the user's pick. Default = the latest month that has
   sales for THIS company (Bandra Soap and Purple sit in different
   date bands, so the default follows the company's own books).
   ═══════════════════════════════════════════════════════════════ */

import { rpc, num, iso, parseMonthLabel, resolveLiveCompany } from "./founder-briefing-live";
import { formatINR } from "./data";
import { clientSafe } from "./feature-flags";

/* ---------- row shapes (the jsonb the RPC returns) ---------- */

export interface Gstr1B2bRow { party_name: string; gstin: string; invoices: number; taxable: number; tax: number; total: number }
export interface Gstr1B2cRow { state: string; invoices: number; taxable: number; tax: number; total: number }
export interface Gstr1CdnrRow { party_name: string; gstin: string | null; notes: number; value: number; tax: number }
export interface Gstr1HsnRow { hsn: string; qty: number; taxable: number; tax: number }
export interface Gstr1ExportRow { party_name: string; country: string; invoices: number; taxable: number; tax: number }

export interface Gstr1Summary {
  b2b_invoices: number; b2b_taxable: number; b2b_tax: number;
  b2c_invoices: number; b2c_taxable: number; b2c_tax: number;
  export_invoices: number; export_taxable: number;
  cdnr_count: number; cdnr_value: number;
  dn_count: number; dn_value: number;
  sales_invoices: number; sales_taxable: number; sales_tax: number; sales_total: number;
  hsn_taxable: number; hsn_tax: number;
}

interface Gstr1Detail {
  summary: Gstr1Summary;
  b2b: Gstr1B2bRow[]; b2c: Gstr1B2cRow[]; cdnr: Gstr1CdnrRow[];
  hsn: Gstr1HsnRow[]; exports: Gstr1ExportRow[];
}

export interface LiveGstr1 {
  companyId: number;
  companyName: string;
  generatedAt: string;
  /** The reporting month actually computed, e.g. "April 2024". */
  periodLabel: string;
  /** True when the period has at least one outward voucher. */
  hasData: boolean;
  summary: Gstr1Summary;
  b2b: Gstr1B2bRow[];
  b2c: Gstr1B2cRow[];
  cdnr: Gstr1CdnrRow[];
  hsn: Gstr1HsnRow[];
  exports: Gstr1ExportRow[];
  /** Tally Debit-Note vouchers (purchase returns) excluded from GSTR-1. */
  dnExcluded: { count: number; value: number };
  errors: string[];
}

/* ---------- per-job registry ---------- */

const REGISTRY = new Map<string, LiveGstr1>();
export function registerLiveGstr1(jobId: string, g: LiveGstr1): void {
  REGISTRY.set(jobId, g);
}
export function getLiveGstr1(jobId: string): LiveGstr1 | undefined {
  return REGISTRY.get(jobId);
}

/* ---------- month the user picked for the next run ----------
   The confirm-card month dropdown writes here; the run reads it. The
   picker seeds it with the company-aware default on mount, so a run with
   no interaction still uses the right month. Module-level (not React
   state) so both the chat run path and the Library run path pick it up
   without prop threading — same pattern as the chat-jobs store. */
let _pickedPeriod: string | null = null;
export function setGstr1PickedPeriod(label: string | null): void {
  _pickedPeriod = label;
}
export function getGstr1PickedPeriod(): string | null {
  return _pickedPeriod;
}

/* ---------- month picker (company-aware) ---------- */

export interface Gstr1Month {
  label: string; // "April 2024"
  hasSales: boolean;
}

/** The months a GSTR-1 run can be picked for, newest first, with a
 *  company-aware default = latest month that actually has sales. Drives
 *  the month picker; returns null when live mode is off. */
export async function fetchGstr1Months(): Promise<{
  company: { id: number; name: string };
  months: Gstr1Month[];
  defaultLabel: string | null;
} | null> {
  const company = await resolveLiveCompany();
  if (!company) return null;
  let monthly: { month_label: string; total_sales: unknown }[] = [];
  try {
    monthly = await rpc<{ month_label: string; total_sales: unknown }>("get_monthly_sales_data", { p_company_id: company.id });
  } catch {
    return { company, months: [], defaultLabel: null };
  }
  const parsed = monthly
    .map((m) => ({ p: parseMonthLabel(m.month_label), total: num(m.total_sales) }))
    .filter((x): x is { p: NonNullable<ReturnType<typeof parseMonthLabel>>; total: number } => x.p !== null)
    .sort((a, b) => b.p.end.getTime() - a.p.end.getTime()); // newest first
  const months: Gstr1Month[] = parsed.map((x) => ({ label: x.p.pretty, hasSales: x.total > 0 }));
  const defaultLabel = (parsed.find((x) => x.total > 0) ?? parsed[0])?.p.pretty ?? null;
  return { company, months, defaultLabel };
}

/* ---------- the fetch ---------- */

const coerceB2b = (r: Gstr1B2bRow): Gstr1B2bRow => ({
  party_name: r.party_name, gstin: r.gstin,
  invoices: num(r.invoices), taxable: num(r.taxable), tax: num(r.tax), total: num(r.total),
});
const coerceB2c = (r: Gstr1B2cRow): Gstr1B2cRow => ({
  state: r.state, invoices: num(r.invoices), taxable: num(r.taxable), tax: num(r.tax), total: num(r.total),
});
const coerceCdnr = (r: Gstr1CdnrRow): Gstr1CdnrRow => ({
  party_name: r.party_name, gstin: r.gstin, notes: num(r.notes), value: num(r.value), tax: num(r.tax),
});
const coerceHsn = (r: Gstr1HsnRow): Gstr1HsnRow => ({
  hsn: r.hsn, qty: num(r.qty), taxable: num(r.taxable), tax: num(r.tax),
});

/** Resolve the company + month, call the RPC, assemble. `period` is a
 *  label like "April 2024" (the user's pick). When absent, defaults to
 *  the latest month with sales for the company. Resolves null only when
 *  live mode is off / company unresolved / the RPC failed — an empty but
 *  valid month returns a LiveGstr1 with hasData=false (honest, not null). */
export async function fetchLiveGstr1(period?: string | null): Promise<LiveGstr1 | null> {
  try {
    const company = await resolveLiveCompany();
    if (!company) return null;
    const cid = company.id;

    let month = period ? parseMonthLabel(period) : null;
    if (!month) {
      // Default: latest month WITH sales for this company.
      let monthly: { month_label: string; total_sales: unknown }[] = [];
      try {
        monthly = await rpc<{ month_label: string; total_sales: unknown }>("get_monthly_sales_data", { p_company_id: cid });
      } catch {
        /* fall through — month stays null */
      }
      const parsed = monthly
        .map((m) => ({ p: parseMonthLabel(m.month_label), total: num(m.total_sales) }))
        .filter((x): x is { p: NonNullable<ReturnType<typeof parseMonthLabel>>; total: number } => x.p !== null)
        .sort((a, b) => a.p.end.getTime() - b.p.end.getTime());
      const withSales = parsed.filter((x) => x.total > 0);
      month = (withSales[withSales.length - 1] ?? parsed[parsed.length - 1])?.p ?? null;
    }
    if (!month) return null;

    let detail: Gstr1Detail | undefined;
    try {
      const rows = await rpc<Gstr1Detail>("get_gstr1_outward_detail", {
        p_company_id: cid, p_start_date: iso(month.start), p_end_date: iso(month.end),
      });
      detail = rows[0];
    } catch (e) {
      return {
        companyId: cid, companyName: company.name,
        generatedAt: new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
        periodLabel: month.pretty, hasData: false,
        summary: emptySummary(), b2b: [], b2c: [], cdnr: [], hsn: [], exports: [],
        dnExcluded: { count: 0, value: 0 },
        errors: [`get_gstr1_outward_detail: ${e instanceof Error ? e.message : "failed"}`],
      };
    }
    if (!detail) return null;

    const s = detail.summary;
    const summary: Gstr1Summary = {
      b2b_invoices: num(s.b2b_invoices), b2b_taxable: num(s.b2b_taxable), b2b_tax: num(s.b2b_tax),
      b2c_invoices: num(s.b2c_invoices), b2c_taxable: num(s.b2c_taxable), b2c_tax: num(s.b2c_tax),
      export_invoices: num(s.export_invoices), export_taxable: num(s.export_taxable),
      cdnr_count: num(s.cdnr_count), cdnr_value: num(s.cdnr_value),
      dn_count: num(s.dn_count), dn_value: num(s.dn_value),
      sales_invoices: num(s.sales_invoices), sales_taxable: num(s.sales_taxable),
      sales_tax: num(s.sales_tax), sales_total: num(s.sales_total),
      hsn_taxable: num(s.hsn_taxable), hsn_tax: num(s.hsn_tax),
    };
    return {
      companyId: cid, companyName: company.name,
      generatedAt: new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
      periodLabel: month.pretty,
      hasData: summary.sales_invoices > 0 || summary.cdnr_count > 0,
      summary,
      b2b: (detail.b2b ?? []).map(coerceB2b),
      b2c: (detail.b2c ?? []).map(coerceB2c),
      cdnr: (detail.cdnr ?? []).map(coerceCdnr),
      hsn: (detail.hsn ?? []).map(coerceHsn),
      exports: (detail.exports ?? []).map((r) => ({
        party_name: r.party_name, country: r.country, invoices: num(r.invoices), taxable: num(r.taxable), tax: num(r.tax),
      })),
      dnExcluded: { count: num(s.dn_count), value: num(s.dn_value) },
      errors: [],
    };
  } catch {
    return null;
  }
}

function emptySummary(): Gstr1Summary {
  return {
    b2b_invoices: 0, b2b_taxable: 0, b2b_tax: 0, b2c_invoices: 0, b2c_taxable: 0, b2c_tax: 0,
    export_invoices: 0, export_taxable: 0, cdnr_count: 0, cdnr_value: 0, dn_count: 0, dn_value: 0,
    sales_invoices: 0, sales_taxable: 0, sales_tax: 0, sales_total: 0, hsn_taxable: 0, hsn_tax: 0,
  };
}

/* ---------- derived strings for the finished Job ---------- */

export function liveGstr1KeyResults(g: LiveGstr1): { label: string; value: string }[] {
  return [
    { label: `Outward taxable · ${g.periodLabel}`, value: g.hasData ? formatINR(g.summary.sales_taxable) : "—" },
    { label: "GST on sales", value: g.hasData ? formatINR(g.summary.sales_tax) : "—" },
    { label: "B2B / B2C invoices", value: g.hasData ? `${g.summary.b2b_invoices} / ${g.summary.b2c_invoices}` : "—" },
    { label: "Sales invoices", value: g.hasData ? String(g.summary.sales_invoices) : "0" },
  ];
}

export function liveGstr1Summary(g: LiveGstr1): string {
  if (!g.hasData) {
    return `No outward supplies recorded for ${g.periodLabel} on ${g.companyName}'s books — pick a month with sales. Read live from the AWS copy of the Tally books at ${g.generatedAt}.`;
  }
  const s = g.summary;
  return `GSTR-1 for ${g.periodLabel}: ${s.sales_invoices} sales invoices, taxable ${formatINR(s.sales_taxable)}, GST ${formatINR(s.sales_tax)} (B2B ${s.b2b_invoices} · B2C ${s.b2c_invoices}). Live from the AWS copy of ${g.companyName}'s Tally books at ${g.generatedAt}; computed in SQL, never by a model.`;
}

export function liveGstr1Assumptions(g: LiveGstr1): string[] {
  const out: string[] = [
    clientSafe(
      `Live numbers: every figure was read at ${g.generatedAt} from the AWS migration copy (RDS, read-only) of ${g.companyName}'s Tally books for ${g.periodLabel} — computed in SQL (get_gstr1_outward_detail over the voucher register), never by a model.`,
      `Live numbers: every figure was read at ${g.generatedAt} from ${g.companyName}'s Tally books (read-only) for ${g.periodLabel} — computed deterministically, never by a model.`,
    ),
    "B2B = sales invoices that carry a recipient GSTIN (registered customers), grouped by party. B2C = sales without a GSTIN, grouped by place-of-supply state.",
  ];
  if (g.hasData) {
    out.push(
      `HSN is computed from invoice goods lines: HSN taxable ${formatINR(g.summary.hsn_taxable)} sits below total outward taxable ${formatINR(g.summary.sales_taxable)} because service / non-inventory sales carry no HSN line — that gap is expected, not missing data.`,
    );
    if (g.dnExcluded.count > 0) {
      out.push(
        `CDNR shows sales-side Credit Notes only. ${g.dnExcluded.count} Debit-Note voucher${g.dnExcluded.count === 1 ? "" : "s"} (${formatINR(g.dnExcluded.value)}) are Tally purchase returns (inward) and are excluded from GSTR-1.`,
      );
    }
  } else {
    out.push(`${g.periodLabel} has no outward vouchers on the books, so every schedule is empty — nothing is estimated to fill it.`);
  }
  out.push("GSTR-1 is built from your own sales register. It is not reconciled against the GST portal (GSTR-1 is the outward return you file; 2A/2B reconciliation is a separate inward check).");
  return out;
}
