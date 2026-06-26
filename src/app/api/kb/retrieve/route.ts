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

   Env: KB_CHAT_ENV selects which KB env chat reads (default "prod" =
   the vetted/promoted knowledge; set "dev" to test freshly-ingested
   candidate content during a build).

   SECURITY: static + advisory are global canon (no tenant boundary).
   The customer scope is tenant-filtered by company_id inside kbRetrieve
   (a missing id is a hard 400 there — never a silent cross-tenant read).
   v1 defers customer KB content, so that scope is normally empty; before
   it carries real per-tenant notes, this route MUST verify the caller's
   user_companies membership of companyId (mirroring the RPC gateway).
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import { kbRetrieve, parseEnv, type KbScope } from "@/lib/server/bedrock-kb";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface KbHit {
  title: string;
  similarity: number;
  content: string;
  sourceUri?: string;
  sourceHref?: string;
}

/** The KB env chat retrieves from. "prod" = vetted/promoted knowledge. */
const CHAT_KB_ENV = parseEnv(process.env.KB_CHAT_ENV, "prod");

/** Shape one Bedrock retrieval result into the brain's KbHit. */
function toKbHit(r: {
  content?: { text?: string };
  score?: number;
  metadata?: Record<string, unknown>;
  location?: {
    s3Location?: { uri?: string };
    customDocumentLocation?: { id?: string };
    webLocation?: { url?: string };
  };
}): KbHit {
  const content = r.content?.text?.trim() ?? "";
  const meta = r.metadata ?? {};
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

/** Retrieve one scope, swallowing config/runtime errors into [] so a single
 *  unconfigured or cold KB never sinks the whole answer. */
async function retrieveScope(
  scope: KbScope,
  query: string,
  topK: number,
  companyId?: string,
): Promise<KbHit[]> {
  try {
    const hits = await kbRetrieve({
      env: CHAT_KB_ENV,
      scope,
      query,
      numberOfResults: topK,
      companyId,
    });
    return hits.map(toKbHit).filter((h) => h.content.length > 0);
  } catch {
    return [];
  }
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

  // static + advisory are global canon; customer only when a tenant is given.
  const [staticHits, advisoryHits, customerHits] = await Promise.all([
    retrieveScope("static", question, topK),
    retrieveScope("advisory", question, topK),
    companyId ? retrieveScope("customer", question, topK, companyId) : Promise.resolve([]),
  ]);

  return NextResponse.json({
    static: staticHits,
    advisory: advisoryHits,
    customer: customerHits,
  });
}
