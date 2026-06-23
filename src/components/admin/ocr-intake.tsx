"use client";

/* ═══════════════════════════════════════════════════════════════
   OCR intake — Textract invoice/receipt extraction per customer.
   Extracted verbatim from the old knowledge-rag.tsx during the
   Knowledge & RAG rework (plan E1): this capability is unrelated to the
   managed-KB content console, so it moves out of that section rather than
   being deleted. T15 mounts <OcrIntake/> in its own admin location.
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import { Loader2, Check, X, ScanLine } from "lucide-react";
import { useRpc, type LiveCompanyRow } from "@/lib/live-data";
import {
  presignAndUpload, pollOcrStatus, getOcrFileUrl, confirmOcr, type OcrStatus,
} from "@/lib/ocr-live";

const toast = (msg: string) =>
  typeof window !== "undefined" && window.dispatchEvent(new CustomEvent("riko:toast", { detail: msg }));

function Stage({ label }: { label: string }) {
  return (
    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded" style={{ background: "var(--bg-secondary)", color: "var(--text-4)", border: "1px solid var(--border)" }}>
      {label}
    </span>
  );
}

function fmtField(v: string | null): string {
  return v == null || v === "" ? "—" : v;
}

export function OcrIntake() {
  const companiesRes = useRpc<LiveCompanyRow>("get_user_companies", {});
  const companies = companiesRes.data ?? [];
  const [tenant, setTenant] = useState<number | null>(null);
  const [phase, setPhase] = useState<string>("idle");
  const [status, setStatus] = useState<OcrStatus | null>(null);
  const [fileUrl, setFileUrl] = useState<{ url: string; mime: string | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Default to the first company without a setState-in-effect (derive it).
  const activeTenant = tenant ?? companies[0]?.id ?? null;

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || activeTenant == null) return;
    setErr(null); setStatus(null); setFileUrl(null);
    try {
      setPhase("presigning");
      const docId = await presignAndUpload(activeTenant, file, (p) => setPhase(p));
      setPhase("processing");
      void getOcrFileUrl(docId).then((f) => setFileUrl({ url: f.url, mime: f.mime })).catch(() => {});
      const final = await pollOcrStatus(docId, (s) => setStatus(s));
      setStatus(final);
      setPhase("done");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "OCR failed");
      setPhase("idle");
    }
  };

  const decide = async (action: "confirm" | "reject") => {
    const id = status?.document.id;
    if (!id) return;
    const r = await confirmOcr(id, action).catch((e) => ({ ok: false, status: e instanceof Error ? e.message : "failed" }));
    toast(r.ok ? `Document ${action}ed` : `Failed: ${r.status}`);
    if (r.ok) setStatus((s) => (s ? { ...s, document: { ...s.document, processing_status: action === "confirm" ? "confirmed" : "rejected" } } : s));
  };

  const fd = status?.financeDocument;
  const conf = status?.document.confidence_score ? Math.round(Number(status.document.confidence_score) * 100) : null;

  return (
    <div className="space-y-3">
      <div className="rounded-lg p-3 flex items-center justify-between gap-3 flex-wrap" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
        <div className="text-[12.5px]" style={{ color: "var(--text-2)" }}>
          Upload an invoice / receipt / bill (PDF, PNG, JPEG · 10MB) for a customer; Textract extracts, Riko classifies + validates.
          <span className="ml-1.5"><Stage label="P2" /> a full review-queue list of all pending docs needs a backend list endpoint.</span>
        </div>
        <div className="flex items-center gap-2">
          <select value={activeTenant ?? ""} onChange={(e) => setTenant(Number(e.target.value))} className="riko-input" style={{ width: "auto" }}>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <label className="riko-btn-primary" style={{ cursor: activeTenant == null ? "not-allowed" : "pointer" }}>
            <ScanLine size={14} /> Upload
            <input type="file" accept="application/pdf,image/png,image/jpeg" onChange={onFile} disabled={activeTenant == null} style={{ display: "none" }} />
          </label>
        </div>
      </div>

      {phase !== "idle" && phase !== "done" && (
        <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}><Loader2 size={13} className="inline animate-spin mr-1.5" />{phase === "presigning" ? "Getting upload URL…" : phase === "uploading" ? "Uploading to S3…" : "Extracting with Textract…"}</p>
      )}
      {err && <p className="text-[12.5px]" style={{ color: "var(--red)" }}>{err}</p>}

      {status && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
            <div className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wider" style={{ borderBottom: "1px solid var(--border)", color: "var(--text-3)" }}>Original</div>
            {fileUrl ? (
              fileUrl.mime?.startsWith("image/")
                ? <img src={fileUrl.url} alt="uploaded document" style={{ width: "100%", maxHeight: 360, objectFit: "contain", background: "#fff" }} />
                : <iframe src={fileUrl.url} title="document" style={{ width: "100%", height: 360, border: 0, background: "#fff" }} />
            ) : <p className="text-[12px] p-4" style={{ color: "var(--text-4)" }}>Preview unavailable.</p>}
          </div>
          <div className="rounded-lg p-3 space-y-2" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>{status.document.document_type ?? "document"} · {status.document.processing_status}</span>
              {conf != null && <span className="text-[11px] font-bold tabular-nums" style={{ color: conf >= 85 ? "var(--green)" : "var(--yellow)" }}>{conf}% conf</span>}
            </div>
            {[
              ["Counterparty", fd?.counterparty_name], ["Document #", fd?.document_number], ["Date", fd?.document_date],
              ["Currency", fd?.currency], ["Subtotal", fd?.subtotal], ["Tax", fd?.tax_amount], ["Total", fd?.total_amount],
            ].map(([k, v]) => (
              <div key={k} className="flex items-center justify-between text-[12.5px]">
                <span style={{ color: "var(--text-4)" }}>{k}</span>
                <span className="tabular-nums" style={{ color: "var(--text-1)" }}>{fmtField(v ?? null)}</span>
              </div>
            ))}
            {(status.document.processing_status === "extracted" || status.document.processing_status === "needs_review") && (
              <div className="flex gap-2 pt-1">
                <button onClick={() => decide("confirm")} className="riko-btn-primary" style={{ flex: 1 }}><Check size={13} /> Confirm</button>
                <button onClick={() => decide("reject")} className="text-[13px] font-semibold px-3 py-2 rounded-md flex items-center justify-center gap-1.5" style={{ flex: 1, background: "color-mix(in srgb, var(--red) 10%, transparent)", color: "var(--red)" }}><X size={13} /> Reject</button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
