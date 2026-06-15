"use client";

/* ═══════════════════════════════════════════════════════════════
   gstr2b-live — the BOOKS / ITC side of GSTR-2B Reconciliation.

   GSTR-2B is an INWARD/ITC statement the GST PORTAL auto-drafts from
   the taxpayer's SUPPLIERS' filed GSTR-1s. A true 2B recon compares
   the portal feed against the taxpayer's own purchase register. Riko
   does NOT ingest the GSTN portal feed, so only ONE half is real here:
   the BOOKS side — purchases the taxpayer has recorded, with vendor
   GSTIN + CGST/SGST/IGST input tax — computed deterministically from
   one RPC, get_gstr2b_books_detail(company, start, end), over the
   voucher register + voucher_inventory_entries. Validated to tie to
   the Tally PURCHASE register to the paisa (company 77, Jan 2025:
   48 purchases, ITC ₹75,496.80).

   HONESTY: the matched / missing-in-2B / missing-in-books columns of a
   real recon need the portal feed we don't have. The UI shows an honest
   "upload your GSTR-2B to reconcile" panel for those — never a fabricated
   match. The model never touches these numbers — pure SQL.

   The MONTH is the user's pick; default = the company's latest month
   with activity (company-aware, same as GSTR-1).
   ═══════════════════════════════════════════════════════════════ */

import { rpc, num, iso, parseMonthLabel, resolveLiveCompany } from "./founder-briefing-live";
import { formatINR } from "./data";
import { clientSafe } from "./feature-flags";

/* ---------- row shapes (the jsonb the RPC returns) ---------- */

export interface Gstr2bB2bRow {
  vendor_name: string; gstin: string; invoices: number;
  taxable: number; cgst: number; sgst: number; igst: number; itc: number;
}
export interface Gstr2bNoGstinRow { vendor_name: string; invoices: number; value: number }
export interface Gstr2bHsnRow { hsn: string; qty: number; taxable: number; tax: number }

export interface Gstr2bSummary {
  purchase_vouchers: number; gstin_vouchers: number; no_gstin_vouchers: number;
  gross: number; taxable: number;
  cgst_itc: number; sgst_itc: number; igst_itc: number; total_itc: number;
  registered_taxable: number; registered_itc: number; unregistered_value: number;
  hsn_taxable: number; hsn_tax: number;
}

interface Gstr2bDetail {
  summary: Gstr2bSummary;
  b2b: Gstr2bB2bRow[]; nogstin: Gstr2bNoGstinRow[]; hsn: Gstr2bHsnRow[];
}

export interface LiveGstr2b {
  companyId: number;
  companyName: string;
  generatedAt: string;
  periodLabel: string;
  hasData: boolean;
  summary: Gstr2bSummary;
  b2b: Gstr2bB2bRow[];
  nogstin: Gstr2bNoGstinRow[];
  hsn: Gstr2bHsnRow[];
  errors: string[];
}

/* ---------- per-job registry ---------- */

const REGISTRY = new Map<string, LiveGstr2b>();
export function registerLiveGstr2b(jobId: string, g: LiveGstr2b): void {
  REGISTRY.set(jobId, g);
}
export function getLiveGstr2b(jobId: string): LiveGstr2b | undefined {
  return REGISTRY.get(jobId);
}

/* ---------- month picker (company-aware) ---------- */

export interface Gstr2bMonth { label: string; hasSales: boolean }

/** Months a 2B run can be picked for, newest first, default = latest with
 *  activity. Uses the company's monthly series (the activity index) — same
 *  source as GSTR-1's picker. Null when live mode is off. */
export async function fetchGstr2bMonths(): Promise<{
  company: { id: number; name: string };
  months: Gstr2bMonth[];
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
    .sort((a, b) => b.p.end.getTime() - a.p.end.getTime());
  const months: Gstr2bMonth[] = parsed.map((x) => ({ label: x.p.pretty, hasSales: x.total > 0 }));
  const defaultLabel = (parsed.find((x) => x.total > 0) ?? parsed[0])?.p.pretty ?? null;
  return { company, months, defaultLabel };
}

let _pickedPeriod: string | null = null;
export function setGstr2bPickedPeriod(label: string | null): void {
  _pickedPeriod = label;
}
export function getGstr2bPickedPeriod(): string | null {
  return _pickedPeriod;
}

/* ---------- the fetch ---------- */

const coerceB2b = (r: Gstr2bB2bRow): Gstr2bB2bRow => ({
  vendor_name: r.vendor_name, gstin: r.gstin, invoices: num(r.invoices),
  taxable: num(r.taxable), cgst: num(r.cgst), sgst: num(r.sgst), igst: num(r.igst), itc: num(r.itc),
});

export async function fetchLiveGstr2b(period?: string | null): Promise<LiveGstr2b | null> {
  try {
    const company = await resolveLiveCompany();
    if (!company) return null;
    const cid = company.id;

    let month = period ? parseMonthLabel(period) : null;
    if (!month) {
      let monthly: { month_label: string; total_sales: unknown }[] = [];
      try {
        monthly = await rpc<{ month_label: string; total_sales: unknown }>("get_monthly_sales_data", { p_company_id: cid });
      } catch {
        /* fall through */
      }
      const parsed = monthly
        .map((m) => ({ p: parseMonthLabel(m.month_label), total: num(m.total_sales) }))
        .filter((x): x is { p: NonNullable<ReturnType<typeof parseMonthLabel>>; total: number } => x.p !== null)
        .sort((a, b) => a.p.end.getTime() - b.p.end.getTime());
      const withSales = parsed.filter((x) => x.total > 0);
      month = (withSales[withSales.length - 1] ?? parsed[parsed.length - 1])?.p ?? null;
    }
    if (!month) return null;

    let detail: Gstr2bDetail | undefined;
    try {
      const rows = await rpc<Gstr2bDetail>("get_gstr2b_books_detail", {
        p_company_id: cid, p_start_date: iso(month.start), p_end_date: iso(month.end),
      });
      detail = rows[0];
    } catch (e) {
      return {
        companyId: cid, companyName: company.name,
        generatedAt: new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
        periodLabel: month.pretty, hasData: false, summary: emptySummary(),
        b2b: [], nogstin: [], hsn: [],
        errors: [`get_gstr2b_books_detail: ${e instanceof Error ? e.message : "failed"}`],
      };
    }
    if (!detail) return null;

    const s = detail.summary;
    const summary: Gstr2bSummary = {
      purchase_vouchers: num(s.purchase_vouchers), gstin_vouchers: num(s.gstin_vouchers), no_gstin_vouchers: num(s.no_gstin_vouchers),
      gross: num(s.gross), taxable: num(s.taxable),
      cgst_itc: num(s.cgst_itc), sgst_itc: num(s.sgst_itc), igst_itc: num(s.igst_itc), total_itc: num(s.total_itc),
      registered_taxable: num(s.registered_taxable), registered_itc: num(s.registered_itc), unregistered_value: num(s.unregistered_value),
      hsn_taxable: num(s.hsn_taxable), hsn_tax: num(s.hsn_tax),
    };
    return {
      companyId: cid, companyName: company.name,
      generatedAt: new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
      periodLabel: month.pretty,
      hasData: summary.purchase_vouchers > 0,
      summary,
      b2b: (detail.b2b ?? []).map(coerceB2b),
      nogstin: (detail.nogstin ?? []).map((r) => ({ vendor_name: r.vendor_name, invoices: num(r.invoices), value: num(r.value) })),
      hsn: (detail.hsn ?? []).map((r) => ({ hsn: r.hsn, qty: num(r.qty), taxable: num(r.taxable), tax: num(r.tax) })),
      errors: [],
    };
  } catch {
    return null;
  }
}

function emptySummary(): Gstr2bSummary {
  return {
    purchase_vouchers: 0, gstin_vouchers: 0, no_gstin_vouchers: 0, gross: 0, taxable: 0,
    cgst_itc: 0, sgst_itc: 0, igst_itc: 0, total_itc: 0,
    registered_taxable: 0, registered_itc: 0, unregistered_value: 0, hsn_taxable: 0, hsn_tax: 0,
  };
}

/* ---------- derived strings for the finished Job ---------- */

export function liveGstr2bKeyResults(g: LiveGstr2b): { label: string; value: string }[] {
  return [
    { label: `ITC per books · ${g.periodLabel}`, value: g.hasData ? formatINR(g.summary.total_itc) : "—" },
    { label: "Claimable (GSTIN vendors)", value: g.hasData ? formatINR(g.summary.registered_itc) : "—" },
    { label: "Purchases", value: g.hasData ? String(g.summary.purchase_vouchers) : "0" },
    { label: "Portal 2B match", value: "Upload 2B" },
  ];
}

export function liveGstr2bSummary(g: LiveGstr2b): string {
  if (!g.hasData) {
    return `No purchases recorded for ${g.periodLabel} on ${g.companyName}'s books — pick a month with activity. Read live from the AWS copy of the Tally books at ${g.generatedAt}.`;
  }
  const s = g.summary;
  return `GSTR-2B (books side) for ${g.periodLabel}: ${s.purchase_vouchers} purchases, ITC per books ${formatINR(s.total_itc)} (claimable ${formatINR(s.registered_itc)} from ${s.gstin_vouchers} GSTIN-vendor invoices). The portal-2B match needs your GSTN feed — upload it to reconcile. Live from ${g.companyName}'s Tally purchase register at ${g.generatedAt}; computed in SQL, never by a model.`;
}

export function liveGstr2bAssumptions(g: LiveGstr2b): string[] {
  const out: string[] = [
    clientSafe(
      `Live numbers: every figure was read at ${g.generatedAt} from the AWS migration copy (RDS, read-only) of ${g.companyName}'s Tally purchase register for ${g.periodLabel} — computed in SQL (get_gstr2b_books_detail), never by a model.`,
      `Live numbers: every figure was read at ${g.generatedAt} from ${g.companyName}'s Tally purchase register (read-only) for ${g.periodLabel} — computed deterministically, never by a model.`,
    ),
    // The honesty that matters most for 2B:
    "This is the BOOKS side only. A real GSTR-2B reconciliation compares your purchase register against the GST portal's auto-drafted 2B (your suppliers' filed GSTR-1s). Riko doesn't ingest that portal feed, so the matched / missing-in-2B / missing-in-books columns are NOT computed here — upload your GSTR-2B JSON to reconcile. Nothing is fabricated to fill them.",
  ];
  if (g.hasData) {
    out.push(
      `ITC claimable shown is ${formatINR(g.summary.registered_itc)} from ${g.summary.gstin_vouchers} invoices with a vendor GSTIN. ${g.summary.no_gstin_vouchers} purchase${g.summary.no_gstin_vouchers === 1 ? "" : "s"} (${formatINR(g.summary.unregistered_value)}) have no GSTIN on record — no ITC on those.`,
      "ITC is shown as booked. Blocked credits under Section 17(5) (motor vehicles, personal use, etc.) aren't separately carved out — review before claiming.",
    );
  } else {
    out.push(`${g.periodLabel} has no purchase vouchers on the books, so there's no ITC to show — nothing is estimated to fill it.`);
  }
  return out;
}
