"use client";

/* ═══════════════════════════════════════════════════════════════
   ocr-live — client for the STANDALONE riko-ocr-dev pipeline
   (S3 presigned upload → Lambda → Textract AnalyzeExpense →
   classify/validate → draft rows on the dev RDS; spec:
   ocr_finance_document_upload_spec.md).

   Deliberately self-contained: nothing else in the app imports this
   yet — the /debug/ocr page exercises it end to end first. The chat
   attach menu wires in AFTER the standalone flow is validated.

   Flow: presignAndUpload(file) → browser PUTs straight to S3 via the
   presigned URL (the proxy only brokers presign/status/confirm; the
   file bytes never pass through the Next server) → pollStatus until
   extracted | needs_review | failed → confirm/reject.
   ═══════════════════════════════════════════════════════════════ */

export interface OcrFinanceDoc {
  counterparty_name: string | null;
  document_number: string | null;
  document_date: string | null;
  due_date: string | null;
  currency: string | null;
  subtotal: string | null;
  tax_amount: string | null;
  discount_amount: string | null;
  total_amount: string | null;
  payment_terms: string | null;
  validation_status: string | null;
  review_status: string | null;
}

export interface OcrLineItem {
  description: string | null;
  item_code: string | null;
  quantity: string | null;
  unit_price: string | null;
  tax_amount: string | null;
  total_amount: string | null;
}

export interface OcrStatus {
  document: {
    id: string;
    file_name: string | null;
    document_type: string | null;
    processing_status: string;
    confidence_score: string | null;
    extraction_route: string | null;
    /* Read-anything rebuild: full OCR text (arbitrary-question channel), plus the
       LLM's one-line purpose and money direction (in/out). */
    raw_ocr_text: string | null;
    purpose: string | null;
    direction: string | null;
    normalized_json: {
      validation?: { status: string; warnings: string[] };
      duplicate?: boolean;
      marker_score?: number;
      line_reconciliation?: { count: number; sum: number | null; basis: string | null };
    } | null;
    error: string | null;
  };
  financeDocument: OcrFinanceDoc | null;
  lineItems: OcrLineItem[];
}

const ALLOWED = new Set(["application/pdf", "image/png", "image/jpeg", "image/jpg"]);

export interface PresignScope {
  /** Fleet company id — the tenancy the upload belongs to (see get_ocr_drafts). */
  companyId?: number | null;
  /** Chat session id if this upload was initiated from a chat paperclip. Scopes
   *  brain-context re-hydration to a single session (see plan §MVP-1). Null for
   *  the direct-Entries "Upload bill (OCR)" flow. */
  conversationId?: string | null;
}

export async function presignAndUpload(
  tenantId: number,
  file: File,
  onPhase: (phase: "presigning" | "uploading") => void,
  scope?: PresignScope,
): Promise<string> {
  if (!ALLOWED.has(file.type)) throw new Error(`File type not supported: ${file.type || "unknown"} (PDF / PNG / JPEG)`);
  if (file.size > 10 * 1024 * 1024) throw new Error("File too large (10MB max for the dev pipeline)");
  onPhase("presigning");
  const body: Record<string, unknown> = {
    tenantId: String(tenantId),
    fileName: file.name,
    mime: file.type,
  };
  if (scope?.companyId != null && Number.isFinite(scope.companyId)) body.companyId = scope.companyId;
  if (scope?.conversationId) body.conversationId = scope.conversationId;
  const res = await fetch("/api/riko/ocr/presign", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `presign failed (${res.status})`);
  onPhase("uploading");
  const put = await fetch(data.uploadUrl, {
    method: "PUT",
    headers: { "content-type": file.type },
    body: file,
  });
  if (!put.ok) throw new Error(`S3 upload failed (${put.status})`);
  return data.documentId as string;
}

export async function getOcrStatus(documentId: string): Promise<OcrStatus> {
  const res = await fetch(`/api/riko/ocr/status?id=${encodeURIComponent(documentId)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `status failed (${res.status})`);
  return data as OcrStatus;
}

/** Poll until the processor lands on a terminal-ish state.
 *  Backoff: the processor never finishes before ~3s (Textract + the LLM read), so
 *  poll slowly at first, then tighten to 800ms around the window where it actually
 *  lands. A flat 2.5s interval added up to 2.5s of pure detection lag AFTER the
 *  extract was already done — measurable in the [ocr-prefetch] DONE timings. */
export async function pollOcrStatus(
  documentId: string,
  onTick: (s: OcrStatus) => void,
  timeoutMs = 150_000,
): Promise<OcrStatus> {
  const start = Date.now();
  for (;;) {
    const s = await getOcrStatus(documentId);
    onTick(s);
    const st = s.document.processing_status;
    if (["extracted", "needs_review", "confirmed", "rejected", "failed"].includes(st)) return s;
    const elapsed = Date.now() - start;
    if (elapsed > timeoutMs) throw new Error("OCR polling timed out (~150s)");
    // <3s: nothing can be ready yet. 3–25s: the live window — check often.
    // >25s: a slow/multi-page doc, back off to keep the request count sane.
    const wait = elapsed < 3_000 ? 1_500 : elapsed < 25_000 ? 800 : 2_500;
    await new Promise((r) => setTimeout(r, wait));
  }
}

/** Presigned view URL for the ORIGINAL uploaded document (10-min
 *  expiry) — powers the side-by-side original-vs-extracted view. */
export async function getOcrFileUrl(
  documentId: string,
): Promise<{ url: string; mime: string | null; fileName: string | null }> {
  const res = await fetch(`/api/riko/ocr/file?id=${encodeURIComponent(documentId)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `file url failed (${res.status})`);
  return data;
}

export async function confirmOcr(
  documentId: string,
  action: "confirm" | "reject",
  edits?: Record<string, string>,
): Promise<{ ok: boolean; status: string }> {
  const res = await fetch("/api/riko/ocr/confirm", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ documentId, action, edits }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `confirm failed (${res.status})`);
  return data;
}
