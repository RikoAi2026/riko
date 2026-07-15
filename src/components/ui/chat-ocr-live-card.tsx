"use client";

/* ═══════════════════════════════════════════════════════════════
   ChatOcrLiveCard — live document scan inside the chat thread.

   Reuses the standalone riko-ocr-dev pipeline (the same one behind
   /debug/ocr): presign → S3 upload → Textract → review the extracted
   fields inline → confirm/reject → optionally save a structured
   summary to THIS customer's knowledge base (the original file
   already lives in S3 from the upload).

   The File object can't survive in persisted chat state, so the
   sender stashes it in a module map keyed by message id; on a page
   reload the card degrades to a "re-attach" notice.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useRef, useState } from "react";
import { BookOpen, Check, FilePlus2, FileText, ScanLine, X } from "lucide-react";
import {
  presignAndUpload,
  pollOcrStatus,
  confirmOcr,
  type OcrStatus,
} from "@/lib/ocr-live";
import { saveToCustomerKb } from "@/lib/riko-brain";
import { resolveLiveCompany } from "@/lib/founder-briefing-live";
import { ocrToPurchaseEntry } from "@/lib/ocr-to-entry";
import { addPendingEntry } from "@/lib/use-pending-entries";
import { useRbac } from "@/lib/rbac-context";

/* ---------- File stash (module-level, non-persistent by design) ---------- */

const _ocrFiles = new Map<string, File>();

export function stashOcrFile(messageId: string, file: File): void {
  _ocrFiles.set(messageId, file);
}

function takeOcrFile(messageId: string): File | undefined {
  const f = _ocrFiles.get(messageId);
  _ocrFiles.delete(messageId);
  return f;
}

/* ---------- formatting ---------- */

const CCY: Record<string, string> = { INR: "₹", USD: "$", EUR: "€", GBP: "£", AED: "د.إ" };

function fmtAmt(v: string | null, currency: string | null): string {
  if (v === null || v === "") return "—";
  const n = Number(v);
  if (isNaN(n)) return String(v);
  const sym = CCY[(currency ?? "").toUpperCase()] ?? (currency ? `${currency} ` : "₹");
  return `${sym}${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Structured plain-text summary of the extraction — this is what gets
 *  embedded into the customer KB (facts only, no model prose). */
function kbSummary(s: OcrStatus): { title: string; text: string } {
  const d = s.financeDocument;
  const vendor = d?.counterparty_name ?? "Unknown party";
  const date = d?.document_date ?? "unknown date";
  const docType = s.document.document_type ?? "document";
  const title = `Document: ${vendor} ${docType} ${date}`.slice(0, 180);
  const lines = [
    `Scanned ${docType} from ${vendor}, dated ${date}.`,
    d?.document_number ? `Document number ${d.document_number}.` : "",
    d?.total_amount ? `Total ${fmtAmt(d.total_amount, d?.currency ?? null)} (subtotal ${fmtAmt(d?.subtotal ?? null, d?.currency ?? null)}, tax ${fmtAmt(d?.tax_amount ?? null, d?.currency ?? null)}).` : "",
    d?.due_date ? `Due ${d.due_date}.` : "",
    d?.payment_terms ? `Payment terms: ${d.payment_terms}.` : "",
    s.lineItems.length
      ? `Line items: ${s.lineItems
          .map((li) => `${li.description ?? "item"} (qty ${li.quantity ?? "?"} @ ${fmtAmt(li.unit_price, d?.currency ?? null)} = ${fmtAmt(li.total_amount, d?.currency ?? null)})`)
          .join("; ")}.`
      : "",
    `Source file kept in document storage (id ${s.document.id}).`,
  ].filter(Boolean);
  return { title, text: lines.join(" ") };
}

/* ---------- the card ---------- */

type Phase =
  | { kind: "missing" }
  | { kind: "working"; label: string }
  | { kind: "review"; status: OcrStatus }
  | { kind: "done"; status: OcrStatus; action: "confirm" | "reject"; savedToKb: boolean }
  | { kind: "error"; message: string };

/** Snapshot of the extracted fields the parent chat can persist onto the
 *  message so a page reload keeps the extract, and riko-brain can inject
 *  it into the current session's context (see plan §MVP-1). Kept small. */
export interface OcrExtractSnapshot {
  documentId: string;
  finance: {
    counterpartyName: string | null;
    documentNumber: string | null;
    documentDate: string | null;
    dueDate: string | null;
    currency: string | null;
    subtotal: string | null;
    taxAmount: string | null;
    totalAmount: string | null;
  };
  lineItems: Array<{
    description: string | null;
    quantity: string | null;
    unitPrice: string | null;
    totalAmount: string | null;
  }>;
  extractedAt: number;
}

export default function ChatOcrLiveCard({
  messageId,
  fileName,
  conversationId,
  onExtracted,
}: {
  messageId: string;
  fileName: string;
  /** Chat session id this upload belongs to. Persisted server-side so the
   *  brain surfaces this attachment only in the current session's context
   *  (see plan §MVP-1 / file-upload feature). Null if the card was opened
   *  from a flow that has no chat session (currently: never — chat always
   *  has an activeConvoId, but keeping the prop optional for future
   *  non-chat callers). */
  conversationId?: string | null;
  /** Fires once when Textract finishes so the parent can persist the extract
   *  into the message state (see chat.tsx ChatMessage.ocrExtract). */
  onExtracted?: (snapshot: OcrExtractSnapshot) => void;
}) {
  const { role } = useRbac();
  const [phase, setPhase] = useState<Phase>({ kind: "working", label: "Preparing upload…" });
  const [savingKb, setSavingKb] = useState(false);
  const [drafted, setDrafted] = useState(false);
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const file = takeOcrFile(messageId);
    if (!file) {
      setPhase({ kind: "missing" });
      return;
    }
    (async () => {
      try {
        const company = await resolveLiveCompany();
        if (!company) throw new Error("live mode not connected");
        const docId = await presignAndUpload(
          company.id,
          file,
          (p) => setPhase({
            kind: "working",
            label: p === "presigning" ? "Securing an upload slot…" : "Uploading to document storage…",
          }),
          { companyId: company.id, conversationId: conversationId ?? null },
        );
        setPhase({ kind: "working", label: "Reading the document (Textract)…" });
        const status = await pollOcrStatus(docId, (s) => {
          const st = s.document.processing_status;
          if (st === "processing") setPhase({ kind: "working", label: "Extracting fields and line items…" });
        });
        if (status.document.processing_status === "failed") {
          throw new Error(status.document.error ?? "extraction failed");
        }
        setPhase({ kind: "review", status });
        // Snapshot the extract onto the parent message so a page reload keeps it
        // and riko-brain can inject it into THIS session's context.
        if (onExtracted && status.financeDocument) {
          const f = status.financeDocument;
          onExtracted({
            documentId: status.document.id,
            finance: {
              counterpartyName: f.counterparty_name,
              documentNumber: f.document_number,
              documentDate: f.document_date,
              dueDate: f.due_date,
              currency: f.currency,
              subtotal: f.subtotal,
              taxAmount: f.tax_amount,
              totalAmount: f.total_amount,
            },
            // cap at 20 line items — enough for chat context, keeps localStorage small
            lineItems: status.lineItems.slice(0, 20).map((li) => ({
              description: li.description,
              quantity: li.quantity,
              unitPrice: li.unit_price,
              totalAmount: li.total_amount,
            })),
            extractedAt: Date.now(),
          });
        }
      } catch (e) {
        setPhase({ kind: "error", message: e instanceof Error ? e.message : "scan failed" });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messageId]);

  const decide = async (status: OcrStatus, action: "confirm" | "reject") => {
    try {
      await confirmOcr(status.document.id, action);
    } catch {
      /* the decision still shows locally; the queue row records the failure */
    }
    setPhase({ kind: "done", status, action, savedToKb: false });
  };

  /* Stage the extraction as a pending PURCHASE voucher in the Entries
     queue, routed to the right approver (maker ≠ checker). Refuses
     to draft if the vendor/total weren't read — no garbage voucher. */
  const draftEntry = (status: OcrStatus) => {
    const res = ocrToPurchaseEntry(status, { createdByRole: role, fileName });
    if (!res.ok || !res.entry) {
      window.dispatchEvent(new CustomEvent("riko:toast", { detail: res.reason ?? "Couldn't draft — open Entries to finish it." }));
      return;
    }
    addPendingEntry(res.entry);
    setDrafted(true);
    window.dispatchEvent(
      new CustomEvent("riko:toast", {
        detail: `Drafted a purchase voucher · ₹${res.entry.amount.toLocaleString("en-IN")} · in your Entries queue for review`,
      }),
    );
  };

  const saveKb = async (status: OcrStatus) => {
    setSavingKb(true);
    const { title, text } = kbSummary(status);
    const ok = await saveToCustomerKb(title, text);
    setSavingKb(false);
    if (ok) setPhase({ kind: "done", status, action: "confirm", savedToKb: true });
    else window.dispatchEvent(new CustomEvent("riko:toast", { detail: "Couldn't save to your knowledge base — try again" }));
  };

  const shell = (children: React.ReactNode) => (
    <div className="rounded-xl overflow-hidden" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <div className="flex items-center gap-2 px-4 py-2.5" style={{ borderBottom: "1px solid var(--border)" }}>
        <ScanLine size={14} style={{ color: "var(--green)" }} />
        <p className="text-[12px] font-bold flex-1 truncate" style={{ color: "var(--text-1)" }}>
          Live document scan · {fileName}
        </p>
        <span className="text-[12px] font-bold px-1.5 py-0.5 rounded" style={{ background: "color-mix(in srgb, var(--green) 14%, transparent)", color: "var(--green)" }}>
          LIVE
        </span>
      </div>
      <div className="px-4 py-3">{children}</div>
    </div>
  );

  if (phase.kind === "missing") {
    return shell(
      <p className="text-[12px]" style={{ color: "var(--text-2)" }}>
        This attachment didn't survive the page reload. Attach the file again from the + menu to scan it.
      </p>,
    );
  }

  if (phase.kind === "error") {
    return shell(
      <p className="text-[12px]" style={{ color: "var(--text-2)" }}>
        Scan failed: {phase.message}. The file was not processed — try again or use a clearer copy.
      </p>,
    );
  }

  if (phase.kind === "working") {
    return shell(
      <div className="flex items-center gap-2.5">
        <span className="inline-block w-3.5 h-3.5 rounded-full border-2 border-t-transparent animate-spin" style={{ borderColor: "var(--green)", borderTopColor: "transparent" }} />
        <p className="text-[12px] font-medium" style={{ color: "var(--text-2)" }}>{phase.label}</p>
      </div>,
    );
  }

  const status = phase.status;
  const d = status.financeDocument;
  const conf = status.document.confidence_score ? Number(status.document.confidence_score) : null;
  const warnings = status.document.normalized_json?.validation?.warnings ?? [];
  const duplicate = status.document.normalized_json?.duplicate === true;

  const fields: { label: string; value: string }[] = [
    { label: "Party", value: d?.counterparty_name ?? "—" },
    { label: "Type", value: status.document.document_type ?? "—" },
    { label: "Number", value: d?.document_number ?? "—" },
    { label: "Date", value: d?.document_date ?? "—" },
    { label: "Subtotal", value: fmtAmt(d?.subtotal ?? null, d?.currency ?? null) },
    { label: "Tax", value: fmtAmt(d?.tax_amount ?? null, d?.currency ?? null) },
    { label: "Total", value: fmtAmt(d?.total_amount ?? null, d?.currency ?? null) },
  ];

  const body = (
    <>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2">
        {fields.map((f) => (
          <div key={f.label}>
            <p className="text-[12px] font-bold uppercase tracking-wide" style={{ color: "var(--text-3)" }}>{f.label}</p>
            <p className="text-[12px] font-semibold truncate tabular-nums" style={{ color: "var(--text-1)" }}>{f.value}</p>
          </div>
        ))}
      </div>

      {status.lineItems.length > 0 && (
        <div className="mt-3 rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)" }}>
          {status.lineItems.slice(0, 6).map((li, i) => (
            <div key={i} className="flex items-center gap-2 px-2.5 py-1.5 text-[12px]" style={{ borderBottom: i < Math.min(status.lineItems.length, 6) - 1 ? "1px solid var(--border)" : "none" }}>
              <FileText size={11} style={{ color: "var(--text-3)", flexShrink: 0 }} />
              <span className="flex-1 min-w-0 truncate" style={{ color: "var(--text-1)" }}>{li.description ?? "item"}</span>
              <span className="tabular-nums whitespace-nowrap" style={{ color: "var(--text-2)" }}>
                {li.quantity ?? "?"} × {fmtAmt(li.unit_price, d?.currency ?? null)} = {fmtAmt(li.total_amount, d?.currency ?? null)}
              </span>
            </div>
          ))}
        </div>
      )}

      {(warnings.length > 0 || duplicate || conf !== null) && (
        <div className="mt-2.5 space-y-1">
          {conf !== null && (
            <p className="text-[12px] font-semibold" style={{ color: conf >= 0.85 ? "var(--green)" : "#b45309" }}>
              Extraction confidence {(conf * 100).toFixed(0)}%{conf < 0.85 ? " · routed to the review queue" : ""}
            </p>
          )}
          {duplicate && (
            <p className="text-[12px] font-semibold" style={{ color: "#b45309" }}>Possible duplicate — a similar document already exists.</p>
          )}
          {warnings.slice(0, 3).map((w, i) => (
            <p key={i} className="text-[12px]" style={{ color: "#b45309" }}>⚠ {w}</p>
          ))}
        </div>
      )}
    </>
  );

  if (phase.kind === "review") {
    return shell(
      <>
        {body}
        <div className="flex items-center gap-2 mt-3 flex-wrap">
          <button
            onClick={() => decide(status, "confirm")}
            className="inline-flex items-center gap-1.5 text-[12px] font-bold px-3 py-1.5 rounded-lg cursor-pointer"
            style={{ background: "var(--green)", color: "#fff" }}
          >
            <Check size={12} /> Looks right
          </button>
          {!drafted ? (
            <button
              onClick={() => draftEntry(status)}
              className="inline-flex items-center gap-1.5 text-[12px] font-semibold px-3 py-1.5 rounded-lg cursor-pointer"
              style={{ background: "var(--bg-primary)", color: "var(--text-1)", border: "1px solid var(--border)" }}
            >
              <FilePlus2 size={12} /> Create draft entry
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 text-[12px] font-bold" style={{ color: "var(--green)" }}>
              <FilePlus2 size={10} /> Drafted · in your Entries queue
            </span>
          )}
          <button
            onClick={() => decide(status, "reject")}
            className="inline-flex items-center gap-1.5 text-[12px] font-semibold px-3 py-1.5 rounded-lg cursor-pointer"
            style={{ background: "var(--bg-primary)", color: "var(--text-2)", border: "1px solid var(--border)" }}
          >
            <X size={12} /> Reject
          </button>
        </div>
        <p className="text-[12px] mt-1.5" style={{ color: "var(--text-3)" }}>
          “Create draft entry” stages a purchase voucher for approval — nothing posts to Tally until a checker approves it.
        </p>
      </>,
    );
  }

  /* done */
  return shell(
    <>
      {body}
      <div className="flex items-center gap-2 mt-3 flex-wrap">
        <span
          className="inline-flex items-center gap-1 text-[12px] font-bold px-2 py-0.5 rounded-full"
          style={
            phase.action === "confirm"
              ? { background: "color-mix(in srgb, var(--green) 14%, transparent)", color: "var(--green)" }
              : { background: "color-mix(in srgb, #dc2626 12%, transparent)", color: "#b91c1c" }
          }
        >
          {phase.action === "confirm" ? "Confirmed" : "Rejected"}
        </span>
        {phase.action === "confirm" && !drafted && (
          <button
            onClick={() => draftEntry(status)}
            className="inline-flex items-center gap-1.5 text-[12px] font-semibold px-3 py-1.5 rounded-lg cursor-pointer"
            style={{ background: "var(--green)", color: "#fff" }}
          >
            <FilePlus2 size={12} /> Create draft entry
          </button>
        )}
        {drafted && (
          <span className="inline-flex items-center gap-1 text-[12px] font-bold" style={{ color: "var(--green)" }}>
            <FilePlus2 size={10} /> Drafted · in your Entries queue
          </span>
        )}
        {phase.action === "confirm" && !phase.savedToKb && (
          <button
            onClick={() => saveKb(status)}
            disabled={savingKb}
            className="inline-flex items-center gap-1.5 text-[12px] font-semibold px-3 py-1.5 rounded-lg cursor-pointer"
            style={{ background: "var(--bg-primary)", color: "var(--text-1)", border: "1px solid var(--border)", opacity: savingKb ? 0.6 : 1 }}
          >
            <BookOpen size={12} /> {savingKb ? "Saving…" : "Save to my knowledge base"}
          </button>
        )}
        {phase.savedToKb && (
          <span className="inline-flex items-center gap-1 text-[12px] font-bold" style={{ color: "var(--green)" }}>
            <BookOpen size={10} /> Saved to your knowledge base — I'll remember this document
          </span>
        )}
      </div>
    </>,
  );
}
