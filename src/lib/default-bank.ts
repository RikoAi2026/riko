"use client";

/* ═══════════════════════════════════════════════════════════════
   Per-company DEFAULT invoice bank ledger.

   Bank ledgers are read-only from Tally and there's no write-back RPC
   to store a "default" server-side, so the user's choice lives
   client-side (localStorage), keyed by company id → the chosen bank's
   ledger_name. The invoice pre-selects this account for every voucher;
   Settings ▸ Bank Details is where it's set.
   ═══════════════════════════════════════════════════════════════ */

const key = (cid: number) => `riko:invoice-default-bank:${cid}`;

export function getDefaultBankLedger(cid: number): string | null {
  if (typeof window === "undefined" || !cid) return null;
  try {
    return window.localStorage.getItem(key(cid)) || null;
  } catch {
    return null;
  }
}

/** Set (ledgerName) or clear (null) the default bank ledger for a company. */
export function setDefaultBankLedger(cid: number, ledgerName: string | null): void {
  if (typeof window === "undefined" || !cid) return;
  try {
    if (ledgerName) window.localStorage.setItem(key(cid), ledgerName);
    else window.localStorage.removeItem(key(cid));
  } catch {
    /* storage unavailable — ignore */
  }
}
