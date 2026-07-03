/* ═══════════════════════════════════════════════════════════════
   /api/admin/kb2/crawl — web-link ingestion into the v2 proprietary KB.
     POST { env, sourceType, url, mode, maxDepth?, force?, preview? }
       preview:true → 200 { preview, count, links, ceiling, capped }
       else         → 200 { queued, jobId, ingested, skipped, discovered }

   Option A (plan §1): the route FETCHES (Firecrawl) and writes pages to S3, then
   enqueues a durable ingest job — the page then lists/queues/promotes like an
   upload. proprietary-only; platform-admin gated. The fetch is synchronous;
   small crawls dominate (single page / small sitemap).
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, kbErrorResponse, KbValidationError } from "@/lib/server/bedrock-kb";
import { resolvePlatformAdmin } from "@/lib/server/platform-admin";
import { parseKbEnv, parseSourceType } from "@/lib/server/kb-v2";
import { crawlPreviewV2, runCrawlV2, crawlMaxPages, type CrawlMode } from "@/lib/server/kb-fetch-v2";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function parseMode(v: unknown): CrawlMode {
  const s = String(v ?? "single");
  if (s === "single" || s === "sitemap" || s === "crawl") return s;
  throw new KbValidationError(`Invalid crawl mode '${s}' (expected single|sitemap|crawl).`);
}
function clampInt(v: unknown, def: number, min: number, max: number): number {
  const n = parseInt(String(v ?? def), 10);
  return Math.min(Math.max(Number.isFinite(n) ? n : def, min), max);
}

export async function POST(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const body = (await req.json().catch(() => ({}))) as {
      env?: string; sourceType?: string; url?: string; mode?: string;
      maxDepth?: unknown; force?: boolean; preview?: boolean;
    };
    const env = parseKbEnv(body.env);
    const sourceType = parseSourceType(body.sourceType);
    const url = String(body.url ?? "").trim();
    if (!url) throw new KbValidationError("url is required.");
    try { new URL(url); } catch { throw new KbValidationError("url is not a valid URL."); }
    const mode = parseMode(body.mode);
    const limit = crawlMaxPages();

    if (body.preview) {
      const links = await crawlPreviewV2(url, mode, limit);
      return NextResponse.json({
        preview: true, mode, count: links.length, links: links.slice(0, limit),
        ceiling: limit, capped: links.length >= limit,
      });
    }

    // The crawl itself can take a while (sitemap = N scrapes; domain crawl polls
    // for minutes). Stream NDJSON progress so the UI shows live status — and the
    // steady event flow keeps the connection alive through proxies. Validation
    // above already ran, so we only stream the run.
    const who = resolvePlatformAdmin(req);
    const requestedBy = who.email ?? who.sub ?? "admin";
    const maxDepth = clampInt(body.maxDepth, 3, 1, 5);
    const force = body.force === true;
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (o: unknown) => controller.enqueue(encoder.encode(JSON.stringify(o) + "\n"));
        try {
          const r = await runCrawlV2({
            env, sourceType, url, mode, maxDepth, force, requestedBy,
            onProgress: (e) => send({ event: "progress", ...e }),
          });
          send({ event: "done", queued: r.jobId != null, ...r });
        } catch (err) {
          send({ event: "error", error: err instanceof Error ? err.message : "Crawl failed" });
        } finally {
          controller.close();
        }
      },
    });
    return new Response(stream, {
      headers: {
        "content-type": "application/x-ndjson; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        "x-accel-buffering": "no", // nginx: don't buffer, so progress is live
      },
    });
  } catch (err) {
    return kbErrorResponse(err);
  }
}
