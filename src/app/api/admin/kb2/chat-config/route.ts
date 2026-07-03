/* ═══════════════════════════════════════════════════════════════
   /api/admin/kb2/chat-config — GET { chatReadMode, chatReadEnvs }

   Reports which KB env(s) THIS deployment's chat retrieves from (resolved the
   same way the chat path resolves it — secret-bound, per box). Platform-admin
   gated; used only by the admin Knowledge › Overview so an operator can verify
   each box's mode at a glance. NEVER surfaced in the user-facing chat.
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, kbErrorResponse } from "@/lib/server/bedrock-kb";
import { resolveChatRead } from "@/lib/server/kb-v2";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const { mode, envs } = await resolveChatRead();
    return NextResponse.json({ chatReadMode: mode, chatReadEnvs: envs });
  } catch (err) {
    return kbErrorResponse(err);
  }
}
