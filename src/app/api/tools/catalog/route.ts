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

export async function GET(req: Request): Promise<NextResponse> {
  // Forward the signed-in caller's Cognito id token (sent as x-riko-token, same as
  // the /api/riko proxy) so the loader can authenticate the live catalog read on
  // prod, where the dev-auth shim is off. Absent (logged-out / dev box) → the
  // loader falls back to the dev-user shim, then the committed baseline.
  const token = req.headers.get("x-riko-token") ?? undefined;
  const snap = await getToolCatalog(token);
  return NextResponse.json(snap, { headers: { "cache-control": "no-store" } });
}
