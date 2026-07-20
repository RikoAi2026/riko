"use client";

/* ═══════════════════════════════════════════════════════════════
   Create Entry — live data plumbing.

   The Create Entry screen writes REAL vouchers through the gateway's
   create_voucher RPC (riko-aws-migration: CREATE_VOUCHER_RPC_20260714.sql).
   The function inserts voucher + voucher_ledger_entries rows in the exact
   shape the Tally connector sync writes (synthetic negative tally_id,
   VLE.ledger_id = ledger.tally_id, group_name = primary_group), with
   pushed_to_tally = false so a later connector pass can push it to Tally.

   Dropdown sources (existing read RPCs):
   - voucher types  → get_distinct_voucher_types (SETOF text)
   - ledgers        → get_company_ledgers (id + name + group, searchable)
   - stock items    → get_company_stock_items (id + name + unit + rate, searchable)

   Stock (inventory) lines are written to voucher_inventory_entries by
   create_voucher's p_stock_lines param; they are inventory DETAIL, so the
   voucher still balances on its ledger lines.
   ═══════════════════════════════════════════════════════════════ */

import { rpc } from "./founder-briefing-live";

/** One row of get_company_ledgers — the ledger dropdown option. */
export interface LedgerOption {
  ledger_tally_id: number;
  ledger_name: string;
  primary_group: string | null;
  opening_balance: number | string | null;
  opening_balance_type: string | null;
  total_count: number | string;
}

/** One row of get_company_stock_items — the stock-item dropdown option. */
export interface StockItemOption {
  stock_tally_id: number;
  name: string;
  unit_name: string | null;
  hsn_code: string | null;
  gst_rate: number | string | null;
  rate: number | string | null; // suggested rate (closing_rate)
  stock_group_name: string | null;
  total_count: number | string;
}

/** One Dr/Cr line of the voucher being drafted. */
export interface VoucherLineInput {
  ledger_tally_id: number;
  debit: number;
  credit: number;
}

/** One inventory line of the voucher being drafted. */
export interface StockLineInput {
  stock_item_tally_id: number;
  quantity: number;
  rate: number;
}

export interface CreateVoucherInput {
  companyId: number;
  voucherType: string;
  invoiceDate: string; // yyyy-mm-dd
  lines: VoucherLineInput[];
  stockLines?: StockLineInput[];
  invoiceNumber?: string;
  partyLedgerTallyId?: number | null;
  reference?: string;
  narration?: string;
  enteredBy?: string;
}

export interface CreateVoucherResult {
  voucher_id: number;
  tally_id: number;
  voucher_type: string;
  invoice_date: string;
  party_name: string | null;
  total_amount: number;
  lines: number;
  stock_lines: number;
  pushed_to_tally: boolean;
}

/* ── Master creation (Ledger / Stock Item tabs) ─────────────────────
   Both creators write sync-shape master rows (synthetic negative tally_id,
   pushed_to_tally = false) via migration 008's create_ledger /
   create_stock_item, so the connector's push pass picks them up exactly
   like app-created vouchers. */

/** One row of get_company_ledger_groups — the "Under" dropdown option. */
export interface LedgerGroupOption {
  group_tally_id: number;
  name: string;
  parent_name: string | null;
  primary_group: string | null;
  nature_of_group: string | null;
  total_count: number | string;
}

/** One row of get_company_stock_groups. */
export interface StockGroupOption {
  stock_group_id: number | null;
  stock_group_name: string;
}

/** One row of get_company_units. */
export interface UnitOption {
  unit_id: number | null;
  unit_name: string;
}

export interface CreateLedgerInput {
  companyId: number;
  ledgerName: string;
  groupTallyId: number;
  alias?: string;
  openingBalance?: number | null;
  openingBalanceType?: "Dr" | "Cr" | null;
  mailingName?: string;
  street?: string;
  city?: string;
  state?: string;
  country?: string;
  pinCode?: string;
  mobile?: string;
  email?: string;
  pan?: string;
  gstin?: string;
  gstRegistrationType?: string;
  creditLimit?: number | null;
}

export interface CreateLedgerResult {
  ledger_id: number;
  tally_id: number;
  ledger_name: string;
  ledger_group: string;
  primary_group: string | null;
  opening_balance: number;
  opening_balance_type: string | null;
  pushed_to_tally: boolean;
}

export async function createLedger(input: CreateLedgerInput): Promise<CreateLedgerResult> {
  const rows = await rpc<CreateLedgerResult>("create_ledger", {
    p_company_id: input.companyId,
    p_ledger_name: input.ledgerName,
    p_group_tally_id: input.groupTallyId,
    p_alias: input.alias?.trim() || null,
    p_opening_balance: input.openingBalance ?? null,
    p_opening_balance_type: input.openingBalanceType ?? null,
    p_mailing_name: input.mailingName?.trim() || null,
    p_street: input.street?.trim() || null,
    p_city: input.city?.trim() || null,
    p_state: input.state?.trim() || null,
    p_country: input.country?.trim() || null,
    p_pin_code: input.pinCode?.trim() || null,
    p_mobile: input.mobile?.trim() || null,
    p_email: input.email?.trim() || null,
    p_pan: input.pan?.trim() || null,
    p_gstin: input.gstin?.trim() || null,
    p_gst_registration_type: input.gstRegistrationType?.trim() || null,
    p_credit_limit: input.creditLimit ?? null,
  });
  const result = rows[0];
  if (!result || typeof result.ledger_id !== "number") {
    throw new Error("create_ledger returned no result");
  }
  return result;
}

export interface CreateLedgerGroupInput {
  companyId: number;
  name: string;
  /** Parent group tally_id; null/0 = directly under Tally's Primary. */
  parentTallyId?: number | null;
  /** Assets | Liabilities | Income | Expenses — required when under Primary;
   *  subgroups inherit the parent's nature server-side. */
  nature?: string | null;
  alias?: string;
}

export interface CreateLedgerGroupResult {
  group_id: number;
  tally_id: number;
  name: string;
  parent_name: string;
  nature_of_group: string;
  primary_group: string | null;
  is_revenue: boolean;
  pushed_to_tally: boolean;
}

export async function createLedgerGroup(
  input: CreateLedgerGroupInput,
): Promise<CreateLedgerGroupResult> {
  const rows = await rpc<CreateLedgerGroupResult>("create_ledger_group", {
    p_company_id: input.companyId,
    p_name: input.name,
    p_parent_tally_id: input.parentTallyId ?? null,
    p_nature: input.nature?.trim() || null,
    p_alias: input.alias?.trim() || null,
  });
  const result = rows[0];
  if (!result || typeof result.group_id !== "number") {
    throw new Error("create_ledger_group returned no result");
  }
  return result;
}

export interface CreateStockItemInput {
  companyId: number;
  name: string;
  unitName?: string;
  unitId?: number | null;
  stockGroupName?: string;
  stockGroupId?: number | null;
  hsnCode?: string;
  gstRate?: number | null;
  openingQty?: number | null;
  openingRate?: number | null;
  description?: string;
  partNo?: string;
}

export interface CreateStockItemResult {
  stock_item_id: number;
  tally_id: number;
  name: string;
  unit_name: string | null;
  stock_group_name: string | null;
  hsn_code: string | null;
  gst_rate: number | null;
  opening_qty: number;
  opening_rate: number;
  opening_value: number;
  pushed_to_tally: boolean;
}

export async function createStockItem(
  input: CreateStockItemInput,
): Promise<CreateStockItemResult> {
  const rows = await rpc<CreateStockItemResult>("create_stock_item", {
    p_company_id: input.companyId,
    p_name: input.name,
    p_unit_name: input.unitName?.trim() || null,
    p_unit_id: input.unitId ?? null,
    p_stock_group_name: input.stockGroupName?.trim() || null,
    p_stock_group_id: input.stockGroupId ?? null,
    p_hsn_code: input.hsnCode?.trim() || null,
    p_gst_rate: input.gstRate ?? null,
    p_opening_qty: input.openingQty ?? null,
    p_opening_rate: input.openingRate ?? null,
    p_description: input.description?.trim() || null,
    p_part_no: input.partNo?.trim() || null,
  });
  const result = rows[0];
  if (!result || typeof result.stock_item_id !== "number") {
    throw new Error("create_stock_item returned no result");
  }
  return result;
}

/** Insert the voucher. Throws with the gateway/SQL validation message on
 *  failure (unbalanced voucher, unknown ledger, no company access, …).
 *  p_lines travels as a JSON STRING — the gateway casts it to jsonb; a raw
 *  JS array would be mangled into a Postgres array literal by node-pg. */
export async function createVoucher(input: CreateVoucherInput): Promise<CreateVoucherResult> {
  const stock = input.stockLines ?? [];
  const rows = await rpc<CreateVoucherResult>("create_voucher", {
    p_company_id: input.companyId,
    p_voucher_type: input.voucherType,
    p_invoice_date: input.invoiceDate,
    p_lines: JSON.stringify(
      input.lines.map((l) => ({
        ledger_tally_id: l.ledger_tally_id,
        debit: l.debit,
        credit: l.credit,
      })),
    ),
    p_invoice_number: input.invoiceNumber?.trim() || null,
    p_party_ledger_tally_id: input.partyLedgerTallyId ?? null,
    p_reference: input.reference?.trim() || null,
    p_narration: input.narration?.trim() || null,
    p_entered_by: input.enteredBy?.trim() || null,
    // JSON STRING (like p_lines) so the gateway casts to jsonb cleanly.
    p_stock_lines: JSON.stringify(
      stock.map((s) => ({
        stock_item_tally_id: s.stock_item_tally_id,
        quantity: s.quantity,
        rate: s.rate,
      })),
    ),
  });
  const result = rows[0];
  if (!result || typeof result.voucher_id !== "number") {
    throw new Error("create_voucher returned no result");
  }
  return result;
}
