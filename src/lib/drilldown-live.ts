"use client";

/* ═══════════════════════════════════════════════════════════════
   drilldown-live — data layer for the BizAnalyst-style dashboard
   drill-down (every KPI tile → breakdown → voucher list → the
   verifiable Dr/Cr voucher). Thin typed wrappers over the gateway
   RPCs; all money math stays in the DB, the frontend only formats.

   New RPCs (005_dashboard_drilldown.sql, get_drill_*) + existing
   finance RPCs reused for the breakdown/transaction levels. Every
   call is company-scoped + window-scoped (same window as the tile).
   ═══════════════════════════════════════════════════════════════ */

import { rpc, num } from "./founder-briefing-live";
import type { VoucherGP } from "./sales-live";

/* ---------- row shapes ---------- */
export interface VoucherRow {
  tally_id: number;
  voucher_type_name: string;
  party_name: string | null;
  invoice_date: string | null;
  invoice_number: string | null;
  total_amount: number;
  total_count: number;
}
export interface LedgerTxnRow {
  tally_id: number;
  invoice_date: string | null;
  voucher_type_name: string;
  party_name: string | null;
  invoice_number: string | null;
  debit: number;
  credit: number;
  total_count: number;
}
export interface VoucherLine {
  ledger_name: string;
  group_name: string | null;
  is_party_ledger: string | null;
  debit: number;
  credit: number;
  tax_amount: number;
}
export interface VoucherDetail {
  header: {
    voucher_type_name: string;
    invoice_date: string | null;
    invoice_number: string | null;
    party_name: string | null;
    remarks: string | null;
  } | null;
  lines: VoucherLine[];
  sumDebit: number;
  sumCredit: number;
  balanced: boolean;
}
export interface CashBankAccount {
  ledger_name: string;
  ledger_group: string | null;
  balance: number;
  entry_count: number;
  bank_name: string | null;
  account_number: string | null;
}
export interface MonthAmountRow {
  month_year: string;
  amount: number;
  count: number;
}
export interface PartyAmountRow {
  party_name: string;
  amount: number;
}

const dateArgs = (from?: string | null, to?: string | null) => ({
  p_start_date: from ?? null,
  p_end_date: to ?? null,
});

/* ---------- L3: voucher lists (Receipt / Payment / Purchase / …) ---------- */
export async function fetchVouchersByType(
  cid: number, voucherType: string, from?: string | null, to?: string | null,
  search?: string | null, limit = 50, offset = 0,
): Promise<{ rows: VoucherRow[]; total: number }> {
  const rows = await rpc<VoucherRow>("get_drill_vouchers_by_type", {
    p_company_id: cid, p_voucher_type: voucherType, ...dateArgs(from, to),
    p_search: search ?? null, p_limit: limit, p_offset: offset,
  });
  return { rows: rows.map(normalizeVoucher), total: num(rows[0]?.total_count ?? 0) };
}

/* ---------- L3: transactions hitting one ledger (cash/bank OR expense) ------ */
export async function fetchLedgerTransactions(
  cid: number, ledgerName: string, from?: string | null, to?: string | null,
  limit = 50, offset = 0,
): Promise<{ rows: LedgerTxnRow[]; total: number }> {
  const rows = await rpc<LedgerTxnRow>("get_drill_ledger_transactions", {
    p_company_id: cid, p_ledger_name: ledgerName, ...dateArgs(from, to),
    p_limit: limit, p_offset: offset,
  });
  return {
    rows: rows.map((r) => ({
      tally_id: num(r.tally_id), invoice_date: r.invoice_date,
      voucher_type_name: r.voucher_type_name, party_name: r.party_name,
      invoice_number: r.invoice_number, debit: num(r.debit), credit: num(r.credit),
      total_count: num(r.total_count),
    })),
    total: num(rows[0]?.total_count ?? 0),
  };
}

/* ---------- L4: the verifiable Dr/Cr voucher ---------- */
export async function fetchVoucherDetail(cid: number, tallyId: number): Promise<VoucherDetail> {
  const rows = await rpc<Record<string, unknown>>("get_drill_voucher_ledger_lines", {
    p_company_id: cid, p_tally_id: tallyId,
  });
  const lines: VoucherLine[] = rows.map((r) => ({
    ledger_name: String(r.ledger_name ?? ""),
    group_name: r.group_name != null ? String(r.group_name) : null,
    is_party_ledger: r.is_party_ledger != null ? String(r.is_party_ledger) : null,
    debit: num(r.debit), credit: num(r.credit), tax_amount: num(r.tax_amount),
  }));
  const sumDebit = lines.reduce((s, l) => s + l.debit, 0);
  const sumCredit = lines.reduce((s, l) => s + l.credit, 0);
  const h = rows[0];
  return {
    header: h
      ? {
          voucher_type_name: String(h.voucher_type_name ?? ""),
          invoice_date: h.invoice_date != null ? String(h.invoice_date) : null,
          invoice_number: h.invoice_number != null ? String(h.invoice_number) : null,
          party_name: h.party_name != null ? String(h.party_name) : null,
          remarks: h.remarks != null ? String(h.remarks) : null,
        }
      : null,
    lines, sumDebit, sumCredit, balanced: Math.abs(sumDebit - sumCredit) < 1,
  };
}

/* ---------- L4b: the voucher's real stock-item lines (Sales) ---------- */
/** One posted stock-item line on a sales voucher (get_sales_voucher_by_name). */
export interface VoucherItemLine {
  stock_item_name: string;
  billed_qty: number;
  unit_name: string | null; // the "per" unit (nos / kg / …)
  rate: number;
  line_amount: number;
  hsn_code: string | null;
  tax_rate: number | null;
  discount: number | null;
}
/** The item lines + voucher-level tax/total for one sales voucher.
 *  cgst/sgst/igst/total are voucher-level (repeated on each row by the fn). */
export interface VoucherItems {
  items: VoucherItemLine[];
  cgst: number;
  sgst: number;
  igst: number;
  taxable: number; // Σ line_amount
  total: number;   // grand total incl. GST + rounding
  placeOfSupply: string | null;
  partyGstin: string | null;
}

/** Real stock-item lines for a SALES voucher, looked up by its invoice
 *  number (get_sales_voucher_by_name). Invoice numbers aren't guaranteed
 *  unique, so we disambiguate on the expected grand total + party when
 *  given, and return null when nothing matches (caller falls back to the
 *  reconciled ledger particulars). */
export async function fetchSalesVoucherItems(
  cid: number, voucherName: string, expectTotal?: number, expectParty?: string,
): Promise<VoucherItems | null> {
  if (cid <= 0 || !voucherName) return null;
  const rows = await rpc<Record<string, unknown>>("get_sales_voucher_by_name", {
    p_company_id: cid, p_voucher_name: voucherName,
  }).catch(() => [] as Record<string, unknown>[]);
  if (!rows.length) return null;

  // Keep only the rows belonging to the intended voucher.
  let picked = rows;
  if (expectTotal != null) {
    const near = picked.filter((r) => Math.abs(num(r.total_amount) - expectTotal) < 1);
    if (near.length) picked = near;
  }
  if (expectParty) {
    const p = picked.filter((r) => String(r.party_name ?? "") === expectParty);
    if (p.length) picked = p;
  }

  const items: VoucherItemLine[] = picked
    .map((r) => ({
      stock_item_name: String(r.stock_item_name ?? ""),
      billed_qty: num(r.billed_qty),
      unit_name: r.unit_name != null ? String(r.unit_name) : null,
      rate: num(r.rate),
      line_amount: num(r.line_amount),
      hsn_code: r.hsn_code != null ? String(r.hsn_code) : null,
      tax_rate: r.tax_rate != null ? num(r.tax_rate) : null,
      discount: r.discount != null ? num(r.discount) : null,
    }))
    .filter((it) => it.stock_item_name);
  if (!items.length) return null;

  const h = picked[0];
  return {
    items,
    cgst: num(h.cgst_amount),
    sgst: num(h.sgst_amount),
    igst: num(h.igst_amount),
    taxable: items.reduce((s, it) => s + it.line_amount, 0),
    total: num(h.total_amount),
    placeOfSupply: h.place_of_supply != null ? String(h.place_of_supply) : null,
    partyGstin: h.party_gstin != null ? String(h.party_gstin) : null,
  };
}

/* ---------- Voucher HEADER (real invoice fields from the voucher row) ---------- */
/** The real header fields for a voucher (get_voucher_header) — the party's
 *  GSTIN / state / pincode, the reference no. and place of supply as recorded
 *  in Tally. Replaces the seeded/illustrative values in the invoice. Returns
 *  null (→ caller keeps its fallbacks) when the RPC isn't deployed or the row
 *  isn't found. */
export interface VoucherHeader {
  reference: string | null;
  referenceDate: string | null;
  buyerGstin: string | null;
  buyerState: string | null;
  buyerPincode: string | null;
  placeOfSupply: string | null;
  remarks: string | null;
  termsOfPayment: string | null;
}
export async function fetchVoucherHeader(cid: number, tallyId: number): Promise<VoucherHeader | null> {
  if (cid <= 0 || !tallyId) return null;
  const rows = await rpc<Record<string, unknown>>("get_voucher_header", {
    p_company_id: cid, p_tally_id: tallyId,
  }).catch(() => [] as Record<string, unknown>[]);
  const h = rows[0];
  if (!h) return null;
  const s = (v: unknown): string | null => (v != null && String(v).trim() !== "" ? String(v).trim() : null);
  // First non-empty of several columns — many Sales vouchers leave the buyer_*
  // cells blank and carry the real GSTIN / state / pincode on the party_* or
  // consignee_* columns instead (see get_voucher_header source row). Fall
  // through them so we print Tally's real party identity, not a seeded one.
  const pick = (...vals: unknown[]): string | null => {
    for (const v of vals) { const t = s(v); if (t) return t; }
    return null;
  };
  return {
    reference: s(h.reference),
    referenceDate: s(h.reference_date),
    buyerGstin: pick(h.buyer_gstin, h.party_gstin, h.consignee_gstin),
    buyerState: pick(h.buyer_state, h.state_name, h.consignee_state, h.place_of_supply),
    buyerPincode: pick(h.buyer_pincode, h.consignee_pincode),
    placeOfSupply: s(h.place_of_supply),
    remarks: s(h.remarks),
    termsOfPayment: s(h.terms_of_payment),
  };
}

/* ---------- Voucher invoice meta (dispatch / delivery / order grid) ---------- */
/** Dispatch & order fields for the invoice meta grid — from
 *  get_voucher_dispatch_details (registered in ai_tool_definitions, so it stays
 *  in the gateway catalog; get_voucher_invoice_meta was dropped when the catalog
 *  was regenerated). Only cells Tally recorded come back non-null. reference_date
 *  isn't in this RPC — the header (get_voucher_header) supplies it. */
export interface VoucherInvoiceMeta {
  deliveryNoteNo: string | null;
  deliveryNoteDate: string | null;
  dispatchDocNo: string | null;
  dispatchThrough: string | null;
  destination: string | null;
  buyerOrderNo: string | null;
  orderDate: string | null;
  orderReference: string | null;
  termsOfDelivery: string | null;
}
export async function fetchVoucherInvoiceMeta(cid: number, tallyId: number): Promise<VoucherInvoiceMeta | null> {
  if (cid <= 0 || !tallyId) return null;
  const rows = await rpc<Record<string, unknown>>("get_voucher_dispatch_details", {
    p_company_id: cid, p_tally_id: tallyId,
  }).catch(() => [] as Record<string, unknown>[]);
  const h = rows[0];
  if (!h) return null;
  const s = (v: unknown): string | null => (v != null && String(v).trim() !== "" ? String(v).trim() : null);
  return {
    deliveryNoteNo: s(h.delivery_note_no),
    deliveryNoteDate: s(h.delivery_note_date),
    dispatchDocNo: s(h.dispatch_doc_no),
    dispatchThrough: s(h.dispatch_through),
    destination: s(h.destination),
    buyerOrderNo: s(h.buyer_order_no),
    orderDate: s(h.buyer_order_date),
    orderReference: s(h.order_reference),
    termsOfDelivery: s(h.terms_of_delivery),
  };
}

/* ---------- Party (buyer) ledger details — real mailing address ---------- */
/** The voucher's party ledger master (get_voucher_party_details) — the buyer's
 *  REAL street / city / state / pincode / GSTIN / PAN from the ledger table
 *  (replaces the illustrative street). Needs the RPC catalogued (register it in
 *  ai_tool_definitions); returns null → caller keeps the seeded street. */
export interface VoucherPartyDetails {
  ledgerName: string | null;
  street: string | null;
  city: string | null;
  stateName: string | null;
  pinCode: string | null;
  countryName: string | null;
  gstin: string | null;
  pan: string | null;
}
export async function fetchVoucherPartyDetails(cid: number, tallyId: number): Promise<VoucherPartyDetails | null> {
  if (cid <= 0 || !tallyId) return null;
  const rows = await rpc<Record<string, unknown>>("get_voucher_party_details", {
    p_company_id: cid, p_tally_id: tallyId,
  }).catch(() => [] as Record<string, unknown>[]);
  const h = rows[0];
  if (!h) return null;
  const s = (v: unknown): string | null => (v != null && String(v).trim() !== "" ? String(v).trim() : null);
  return {
    ledgerName: s(h.ledger_name),
    street: s(h.street),
    city: s(h.city),
    stateName: s(h.state_name),
    pinCode: s(h.pin_code),
    countryName: s(h.country_name),
    gstin: s(h.gstin_number),
    pan: s(h.pan),
  };
}

/* ---------- Company profile (real seller/company letterhead) ---------- */
/** The company's own profile (get_company_profile) — legal name, address,
 *  GSTIN, PAN, state, contact. Replaces the seeded seller/company block on the
 *  invoice. Cached per company. Returns null (→ caller keeps seeded) when the
 *  RPC isn't deployed or no row exists. */
export interface CompanyProfile {
  name: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pinCode: string | null;
  country: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  pan: string | null;
  website: string | null;
  logoUrl: string | null;
}
const companyProfileCache = new Map<number, CompanyProfile | null>();
export async function fetchCompanyProfile(cid: number): Promise<CompanyProfile | null> {
  if (cid <= 0) return null;
  if (companyProfileCache.has(cid)) return companyProfileCache.get(cid) ?? null;
  const rows = await rpc<Record<string, unknown>>("get_company_profile", { p_company_id: cid })
    .catch(() => [] as Record<string, unknown>[]);
  const h = rows[0];
  const s = (v: unknown): string | null => (v != null && String(v).trim() !== "" ? String(v).trim() : null);
  const profile: CompanyProfile | null = h
    ? {
        name: s(h.name), address: s(h.address), city: s(h.city), state: s(h.state),
        pinCode: s(h.pin_code), country: s(h.country), phone: s(h.phone), email: s(h.email),
        gstin: s(h.gstin), pan: s(h.pan), website: s(h.website), logoUrl: s(h.logo_url),
      }
    : null;
  companyProfileCache.set(cid, profile);
  return profile;
}

/* ---------- Bank ledgers (invoice "Company's Bank Details" selector) ---------- */
/** The company's own bank ledgers (get_bank_ledgers) across BOTH primary groups
 *  — Bank Accounts + Bank OD A/c — so the invoice can print a REAL bank the user
 *  picks, instead of the seeded placeholder. Returns [] when live mode is off or
 *  the company has no bank ledgers. */
export interface InvoiceBankAccount {
  ledgerName: string;
  bankName: string | null;
  accountNumber: string | null;
  ifsc: string | null;
  branch: string | null;
}
export async function fetchBankLedgers(cid: number): Promise<InvoiceBankAccount[]> {
  if (cid <= 0) return [];
  const s = (v: unknown): string | null => (v != null && String(v).trim() !== "" ? String(v).trim() : null);
  const groups = ["Bank Accounts", "Bank OD A/c"];
  const perGroup = await Promise.all(
    groups.map((g) =>
      rpc<Record<string, unknown>>("get_bank_ledgers", { p_company_id: cid, p_primary_group: g })
        .catch(() => [] as Record<string, unknown>[]),
    ),
  );
  return perGroup
    .flat()
    .map((r) => ({
      ledgerName: String(r.ledger_name ?? ""),
      bankName: s(r.bank_name),
      accountNumber: s(r.account_number),
      ifsc: s(r.ifsc_code),
      branch: s(r.branch_name),
    }))
    .filter((b) => b.ledgerName);
}

/* ---------- PUBLIC shared invoice (token-gated aggregate) ----------
   The login-less /shared page can't call the per-voucher RPCs above (prod has
   no signed-in user → 401). get_shared_voucher_invoice is a SECURITY DEFINER
   function whose token arg IS the credential; it returns, in ONE call, the raw
   rows every fetcher above would have produced. We map them into the SAME shapes
   so VoucherInvoice renders identically to the authenticated path. */
export interface SharedVoucherInvoice {
  detail: VoucherDetail | null;
  gp: VoucherGP | null;
  items: VoucherItems | null;
  header: VoucherHeader | null;
  meta: VoucherInvoiceMeta | null;
  party: VoucherPartyDetails | null;
  companyProfile: CompanyProfile | null;
  bankLedgers: InvoiceBankAccount[];
}

export async function fetchSharedVoucherInvoice(
  token: string,
  tallyId: number,
  expectTotal?: number,
  expectParty?: string,
): Promise<SharedVoucherInvoice | null> {
  if (!token || !tallyId) return null;
  const res = await fetch(`/api/riko/rpc/get_shared_voucher_invoice`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ p_token: token, p_tally_id: tallyId }),
  }).catch(() => null);
  if (!res) return null;
  const j = (await res.json().catch(() => null)) as { success?: boolean; data?: unknown } | null;
  if (!res.ok || !j || j.success === false) return null;
  const raw = (Array.isArray(j.data) ? j.data[0] : j.data) as Record<string, unknown> | undefined;
  if (!raw || (raw as { error?: unknown }).error) return null;

  const s = (v: unknown): string | null => (v != null && String(v).trim() !== "" ? String(v).trim() : null);
  const arrOf = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
  const objOf = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  const pick = (...vals: unknown[]): string | null => {
    for (const v of vals) { const t = s(v); if (t) return t; }
    return null;
  };

  // Ledger legs → VoucherDetail (sum + balanced computed client-side, as fetchVoucherDetail does).
  const lrows = arrOf(raw.ledger_lines);
  const lines: VoucherLine[] = lrows.map((r) => ({
    ledger_name: String(r.ledger_name ?? ""),
    group_name: r.group_name != null ? String(r.group_name) : null,
    is_party_ledger: r.is_party_ledger != null ? String(r.is_party_ledger) : null,
    debit: num(r.debit), credit: num(r.credit), tax_amount: num(r.tax_amount),
  }));
  const sumDebit = lines.reduce((a, l) => a + l.debit, 0);
  const sumCredit = lines.reduce((a, l) => a + l.credit, 0);
  const lh = lrows[0];
  const detail: VoucherDetail = {
    header: lh
      ? {
          voucher_type_name: String(lh.voucher_type_name ?? ""),
          invoice_date: lh.invoice_date != null ? String(lh.invoice_date) : null,
          invoice_number: lh.invoice_number != null ? String(lh.invoice_number) : null,
          party_name: lh.party_name != null ? String(lh.party_name) : null,
          remarks: lh.remarks != null ? String(lh.remarks) : null,
        }
      : null,
    lines, sumDebit, sumCredit, balanced: Math.abs(sumDebit - sumCredit) < 1,
  };

  // Stock lines → VoucherItems. get_sales_voucher_by_name matches by invoice number,
  // which isn't unique, so disambiguate on the expected total + party (as fetchSalesVoucherItems does).
  let irows = arrOf(raw.items);
  if (expectTotal != null) {
    const near = irows.filter((r) => Math.abs(num(r.total_amount) - expectTotal) < 1);
    if (near.length) irows = near;
  }
  if (expectParty) {
    const p = irows.filter((r) => String(r.party_name ?? "") === expectParty);
    if (p.length) irows = p;
  }
  const itemLines: VoucherItemLine[] = irows
    .map((r) => ({
      stock_item_name: String(r.stock_item_name ?? ""),
      billed_qty: num(r.billed_qty),
      unit_name: r.unit_name != null ? String(r.unit_name) : null,
      rate: num(r.rate), line_amount: num(r.line_amount),
      hsn_code: r.hsn_code != null ? String(r.hsn_code) : null,
      tax_rate: r.tax_rate != null ? num(r.tax_rate) : null,
      discount: r.discount != null ? num(r.discount) : null,
    }))
    .filter((it) => it.stock_item_name);
  const ih = irows[0];
  const items: VoucherItems | null =
    itemLines.length && ih
      ? {
          items: itemLines,
          cgst: num(ih.cgst_amount), sgst: num(ih.sgst_amount), igst: num(ih.igst_amount),
          taxable: itemLines.reduce((a, it) => a + it.line_amount, 0),
          total: num(ih.total_amount),
          placeOfSupply: ih.place_of_supply != null ? String(ih.place_of_supply) : null,
          partyGstin: ih.party_gstin != null ? String(ih.party_gstin) : null,
        }
      : null;

  const h = objOf(raw.header);
  const header: VoucherHeader | null = h
    ? {
        reference: s(h.reference), referenceDate: s(h.reference_date),
        buyerGstin: pick(h.buyer_gstin, h.party_gstin, h.consignee_gstin),
        buyerState: pick(h.buyer_state, h.state_name, h.consignee_state, h.place_of_supply),
        buyerPincode: pick(h.buyer_pincode, h.consignee_pincode),
        placeOfSupply: s(h.place_of_supply), remarks: s(h.remarks), termsOfPayment: s(h.terms_of_payment),
      }
    : null;

  const m = objOf(raw.meta);
  const meta: VoucherInvoiceMeta | null = m
    ? {
        deliveryNoteNo: s(m.delivery_note_no), deliveryNoteDate: s(m.delivery_note_date),
        dispatchDocNo: s(m.dispatch_doc_no), dispatchThrough: s(m.dispatch_through), destination: s(m.destination),
        buyerOrderNo: s(m.buyer_order_no), orderDate: s(m.buyer_order_date), orderReference: s(m.order_reference),
        termsOfDelivery: s(m.terms_of_delivery),
      }
    : null;

  const p = objOf(raw.party);
  const party: VoucherPartyDetails | null = p
    ? {
        ledgerName: s(p.ledger_name), street: s(p.street), city: s(p.city), stateName: s(p.state_name),
        pinCode: s(p.pin_code), countryName: s(p.country_name), gstin: s(p.gstin_number), pan: s(p.pan),
      }
    : null;

  const c = objOf(raw.company_profile);
  const companyProfile: CompanyProfile | null = c
    ? {
        name: s(c.name), address: s(c.address), city: s(c.city), state: s(c.state), pinCode: s(c.pin_code),
        country: s(c.country), phone: s(c.phone), email: s(c.email), gstin: s(c.gstin), pan: s(c.pan),
        website: s(c.website), logoUrl: s(c.logo_url),
      }
    : null;

  const g = objOf(raw.gp);
  const gp: VoucherGP | null = g
    ? {
        voucher_id: num(g.voucher_id), invoice_number: String(g.invoice_number ?? ""),
        party_name: String(g.party_name ?? ""), invoice_date: String(g.invoice_date ?? ""),
        total_sales_amount: num(g.total_sales_amount), total_cogs: num(g.total_cogs),
        gross_profit: num(g.gross_profit), gross_margin_percent: num(g.gross_margin_percent),
      }
    : null;

  const bankLedgers: InvoiceBankAccount[] = arrOf(raw.bank_ledgers)
    .map((r) => ({
      ledgerName: String(r.ledger_name ?? ""), bankName: s(r.bank_name), accountNumber: s(r.account_number),
      ifsc: s(r.ifsc_code), branch: s(r.branch_name),
    }))
    .filter((b) => b.ledgerName);

  return { detail, gp, items, header, meta, party, companyProfile, bankLedgers };
}

/* ---------- Cash/Bank L2: account-wise ---------- */
export async function fetchCashBankAccounts(cid: number): Promise<CashBankAccount[]> {
  const rows = await rpc<Record<string, unknown>>("get_drill_cash_bank_accounts", { p_company_id: cid });
  return rows.map((r) => ({
    ledger_name: String(r.ledger_name ?? ""),
    ledger_group: r.ledger_group != null ? String(r.ledger_group) : null,
    balance: num(r.balance), entry_count: num(r.entry_count),
    bank_name: r.bank_name != null ? String(r.bank_name) : null,
    account_number: r.account_number != null ? String(r.account_number) : null,
  }));
}

/* ---------- Purchases headline + monthly ---------- */
export async function fetchPurchaseTotal(cid: number, from?: string | null, to?: string | null): Promise<number> {
  const rows = await rpc<number>("get_drill_purchase_total", { p_company_id: cid, ...dateArgs(from, to) });
  return num(rows[0]);
}
export async function fetchMonthlyPurchase(cid: number, from?: string | null, to?: string | null): Promise<MonthAmountRow[]> {
  const rows = await rpc<Record<string, unknown>>("get_drill_monthly_purchase", { p_company_id: cid, ...dateArgs(from, to) });
  return rows.map((r) => ({ month_year: String(r.month_year ?? ""), amount: num(r.total_purchase), count: num(r.bill_count) }));
}

/* ---------- Receipts / Payments headline (existing scalar RPC) ---------- */
export async function fetchVoucherTypeTotal(cid: number, voucherType: string, from?: string | null, to?: string | null): Promise<number> {
  const rows = await rpc<number>("get_voucher_total_amount", {
    p_company_id: cid, p_voucher_type: voucherType, ...dateArgs(from, to),
  });
  return num(rows[0]);
}

/* ---------- Receipts/Payments MoM: monthly cash in/out (get_comprehensive_cash_flow) ---------- */
const MONTHS_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function periodToMonthLabel(s: string): string {
  const m = s.match(/^(\d{4})-(\d{2})/);
  if (m) return `${MONTHS_ABBR[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
  return s;
}
export interface MonthFlowRow { month_year: string; inflow: number; outflow: number }
export async function fetchMonthlyCashFlow(cid: number, from?: string | null, to?: string | null): Promise<MonthFlowRow[]> {
  const rows = await rpc<Record<string, unknown>>("get_comprehensive_cash_flow", {
    p_company_id: cid, start_date: from ?? null, end_date: to ?? null, p_period: "month",
  });
  return rows
    .map((r) => ({ month_year: periodToMonthLabel(String(r.period ?? "")), inflow: num(r.total_inflows), outflow: num(r.total_outflows) }))
    .filter((r) => r.month_year);
}

/* ---------- Revenue L2: monthly sales + party-wise (existing RPCs) ---------- */
export async function fetchMonthlySales(cid: number, from?: string | null, to?: string | null): Promise<MonthAmountRow[]> {
  const rows = await rpc<Record<string, unknown>>("get_monthly_sales_breakdown", {
    p_company_id: cid, p_start_date: from ?? null, p_end_date: to ?? null,
  });
  return rows
    .map((r) => ({ month_year: String(r.month_year ?? r.month_label ?? ""), amount: num(r.total_sales), count: num(r.invoice_count) }))
    .filter((r) => r.month_year);
}
export async function fetchPartyWiseSales(cid: number, limit = 20): Promise<PartyAmountRow[]> {
  const rows = await rpc<Record<string, unknown>>("get_party_wise_sales", { p_company_id: cid });
  return rows
    .map((r) => ({ party_name: String(r.party_name ?? ""), amount: num(r.net_amount ?? r.sales_amount) }))
    .filter((r) => r.party_name && r.amount !== 0)
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
    .slice(0, limit);
}

/* ---------- Purchases L2: supplier-wise (get_supplier_purchase_summary) ---- */
export async function fetchSupplierPurchases(cid: number, from?: string | null, to?: string | null, limit = 12): Promise<PartyAmountRow[]> {
  const rows = await rpc<Record<string, unknown>>("get_supplier_purchase_summary", {
    p_company_id: cid, start_date: from ?? null, end_date: to ?? null, p_limit: limit,
  });
  return rows
    .map((r) => ({
      party_name: String(r.supplier_name ?? r.party_name ?? r.ledger_name ?? r.name ?? ""),
      amount: Math.abs(num(r.total_purchase ?? r.purchase_amount ?? r.total_purchase_amount ?? r.total_amount ?? r.net_amount ?? r.amount)),
    }))
    .filter((r) => r.party_name && r.amount !== 0)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, limit);
}

/* ---------- Revenue L3: sales bills (existing paginated RPC) ---------- */
export async function fetchSalesBills(
  cid: number, from?: string | null, to?: string | null, search?: string | null, limit = 50, offset = 0,
): Promise<{ rows: VoucherRow[]; total: number }> {
  const rows = await rpc<Record<string, unknown>>("get_sales_bills_data_paginated", {
    p_company_id: cid, p_start_date: from ?? null, p_end_date: to ?? null,
    p_search: search ?? null, p_limit: limit, p_offset: offset,
  });
  return {
    rows: rows.map((r) => ({
      tally_id: num(r.tally_id), voucher_type_name: "Sales",
      party_name: r.party_name != null ? String(r.party_name) : null,
      invoice_date: r.invoice_date != null ? String(r.invoice_date) : null,
      invoice_number: r.invoice_number != null ? String(r.invoice_number) : null,
      total_amount: num(r.total_amount), total_count: num(r.total_count),
    })),
    total: num(rows[0]?.total_count ?? 0),
  };
}

/* ---------- P&L L2: expense ledgers (existing RPC's breakdown jsonb) ------- */
export async function fetchExpenseLedgers(cid: number, from?: string | null, to?: string | null): Promise<PartyAmountRow[]> {
  const rows = await rpc<{ breakdown: unknown }>("get_expense_breakdown_by_ledger", {
    p_company_id: cid, start_date: from ?? null, end_date: to ?? null,
  });
  const raw = rows[0]?.breakdown;
  if (!Array.isArray(raw)) return [];
  return (raw as Record<string, unknown>[])
    .map((b) => ({ party_name: String(b.ledger_name ?? ""), amount: num(b.total_amount) }))
    .filter((b) => b.party_name && b.amount > 0)
    .sort((a, b) => b.amount - a.amount);
}

function normalizeVoucher(r: VoucherRow): VoucherRow {
  return {
    tally_id: num(r.tally_id), voucher_type_name: r.voucher_type_name,
    party_name: r.party_name, invoice_date: r.invoice_date,
    invoice_number: r.invoice_number, total_amount: num(r.total_amount),
    total_count: num(r.total_count),
  };
}
