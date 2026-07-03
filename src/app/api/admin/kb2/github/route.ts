/* ═══════════════════════════════════════════════════════════════
   /api/admin/kb2/github — PUBLIC GitHub repo ingestion into the v2 KB.
     POST { env, sourceType, repo, branch?, subpath?, paths?, force?, preview? }
       preview:true → 200 { preview, repo, branch, files, ceiling, capped, truncated }
       else         → 200 { queued, jobId, ingested, skipped, discovered }

   Like the crawl route (Option A): the route lists the repo, fetches the
   selected doc files (.md/.mdx/.txt/.rst/.adoc), writes them to S3, then enqueues
   a durable ingest job. proprietary-only; platform-admin gated.
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, kbErrorResponse, KbValidationError } from "@/lib/server/bedrock-kb";
import { resolvePlatformAdmin } from "@/lib/server/platform-admin";
import { parseKbEnv, parseSourceType } from "@/lib/server/kb-v2";
import { githubPreviewV2, runGithubV2, githubMaxFiles } from "@/lib/server/kb-fetch-v2";
import { parseRepoInput } from "@/lib/github-src";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const body = (await req.json().catch(() => ({}))) as {
      env?: string; sourceType?: string; repo?: string; branch?: string;
      subpath?: string; paths?: unknown; force?: boolean; preview?: boolean;
    };
    const env = parseKbEnv(body.env);
    const sourceType = parseSourceType(body.sourceType);
    const ref = parseRepoInput(String(body.repo ?? ""));
    if (!ref) throw new KbValidationError("Could not parse a GitHub owner/repo from the input.");
    // Form fields override anything parsed from a URL.
    if (body.branch?.trim()) ref.branch = body.branch.trim();
    if (body.subpath?.trim()) ref.subpath = body.subpath.trim();
    const limit = githubMaxFiles();

    if (body.preview) {
      const { branch, files, truncated } = await githubPreviewV2(ref, limit);
      return NextResponse.json({
        preview: true, repo: `${ref.owner}/${ref.repo}`, branch,
        count: files.length, files, ceiling: limit, capped: files.length >= limit, truncated,
      });
    }

    const paths = Array.isArray(body.paths) ? body.paths.filter((p): p is string => typeof p === "string") : [];
    const who = resolvePlatformAdmin(req);
    const r = await runGithubV2({
      env, sourceType, ref, paths, force: body.force === true,
      requestedBy: who.email ?? who.sub ?? "admin",
    });
    return NextResponse.json({ queued: r.jobId != null, ...r });
  } catch (err) {
    return kbErrorResponse(err);
  }
}
