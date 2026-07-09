import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "@/lib/server/bedrock-kb";
import { refreshCatalogNow } from "@/lib/server/tool-catalog-source";

/* ═══════════════════════════════════════════════════════════════
   POST /api/admin/tools/regenerate — admin-only "Refresh chat now".

   The catalog is now served live from the rpc-api gateway
   (get_chat_tools_catalog reads ai_tool_definitions on the RDS), so there is
   nothing to "regenerate" — a saved tool is already in the source of truth.
   This just force-refreshes the server's in-process cache (bypassing the TTL)
   so browsers pick up the change on their next /api/tools/catalog poll instead
   of waiting up to RIKO_TOOLS_REFRESH_SEC.
   ═══════════════════════════════════════════════════════════════ */
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const snap = await refreshCatalogNow();
    return NextResponse.json({
      ok: true,
      source: snap.source,
      count: snap.count,
      generatedAt: snap.generatedAt,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "refresh failed" },
      { status: 502 },
    );
  }
}
