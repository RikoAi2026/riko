"use client";

/* ═══════════════════════════════════════════════════════════════
   /debug/ocr — STANDALONE test surface for the riko-ocr-dev pipeline
   (hidden route, like /debug/validate). Exercises the full chain the
   chat module will eventually use, WITHOUT touching the chat module:

   pick file → presign (proxy) → PUT direct to S3 → S3 event →
   Lambda → Textract AnalyzeExpense → classify/validate → draft on
   dev RDS → this page polls → extracted fields → Confirm / Reject.

   Optional ?cid=NN pins the tenant (defaults to the live company).
   ═══════════════════════════════════════════════════════════════ */

import { Suspense, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  presignAndUpload,
  pollOcrStatus,
  confirmOcr,
  type OcrStatus,
} from "@/lib/ocr-live";
import { useLiveCompany } from "@/lib/live-data";

type Phase =
  | "idle"
  | "presigning"
  | "uploading"
  | "processing"
  | "done"
  | "finalized"
  | "error";

const inr = (v: string | null) =>
  v === null || v === "" ? "—" : "₹" + Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 });

function OcrDebugInner() {
  const params = useSearchParams();
  const liveCid = useLiveCompany();
  const cid = Number(params.get("cid") ?? liveCid ?? 77);
  const fileRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [statusText, setStatusText] = useState("");
  const [result, setResult] = useState<OcrStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [finalState, setFinalState] = useState<string | null>(null);

  const run = async (file: File) => {
    setError(null);
    setResult(null);
    setFinalState(null);
    try {
      const documentId = await presignAndUpload(cid, file, (p) => {
        setPhase(p);
        setStatusText(p === "presigning" ? "Requesting presigned S3 URL…" : "Uploading to S3 (direct, presigned)…");
      });
      setPhase("processing");
      setStatusText("S3 event fired — Lambda + Textract AnalyzeExpense running…");
      const final = await pollOcrStatus(documentId, (s) => {
        setStatusText(`Pipeline status: ${s.document.processing_status}`);
        setResult(s);
      });
      setResult(final);
      setPhase(final.document.processing_status === "failed" ? "error" : "done");
      if (final.document.processing_status === "failed") setError(final.document.error ?? "processing failed");
    } catch (e) {
      setPhase("error");
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const finalize = async (action: "confirm" | "reject") => {
    if (!result) return;
    try {
      const res = await confirmOcr(result.document.id, action);
      setFinalState(res.status);
      setPhase("finalized");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const doc = result?.document;
  const fin = result?.financeDocument;
  const validation = doc?.normalized_json?.validation;
  const confidence = doc?.confidence_score ? Number(doc.confidence_score) : null;

  return (
    <main className="max-w-2xl mx-auto p-6 text-sm" style={{ color: "var(--text-1, #111)" }}>
      <h1 className="text-lg font-bold">OCR pipeline — standalone test</h1>
      <p className="text-xs mt-1 opacity-70">
        riko-ocr-dev stack: S3 presigned upload → Lambda → Textract AnalyzeExpense →
        classify + validate → draft on dev RDS → confirm. Tenant (company id): <b>{cid}</b>.
        Nothing here touches the chat module or the fleet.
      </p>

      <div className="mt-4 rounded-md border border-dashed p-4" style={{ borderColor: "#bbb" }}>
        <input
          ref={fileRef}
          type="file"
          accept="application/pdf,image/png,image/jpeg"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void run(f);
          }}
          disabled={phase === "presigning" || phase === "uploading" || phase === "processing"}
        />
        <p className="text-[11px] mt-2 opacity-60">PDF / PNG / JPEG, max 10MB. Invoice, receipt or bill works best (AnalyzeExpense MVP).</p>
      </div>

      {phase !== "idle" && phase !== "done" && phase !== "finalized" && (
        <p className="mt-4 text-[13px]" data-testid="ocr-phase">
          {phase === "error" ? "Failed" : "Working"} — {error ?? statusText}
        </p>
      )}

      {doc && (phase === "done" || phase === "finalized" || phase === "processing") && (
        <div className="mt-5 rounded-md border p-4" style={{ borderColor: "#ddd" }} data-testid="ocr-result">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="font-semibold">
              {doc.document_type ?? "…"} · {doc.processing_status}
              {finalState ? ` → ${finalState}` : ""}
            </p>
            {confidence !== null && (
              <span
                className="text-[11px] font-bold px-2 py-0.5 rounded-full"
                style={{
                  background: confidence >= 0.85 ? "#dcfce7" : "#fef3c7",
                  color: confidence >= 0.85 ? "#166534" : "#92400e",
                }}
              >
                confidence {(confidence * 100).toFixed(1)}%
              </span>
            )}
          </div>
          <p className="text-[11px] opacity-60 mt-0.5">
            {doc.file_name} · {doc.extraction_route ?? ""}
          </p>

          {fin && (
            <table className="w-full text-[12.5px] mt-3">
              <tbody>
                {[
                  ["Counterparty", fin.counterparty_name ?? "—"],
                  ["Document no", fin.document_number ?? "—"],
                  ["Date", fin.document_date ? String(fin.document_date).slice(0, 10) : "—"],
                  ["Due date", fin.due_date ? String(fin.due_date).slice(0, 10) : "—"],
                  ["Currency", fin.currency ?? "—"],
                  ["Subtotal", inr(fin.subtotal)],
                  ["Tax", inr(fin.tax_amount)],
                  ["Total", inr(fin.total_amount)],
                  ["Payment terms", fin.payment_terms ?? "—"],
                ].map(([k, v]) => (
                  <tr key={k} style={{ borderTop: "1px solid #eee" }}>
                    <td className="py-1 pr-3 opacity-60 whitespace-nowrap">{k}</td>
                    <td className="py-1 font-medium">{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {(result?.lineItems?.length ?? 0) > 0 && (
            <div className="mt-3">
              <p className="text-[11px] font-semibold opacity-70">Line items</p>
              {result!.lineItems.map((li, i) => (
                <p key={i} className="text-[11.5px] mt-1" style={{ borderTop: "1px solid #f3f3f3" }}>
                  {li.description?.split("\n")[0] ?? "(no description)"} — qty {li.quantity ?? "—"} @ {inr(li.unit_price)}
                </p>
              ))}
            </div>
          )}

          {validation && validation.warnings.length > 0 && (
            <p className="text-[11.5px] mt-3" style={{ color: "#b45309" }}>
              Warnings: {validation.warnings.join(" · ")}
            </p>
          )}
          {doc.normalized_json?.duplicate && (
            <p className="text-[11.5px] mt-1" style={{ color: "#b91c1c" }}>Possible duplicate flagged.</p>
          )}

          {(doc.processing_status === "extracted" || doc.processing_status === "needs_review") && !finalState && (
            <div className="flex gap-2 mt-4">
              <button
                onClick={() => void finalize("confirm")}
                className="px-3 py-1.5 rounded-md text-white text-[12.5px] font-semibold cursor-pointer"
                style={{ background: "#16a34a" }}
              >
                Confirm and save
              </button>
              <button
                onClick={() => void finalize("reject")}
                className="px-3 py-1.5 rounded-md text-[12.5px] font-semibold cursor-pointer"
                style={{ background: "#fee2e2", color: "#b91c1c" }}
              >
                Reject
              </button>
            </div>
          )}
          <p className="text-[10px] opacity-50 mt-3">
            Draft only until confirmed (spec rule: no final records without a human yes). Original file +
            raw Textract JSON kept in S3 for audit.
          </p>
        </div>
      )}
    </main>
  );
}

export default function OcrDebugPage() {
  return (
    <Suspense fallback={<main className="p-6 text-sm">Loading…</main>}>
      <OcrDebugInner />
    </Suspense>
  );
}
