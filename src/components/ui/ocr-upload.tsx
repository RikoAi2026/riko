"use client";

/* ═══════════════════════════════════════════════════════════════
   OcrUpload — drop a bill / invoice / transaction document → run
   the REAL riko-ocr-dev pipeline (presign → S3 → Textract) →
   review the extracted fields with confidence badges → stage a
   pending voucher in the Entries approval queue (maker ≠ checker).

   The same component serves two surfaces:
     • Entries  → draftKind="purchase"  (a vendor bill)
     • Bank rec → draftKind="receipt"|"payment" (a single advice/slip)

   When the live OCR backend isn't configured (the Vercel mock build),
   it falls back to a clearly-labelled SAMPLE extraction so the flow
   still demos end to end. Nothing is written to Tally — the staged
   entry sits "pending" until the right person approves and posts.
   ═══════════════════════════════════════════════════════════════ */

import { useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ArrowLeft,
  Upload,
  Camera,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Building2,
  ScanLine,
  FileText,
} from "lucide-react";
import {
  presignAndUpload,
  pollOcrStatus,
  type OcrStatus,
} from "@/lib/ocr-live";
import {
  ocrToPurchaseEntry,
  ocrToBankEntry,
  sampleOcrStatus,
  type OcrDraftResult,
} from "@/lib/ocr-to-entry";
import { resolveLiveCompany } from "@/lib/founder-briefing-live";
import { useRbac } from "@/lib/rbac-context";
import type { Entry } from "@/lib/data";

type Stage = "idle" | "scanning" | "review" | "submitted" | "error";
type DraftKind = "purchase" | "receipt" | "payment";

const CCY: Record<string, string> = { INR: "₹", USD: "$", EUR: "€", GBP: "£", AED: "د.إ" };
function fmtAmt(v: string | null | undefined, currency?: string | null): string {
  if (v === null || v === undefined || v === "") return "—";
  const n = Number(String(v).replace(/[^0-9.\-]/g, ""));
  if (isNaN(n)) return String(v);
  const sym = CCY[(currency ?? "INR").toUpperCase()] ?? "₹";
  return `${sym}${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

const APPROVER_LABEL: Record<Entry["requiredApprover"], string> = {
  any: "any approver",
  accounts: "Accounts",
  "accounts-head": "Accounts Head",
  admin: "Admin",
};

export function OcrUpload({
  onClose,
  title = "Upload bill or invoice",
  subtitle = "Drop a PDF or photo. Riko reads the fields, drafts the voucher, and routes it to the right approver.",
  backLabel = "Back to Entries",
  draftKind = "purchase",
  bankLedger,
  onDraft,
}: {
  onClose: () => void;
  title?: string;
  subtitle?: string;
  backLabel?: string;
  draftKind?: DraftKind;
  bankLedger?: string;
  onDraft?: (entry: Entry) => void;
}) {
  const { role } = useRbac();
  const [stage, setStage] = useState<Stage>("idle");
  const [status, setStatus] = useState<OcrStatus | null>(null);
  const [isSample, setIsSample] = useState(false);
  const [scanLabel, setScanLabel] = useState("Preparing upload…");
  const [errMsg, setErrMsg] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const showToast = (m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(null), 3000);
  };

  const fallbackSample = (note: string) => {
    setStatus(sampleOcrStatus());
    setIsSample(true);
    setStage("review");
    showToast(note);
  };

  const runOcr = async (file: File) => {
    setStage("scanning");
    setScanLabel("Preparing upload…");
    setErrMsg("");
    setIsSample(false);
    try {
      const company = await resolveLiveCompany();
      if (!company) {
        fallbackSample("Live OCR runs on the connected environment — showing a sample extraction.");
        return;
      }
      const docId = await presignAndUpload(company.id, file, (p) =>
        setScanLabel(p === "presigning" ? "Securing an upload slot…" : "Uploading to document storage…"),
      );
      setScanLabel("Reading the document (Textract)…");
      const st = await pollOcrStatus(docId, (s) => {
        if (s.document.processing_status === "processing") setScanLabel("Extracting fields and line items…");
      });
      if (st.document.processing_status === "failed") {
        setErrMsg(st.document.error ?? "extraction failed");
        setStage("error");
        return;
      }
      setStatus(st);
      setIsSample(false);
      setStage("review");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "scan failed";
      if (/not configured|presign failed|live mode|503|not supported/i.test(msg)) {
        fallbackSample("Live OCR isn't configured on this build — showing a sample extraction.");
      } else {
        setErrMsg(msg);
        setStage("error");
      }
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void runOcr(file);
  };

  /* Build the draft Entry from the current extraction (real or sample). */
  const buildDraft = (): OcrDraftResult => {
    if (!status) return { ok: false, reason: "Nothing extracted yet." };
    return draftKind === "purchase"
      ? ocrToPurchaseEntry(status, { createdByRole: role, fileName: status.document.file_name ?? undefined })
      : ocrToBankEntry(status, {
          createdByRole: role,
          fileName: status.document.file_name ?? undefined,
          direction: draftKind,
          bankLedger,
        });
  };
  const draftPreview = stage === "review" ? buildDraft() : null;

  const handleSubmit = () => {
    const res = buildDraft();
    if (!res.ok || !res.entry) {
      showToast(res.reason ?? "Couldn't draft this automatically — open it in Entries.");
      return;
    }
    onDraft?.(res.entry);
    setStage("submitted");
  };

  const d = status?.financeDocument ?? null;
  const conf = status?.document.confidence_score ? Number(status.document.confidence_score) : null;
  const warnings = status?.document.normalized_json?.validation?.warnings ?? [];
  const duplicate = status?.document.normalized_json?.duplicate === true;

  const draftEntry = draftPreview?.entry;
  const draftVerb = draftKind === "purchase" ? "Purchase voucher" : draftKind === "receipt" ? "Receipt voucher" : "Payment voucher";

  return (
    <div className="max-w-4xl mx-auto space-y-4 relative">
      <div className="flex items-center gap-3">
        <button
          onClick={onClose}
          className="flex items-center gap-1.5 text-[12px] font-medium px-2.5 py-1.5 rounded-md cursor-pointer transition-opacity hover:opacity-80"
          style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", color: "var(--text-3)" }}
        >
          <ArrowLeft size={12} />
          {backLabel}
        </button>
      </div>

      <div>
        <h1 className="text-xl md:text-2xl font-bold" style={{ color: "var(--text-1)" }}>{title}</h1>
        <p className="text-[13px] mt-0.5" style={{ color: "var(--text-3)" }}>{subtitle}</p>
      </div>

      {stage === "idle" && (
        <>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            onClick={() => inputRef.current?.click()}
            className="rounded-lg p-10 text-center cursor-pointer transition-colors"
            style={{
              background: dragOver ? "color-mix(in srgb, var(--green) 10%, transparent)" : "var(--bg-surface)",
              border: `2px dashed ${dragOver ? "var(--green)" : "var(--border)"}`,
            }}
          >
            <input
              ref={inputRef}
              type="file"
              accept="application/pdf,image/png,image/jpeg"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void runOcr(f);
                e.target.value = "";
              }}
            />
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void runOcr(f);
                e.target.value = "";
              }}
            />
            <div className="w-14 h-14 rounded-lg mx-auto mb-3 flex items-center justify-center" style={{ background: "color-mix(in srgb, var(--green) 12%, transparent)" }}>
              <Upload size={22} style={{ color: "var(--green)" }} />
            </div>
            <p className="text-sm font-semibold mb-1" style={{ color: "var(--text-1)" }}>Drop a PDF or photo here</p>
            <p className="text-[12px] mb-3" style={{ color: "var(--text-3)" }}>Or click to browse · JPG · PNG · PDF · up to 10MB</p>
            <div className="flex items-center justify-center gap-2 flex-wrap">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  cameraRef.current?.click();
                }}
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-3 py-1.5 rounded-md cursor-pointer transition-opacity hover:opacity-80"
                style={{ background: "var(--bg-hover)", border: "1px solid var(--border)", color: "var(--text-2)" }}
              >
                <Camera size={12} /> Take a photo
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  fallbackSample("Showing a sample extraction.");
                }}
                className="text-[11px] font-semibold px-3 py-1.5 rounded-md cursor-pointer transition-opacity hover:opacity-80"
                style={{ background: "var(--bg-hover)", border: "1px solid var(--border)", color: "var(--text-2)" }}
              >
                Try with a sample
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Feature icon={<ScanLine size={16} style={{ color: "var(--blue)" }} />} title="Real Textract extraction" body="Party, document number, date, subtotal, tax and total — read straight off the document. Low-confidence fields are flagged." />
            <Feature icon={<Building2 size={16} style={{ color: "var(--purple)" }} />} title="Balanced voucher drafted" body="Riko books the Dr/Cr (Purchase + Input GST → vendor, or Bank ↔ party) so you only review and post." />
            <Feature icon={<Sparkles size={16} style={{ color: "var(--green)" }} />} title="Routes by value" body="Below ₹10K: any approver. ₹10K–₹1L: Accounts. ₹1L+: Accounts Head. Maker ≠ checker is enforced." />
          </div>
        </>
      )}

      {stage === "scanning" && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="rounded-lg p-8 text-center" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
          <motion.div animate={{ rotate: [0, 360] }} transition={{ duration: 1.4, repeat: Infinity, ease: "linear" }} className="w-14 h-14 rounded-full mx-auto mb-4" style={{ border: "3px solid color-mix(in srgb, var(--green) 20%, transparent)", borderTopColor: "var(--green)" }} />
          <p className="text-sm font-bold mb-1" style={{ color: "var(--text-1)" }}>{scanLabel}</p>
          <p className="text-[11px]" style={{ color: "var(--text-3)" }}>Live OCR pipeline · file goes straight to secure storage, never through the app server</p>
        </motion.div>
      )}

      {stage === "error" && (
        <div className="rounded-lg p-8 text-center" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
          <AlertTriangle size={22} style={{ color: "var(--red)", margin: "0 auto 8px" }} />
          <p className="text-sm font-bold mb-1" style={{ color: "var(--text-1)" }}>Couldn&apos;t read that document</p>
          <p className="text-[11px] mb-4" style={{ color: "var(--text-3)" }}>{errMsg}. Try a clearer copy.</p>
          <button onClick={() => setStage("idle")} className="text-[11px] font-semibold px-3 py-1.5 rounded-md cursor-pointer" style={{ background: "var(--bg-hover)", border: "1px solid var(--border)", color: "var(--text-2)" }}>Try another file</button>
        </div>
      )}

      {stage === "review" && status && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-3">
          <div className="flex items-start gap-3 px-4 py-3 rounded-md" style={{ background: "color-mix(in srgb, var(--green) 8%, transparent)", border: "1px solid color-mix(in srgb, var(--green) 25%, transparent)" }}>
            <Sparkles size={16} style={{ color: "var(--green)", flexShrink: 0, marginTop: 2 }} />
            <div className="flex-1">
              <p className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>
                Extracted from <span className="font-mono">{status.document.file_name ?? "document"}</span>
                {isSample && <span className="ml-2 text-[10px] font-bold px-1.5 py-0.5 rounded" style={{ background: "color-mix(in srgb, var(--yellow) 16%, transparent)", color: "#b45309" }}>SAMPLE</span>}
                {!isSample && <span className="ml-2 text-[10px] font-bold px-1.5 py-0.5 rounded" style={{ background: "color-mix(in srgb, var(--green) 14%, transparent)", color: "var(--green)" }}>LIVE</span>}
              </p>
              <p className="text-[11px] mt-0.5" style={{ color: "var(--text-3)" }}>
                {conf !== null ? `${(conf * 100).toFixed(0)}% extraction confidence. ` : ""}Review the fields, then stage the voucher for approval.
              </p>
            </div>
          </div>

          <div className="rounded-lg p-5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
            <h2 className="text-sm font-bold mb-3" style={{ color: "var(--text-1)" }}>Extracted fields</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <FieldRow label="Party" value={d?.counterparty_name ?? "—"} confidence={conf} />
              <FieldRow label="Document no." value={d?.document_number ?? "—"} confidence={conf} />
              <FieldRow label="Date" value={d?.document_date ?? "—"} confidence={conf} />
              <FieldRow label="Due date" value={d?.due_date ?? "—"} confidence={conf} />
              <FieldRow label="Subtotal" value={fmtAmt(d?.subtotal, d?.currency)} confidence={conf} mono />
              <FieldRow label="Tax" value={fmtAmt(d?.tax_amount, d?.currency)} confidence={conf} mono />
              <FieldRow label="Total" value={fmtAmt(d?.total_amount, d?.currency)} confidence={conf} mono />
            </div>

            {status.lineItems.length > 0 && (
              <>
                <h2 className="text-sm font-bold mt-5 mb-3" style={{ color: "var(--text-1)" }}>Line items</h2>
                <table className="w-full text-[12px]">
                  <thead>
                    <tr style={{ color: "var(--text-4)" }}>
                      <th className="text-left pb-2 font-medium">Description</th>
                      <th className="text-right pb-2 font-medium">Qty</th>
                      <th className="text-right pb-2 font-medium">Rate</th>
                      <th className="text-right pb-2 font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {status.lineItems.slice(0, 12).map((li, i) => (
                      <tr key={i} style={{ borderTop: "1px solid var(--border)" }}>
                        <td className="py-2 flex items-center gap-1.5" style={{ color: "var(--text-1)" }}>
                          <FileText size={11} style={{ color: "var(--text-4)", flexShrink: 0 }} />
                          {li.description ?? "item"}
                        </td>
                        <td className="py-2 text-right tabular-nums" style={{ color: "var(--text-2)" }}>{li.quantity ?? "—"}</td>
                        <td className="py-2 text-right tabular-nums" style={{ color: "var(--text-2)", fontFamily: "'Space Grotesk', sans-serif" }}>{fmtAmt(li.unit_price, d?.currency)}</td>
                        <td className="py-2 text-right tabular-nums font-semibold" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>{fmtAmt(li.total_amount, d?.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}

            {(warnings.length > 0 || duplicate) && (
              <div className="mt-3 space-y-1">
                {duplicate && <p className="text-[10px] font-semibold" style={{ color: "#b45309" }}>⚠ Possible duplicate — a similar document already exists.</p>}
                {warnings.slice(0, 3).map((w, i) => <p key={i} className="text-[10px]" style={{ color: "#b45309" }}>⚠ {w}</p>)}
              </div>
            )}

            {/* Draft preview */}
            <div className="mt-5 pt-5" style={{ borderTop: "1px solid var(--border)" }}>
              <p className="text-[10px] uppercase tracking-wider font-medium mb-1" style={{ color: "var(--text-4)" }}>Riko will draft</p>
              {draftEntry ? (
                <>
                  <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>
                    {draftVerb} → {draftEntry.partyName} → {fmtAmt(String(draftEntry.amount), d?.currency)}
                  </p>
                  <p className="text-[11px] mt-1" style={{ color: "var(--text-3)" }}>
                    Routes to <strong>{APPROVER_LABEL[draftEntry.requiredApprover]}</strong> for approval · maker ≠ checker enforced. Nothing posts to Tally until approved.
                  </p>
                </>
              ) : (
                <p className="text-[12px]" style={{ color: "#b45309" }}>{draftPreview?.reason ?? "Couldn't draft automatically — open in Entries to complete."}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 justify-end">
            <button onClick={() => setStage("idle")} className="text-xs font-semibold px-3 py-2 rounded-lg cursor-pointer" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", color: "var(--text-2)" }}>Discard</button>
            <button
              onClick={handleSubmit}
              disabled={!draftEntry}
              className="flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg cursor-pointer"
              style={{ background: draftEntry ? "var(--green)" : "var(--bg-hover)", color: draftEntry ? "white" : "var(--text-4)", opacity: draftEntry ? 1 : 0.7 }}
            >
              <CheckCircle2 size={12} />
              Stage for approval
            </button>
          </div>
        </motion.div>
      )}

      {stage === "submitted" && (
        <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} className="rounded-lg p-10 text-center" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
          <div className="w-14 h-14 rounded-full mx-auto mb-3 flex items-center justify-center" style={{ background: "color-mix(in srgb, var(--green) 18%, transparent)" }}>
            <CheckCircle2 size={24} style={{ color: "var(--green)" }} />
          </div>
          <p className="text-sm font-bold" style={{ color: "var(--text-1)" }}>Staged for approval</p>
          <p className="text-[11px] mt-1" style={{ color: "var(--text-3)" }}>
            {draftEntry ? <>It&apos;s in the Entries queue as &quot;Pending&quot; for <strong>{APPROVER_LABEL[draftEntry.requiredApprover]}</strong>. Nothing is in Tally yet.</> : "It's in your Entries queue as Pending."}
          </p>
          <button onClick={() => { setStage("idle"); setStatus(null); }} className="mt-4 text-[11px] font-semibold px-3 py-1.5 rounded-md cursor-pointer" style={{ background: "var(--bg-hover)", border: "1px solid var(--border)", color: "var(--text-2)" }}>Scan another</button>
        </motion.div>
      )}

      <AnimatePresence>
        {toast && (
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 20 }} className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-[60] px-4 py-2.5 rounded-lg flex items-center gap-2 max-w-[92vw]" style={{ background: "var(--bg-elevated, #1f2937)", color: "white", boxShadow: "0 6px 20px rgba(0,0,0,0.25)" }}>
            <Sparkles size={14} />
            <span className="text-[13px] font-semibold">{toast}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ── Confidence chip: ≥90% green, 78-89% yellow, <78% red ── */
function ConfidenceChip({ conf }: { conf: number | null }) {
  if (conf === null) return null;
  const pct = Math.round(conf * 100);
  const color = conf >= 0.9 ? "var(--green)" : conf >= 0.78 ? "var(--yellow)" : "var(--red)";
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded tabular-nums" style={{ background: `color-mix(in srgb, ${color} 12%, transparent)`, color }}>
      {pct}%
    </span>
  );
}

function FieldRow({ label, value, confidence, mono }: { label: string; value: string; confidence: number | null; mono?: boolean }) {
  const needsReview = confidence !== null && confidence < 0.85;
  return (
    <div className="rounded-lg px-3 py-2" style={{ background: needsReview ? "color-mix(in srgb, var(--yellow) 8%, transparent)" : "var(--bg-hover)", border: needsReview ? "1px solid color-mix(in srgb, var(--yellow) 30%, transparent)" : "1px solid var(--border)" }}>
      <div className="flex items-center justify-between gap-2 mb-0.5">
        <p className="text-[10px] uppercase tracking-wider font-medium" style={{ color: "var(--text-4)" }}>{label}</p>
        <ConfidenceChip conf={confidence} />
      </div>
      <p className="text-[13px] font-semibold truncate" style={{ color: "var(--text-1)", fontFamily: mono ? "'Space Grotesk', sans-serif" : undefined }}>{value}</p>
      {needsReview && <p className="text-[10px] mt-0.5 flex items-center gap-1" style={{ color: "var(--yellow)" }}><AlertTriangle size={9} /> Low confidence — please verify</p>}
    </div>
  );
}

function Feature({ icon, title, body }: { icon: React.ReactNode; title: string; body: string }) {
  return (
    <div className="rounded-md p-4" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <div className="mb-2">{icon}</div>
      <p className="text-[12px] font-bold mb-1" style={{ color: "var(--text-1)" }}>{title}</p>
      <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>{body}</p>
    </div>
  );
}
