/* ═══════════════════════════════════════════════════════════════
   /api/admin/kb2/jobs — the durable ingestion queue, read + control.
     GET  ?env=&kind=&limit=        list jobs newest-first (DynamoDB)
     POST json {action,jobId}       action = "retry" (re-run whole job) | "cancel"

   The job log IS the UI's source of truth — it survives refresh/redeploy
   because it lives in DynamoDB, not the web process. Platform-admin gated.
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, kbErrorResponse, KbValidationError } from "@/lib/server/bedrock-kb";
import { resolvePlatformAdmin } from "@/lib/server/platform-admin";
import { parseKbEnv, parseKind } from "@/lib/server/kb-v2";
import { listJobs, retryJob, cancelJob } from "@/lib/server/kb-jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const sp = req.nextUrl.searchParams;
    const env = parseKbEnv(sp.get("env"));
    const kind = parseKind(sp.get("kind"));
    const limit = parseInt(sp.get("limit") ?? "50", 10);
    const jobs = await listJobs(env, kind, Number.isFinite(limit) ? limit : 50);
    return NextResponse.json({ env, kind, jobs });
  } catch (err) {
    return kbErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const body = (await req.json().catch(() => ({}))) as { action?: string; jobId?: string };
    if (!body.jobId) return NextResponse.json({ error: "jobId is required" }, { status: 400 });
    const who = resolvePlatformAdmin(req);
    const requestedBy = who.email ?? who.sub ?? "admin";

    if (body.action === "retry") {
      const r = await retryJob(body.jobId, requestedBy);
      return NextResponse.json({ retried: true, ...r });
    }
    if (body.action === "cancel") {
      await cancelJob(body.jobId);
      return NextResponse.json({ canceled: true, jobId: body.jobId });
    }
    throw new KbValidationError(`Unknown action '${body.action}' (expected retry|cancel).`);
  } catch (err) {
    return kbErrorResponse(err);
  }
}
