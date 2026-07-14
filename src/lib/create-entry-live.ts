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

/** One Dr/Cr line of the voucher being drafted. */
export interface VoucherLineInput {
  ledger_tally_id: number;
  debit: number;
  credit: number;
}

export interface CreateVoucherInput {
  companyId: number;
  voucherType: string;
  invoiceDate: string; // yyyy-mm-dd
  lines: VoucherLineInput[];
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
  pushed_to_tally: boolean;
}

/** Insert the voucher. Throws with the gateway/SQL validation message on
 *  failure (unbalanced voucher, unknown ledger, no company access, …).
 *  p_lines travels as a JSON STRING — the gateway casts it to jsonb; a raw
 *  JS array would be mangled into a Postgres array literal by node-pg. */
export async function createVoucher(input: CreateVoucherInput): Promise<CreateVoucherResult> {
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
  });
  const result = rows[0];
  if (!result || typeof result.voucher_id !== "number") {
    throw new Error("create_voucher returned no result");
  }
  return result;
}
