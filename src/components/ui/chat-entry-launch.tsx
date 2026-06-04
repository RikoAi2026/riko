"use client";

/* ═══════════════════════════════════════════════════════════════
   ChatEntryLaunch — create a Tally voucher from chat (Addendum M Part
   B). Mirrors ChatProcedureLaunch's 3-state shape (confirm → drafting
   → done), but for the core 6 voucher types. The confirm step asks the
   RIGHT questions per type (so the entry posts to Tally correctly), and
   the done step produces a type-appropriate output:

   - sales  → a tax invoice document (opens InvoiceDocument in canvas)
   - all 6  → a balanced ledger-entry card with Post to Tally

   "Post to Tally" stages the voucher into the Entries review queue
   (Part A loop) routed to the right approver by amount. Honesty: Riko
   is the maker (junior-accounts), nothing is written to Tally — it's
   queued for a human checker (maker ≠ checker).
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import {
  ChevronLeft,
  ArrowRight,
  Check,
  Loader2,
  FileText,
  ReceiptText,
} from "lucide-react";
import { ReasoningEntryCard } from "@/components/entries/reasoning-entry-card";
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
  type: CoreVoucherType;
  /** Party Riko extracted from the message, if any. */
  party?: string;
}

type EntryQ =
  | { kind: "confirm"; key: string; label: string; value: string; hint?: string }
  | { kind: "choice"; key: string; label: string; options: string[]; hint?: string };

/* The questions each voucher type needs answered before it can post to
   Tally correctly — aligned to VOUCHER_FIELDS. A sales invoice needs
   place-of-supply (drives CGST/SGST vs IGST); a payment needs the bank
   ledger + TDS; a journal needs the paired ledgers. */
const ENTRY_INTAKE_QUESTIONS: Record<CoreVoucherType, EntryQ[]> = {
  sales: [
    { kind: "confirm", key: "customer", label: "Customer", value: "Nykaa E-Retail Pvt Ltd", hint: "Matched to a Sundry Debtor in your Tally master." },
    { kind: "choice", key: "pos", label: "Place of supply?", options: ["Maharashtra (intra-state · CGST+SGST)", "Other state (inter-state · IGST)"], hint: "Drives whether GST splits into CGST+SGST or IGST." },
    { kind: "confirm", key: "items", label: "Line items", value: "3 SKUs from Sales Order SO/26-27/0031", hint: "Pulled from the open sales order for this party." },
    { kind: "choice", key: "terms", label: "Payment terms?", options: ["Net 30 days", "Net 15 days", "Advance received"], hint: "Sets the due date on the invoice." },
  ],
  purchase: [
    { kind: "confirm", key: "vendor", label: "Vendor", value: "Patel Traders Pvt Ltd", hint: "Matched to a Sundry Creditor; GSTIN verified." },
    { kind: "confirm", key: "bill", label: "Bill no + date", value: "INV-2026-04-122 · 28 May 2026", hint: "From the supplier bill you're recording." },
    { kind: "choice", key: "itc", label: "Input tax credit (ITC)?", options: ["Eligible — claim ITC", "Capital goods", "Ineligible (blocked credit)"], hint: "Whether the GST on this bill can be claimed." },
    { kind: "choice", key: "tds", label: "TDS deduction?", options: ["Not applicable", "194C — contractor 1%", "194J — professional 10%"], hint: "Deduct TDS at source if the section applies." },
  ],
  receipt: [
    { kind: "confirm", key: "party", label: "Received from", value: "Nykaa E-Retail Pvt Ltd", hint: "The debtor whose dues this clears." },
    { kind: "choice", key: "bank", label: "Deposit into?", options: ["HDFC Bank — Current", "ICICI Bank — Current", "Cash"], hint: "The ledger the money landed in." },
    { kind: "choice", key: "mode", label: "Mode?", options: ["NEFT / RTGS", "UPI", "Cheque"], hint: "Captured for the bank reconciliation." },
    { kind: "choice", key: "against", label: "Apply against?", options: ["Oldest open invoice (FIFO)", "A specific invoice", "On account (unapplied)"], hint: "Which invoice this receipt settles." },
  ],
  payment: [
    { kind: "confirm", key: "vendor", label: "Pay to", value: "Klaviyo Inc", hint: "The creditor / expense payee." },
    { kind: "choice", key: "bank", label: "Pay from?", options: ["HDFC Bank — Current", "ICICI Bank — Current", "Cash"], hint: "The ledger the money leaves." },
    { kind: "choice", key: "mode", label: "Mode?", options: ["NEFT / RTGS", "UPI", "Card auto-debit", "Cheque"], hint: "Captured for the bank reconciliation." },
    { kind: "choice", key: "tds", label: "TDS deduction?", options: ["Not applicable", "194C — contractor 1%", "194J — professional 10%"], hint: "Deduct TDS at source if the section applies." },
  ],
  journal: [
    { kind: "confirm", key: "debit", label: "Debit ledger", value: "Depreciation Expense", hint: "The account to debit." },
    { kind: "confirm", key: "credit", label: "Credit ledger", value: "Accumulated Depreciation", hint: "The contra account to credit." },
    { kind: "confirm", key: "narration", label: "Narration", value: "May depreciation · WDV method", hint: "Why this adjustment was made." },
  ],
  contra: [
    { kind: "choice", key: "from", label: "Move from?", options: ["HDFC Bank — Current", "ICICI Bank — Current", "Cash"], hint: "Source own-account." },
    { kind: "choice", key: "to", label: "Move to?", options: ["ICICI Bank — Current", "HDFC Bank — Current", "Cash"], hint: "Destination own-account." },
    { kind: "confirm", key: "amount", label: "Amount", value: "₹2,00,000", hint: "Same-PAN transfer — no GST." },
    { kind: "choice", key: "mode", label: "Mode?", options: ["Bank transfer", "Cheque", "Cash deposit"], hint: "How the funds moved." },
  ],
};

/* A representative balanced voucher per type — the same demo grammar
   the preview pane uses. amount = sum of debits. */
const VOUCHER_SAMPLE: Record<
  CoreVoucherType,
  { title: string; why: string; party: string; voucherNo: string; impact: LedgerImpact[] }
> = {
  sales: {
    title: "Sales voucher · Nykaa E-Retail",
    why: "Tax invoice SV/26-27/0042 · 3 SKUs · intra-state CGST+SGST 18%",
    party: "Nykaa E-Retail Pvt Ltd",
    voucherNo: "SV/26-27/0042",
    impact: [
      { ledger: "Nykaa E-Retail Pvt Ltd (Debtors)", debit: 533360 },
      { ledger: "Sales — D2C", credit: 452000 },
      { ledger: "Output CGST 9%", credit: 40680 },
      { ledger: "Output SGST 9%", credit: 40680 },
    ],
  },
  purchase: {
    title: "Purchase voucher · Patel Traders",
    why: "Bill INV-2026-04-122 · ITC eligible · GSTIN matched",
    party: "Patel Traders Pvt Ltd",
    voucherNo: "PV/26-27/0118",
    impact: [
      { ledger: "Purchases — Raw Material", debit: 1050848 },
      { ledger: "Input CGST 9%", debit: 94576 },
      { ledger: "Input SGST 9%", debit: 94576 },
      { ledger: "Patel Traders Pvt Ltd (Creditors)", credit: 1240000 },
    ],
  },
  receipt: {
    title: "Receipt voucher · Nykaa E-Retail",
    why: "Against INV-1204 · UTR matched on the HDFC feed",
    party: "Nykaa E-Retail Pvt Ltd",
    voucherNo: "RV/26-27/0204",
    impact: [
      { ledger: "HDFC Bank", debit: 482000 },
      { ledger: "Nykaa E-Retail (Debtors)", credit: 482000 },
    ],
  },
  payment: {
    title: "Payment voucher · Klaviyo",
    why: "May subscription · card auto-debit",
    party: "Klaviyo Inc",
    voucherNo: "PMT/26-27/0091",
    impact: [
      { ledger: "Software Subscription", debit: 84000 },
      { ledger: "HDFC Bank", credit: 84000 },
    ],
  },
  journal: {
    title: "Journal voucher · Depreciation",
    why: "May depreciation · WDV method · non-cash",
    party: "Depreciation Expense",
    voucherNo: "JV/26-27/0042",
    impact: [
      { ledger: "Depreciation Expense", debit: 150000 },
      { ledger: "Accumulated Depreciation", credit: 150000 },
    ],
  },
  contra: {
    title: "Contra voucher · HDFC → ICICI",
    why: "Own-account fund transfer · same PAN · no GST",
    party: "ICICI Bank — Current",
    voucherNo: "CN/26-27/0033",
    impact: [
      { ledger: "ICICI Bank — Current", debit: 200000 },
      { ledger: "HDFC Bank — Current", credit: 200000 },
    ],
  },
};

const TYPE_LABEL: Record<CoreVoucherType, string> = {
  sales: "sales invoice",
  purchase: "purchase voucher",
  receipt: "receipt voucher",
  payment: "payment voucher",
  journal: "journal voucher",
  contra: "contra voucher",
};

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
  const { type } = spec;
  const questions = ENTRY_INTAKE_QUESTIONS[type];
  const sample = VOUCHER_SAMPLE[type];
  const isSales = type === "sales";

  const [state, setState] = useState<State>("confirm");
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});

  const total = questions.length;
  const isSummary = step >= total;
  const q = !isSummary ? questions[step] : null;

  const beginDraft = () => {
    setState("drafting");
    window.setTimeout(() => setState("done"), 900);
  };

  const stage = () => {
    const amount = sample.impact.reduce((s, l) => s + (l.debit ?? 0), 0);
    const approver = requiredApproverForAmount(amount);
    const now = new Date().toISOString();
    addPendingEntry({
      id: `e-chatv-${Date.now()}`,
      type,
      state: "pending",
      amount,
      partyName: sample.party,
      particulars: sample.why,
      createdBy: "Riko · agent",
      createdByRole: "junior-accounts",
      createdAt: now,
      source: "chat",
      date: now,
      ledgerImpact: sample.impact,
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
    toast(`Posted ${sample.voucherNo} to Entries · awaiting ${approverLabel(approver)} review`);
  };

  /* ── Container ─────────────────────────────────────────────── */
  return (
    <div
      className="rounded-lg overflow-hidden w-full"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      {/* Header */}
      <div className="px-4 py-2.5 flex items-center gap-2" style={{ borderBottom: "1px solid var(--border)" }}>
        {isSales ? (
          <ReceiptText size={14} style={{ color: "var(--green)" }} />
        ) : (
          <FileText size={14} style={{ color: "var(--green)" }} />
        )}
        <span className="text-[12px] font-bold capitalize" style={{ color: "var(--text-1)" }}>
          {TYPE_LABEL[type]}
        </span>
        <span
          className="text-[9px] uppercase tracking-wider font-bold ml-auto px-1.5 py-0.5 rounded-full"
          style={{ color: "var(--text-4)", background: "var(--bg-hover)" }}
        >
          {state === "done" ? "Drafted" : state === "drafting" ? "Drafting" : "Confirm"}
        </span>
      </div>

      <div className="px-4 py-3">
        {/* ── CONFIRM: paginated per-type questions ─────────────── */}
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

            {/* Progress */}
            <div className="h-0.5 rounded mb-3" style={{ background: "var(--border)" }}>
              <div
                style={{
                  height: "100%",
                  width: `${(Math.min(step, total) / total) * 100}%`,
                  background: "var(--green)",
                  transition: "width 200ms",
                }}
              />
            </div>

            {q ? (
              <div>
                <p className="text-[12.5px] font-semibold mb-0.5" style={{ color: "var(--text-1)" }}>
                  {q.label}
                </p>
                {q.hint && (
                  <p className="text-[10.5px] mb-2 leading-snug" style={{ color: "var(--text-3)" }}>
                    {q.hint}
                  </p>
                )}
                {q.kind === "confirm" ? (
                  <div
                    className="rounded-md px-3 py-2 text-[12px]"
                    style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)", color: "var(--text-2)" }}
                  >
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
              /* Summary step */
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

        {/* ── DONE: type-appropriate output ─────────────────────── */}
        {state === "done" && (
          <div className="flex flex-col gap-2">
            <p className="text-[11.5px] leading-snug" style={{ color: "var(--text-2)" }}>
              {isSales
                ? "Drafted your tax invoice. Open it as a document, or post the matching Sales voucher to Entries for review."
                : `Drafted the ${TYPE_LABEL[type]} with a balanced Dr / Cr. Post it to Entries and the right approver reviews before it touches Tally.`}
            </p>

            {isSales && (
              <button
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent("riko:open-deliverable", {
                      detail: { jobId: "job-026", deliverableKey: "sales_invoice" },
                    }),
                  )
                }
                className="flex items-center gap-1.5 text-[11.5px] font-semibold px-3 py-1.5 rounded-md cursor-pointer self-start"
                style={{ background: "var(--bg-surface)", border: "1px solid var(--green)", color: "var(--green)" }}
              >
                <ReceiptText size={13} /> Open invoice
              </button>
            )}

            <ReasoningEntryCard
              title={sample.title}
              why={sample.why}
              impact={sample.impact}
              voucherNo={sample.voucherNo}
              canPost
              onPost={stage}
              defaultOpen={!isSales}
            />
          </div>
        )}
      </div>
    </div>
  );
}
