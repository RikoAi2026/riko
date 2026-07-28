/* Session attachments — files the user uploaded in the chat thread (OCR'd via Textract
   in the app; the extract is passed to this service on run-create). The agent seeds the
   rendered block into the FIRST user turn so the model can answer questions about the
   document itself. Ported from the legacy planner's `renderSessionAttachments`
   (src/lib/riko-brain.ts) — the agentic path never had attachment plumbing (that was the
   bug). Kept deterministic + defensive: the payload crosses app→service, so every field
   is coerced and bounded here rather than trusted.

   D1 note: attachment figures are AUTHORITATIVE FOR THE DOCUMENT ITSELF only — the model
   may quote them when the question is about the uploaded file. Company-wide figures still
   come from tool results and stay under the figure guard. */

export interface AttachmentFinance {
  counterpartyName?: string | null;
  documentNumber?: string | null;
  documentDate?: string | null;
  dueDate?: string | null;
  currency?: string | null;
  subtotal?: string | null;
  taxAmount?: string | null;
  totalAmount?: string | null;
}

export interface AttachmentLineItem {
  description?: string | null;
  quantity?: string | null;
  unitPrice?: string | null;
  totalAmount?: string | null;
}

/** The wire shape app→service (a compacted SessionAttachmentSummary, sans documentId). */
export interface AttachmentInput {
  fileName: string;
  documentType?: string | null;
  confidence?: number | null;
  rawText?: string | null;
  purpose?: string | null;
  direction?: string | null;
  finance?: AttachmentFinance | null;
  lineItems?: AttachmentLineItem[] | null;
  extractedAt?: number | null;
}

/** Bounds — the first user turn is resent every loop iteration, so keep it tight. */
export const MAX_ATTACHMENTS = 10;
export const MAX_RAWTEXT_CHARS = 6000; // per file, rendered into the prompt
export const MAX_LINE_ITEMS = 8;

const s = (v: unknown): string | null => {
  if (typeof v === "string") { const t = v.trim(); return t ? t : null; }
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
};
const numOrNull = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/** Coerce + bound an untrusted attachments payload (from the app). Drops entries with no
 *  fileName; caps count, raw text, and line items. Pure. */
export function sanitizeAttachments(raw: unknown): AttachmentInput[] {
  if (!Array.isArray(raw)) return [];
  const out: AttachmentInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const a = item as Record<string, unknown>;
    const fileName = s(a.fileName);
    if (!fileName) continue;
    const finRaw = (a.finance && typeof a.finance === "object" ? a.finance : {}) as Record<string, unknown>;
    const finance: AttachmentFinance = {
      counterpartyName: s(finRaw.counterpartyName),
      documentNumber: s(finRaw.documentNumber),
      documentDate: s(finRaw.documentDate),
      dueDate: s(finRaw.dueDate),
      currency: s(finRaw.currency),
      subtotal: s(finRaw.subtotal),
      taxAmount: s(finRaw.taxAmount),
      totalAmount: s(finRaw.totalAmount),
    };
    const liRaw = Array.isArray(a.lineItems) ? a.lineItems : [];
    const lineItems: AttachmentLineItem[] = liRaw.slice(0, MAX_LINE_ITEMS).map((li) => {
      const l = (li && typeof li === "object" ? li : {}) as Record<string, unknown>;
      return { description: s(l.description), quantity: s(l.quantity), unitPrice: s(l.unitPrice), totalAmount: s(l.totalAmount) };
    });
    const rawText = s(a.rawText);
    out.push({
      fileName,
      documentType: s(a.documentType),
      confidence: numOrNull(a.confidence),
      rawText: rawText ? rawText.slice(0, MAX_RAWTEXT_CHARS) : null,
      purpose: s(a.purpose),
      direction: s(a.direction),
      finance,
      lineItems,
      extractedAt: numOrNull(a.extractedAt),
    });
    if (out.length >= MAX_ATTACHMENTS) break;
  }
  return out;
}

/** Render the attachments as a prompt block seeded into the first user turn. Empty string
 *  when there are none. Sorted oldest→newest so the LAST entry the model reads is the most
 *  recent upload (the disambiguation target for "the attached file"/"the PDF"). */
export function renderAttachments(attachments: AttachmentInput[]): string {
  if (attachments.length === 0) return "";
  const sorted = [...attachments].sort((a, b) => (a.extractedAt ?? 0) - (b.extractedAt ?? 0));
  const mostRecent = sorted.length - 1;
  const lines: string[] = [
    "UPLOADED FILES IN THIS SESSION (authoritative for questions about the document itself — you MAY quote these figures directly when the user asks about the uploaded bill/invoice/statement/PDF; company-wide figures still need a tool result). Listed OLDEST → NEWEST:",
  ];
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    const f = a.finance ?? {};
    const recency = i === mostRecent && sorted.length > 1 ? " [MOST RECENT ATTACHMENT]" : "";
    const head: string[] = [`- ${a.fileName}${recency}`];
    if (a.documentType) head.push(`document type: ${a.documentType}`);
    if (a.direction) head.push(`money ${a.direction}`);
    if (a.confidence != null) head.push(`confidence: ${(a.confidence * 100).toFixed(0)}%`);
    lines.push(head.join(" · "));
    if (a.purpose) lines.push(`    purpose: ${a.purpose}`);
    if (a.confidence != null && a.confidence < 0.6) {
      lines.push("    ⚠ CAUTION — the extractor's confidence on this document is low. Treat the structured fields below as tentative; prefer the raw document text, and note the uncertainty if you rely on a figure.");
    }
    const fields: string[] = [];
    if (f.counterpartyName) fields.push(`counterparty: ${f.counterpartyName}`);
    if (f.documentNumber) fields.push(`ref/no: ${f.documentNumber}`);
    if (f.documentDate) fields.push(`date: ${f.documentDate}`);
    if (f.totalAmount) fields.push(`total: ${f.currency ?? "INR"} ${f.totalAmount}`);
    if (f.taxAmount) fields.push(`tax: ${f.taxAmount}`);
    if (f.subtotal) fields.push(`subtotal: ${f.subtotal}`);
    if (fields.length) lines.push(`    fields: ${fields.join(" · ")}`);
    for (const li of (a.lineItems ?? [])) {
      const bits: string[] = [];
      if (li.description) bits.push(li.description);
      if (li.quantity) bits.push(`x${li.quantity}`);
      if (li.unitPrice) bits.push(`@${li.unitPrice}`);
      if (li.totalAmount) bits.push(`= ${li.totalAmount}`);
      if (bits.length) lines.push(`    · ${bits.join(" ")}`);
    }
    if (a.rawText && a.rawText.trim()) {
      const truncated = a.rawText.length >= MAX_RAWTEXT_CHARS ? " (truncated)" : "";
      lines.push(`    full document text${truncated} (verbatim):\n${a.rawText.split("\n").map((l) => `      ${l}`).join("\n")}`);
    }
  }
  return lines.join("\n");
}
