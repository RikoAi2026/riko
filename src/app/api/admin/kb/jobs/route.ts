/* ═══════════════════════════════════════════════════════════════
   /api/admin/kb/jobs — ingestion-job status, so the console can show
   in-UI progress to INDEXED (operators have no AWS console).
   GET ?env=&scope=&type=S3[&jobId=...]
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import {
  requireAdmin,
  kbErrorResponse,
  parseEnv,
  parseScope,
  parseDsType,
  listIngestionJobs,
  getIngestionJob,
} from "@/lib/server/bedrock-kb";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const sp = req.nextUrl.searchParams;
    const env = parseEnv(sp.get("env"));
    const scope = parseScope(sp.get("scope"));
    const type = parseDsType(sp.get("type"));
    const jobId = sp.get("jobId");

    if (jobId) {
      const job = await getIngestionJob(env, scope, type, jobId);
      return NextResponse.json({ env, scope, type, job });
    }
    const jobs = await listIngestionJobs(env, scope, type);
    return NextResponse.json({ env, scope, type, jobs });
  } catch (err) {
    return kbErrorResponse(err);
  }
}
