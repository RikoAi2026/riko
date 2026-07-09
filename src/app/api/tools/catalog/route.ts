import { NextResponse } from "next/server";
import { getToolCatalog } from "@/lib/server/tool-catalog-source";

/* ═══════════════════════════════════════════════════════════════
   GET /api/tools/catalog — the runtime tool catalog for the browser planner.

   riko-brain plans in the BROWSER, so it can't read S3 (no AWS creds there).
   This server route reads the S3 artifact (via the server-only loader, which
   the gen-chat-tools Lambda writes) and hands the browser the snapshot; the
   planner rebuilds its tool list when generatedAt changes — so a tool added to
   ai_tool_definitions reaches the planner WITHOUT a web redeploy.

   Non-sensitive: tool names / descriptions / arg names / JSON schemas already
   ship in the committed client bundle today. When S3 is unconfigured/unreachable
   the loader returns the committed baseline → identical to today.
   ═══════════════════════════════════════════════════════════════ */
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const snap = await getToolCatalog();
  return NextResponse.json(snap, { headers: { "cache-control": "no-store" } });
}
