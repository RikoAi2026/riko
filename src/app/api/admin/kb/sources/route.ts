/* ═══════════════════════════════════════════════════════════════
   /api/admin/kb/sources — list data sources; add a source (file
   upload → S3, or web link/sitemap → Web Crawler seed) + ingest.

   Keyed by {env, scope} (NOT a client-supplied KB id): the server maps
   to the configured KB, so a caller can never target an arbitrary KB.
   Platform-admin gated. Customer scope is view-only — writes rejected.
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import {
  requireAdmin,
  requireWritableScope,
  kbErrorResponse,
  parseEnv,
  parseScope,
  listDataSources,
  uploadDocument,
  startIngestion,
  startIngestionWhenIdle,
  isOngoingIngestionConflict,
  normalizeEnvelope,
} from "@/lib/server/bedrock-kb";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function fstr(form: FormData, key: string): string | undefined {
  const v = form.get(key);
  return typeof v === "string" && v.length ? v : undefined;
}

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const sp = req.nextUrl.searchParams;
    const env = parseEnv(sp.get("env"));
    const scope = parseScope(sp.get("scope"));
    const sources = await listDataSources(env, scope);
    return NextResponse.json({ env, scope, sources });
  } catch (err) {
    return kbErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const contentType = req.headers.get("content-type") ?? "";

    // File upload → S3 prefix + metadata sidecar, then sync the S3 source.
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const env = parseEnv(fstr(form, "env"));
      const scope = parseScope(fstr(form, "scope"));
      const guard = requireWritableScope(scope);
      if (guard) return guard;

      const file = form.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json({ error: "file is required" }, { status: 400 });
      }
      const envelope = normalizeEnvelope(
        {
          doc_type: fstr(form, "doc_type") ?? "",
          effective_date: fstr(form, "effective_date"),
          company_id: fstr(form, "company_id"),
        },
        scope,
      );
      const uploaded = await uploadDocument({
        env,
        scope,
        fileName: file.name,
        body: new Uint8Array(await file.arrayBuffer()),
        contentType: file.type || undefined,
        envelope,
      });
      // One ingestion job per data source: if one is already live, hand off to a
      // background wait-then-start so this upload still gets a fresh job (the
      // running one won't pick up an object added after its scan) instead of
      // failing the request.
      let job = null;
      let note: string | undefined;
      try {
        job = await startIngestion(env, scope, "S3");
      } catch (e) {
        if (isOngoingIngestionConflict(e)) {
          note = "An indexing job is already running — this file will be indexed automatically once it finishes.";
          void startIngestionWhenIdle(env, scope, "S3").catch(() => {});
        } else {
          throw e;
        }
      }
      return NextResponse.json({ env, scope, uploaded, job, note });
    }

    // Web link / sitemap → DEFERRED. The native Web Crawler is unavailable on the
    // Aurora vector store; web ingestion will route through fetch/extract → S3
    // (reusing the incumbent knowledge-crawl-url Lambda). Until then, return 501.
    const body = (await req.json().catch(() => ({}))) as {
      env?: string;
      scope?: string;
      type?: string;
    };
    parseEnv(body.env);
    parseScope(body.scope);

    if (body.type === "web") {
      return NextResponse.json(
        {
          error:
            "Web-link ingestion moved to POST /api/admin/kb/crawl (Firecrawl fetch/extract → S3 → Bedrock; single / sitemap / domain crawl). Use that endpoint, not this one.",
        },
        { status: 410 },
      );
    }

    return NextResponse.json(
      { error: "Unsupported source request (send a multipart file upload)." },
      { status: 400 },
    );
  } catch (err) {
    return kbErrorResponse(err);
  }
}
