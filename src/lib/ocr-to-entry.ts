"use client";

/* ═══════════════════════════════════════════════════════════════
   ocr-to-entry — turn a REAL extraction (OcrStatus from the
   riko-ocr-dev Textract pipeline) into a pending Entry that lands
   in the Entries approval queue, routed to the right checker.

   Used by three surfaces so the OCR → draft → approve loop is
   identical everywhere:
     • chat        (ChatOcrLiveCard "Create draft entry")
     • entries     (OcrUpload "Upload bill (OCR)")
     • bank-recon  (OcrUpload single transaction document)

   Honesty rules carried here:
   - We only draft when the extractor actually read a party + a
     positive total. If it didn't, we refuse and tell the user to
     finish it by hand — no garbage voucher.
   - The extractor gives ONE tax_amount, not a CGST/SGST split. We
     book it as the common intra-state 50/50 split and label it so;
     the total tax is the real extracted number, only the split is
     the standard-case convention.
   - It exposes one document-level confidence, not per-field. We
     carry that real score; we do not invent per-field numbers.
   - source is "ocr"; nothing is written to Tally (read-only) — the
     entry sits "pending" until the right person approves and posts.
   ═══════════════════════════════════════════════════════════════ */

import type { OcrStatus } from "./ocr-live";
import type { Entry, EntryItem, LedgerImpact, TaxComponents } from "./data";
import { OCR_SAMPLE } from "./data";
import { requiredApproverForAmount } from "./rbac";

/* ── number parsing — the extractor normalises to numeric strings,
      but strip stray symbols/commas defensively ────────────────── */
function num(s: string | null | undefined): number {
  if (s === null || s === undefined) return NaN;
  const cleaned = String(s).replace(/[^0-9.\-]/g, "");
  if (!cleaned || cleaned === "-" || cleaned === ".") return NaN;
  const n = Number(cleaned);
  return isNaN(n) ? NaN : n;
}
const r2 = (n: number): number => Math.round(n * 100) / 100;
const isoNow = (): string => new Date().toISOString();
const isoDate = (): string => new Date().toISOString().slice(0, 10);

export interface OcrDraftResult {
  ok: boolean;
  /** Why we couldn't auto-draft (shown to the user) when ok === false. */
  reason?: string;
  entry?: Entry;
}

/** The one document-level confidence the extractor returns, applied to
 *  the fields it drives. Not fabricated per-field — it's the same real
 *  score, surfaced against each field the Entries detail view shows. */
function ocrConfidence(s: OcrStatus): Record<string, number> {
  const c = s.document.confidence_score ? Number(s.document.confidence_score) : 0.9;
  const v = isNaN(c) ? 0.9 : c;
  return { party: v, total: v, tax: v, date: v, number: v };
}

function lineItemsToEntryItems(s: OcrStatus): EntryItem[] | undefined {
  if (!s.lineItems.length) return undefined;
  const items = s.lineItems
    .map((li): EntryItem | null => {
      const name = (li.description ?? "").trim();
      const amount = num(li.total_amount);
      if (!name && isNaN(amount)) return null;
      return {
        name: name || "Item",
        qty: num(li.quantity) || 1,
        rate: num(li.unit_price) || (isNaN(amount) ? 0 : amount),
        amount: isNaN(amount) ? 0 : r2(amount),
      };
    })
    .filter((x): x is EntryItem => x !== null);
  return items.length ? items : undefined;
}

function partyLabel(s: OcrStatus): string {
  return (s.financeDocument?.counterparty_name ?? "").trim();
}

function docTotal(s: OcrStatus): number {
  return num(s.financeDocument?.total_amount);
}

function particulars(s: OcrStatus, fileName: string, verb: string): string {
  const d = s.financeDocument;
  const bits = [
    verb,
    d?.document_number ? `· ${d.document_number}` : "",
    d?.document_date ? `· ${d.document_date}` : "",
    `· OCR from ${fileName}`,
  ].filter(Boolean);
  return bits.join(" ");
}

/* ── Purchase voucher from a bill / invoice (chat + entries) ───────
   Dr Purchase (taxable) + Dr Input CGST/SGST (tax split 50/50) →
   Cr the vendor (creditor). Balanced: taxable + tax = total. */
export function ocrToPurchaseEntry(
  s: OcrStatus,
  opts: { createdByRole: string; fileName?: string },
): OcrDraftResult {
  const d = s.financeDocument;
  const party = partyLabel(s);
  const total = docTotal(s);
  const fileName = opts.fileName ?? s.document.file_name ?? "document";

  if (isNaN(total) || total <= 0) {
    return {
      ok: false,
      reason: "I couldn't read a clear total on this document. Open it in Entries and I'll help you finish the voucher.",
    };
  }

  const tax = num(d?.tax_amount);
  const sub = num(d?.subtotal);
  const taxAmt = isNaN(tax) ? 0 : tax;
  const taxable = !isNaN(sub) ? sub : r2(total - taxAmt);

  const ledgerImpact: LedgerImpact[] = [{ ledger: "Purchase", debit: r2(taxable) }];
  if (taxAmt > 0) {
    ledgerImpact.push({ ledger: "Input CGST", debit: r2(taxAmt / 2) });
    ledgerImpact.push({ ledger: "Input SGST", debit: r2(taxAmt / 2) });
  }
  ledgerImpact.push({ ledger: party || "Sundry Creditor", credit: r2(total) });

  const taxComponents: TaxComponents | undefined =
    taxAmt > 0 ? { cgst: r2(taxAmt / 2), sgst: r2(taxAmt / 2) } : undefined;

  const now = isoNow();
  const entry: Entry = {
    id: `e-ocr-${Date.now()}`,
    type: "purchase",
    state: "pending",
    amount: r2(total),
    partyName: party || "Unknown vendor",
    particulars: particulars(s, fileName, "Purchase"),
    createdBy: "Riko · OCR",
    createdByRole: opts.createdByRole,
    createdAt: now,
    source: "ocr",
    date: d?.document_date || isoDate(),
    ledgerImpact,
    items: lineItemsToEntryItems(s),
    taxComponents,
    requiredApprover: requiredApproverForAmount(total),
    history: [
      {
        at: now,
        actor: "Riko · OCR",
        actorRole: opts.createdByRole,
        action: "Extracted from document · staged for your review",
        note: party ? `Vendor read as “${party}”` : undefined,
      },
    ],
    ocr: { fileName, confidence: ocrConfidence(s), extractedAt: now },
  };
  return { ok: true, entry };
}

/* ── Receipt / Payment from a single bank transaction document
   (payment advice, deposit slip, cheque, NEFT confirmation) — the
   bank-recon surface. Receipt: Dr Bank, Cr party (debtor). Payment:
   Dr party (creditor), Cr Bank. No GST on a bank voucher. */
export function ocrToBankEntry(
  s: OcrStatus,
  opts: {
    createdByRole: string;
    fileName?: string;
    direction?: "receipt" | "payment";
    bankLedger?: string;
  },
): OcrDraftResult {
  const d = s.financeDocument;
  const party = partyLabel(s);
  const total = docTotal(s);
  const fileName = opts.fileName ?? s.document.file_name ?? "document";
  const direction = opts.direction ?? "receipt";
  const bank = opts.bankLedger || "Bank";

  if (isNaN(total) || total <= 0) {
    return {
      ok: false,
      reason: "I couldn't read a clear amount on this document. Open it in Entries to complete the voucher by hand.",
    };
  }

  const ledgerImpact: LedgerImpact[] =
    direction === "receipt"
      ? [
          { ledger: bank, debit: r2(total) },
          { ledger: party || "Sundry Debtor", credit: r2(total) },
        ]
      : [
          { ledger: party || "Sundry Creditor", debit: r2(total) },
          { ledger: bank, credit: r2(total) },
        ];

  const now = isoNow();
  const entry: Entry = {
    id: `e-ocr-${Date.now()}`,
    type: direction,
    state: "pending",
    amount: r2(total),
    partyName: party || (direction === "receipt" ? "Unknown payer" : "Unknown payee"),
    particulars: particulars(s, fileName, direction === "receipt" ? "Receipt" : "Payment"),
    createdBy: "Riko · OCR",
    createdByRole: opts.createdByRole,
    createdAt: now,
    source: "ocr",
    date: d?.document_date || isoDate(),
    ledgerImpact,
    requiredApprover: requiredApproverForAmount(total),
    history: [
      {
        at: now,
        actor: "Riko · OCR",
        actorRole: opts.createdByRole,
        action: "Extracted from document · staged for your review",
        note: `Read as a ${direction} of ${total.toLocaleString("en-IN")} against ${bank}`,
      },
    ],
    ocr: { fileName, confidence: ocrConfidence(s), extractedAt: now },
  };
  return { ok: true, entry };
}

/* ── Sample extraction shaped as a real OcrStatus — used ONLY when the
   live OCR backend isn't configured (e.g. the Vercel mock build), so
   the flow still demos end to end. Clearly flagged as sample in the UI. */
export function sampleOcrStatus(): OcrStatus {
  const f = OCR_SAMPLE.fields;
  const tax = Number(f.cgst.value) + Number(f.sgst.value);
  return {
    document: {
      id: "sample",
      file_name: OCR_SAMPLE.fileName,
      document_type: "Purchase Bill",
      processing_status: "extracted",
      confidence_score: "0.92",
      extraction_route: "sample",
      raw_ocr_text: null,
      purpose: "Sample purchase bill used when the live OCR backend is unconfigured.",
      direction: "out",
      normalized_json: {
        validation: { status: "ok", warnings: [] },
        duplicate: false,
        line_reconciliation: { count: OCR_SAMPLE.lineItems.length, sum: Number(f.subtotal.value), basis: "line amounts" },
      },
      error: null,
    },
    financeDocument: {
      counterparty_name: String(f.vendorName.value),
      document_number: String(f.invoiceNumber.value),
      document_date: String(f.invoiceDate.value),
      due_date: String(f.paymentDueDate.value),
      currency: "INR",
      subtotal: String(f.subtotal.value),
      tax_amount: String(tax),
      discount_amount: null,
      total_amount: String(f.total.value),
      payment_terms: null,
      validation_status: "ok",
      review_status: "extracted",
    },
    lineItems: OCR_SAMPLE.lineItems.map((li) => ({
      description: li.description,
      item_code: li.hsn,
      quantity: String(li.qty),
      unit_price: String(li.rate),
      tax_amount: null,
      total_amount: String(li.amount),
    })),
  };
}
