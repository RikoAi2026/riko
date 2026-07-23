import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "@/lib/server/bedrock-kb";
import { refreshCatalogNow } from "@/lib/server/tool-catalog-source";

/* ═══════════════════════════════════════════════════════════════
   POST /api/admin/tools/reload — force an immediate catalog re-read.

   After adding a tool to ai_tool_definitions, an admin hits this to refresh the
   server's cached catalog NOW (ignoring the TTL) by re-querying the rpc-api gateway,
   instead of waiting up to RIKO_TOOLS_REFRESH_SEC. Browsers pick up the change on
   their next /api/tools/catalog poll (or a page refresh). Admin-gated via the same
   platform-admin check used by the KB console.
   ═══════════════════════════════════════════════════════════════ */
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = requireAdmin(req);
  if (denied) return denied;
  // Forward the admin's token so the refresh authenticates to the gateway on prod.
  const token = req.headers.get("x-riko-token") ?? undefined;
  const snap = await refreshCatalogNow(token);
  return NextResponse.json({
    ok: true,
    source: snap.source,
    generatedAt: snap.generatedAt,
    count: snap.count,
  });
}
