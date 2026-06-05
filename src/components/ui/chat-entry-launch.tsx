"use client";

/* ═══════════════════════════════════════════════════════════════
   ChatEntryLaunch — create a Tally voucher from chat (Addendum M Part
   B). confirm → drafting → done, for the core 6 voucher types.

   - The party you name in chat ("...for Amazon") is carried through the
     questions, the invoice/bill, the ledger entry, and the staged
     Entry. No hardcoded counterparty.
   - The confirm step asks the RIGHT questions per type (so the entry
     posts correctly), then the done step shows the output INLINE:
       · sales / purchase → a GST invoice / bill document
       · receipt / payment / journal / contra → a balanced ledger entry
   - "Post to Tally" stages the voucher into the Entries review queue
     (Part A loop), routed to the right approver by amount. Honesty:
     Riko is the maker (junior-accounts); nothing is written to Tally —
     it's queued for a human checker (maker ≠ checker).
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import {
  ChevronLeft,
  ArrowRight,
  Check,
  Loader2,
  FileText,
  ReceiptText,
  Banknote,
  BookOpen,
  ArrowLeftRight,
  Database,
} from "lucide-react";
import { ReasoningEntryCard } from "@/components/entries/reasoning-entry-card";
import { InvoiceDocument, type InvoiceData } from "@/components/work/invoice-document";
import { addPendingEntry } from "@/lib/use-pending-entries";
import { requiredApproverForAmount } from "@/lib/rbac";
import type { LedgerImpact } from "@/lib/data";

export type CoreVoucherType =
  | "sales"
  | "purchase"
  | "receipt"
  | "payment"
  | "journal"
  | "contra";

export interface ChatVoucherSpec {
  /** null → Riko couldn't tell the type; ChatEntryLaunch shows a picker. */
  type: CoreVoucherType | null;
  /** Party Riko extracted from the message ("...for Amazon"), if any. */
  party?: string;
}

type EntryQ =
  | { kind: "confirm"; key: string; label: string; value: string; hint?: string }
  | { kind: "choice"; key: string; label: string; options: string[]; hint?: string };

const TYPE_LABEL: Record<CoreVoucherType, string> = {
  sales: "sales invoice",
  purchase: "purchase bill",
  receipt: "receipt voucher",
  payment: "payment voucher",
  journal: "journal voucher",
  contra: "contra voucher",
};

const TYPE_ICON: Record<CoreVoucherType, typeof FileText> = {
  sales: ReceiptText,
  purchase: FileText,
  receipt: Banknote,
  payment: Banknote,
  journal: BookOpen,
  contra: ArrowLeftRight,
};

/** Sensible default counterparty when the user didn't name one. */
const DEFAULT_PARTY: Record<CoreVoucherType, string> = {
  sales: "Nykaa E-Retail Pvt Ltd",
  purchase: "Patel Traders Pvt Ltd",
  receipt: "Nykaa E-Retail Pvt Ltd",
  payment: "Klaviyo Inc",
  journal: "Depreciation Expense",
  contra: "ICICI Bank — Current",
};

/* The questions each voucher type needs answered before it can post to
   Tally correctly — the first slot shows the party you named. */
function buildQuestions(type: CoreVoucherType, party: string): EntryQ[] {
  switch (type) {
    case "sales":
      return [
        { kind: "confirm", key: "customer", label: "Customer", value: party, hint: "Matched to a Sundry Debtor in your Tally master." },
        { kind: "choice", key: "pos", label: "Place of supply?", options: ["Maharashtra (intra-state · CGST+SGST)", "Other state (inter-state · IGST)"], hint: "Drives whether GST splits into CGST+SGST or IGST." },
        { kind: "confirm", key: "items", label: "Line items", value: "3 SKUs from the open sales order", hint: "Pulled from the open sales order for this party." },
        { kind: "choice", key: "terms", label: "Payment terms?", options: ["Net 30 days", "Net 15 days", "Advance received"], hint: "Sets the due date on the invoice." },
      ];
    case "purchase":
      return [
        { kind: "confirm", key: "vendor", label: "Vendor", value: party, hint: "Matched to a Sundry Creditor; GSTIN verified." },
        { kind: "confirm", key: "bill", label: "Bill no + date", value: "INV-2026-04-122 · 28 May 2026", hint: "From the supplier bill you're recording." },
        { kind: "choice", key: "itc", label: "Input tax credit (ITC)?", options: ["Eligible — claim ITC", "Capital goods", "Ineligible (blocked credit)"], hint: "Whether the GST on this bill can be claimed." },
        { kind: "choice", key: "tds", label: "TDS deduction?", options: ["Not applicable", "194C — contractor 1%", "194J — professional 10%"], hint: "Deduct TDS at source if the section applies." },
      ];
    case "receipt":
      return [
        { kind: "confirm", key: "party", label: "Received from", value: party, hint: "The debtor whose dues this clears." },
        { kind: "choice", key: "bank", label: "Deposit into?", options: ["HDFC Bank — Current", "ICICI Bank — Current", "Cash"], hint: "The ledger the money landed in." },
        { kind: "choice", key: "mode", label: "Mode?", options: ["NEFT / RTGS", "UPI", "Cheque"], hint: "Captured for the bank reconciliation." },
        { kind: "choice", key: "against", label: "Apply against?", options: ["Oldest open invoice (FIFO)", "A specific invoice", "On account (unapplied)"], hint: "Which invoice this receipt settles." },
      ];
    case "payment":
      return [
        { kind: "confirm", key: "vendor", label: "Pay to", value: party, hint: "The creditor / expense payee." },
        { kind: "choice", key: "bank", label: "Pay from?", options: ["HDFC Bank — Current", "ICICI Bank — Current", "Cash"], hint: "The ledger the money leaves." },
        { kind: "choice", key: "mode", label: "Mode?", options: ["NEFT / RTGS", "UPI", "Card auto-debit", "Cheque"], hint: "Captured for the bank reconciliation." },
        { kind: "choice", key: "tds", label: "TDS deduction?", options: ["Not applicable", "194C — contractor 1%", "194J — professional 10%"], hint: "Deduct TDS at source if the section applies." },
      ];
    case "journal":
      return [
        { kind: "confirm", key: "debit", label: "Debit ledger", value: "Depreciation Expense", hint: "The account to debit." },
        { kind: "confirm", key: "credit", label: "Credit ledger", value: "Accumulated Depreciation", hint: "The contra account to credit." },
        { kind: "confirm", key: "narration", label: "Narration", value: "May depreciation · WDV method", hint: "Why this adjustment was made." },
      ];
    case "contra":
      return [
        { kind: "choice", key: "from", label: "Move from?", options: ["HDFC Bank — Current", "ICICI Bank — Current", "Cash"], hint: "Source own-account." },
        { kind: "choice", key: "to", label: "Move to?", options: ["ICICI Bank — Current", "HDFC Bank — Current", "Cash"], hint: "Destination own-account." },
        { kind: "confirm", key: "amount", label: "Amount", value: "₹2,00,000", hint: "Same-PAN transfer — no GST." },
        { kind: "choice", key: "mode", label: "Mode?", options: ["Bank transfer", "Cheque", "Cash deposit"], hint: "How the funds moved." },
      ];
  }
}

/* A representative balanced voucher per type, party-aware. amount = sum
   of debits. For sales/purchase it also carries the invoice/bill data. */
function buildVoucher(type: CoreVoucherType, party: string): {
  title: string;
  why: string;
  voucherNo: string;
  impact: LedgerImpact[];
  invoice?: InvoiceData;
} {
  const SALES_INVOICE: InvoiceData = {
    kind: "sales",
    invoiceNo: "SV/26-27/0042",
    date: "5 Jun 2026",
    seller: { name: "Bandra Soap Pvt Ltd", gstin: "27AABCS1234L1Z5", address: "Plot 14, Linking Road, Bandra West, Mumbai 400050", state: "Maharashtra (27)" },
    buyer: { name: party, gstin: "27AAACN6153K1Z5", address: "Customer billing address on file", state: "Maharashtra (27)" },
    placeOfSupply: "Maharashtra (27)",
    gstRate: 18,
    intraState: true,
    lines: [
      { description: "Sandalwood Glow Soap 100g", hsn: "340111", qty: 1200, rate: 150 },
      { description: "Vetiver Body Bar 125g", hsn: "340111", qty: 800, rate: 175 },
      { description: "Rose Attar Face Wash 100ml", hsn: "330499", qty: 600, rate: 220 },
    ],
    bank: { name: "HDFC Bank · Bandra West", account: "50200012345678", ifsc: "HDFC0000123" },
    terms: "Payment due in 30 days. Goods once sold are taken back only per return policy.",
  };
  const PURCHASE_BILL: InvoiceData = {
    kind: "purchase",
    invoiceNo: "INV-2026-04-122",
    date: "28 May 2026",
    seller: { name: "Bandra Soap Pvt Ltd", gstin: "27AABCS1234L1Z5", address: "Plot 14, Linking Road, Bandra West, Mumbai 400050", state: "Maharashtra (27)" },
    buyer: { name: party, gstin: "27AABCP4567Q1Z8", address: "Vendor address on file", state: "Maharashtra (27)" },
    placeOfSupply: "Maharashtra (27)",
    gstRate: 18,
    intraState: true,
    lines: [
      { description: "Sandalwood oil (bulk)", hsn: "330129", qty: 400, rate: 1850 },
      { description: "Packaging cartons", hsn: "481910", qty: 2000, rate: 78 },
      { description: "Glycerine base", hsn: "290545", qty: 600, rate: 285 },
    ],
    terms: "Net 45 days. ITC eligible against GSTR-2B.",
  };
  switch (type) {
    case "sales":
      return {
        title: `Sales voucher · ${party}`,
        why: "Tax invoice SV/26-27/0042 · 3 SKUs · intra-state CGST+SGST 18%",
        voucherNo: "SV/26-27/0042",
        impact: [
          { ledger: `${party} (Debtors)`, debit: 533360 },
          { ledger: "Sales — D2C", credit: 452000 },
          { ledger: "Output CGST 9%", credit: 40680 },
          { ledger: "Output SGST 9%", credit: 40680 },
        ],
        invoice: SALES_INVOICE,
      };
    case "purchase":
      return {
        title: `Purchase voucher · ${party}`,
        why: "Bill INV-2026-04-122 · ITC eligible · GSTIN matched",
        voucherNo: "PV/26-27/0118",
        impact: [
          { ledger: "Purchases — Raw Material", debit: 1050848 },
          { ledger: "Input CGST 9%", debit: 94576 },
          { ledger: "Input SGST 9%", debit: 94576 },
          { ledger: `${party} (Creditors)`, credit: 1240000 },
        ],
        invoice: PURCHASE_BILL,
      };
    case "receipt":
      return {
        title: `Receipt voucher · ${party}`,
        why: "Against open invoice · UTR matched on the HDFC feed",
        voucherNo: "RV/26-27/0204",
        impact: [
          { ledger: "HDFC Bank", debit: 482000 },
          { ledger: `${party} (Debtors)`, credit: 482000 },
        ],
      };
    case "payment":
      return {
        title: `Payment voucher · ${party}`,
        why: "May subscription · card auto-debit",
        voucherNo: "PMT/26-27/0091",
        impact: [
          { ledger: "Software Subscription", debit: 84000 },
          { ledger: "HDFC Bank", credit: 84000 },
        ],
      };
    case "journal":
      return {
        title: "Journal voucher · Depreciation",
        why: "May depreciation · WDV method · non-cash",
        voucherNo: "JV/26-27/0042",
        impact: [
          { ledger: "Depreciation Expense", debit: 150000 },
          { ledger: "Accumulated Depreciation", credit: 150000 },
        ],
      };
    case "contra":
      return {
        title: "Contra voucher · HDFC → ICICI",
        why: "Own-account fund transfer · same PAN · no GST",
        voucherNo: "CN/26-27/0033",
        impact: [
          { ledger: "ICICI Bank — Current", debit: 200000 },
          { ledger: "HDFC Bank — Current", credit: 200000 },
        ],
      };
  }
}

const approverLabel = (a: string) =>
  a === "any"
    ? "any approver"
    : a === "accounts-head"
      ? "accounts head"
      : a === "admin"
        ? "admin / owner"
        : "accounts";

const toast = (msg: string) => {
  try {
    window.dispatchEvent(new CustomEvent("riko:toast", { detail: msg }));
  } catch {
    /* ignore */
  }
};

type State = "confirm" | "drafting" | "done";

export function ChatEntryLaunch({ spec }: { spec: ChatVoucherSpec }) {
  // Type can be unknown ("record an entry") → show a picker first.
  const [type, setType] = useState<CoreVoucherType | null>(spec.type);
  const party = (spec.party && spec.party.trim()) || (type ? DEFAULT_PARTY[type] : "");

  const [state, setState] = useState<State>("confirm");
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [posted, setPosted] = useState(false);

  /* ── Type picker (only when Riko couldn't infer the type) ──────── */
  if (!type) {
    const TYPES: CoreVoucherType[] = ["sales", "purchase", "receipt", "payment", "journal", "contra"];
    return (
      <div
        className="rounded-lg overflow-hidden w-full"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="px-4 py-2.5 flex items-center gap-2" style={{ borderBottom: "1px solid var(--border)" }}>
          <FileText size={14} style={{ color: "var(--green)" }} />
          <span className="text-[12px] font-bold" style={{ color: "var(--text-1)" }}>New voucher</span>
          <span className="text-[9px] uppercase tracking-wider font-bold ml-auto px-1.5 py-0.5 rounded-full" style={{ color: "var(--text-4)", background: "var(--bg-hover)" }}>Pick type</span>
        </div>
        <div className="px-4 py-3">
          <p className="text-[11.5px] mb-2.5" style={{ color: "var(--text-2)" }}>
            Which voucher do you want to create?
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
            {TYPES.map((t) => {
              const Icon = TYPE_ICON[t];
              return (
                <button
                  key={t}
                  onClick={() => setType(t)}
                  className="flex items-center gap-1.5 text-[11.5px] font-medium px-2.5 py-2 rounded-md cursor-pointer capitalize text-left"
                  style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)", color: "var(--text-2)" }}
                >
                  <Icon size={13} style={{ color: "var(--green)", flexShrink: 0 }} />
                  {TYPE_LABEL[t]}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  const questions = buildQuestions(type, party);
  const voucher = buildVoucher(type, party);
  const isDoc = type === "sales" || type === "purchase";
  const Icon = TYPE_ICON[type];

  const total = questions.length;
  const isSummary = step >= total;
  const q = !isSummary ? questions[step] : null;

  const beginDraft = () => {
    setState("drafting");
    window.setTimeout(() => setState("done"), 900);
  };

  const stage = () => {
    if (posted) {
      toast("Already staged — it's in the Entries queue for review");
      return;
    }
    const amount = voucher.impact.reduce((s, l) => s + (l.debit ?? 0), 0);
    const approver = requiredApproverForAmount(amount);
    const now = new Date().toISOString();
    addPendingEntry({
      id: `e-chatv-${Date.now()}`,
      type,
      state: "pending",
      amount,
      partyName: party,
      particulars: voucher.why,
      createdBy: "Riko · agent",
      createdByRole: "junior-accounts",
      createdAt: now,
      source: "chat",
      date: now,
      ledgerImpact: voucher.impact,
      requiredApprover: approver,
      history: [
        {
          at: now,
          actor: "Riko · agent",
          actorRole: "junior-accounts",
          action: "Drafted by Riko · staged for your review",
        },
      ],
    });
    setPosted(true);
    toast(`Posted ${voucher.voucherNo} to Entries · awaiting ${approverLabel(approver)} review`);
  };

  return (
    <div
      className="rounded-lg overflow-hidden w-full"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      {/* Header */}
      <div className="px-4 py-2.5 flex items-center gap-2" style={{ borderBottom: "1px solid var(--border)" }}>
        <Icon size={14} style={{ color: "var(--green)" }} />
        <span className="text-[12px] font-bold capitalize" style={{ color: "var(--text-1)" }}>
          {TYPE_LABEL[type]}
        </span>
        {party && state !== "confirm" && (
          <span className="text-[11px] truncate" style={{ color: "var(--text-3)" }}>· {party}</span>
        )}
        <span
          className="text-[9px] uppercase tracking-wider font-bold ml-auto px-1.5 py-0.5 rounded-full flex-shrink-0"
          style={{ color: "var(--text-4)", background: "var(--bg-hover)" }}
        >
          {state === "done" ? "Drafted" : state === "drafting" ? "Drafting" : "Confirm"}
        </span>
      </div>

      <div className="px-4 py-3">
        {/* ── CONFIRM ───────────────────────────────────────────── */}
        {state === "confirm" && (
          <>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--text-4)" }}>
                {isSummary ? "Review & draft" : "Confirm with Riko"}
              </span>
              <span className="text-[10px] tabular-nums" style={{ color: "var(--text-4)" }}>
                {isSummary ? "Review" : `${step + 1} of ${total}`}
              </span>
            </div>
            <div className="h-0.5 rounded mb-3" style={{ background: "var(--border)" }}>
              <div style={{ height: "100%", width: `${(Math.min(step, total) / total) * 100}%`, background: "var(--green)", transition: "width 200ms" }} />
            </div>

            {q ? (
              <div>
                <p className="text-[12.5px] font-semibold mb-0.5" style={{ color: "var(--text-1)" }}>{q.label}</p>
                {q.hint && <p className="text-[10.5px] mb-2 leading-snug" style={{ color: "var(--text-3)" }}>{q.hint}</p>}
                {q.kind === "confirm" ? (
                  <div className="rounded-md px-3 py-2 text-[12px]" style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)", color: "var(--text-2)" }}>
                    {q.value}
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {q.options.map((opt) => {
                      const sel = answers[q.key] === opt;
                      return (
                        <button
                          key={opt}
                          onClick={() => setAnswers((a) => ({ ...a, [q.key]: opt }))}
                          className="text-left text-[12px] px-3 py-2 rounded-md cursor-pointer flex items-center justify-between gap-2"
                          style={{
                            background: sel ? "color-mix(in srgb, var(--green) 12%, transparent)" : "var(--bg-secondary)",
                            border: `1px solid ${sel ? "color-mix(in srgb, var(--green) 45%, transparent)" : "var(--border)"}`,
                            color: sel ? "var(--text-1)" : "var(--text-2)",
                          }}
                        >
                          {opt}
                          {sel && <Check size={13} style={{ color: "var(--green)" }} />}
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="flex items-center justify-between mt-3">
                  <button
                    onClick={() => setStep((s) => Math.max(s - 1, 0))}
                    disabled={step === 0}
                    className="flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-md cursor-pointer"
                    style={{ color: step === 0 ? "var(--text-4)" : "var(--text-2)", opacity: step === 0 ? 0.5 : 1 }}
                  >
                    <ChevronLeft size={12} /> Back
                  </button>
                  <button
                    onClick={() => setStep((s) => s + 1)}
                    disabled={q.kind === "choice" && !answers[q.key]}
                    className="flex items-center gap-1 text-[11.5px] font-semibold px-3 py-1.5 rounded-md cursor-pointer"
                    style={{
                      background: q.kind === "choice" && !answers[q.key] ? "var(--bg-hover)" : "var(--green)",
                      color: q.kind === "choice" && !answers[q.key] ? "var(--text-4)" : "#fff",
                    }}
                  >
                    Next <ArrowRight size={12} />
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <div className="flex flex-col gap-1.5 mb-3">
                  {questions.map((qq) => (
                    <div key={qq.key} className="flex items-start justify-between gap-3 text-[11.5px]">
                      <span style={{ color: "var(--text-4)" }}>{qq.label}</span>
                      <span className="text-right" style={{ color: "var(--text-2)" }}>
                        {qq.kind === "confirm" ? qq.value : answers[qq.key] ?? "—"}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between">
                  <button
                    onClick={() => setStep((s) => Math.max(s - 1, 0))}
                    className="flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-md cursor-pointer"
                    style={{ color: "var(--text-2)" }}
                  >
                    <ChevronLeft size={12} /> Back
                  </button>
                  <button
                    onClick={beginDraft}
                    className="flex items-center gap-1 text-[11.5px] font-semibold px-3 py-1.5 rounded-md cursor-pointer"
                    style={{ background: "var(--green)", color: "#fff" }}
                  >
                    Draft {TYPE_LABEL[type]} <ArrowRight size={12} />
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* ── DRAFTING ──────────────────────────────────────────── */}
        {state === "drafting" && (
          <div className="flex flex-col items-center justify-center py-6 text-center">
            <Loader2 size={22} className="animate-spin mb-2" style={{ color: "var(--green)" }} />
            <p className="text-[12.5px] font-semibold" style={{ color: "var(--text-1)" }}>
              Drafting your {TYPE_LABEL[type]}…
            </p>
            <p className="text-[10.5px] mt-0.5" style={{ color: "var(--text-3)" }}>
              Matching the ledger, computing GST, balancing Dr / Cr.
            </p>
          </div>
        )}

        {/* ── DONE: output shown inline ─────────────────────────── */}
        {state === "done" && (
          <div className="flex flex-col gap-2.5">
            <p className="text-[11.5px] leading-snug" style={{ color: "var(--text-2)" }}>
              {isDoc
                ? `Drafted the ${type === "sales" ? "tax invoice" : "purchase bill"} for ${party}. Review it below, then post the matching voucher to Entries — the right approver checks it before it touches Tally.`
                : `Drafted the ${TYPE_LABEL[type]} with a balanced Dr / Cr. Post it to Entries and the right approver reviews before it touches Tally.`}
            </p>

            {/* Sales/Purchase → the invoice/bill document, inline */}
            {isDoc && voucher.invoice && (
              <div
                className="rounded-md overflow-hidden"
                style={{ border: "1px solid var(--border)" }}
              >
                <InvoiceDocument data={voucher.invoice} />
              </div>
            )}

            {/* All types → the balanced ledger entry (with Post for the
                non-doc types; doc types post via the button below). */}
            <ReasoningEntryCard
              title={voucher.title}
              why={voucher.why}
              impact={voucher.impact}
              voucherNo={voucher.voucherNo}
              canPost
              onPost={stage}
              defaultOpen={!isDoc}
            />

            {/* Doc types get an explicit Post button (the inline invoice
                has no footer of its own). */}
            {isDoc && (
              <button
                onClick={stage}
                disabled={posted}
                className="flex items-center gap-1.5 text-[11.5px] font-semibold px-3 py-1.5 rounded-md cursor-pointer self-start"
                style={
                  posted
                    ? { color: "var(--green)", border: "1px solid color-mix(in srgb, var(--green) 40%, transparent)", background: "color-mix(in srgb, var(--green) 10%, transparent)" }
                    : { background: "var(--green)", color: "#fff" }
                }
              >
                {posted ? <Check size={13} /> : <Database size={13} />}
                {posted ? "Posted to Entries" : "Post to Tally"}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
