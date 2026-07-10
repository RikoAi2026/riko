import { NextResponse } from "next/server";
import { getToolCatalog } from "@/lib/server/tool-catalog-source";

/* ═══════════════════════════════════════════════════════════════
   GET /api/tools/catalog — the runtime tool catalog for the browser planner.

   riko-brain plans in the BROWSER, so it can't hit the RDS directly. This server
   route asks the rpc-api gateway (via the server-only loader) for the live tool
   catalog and hands the browser the snapshot; the planner rebuilds its tool list
   when generatedAt changes — so a tool added to ai_tool_definitions reaches the
   planner WITHOUT a web redeploy.

   Non-sensitive: tool names / descriptions / arg names / JSON schemas already
   ship in the committed client bundle today. When the gateway is unconfigured/
   unreachable the loader returns the committed baseline → identical to today.
   ═══════════════════════════════════════════════════════════════ */
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const snap = await getToolCatalog();
  return NextResponse.json(snap, { headers: { "cache-control": "no-store" } });
}
