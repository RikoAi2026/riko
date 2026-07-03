/* ═══════════════════════════════════════════════════════════════
   /api/kb/retrieve — the CHAT-side knowledge retrieval seam.

   Replaces the legacy lambda RAG (RIKO_OCR_RAG_BASE) that the brain's
   queryKb() used to call: chat now retrieves from the managed Bedrock
   Knowledge Bases via `Retrieve` (hits only — we keep our own synthesis
   + provenance guard, so RetrieveAndGenerate is deliberately avoided).

   Fans out across scopes and returns hits per scope, each DEGRADING
   GRACEFULLY to [] if that KB isn't configured or errors (a missing
   advisory KB must never fail the whole answer). Shapes hits into the
   brain's KbHit { title, similarity, content }.

   Env: KB_CHAT_ENV selects which KB env(s) chat reads, resolved per box
   (secret-bound; see resolveChatRead): "prod" (vetted/promoted), "dev"
   (staged candidates), or "both" (dev + prod, merged by score). Default
   "prod".

   SECURITY: static + advisory are global canon (no tenant boundary).
   The customer scope is tenant-filtered by company_id (retrieveScope
   returns [] without an id — never a silent cross-tenant read). Customer
   KB content is deferred, so that scope is normally empty; before it
   carries real per-tenant notes, this route MUST verify the caller's
   user_companies membership of companyId (mirroring the RPC gateway).
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import type { KnowledgeBaseRetrievalResult } from "@aws-sdk/client-bedrock-agent-runtime";
import { kbV2Retrieve, resolveChatRead, type KbV2Env, type ChatReadMode } from "@/lib/server/kb-v2";
import { recordKbQuery } from "@/lib/server/kb-metrics";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface KbHit {
  title: string;
  similarity: number;
  content: string;
  sourceUri?: string;
  sourceHref?: string;
}

/** Shape one Bedrock retrieval result into the brain's KbHit. */
function toKbHit(r: KnowledgeBaseRetrievalResult): KbHit {
  const content = r.content?.text?.trim() ?? "";
  const meta = (r.metadata ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof meta[k] === "string" ? (meta[k] as string).trim() : "");
  // Web/GitHub pages (crawled → S3) carry their live origin URL in metadata —
  // the S3 location is just where the extracted markdown landed. Prefer that.
  const sourceUrl = str("source_url");
  const s3Uri = r.location?.s3Location?.uri;
  const webUrl = r.location?.webLocation?.url;

  let title: string;
  let sourceUri: string | undefined;
  let sourceHref: string | undefined;

  if (sourceUrl || webUrl) {
    // A real webpage: show — and link to — the actual URL (no presign needed).
    const liveUrl = sourceUrl || webUrl!;
    title = liveUrl;
    sourceUri = liveUrl;
    sourceHref = liveUrl;
  } else if (s3Uri) {
    // An uploaded doc (PDF etc.): humanise the filename as the label and link
    // through the presign-redirect endpoint (bucket stays private; the link is
    // signed fresh on click so saved traces never go stale).
    const base = decodeURIComponent(s3Uri.split("/").pop() ?? "");
    const fileLabel = base.replace(/\.[a-z0-9]+$/i, "").replace(/[._-]+/g, " ").trim();
    const docType = str("doc_type");
    const generic = !docType || /^(document|knowledge|file|webpage)$/i.test(docType);
    title = (generic ? fileLabel : docType) || fileLabel || "knowledge";
    sourceUri = s3Uri;
    const key = s3Uri.replace(/^s3:\/\/[^/]+\//, "");
    sourceHref = `/api/kb/source?key=${encodeURIComponent(key)}`;
  } else {
    // A custom-document note with no fetchable URL — label only, no link.
    const id = r.location?.customDocumentLocation?.id;
    title = str("doc_type") || str("page_title") || id || "knowledge";
    sourceUri = id;
  }

  return {
    title,
    similarity: typeof r.score === "number" ? r.score : 0,
    content,
    sourceUri,
    sourceHref,
  };
}

type ChatScope = "static" | "advisory" | "customer";

/** One scope against one env. static/advisory → proprietary KB (source_type
 *  filter); customer → per-tenant customer KB (company_id filter). */
function retrieveOneEnv(
  env: KbV2Env,
  scope: ChatScope,
  query: string,
  topK: number,
  companyId?: string,
): Promise<KnowledgeBaseRetrievalResult[]> {
  return scope === "customer"
    ? kbV2Retrieve({ env, kind: "customer", query, numberOfResults: topK, companyId })
    : kbV2Retrieve({ env, kind: "proprietary", sourceType: scope, query, numberOfResults: topK });
}

/** De-dup key: env-stripped source path + a content prefix, so the same doc
 *  retrieved from both dev and prod collapses to one (rare under MOVE, where
 *  dev ∩ prod = ∅, but kept so "both" mode never double-counts). */
function hitKey(r: KnowledgeBaseRetrievalResult): string {
  const uri =
    r.location?.s3Location?.uri ??
    r.location?.webLocation?.url ??
    r.location?.customDocumentLocation?.id ??
    "";
  const path = uri.replace(/^s3:\/\/[^/]+\/(?:dev|prod)\//, "");
  return `${path}|${(r.content?.text ?? "").slice(0, 80)}`;
}

/** Retrieve one scope across the configured env(s) — prod, or dev+prod merged in
 *  "both" mode — and keep the top-K by score. Each env degrades independently, so
 *  one cold/missing KB never sinks the scope. Scope labels + the response shape are
 *  unchanged, so the brain is untouched. */
async function retrieveScope(
  scope: ChatScope,
  query: string,
  topK: number,
  envs: KbV2Env[],
  mode: ChatReadMode,
  companyId?: string,
): Promise<KbHit[]> {
  if (scope === "customer" && !companyId) return []; // never a cross-tenant read
  const startedAt = Date.now();
  const perEnv = await Promise.all(
    envs.map((env) =>
      retrieveOneEnv(env, scope, query, topK, companyId).catch(() => [] as KnowledgeBaseRetrievalResult[]),
    ),
  );
  // Merge by score → top-K (a single ranked list, as a combined index would give).
  const byKey = new Map<string, KnowledgeBaseRetrievalResult>();
  for (const r of perEnv.flat()) {
    const k = hitKey(r);
    const prev = byKey.get(k);
    if (!prev || (r.score ?? 0) > (prev.score ?? 0)) byKey.set(k, r);
  }
  const merged = [...byKey.values()].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, topK);
  // Telemetry only from the prod deployment — keeps prod dashboards clean.
  if (mode === "prod") {
    recordKbQuery({ env: "prod", scope, operation: "Retrieve", latencyMs: Date.now() - startedAt, hitCount: merged.length });
  }
  return merged.map(toKbHit).filter((h) => h.content.length > 0);
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    question?: string;
    tenantId?: string;
    companyId?: string;
    topK?: number;
  };
  const question = body.question?.trim();
  if (!question) {
    return NextResponse.json({ static: [], advisory: [], customer: [] });
  }
  const topK = Math.min(Math.max(Number(body.topK) || 3, 1), 10);
  const companyId = body.companyId ?? body.tenantId;

  // Resolve which env(s) to read once per request (secret-bound, per deployment).
  const { mode, envs } = await resolveChatRead();

  // static + advisory are global canon; customer only when a tenant is given.
  const [staticHits, advisoryHits, customerHits] = await Promise.all([
    retrieveScope("static", question, topK, envs, mode),
    retrieveScope("advisory", question, topK, envs, mode),
    companyId ? retrieveScope("customer", question, topK, envs, mode, companyId) : Promise.resolve([]),
  ]);

  return NextResponse.json({
    static: staticHits,
    advisory: advisoryHits,
    customer: customerHits,
  });
}
