/* ═══════════════════════════════════════════════════════════════
   /api/admin/kb/github — PUBLIC GitHub repo ingestion into the managed KB.
     POST { env, scope, repo, branch?, subpath?, preview:true }
        → 200 { preview, repo, branch, count, files, ceiling, capped, truncated }
     POST { env, scope, repo, branch?, paths?, force? }
        → 202 { job }   (background ingest of the selected files)
     GET  ?jobId=        → 200 { job } | 404   (poll progress)

   Keyed by {env, scope}; platform-admin gated; writable scopes only (the
   Company KB is view-only). Docs-only by extension; the operator picks which
   files in the preview step. Runs in-process on the persistent server
   (see kb-github.ts) and writes pages to S3 → Bedrock.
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
import { githubPreview, startGithubJob, getGithubJob, githubMaxFiles } from "@/lib/server/kb-github";
import { parseRepoInput } from "@/lib/github-src";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  const jobId = req.nextUrl.searchParams.get("jobId");
  if (!jobId) return NextResponse.json({ error: "jobId is required" }, { status: 400 });
  const job = getGithubJob(jobId);
  if (!job) return NextResponse.json({ error: "Unknown or expired ingest job" }, { status: 404 });
  return NextResponse.json({ job });
}

export async function POST(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const body = (await req.json().catch(() => ({}))) as {
      env?: string;
      scope?: string;
      repo?: string;
      branch?: string;
      subpath?: string;
      paths?: unknown;
      preview?: boolean;
      force?: boolean;
    };
    const env = parseEnv(body.env);
    const scope = parseScope(body.scope);
    const guard = requireWritableScope(scope);
    if (guard) return guard;

    const ref = parseRepoInput(String(body.repo ?? ""));
    if (!ref) {
      throw new KbValidationError("repo is required (owner/repo or a github.com URL).");
    }
    // Explicit branch/subpath fields override anything parsed from a tree URL.
    if (body.branch?.trim()) ref.branch = body.branch.trim();
    if (typeof body.subpath === "string" && body.subpath.trim()) ref.subpath = body.subpath.trim();

    const limit = githubMaxFiles();

    if (body.preview) {
      const { branch, files, truncated } = await githubPreview(ref, limit);
      return NextResponse.json({
        preview: true,
        repo: `${ref.owner}/${ref.repo}`,
        branch,
        count: files.length,
        files,
        ceiling: limit,
        capped: files.length >= limit,
        truncated,
      });
    }

    const paths = Array.isArray(body.paths)
      ? body.paths.filter((p): p is string => typeof p === "string")
      : [];
    const job = startGithubJob({ env, scope, ref, paths, limit, force: body.force === true });
    return NextResponse.json({ job }, { status: 202 });
  } catch (err) {
    return kbErrorResponse(err);
  }
}
