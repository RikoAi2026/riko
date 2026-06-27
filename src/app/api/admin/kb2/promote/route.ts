/* ═══════════════════════════════════════════════════════════════
   /api/admin/kb2/promote — promote tested dev docs → prod (ENQUEUE).
     POST json { sourceType, keys, confirm:"promote" }

   The ONLY path that targets prod. Enqueues a durable promote job: the worker
   copies dev objects (+ sidecars) into the prod prefix, then ingests the prod
   proprietary KB — serialized through the same queue. proprietary-only;
   platform-admin gated. Returns a jobId (fire-and-forget). Plan §4 / §6.
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, kbErrorResponse } from "@/lib/server/bedrock-kb";
import { resolvePlatformAdmin } from "@/lib/server/platform-admin";
import { parseSourceType } from "@/lib/server/kb-v2";
import { enqueuePromote } from "@/lib/server/kb-jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const body = (await req.json().catch(() => ({}))) as {
      sourceType?: string;
      keys?: unknown;
      confirm?: string;
    };
    const sourceType = parseSourceType(body.sourceType);
    const keys = Array.isArray(body.keys) ? body.keys.filter((k): k is string => typeof k === "string") : [];
    const who = resolvePlatformAdmin(req);
    const result = await enqueuePromote({
      sourceType,
      keys,
      confirm: String(body.confirm ?? ""),
      requestedBy: who.email ?? who.sub ?? "admin",
    });
    return NextResponse.json({ queued: true, ...result });
  } catch (err) {
    return kbErrorResponse(err);
  }
}
