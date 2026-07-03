/* ═══════════════════════════════════════════════════════════════
   /api/admin/kb2/health — KB health for the Overview tab.
     GET ?env=   control-plane status (GetKnowledgeBase) + retrieval heartbeat

   Two cheap calls (no document drain), proprietary-only, platform-admin gated.
   Used to replace the throttling doc-count cards with a live "is it healthy +
   answering" signal.
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, kbErrorResponse } from "@/lib/server/bedrock-kb";
import { parseKbEnv, kbV2Health } from "@/lib/server/kb-v2";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const env = parseKbEnv(req.nextUrl.searchParams.get("env"));
    const health = await kbV2Health(env);
    return NextResponse.json({ env, ...health });
  } catch (err) {
    return kbErrorResponse(err);
  }
}
