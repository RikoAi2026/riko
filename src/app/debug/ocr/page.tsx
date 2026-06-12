"use client";

/* ═══════════════════════════════════════════════════════════════
   /debug/ocr — STANDALONE test surface for the riko-ocr-dev pipeline
   (hidden route, like /debug/validate). Exercises the full chain the
   chat module will eventually use, WITHOUT touching the chat module:

   pick file OR take a photo → presign (proxy) → PUT direct to S3 →
   S3 event → Lambda → Textract AnalyzeExpense → classify/validate →
   draft on dev RDS → this page polls → ORIGINAL document and the
   extracted fields SIDE BY SIDE → Confirm / Reject.

   Camera: <input type="file" accept="image/*" capture="environment">
   — the browser hands off to the native camera app and the OS runs
   its own permission prompt. Unlike getUserMedia, this needs NO
   secure-context (works on the plain-HTTP EC2 demo) and no
   Permissions-Policy changes. On desktop it falls back to the
   regular file picker.

   Optional ?cid=NN pins the tenant (defaults to the live company).
   ═══════════════════════════════════════════════════════════════ */

import { Suspense, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  presignAndUpload,
  pollOcrStatus,
  confirmOcr,
  getOcrFileUrl,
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

/* Currency-aware formatting — the symbol follows the DETECTED currency
   (the fn's own column), never assumes rupees. */
const SYMBOL: Record<string, string> = { INR: "₹", USD: "$", EUR: "€" };
const fmtAmt = (v: string | null, currency: string | null) => {
  if (v === null || v === "") return "—";
  const sym = SYMBOL[currency ?? ""] ?? (currency ? `${currency} ` : "");
  return sym + Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 });
};

function OcrDebugInner() {
  const params = useSearchParams();
  const liveCid = useLiveCompany();
  const cid = Number(params.get("cid") ?? liveCid ?? 77);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [statusText, setStatusText] = useState("");
  const [result, setResult] = useState<OcrStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [finalState, setFinalState] = useState<string | null>(null);
  const [fileView, setFileView] = useState<{ url: string; mime: string | null; fileName: string | null } | null>(null);

  const run = async (file: File) => {
    setError(null);
    setResult(null);
    setFinalState(null);
    setFileView(null);
    try {
      const documentId = await presignAndUpload(cid, file, (p) => {
        setPhase(p);
        setStatusText(p === "presigning" ? "Requesting presigned S3 URL…" : "Uploading to S3 (direct, presigned)…");
      });
      setPhase("processing");
      setStatusText("S3 event fired — Lambda + Textract AnalyzeExpense running…");
      /* Fetch the original-view URL immediately so the document shows
         while Textract is still working. */
      void getOcrFileUrl(documentId).then(setFileView).catch(() => {});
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

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) void run(f);
    e.target.value = ""; // allow re-selecting the same file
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
  const busy = phase === "presigning" || phase === "uploading" || phase === "processing";
  const ccy = fin?.currency ?? null;

  return (
    <main className="max-w-6xl mx-auto p-4 sm:p-6 text-sm" style={{ color: "var(--text-1, #111)" }}>
      <h1 className="text-lg font-bold">OCR pipeline — standalone test</h1>
      <p className="text-xs mt-1 opacity-70">
        riko-ocr-dev stack: S3 presigned upload → Lambda → Textract AnalyzeExpense →
        classify + validate → draft on dev RDS → confirm. Tenant (company id): <b>{cid}</b>.
        Nothing here touches the chat module or the fleet.
      </p>

      {/* Pickers: file (desktop / gallery) + camera (phones). */}
      <div className="mt-4 rounded-md border border-dashed p-4 flex flex-wrap items-center gap-3" style={{ borderColor: "#bbb" }}>
        <button
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          className="px-3 py-2 rounded-md text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
          style={{ background: "#16a34a", color: "#fff" }}
        >
          Choose file
        </button>
        <button
          onClick={() => cameraRef.current?.click()}
          disabled={busy}
          className="px-3 py-2 rounded-md text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
          style={{ background: "#0f766e", color: "#fff" }}
        >
          Take photo (camera)
        </button>
        <input ref={fileRef} type="file" accept="application/pdf,image/png,image/jpeg" onChange={onPick} className="hidden" data-testid="ocr-file-input" />
        {/* capture=environment → rear camera on phones; the OS shows its
            own camera-permission prompt. Desktop browsers ignore the
            attribute and open the picker — correct fallback. */}
        <input ref={cameraRef} type="file" accept="image/jpeg,image/png" capture="environment" onChange={onPick} className="hidden" data-testid="ocr-camera-input" />
        <p className="text-[11px] opacity-60 w-full">
          PDF / PNG / JPEG, max 10MB. Invoice, receipt or bill works best (AnalyzeExpense MVP).
          On a phone, &quot;Take photo&quot; opens the camera directly — hold the bill flat in good light.
          iPhone tip: set Settings → Camera → Formats → &quot;Most Compatible&quot; so photos save as JPEG (HEIC isn&apos;t supported by Textract).
        </p>
      </div>

      {phase !== "idle" && phase !== "done" && phase !== "finalized" && (
        <p className="mt-4 text-[13px]" data-testid="ocr-phase">
          {phase === "error" ? "Failed" : "Working"} — {error ?? statusText}
        </p>
      )}

      {(fileView || doc) && (
        <div className="mt-5 grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
          {/* LEFT: the real document, straight from S3 (presigned view). */}
          <div className="rounded-md border overflow-hidden lg:sticky lg:top-4" style={{ borderColor: "#ddd" }} data-testid="ocr-original">
            <p className="text-[11px] font-semibold px-3 py-2" style={{ background: "#fafafa", borderBottom: "1px solid #eee" }}>
              Original document {fileView?.fileName ? `· ${fileView.fileName}` : ""}
              <span className="opacity-50 font-normal"> — served from S3 (private bucket, presigned 10-min view)</span>
            </p>
            {fileView ? (
              fileView.mime === "application/pdf" ? (
                <iframe src={fileView.url} title="Original document" className="w-full" style={{ height: "min(72vh, 760px)", border: 0 }} />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={fileView.url} alt="Original document" className="w-full h-auto" />
              )
            ) : (
              <p className="text-[11.5px] p-4 opacity-60">Fetching the original…</p>
            )}
          </div>

          {/* RIGHT: what Riko read out of it. */}
          {doc && (
            <div className="rounded-md border p-4" style={{ borderColor: "#ddd" }} data-testid="ocr-result">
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
                      ["Subtotal", fmtAmt(fin.subtotal, ccy)],
                      ["Tax", fmtAmt(fin.tax_amount, ccy)],
                      ["Total", fmtAmt(fin.total_amount, ccy)],
                      ["Payment terms", fin.payment_terms ?? "—"],
                    ].map(([k, v]) => (
                      <tr key={k} style={{ borderTop: "1px solid #eee" }}>
                        <td className="py-1 pr-3 opacity-60 whitespace-nowrap">{k}</td>
                        <td className="py-1 font-medium break-words">{v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {(result?.lineItems?.length ?? 0) > 0 && (
                <div className="mt-3">
                  <p className="text-[11px] font-semibold opacity-70">Line items ({result!.lineItems.length} rows read)</p>
                  <div className="max-h-64 overflow-y-auto">
                    {result!.lineItems.map((li, i) => (
                      <p key={i} className="text-[11.5px] mt-1 break-words whitespace-pre-wrap" style={{ borderTop: "1px solid #f3f3f3" }}>
                        {/* FULL description — Textract sometimes merges two
                            printed rows into one item; truncating hid that. */}
                        {li.description ?? "(no description)"} — qty {li.quantity ?? "—"} @ {fmtAmt(li.unit_price, ccy)}
                        {li.total_amount !== null ? ` = ${fmtAmt(li.total_amount, ccy)}` : ""}
                      </p>
                    ))}
                  </div>
                  {/* Items-vs-total tie line: a dropped or misread row makes
                      this red — compare against the original on the left. */}
                  {(() => {
                    const rec = doc.normalized_json?.line_reconciliation;
                    const total = fin?.total_amount ? Number(fin.total_amount) : null;
                    if (!rec || rec.sum === null || total === null) return null;
                    const ok = Math.abs(rec.sum - total) <= Math.max(2, total * 0.02);
                    return (
                      <p className="text-[11px] mt-2 font-semibold" style={{ color: ok ? "#166534" : "#b91c1c" }}>
                        {rec.count} rows · Σ {rec.basis ?? "line amounts"} = {fmtAmt(String(rec.sum), ccy)} vs invoice
                        total {fmtAmt(String(total), ccy)} {ok ? "✓ ties" : "— does NOT tie; rows may be missing or misread"}
                      </p>
                    );
                  })()}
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
