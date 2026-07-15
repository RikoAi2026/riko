"use client";

/* ═══════════════════════════════════════════════════════════════
   use-ocr-drafts — server-backed drafts from the OCR pipeline.

   Fetches `get_ocr_drafts(p_company_id, p_conversation_id=NULL)` from the
   rpc-api gateway (defined in ocr-stack MIGRATION_DDL alongside the
   company_id + conversation_id columns) and maps each `ocr_finance_documents`
   row into the Entry shape the Entries screen already renders. `p_conversation_id`
   is NULL here on purpose: the Entries screen shows a user's ALL uploads,
   regardless of which chat session they came from. Session-scoping is a
   chat-context concern (see riko-brain injection in plan §MVP-1).

   Fills in reasonable defaults for Entry fields OCR doesn't provide
   (ledgerImpact, approver routing) — those get populated for real when the
   user confirms the draft in the OCR review card.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { useLiveCompany } from "@/lib/live-data";
import type { Entry } from "@/lib/data";

interface OcrDraftRow {
  document_id: string;
  file_name: string | null;
  processing_status: string;
  confidence_score: string | null;
  conversation_id: string | null;
  counterparty_name: string | null;
  document_number: string | null;
  document_date: string | null;
  total_amount: string | null;
  currency: string | null;
  validation_status: string | null;
  review_status: string | null;
  line_item_count: string | number | null;
  created_at: string;
  updated_at: string;
}

function toEntry(row: OcrDraftRow): Entry {
  const amount = row.total_amount ? Number(row.total_amount) : 0;
  const isConfirmed = row.review_status === "confirmed";
  return {
    id: `ocr-${row.document_id}`,
    type: "purchase",
    state: isConfirmed ? "posted" : "pending",
    amount: Number.isFinite(amount) ? amount : 0,
    partyName: row.counterparty_name ?? "Unknown vendor",
    particulars: row.file_name ?? "Uploaded document",
    createdBy: "Riko (OCR)",
    createdByRole: "admin",
    createdAt: row.created_at,
    source: "ocr",
    date: row.document_date ?? row.created_at.slice(0, 10),
    // Placeholder — the ledger impact isn't known until the user confirms.
    ledgerImpact: [],
    requiredApprover: "accounts",
    history: [
      {
        at: row.created_at,
        actor: "Riko (OCR)",
        actorRole: "admin",
        action: "Extracted from uploaded document",
      },
    ],
    ocr: {
      fileName: row.file_name ?? "attachment",
      confidence: {
        overall: row.confidence_score ? Number(row.confidence_score) : 0,
      },
      extractedAt: row.updated_at,
    },
    ...(row.document_number ? { voucherNumber: row.document_number } : {}),
  };
}

/** Server-backed drafts from the OCR pipeline. Empty array while the fetch
 *  is in flight; also empty when live mode is off (fetch returns 503 → skip).
 *  Callers merge these with the in-memory `usePendingEntries` (see entries.tsx). */
export function useOcrDrafts(): Entry[] {
  const [rows, setRows] = useState<Entry[]>([]);
  const companyId = useLiveCompany();
  useEffect(() => {
    if (!companyId || companyId <= 0) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/riko/rpc/get_ocr_drafts", {
          method: "POST",
          headers: { "content-type": "application/json" },
          // p_conversation_id NULL → all company drafts (Entries scope).
          body: JSON.stringify({ p_company_id: companyId, p_limit: 100, p_offset: 0 }),
          cache: "no-store",
        });
        if (!res.ok) return; // 503 / 403 → live mode off / no membership → silently show nothing
        const j = (await res.json()) as { data?: OcrDraftRow[] };
        const list = Array.isArray(j.data) ? j.data.map(toEntry) : [];
        if (!cancelled) setRows(list);
      } catch {
        /* offline / gateway down → silent fallback to empty, same as live-data hooks */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId]);
  return rows;
}
