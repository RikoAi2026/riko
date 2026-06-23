/* ═══════════════════════════════════════════════════════════════
   /api/admin/kb/crawl — web-link ingestion into the managed KB.
     POST { env, scope, url, mode, limit?, maxDepth?, preview? }
        preview:true → 200 { preview, mode, count, links }  (no ingest)
        else         → 202 { job }                          (background crawl)
     GET  ?jobId=     → 200 { job } | 404                    (poll progress)

   Keyed by {env, scope}; platform-admin gated; writable scopes only (the
   Company KB is view-only). Crawl runs in-process on the persistent server
   (see kb-crawl.ts) and writes pages to S3 → Bedrock, so they list/merge/
   promote like uploaded files.
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import {
  requireAdmin,
  requireWritableScope,
  kbErrorResponse,
  parseEnv,
  parseScope,
  KbValidationError,
} from "@/lib/server/bedrock-kb";
import { crawlPreview, startCrawlJob, getCrawlJob, crawlMaxPages, type CrawlMode } from "@/lib/server/kb-crawl";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function parseMode(value: unknown): CrawlMode {
  const v = String(value ?? "single");
  if (v === "single" || v === "sitemap" || v === "crawl") return v;
  throw new KbValidationError(`Invalid crawl mode '${v}' (expected single|sitemap|crawl).`);
}

function clampInt(value: unknown, def: number, min: number, max: number): number {
  const n = parseInt(String(value ?? def), 10);
  return Math.min(Math.max(Number.isFinite(n) ? n : def, min), max);
}

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  const jobId = req.nextUrl.searchParams.get("jobId");
  if (!jobId) return NextResponse.json({ error: "jobId is required" }, { status: 400 });
  const job = getCrawlJob(jobId);
  if (!job) return NextResponse.json({ error: "Unknown or expired crawl job" }, { status: 404 });
  return NextResponse.json({ job });
}

export async function POST(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const body = (await req.json().catch(() => ({}))) as {
      env?: string;
      scope?: string;
      url?: string;
      mode?: string;
      maxDepth?: unknown;
      preview?: boolean;
      force?: boolean;
    };
    const env = parseEnv(body.env);
    const scope = parseScope(body.scope);
    const guard = requireWritableScope(scope);
    if (guard) return guard;

    const url = String(body.url ?? "").trim();
    if (!url) throw new KbValidationError("url is required.");
    try {
      new URL(url);
    } catch {
      throw new KbValidationError("url is not a valid URL.");
    }
    const mode = parseMode(body.mode);
    // Page count is no longer client-supplied: the whole site is crawled up to a
    // server safety ceiling (a runaway-cost backstop, not a product limit).
    const limit = crawlMaxPages();
    const maxDepth = clampInt(body.maxDepth, 3, 1, 5);

    if (body.preview) {
      const links = await crawlPreview(url, mode, limit);
      const capped = links.length >= limit;
      return NextResponse.json({
        preview: true,
        mode,
        count: links.length,
        links: links.slice(0, limit),
        ceiling: limit,
        capped,
      });
    }

    const job = startCrawlJob({ env, scope, url, mode, limit, maxDepth, force: body.force === true });
    return NextResponse.json({ job }, { status: 202 });
  } catch (err) {
    return kbErrorResponse(err);
  }
}
