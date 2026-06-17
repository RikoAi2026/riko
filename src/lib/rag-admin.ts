"use client";

/* ═══════════════════════════════════════════════════════════════
   rag-admin — admin-side client for the NEW AWS RAG / knowledge base.

   Thin wrappers over the live endpoints the standalone OCR/RAG stack
   already exposes through the proxy:
     • rag/list        → list KB documents (static + this customer's scope)
     • rag/ingest-text → add a text note to a KB scope

   Retrieval + the full orchestrator trace come from `riko-brain`
   (queryKb / askRikoBrain); the OCR pipeline comes from `ocr-live`. This
   module only holds what those two don't. All calls degrade to a clean
   {ok:false,error} rather than throwing, so panels can show an honest
   state when an endpoint isn't wired (env unset on this box).
   ═══════════════════════════════════════════════════════════════ */

export interface KbDoc {
  scope: string; // "static" | "customer:<tenantId>"
  title: string;
  chunk_count: number;
  updated_at: string;
}

export async function listKb(
  tenantId: string | number,
): Promise<{ ok: boolean; documents: KbDoc[]; error: string | null }> {
  try {
    const res = await fetch(`/api/riko/rag/list?tenantId=${encodeURIComponent(String(tenantId))}`, {
      cache: "no-store",
    });
    const j = (await res.json().catch(() => ({}))) as { documents?: KbDoc[]; error?: string };
    if (!res.ok) return { ok: false, documents: [], error: j.error ?? `HTTP ${res.status}` };
    return { ok: true, documents: j.documents ?? [], error: null };
  } catch (e) {
    return { ok: false, documents: [], error: e instanceof Error ? e.message : "Request failed" };
  }
}

export async function ingestText(p: {
  scope: "static" | "customer";
  tenantId?: string | number;
  title: string;
  text: string;
}): Promise<{ ok: boolean; chunks: number | null; error: string | null }> {
  try {
    const res = await fetch("/api/riko/rag/ingest-text", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        scope: p.scope,
        tenantId: p.tenantId != null ? String(p.tenantId) : undefined,
        title: p.title,
        text: p.text,
      }),
    });
    const j = (await res.json().catch(() => ({}))) as { chunks?: number; chunk_count?: number; error?: string };
    if (!res.ok) return { ok: false, chunks: null, error: j.error ?? `HTTP ${res.status}` };
    return { ok: true, chunks: j.chunks ?? j.chunk_count ?? null, error: null };
  } catch (e) {
    return { ok: false, chunks: null, error: e instanceof Error ? e.message : "Request failed" };
  }
}

/** The whole RAG, not one customer: aggregate every scope the admin can
 *  see. Static KB is global (it repeats in every per-tenant rag/list, so we
 *  take it once); customer KBs are unioned across all tenants. P1 fans out
 *  rag/list per company client-side; a single admin "list-all" endpoint is
 *  P2. Returns static + customer doc sets separately. */
export async function listAllKb(
  tenantIds: (number | string)[],
): Promise<{ ok: boolean; staticDocs: KbDoc[]; customerDocs: KbDoc[]; error: string | null }> {
  if (tenantIds.length === 0) return { ok: true, staticDocs: [], customerDocs: [], error: null };
  const results = await Promise.all(tenantIds.map((t) => listKb(t)));
  const firstOk = results.find((r) => r.ok);
  if (!firstOk) return { ok: false, staticDocs: [], customerDocs: [], error: results[0]?.error ?? "unreachable" };
  const staticDocs = firstOk.documents.filter((d) => parseScope(d.scope).kind === "static");
  const customerDocs: KbDoc[] = [];
  const seen = new Set<string>();
  for (const r of results) {
    for (const d of r.documents) {
      if (parseScope(d.scope).kind !== "customer") continue;
      const key = `${d.scope}::${d.title}`;
      if (seen.has(key)) continue;
      seen.add(key);
      customerDocs.push(d);
    }
  }
  return { ok: true, staticDocs, customerDocs, error: null };
}

/** Split "customer:77" → {kind:'customer', tenantId:'77'} for display. */
export function parseScope(scope: string): { kind: "static" | "customer"; tenantId: string | null } {
  if (scope === "static") return { kind: "static", tenantId: null };
  if (scope.startsWith("customer:")) return { kind: "customer", tenantId: scope.slice("customer:".length) };
  return { kind: "customer", tenantId: null };
}
