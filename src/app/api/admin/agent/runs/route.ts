/* ═══════════════════════════════════════════════════════════════
   /api/admin/agent/runs — read-only window onto the agent run journal.

   Powers /admin → Agent → Runs. Same shape as the registry route: the web tier is DB-free,
   so this proxies to the riko-agent service over the loopback internal endpoint, and the
   internal key never reaches the browser.

   ⚠️ Run payloads contain REAL CUSTOMER FINANCIAL DATA — party names, balances, whole tool
   result sets. Two gates, deliberately: requireAdmin (platform admin, server-decided) here,
   and the shared internal key on the hop to the service. Do not relax either, and do not
   surface this outside /admin.

   GET               → recent runs + headline counts
   GET ?id=<runId>   → one run's full trajectory (events in order)
   GET ?filter=…     → all | attention | failed | partial | uncovered | costly
   GET ?offset=N     → page further back; the list is capped per request, and the UI says so

   Recipes have their own route (/api/admin/agent/recipes) now that they are editable — two paths
   to the same data is how one of them ends up stale. */

import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "@/lib/server/bedrock-kb";

export const dynamic = "force-dynamic";

const INTERNAL_URL = process.env.AGENT_INTERNAL_URL;
const INTERNAL_KEY = process.env.AGENT_INTERNAL_KEY;

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = requireAdmin(req);
  if (denied) return denied;
  if (!INTERNAL_URL || !INTERNAL_KEY) {
    return NextResponse.json(
      { error: "agent service not configured (AGENT_INTERNAL_URL / AGENT_INTERNAL_KEY unset)", code: "not_configured" },
      { status: 503 },
    );
  }

  const sp = req.nextUrl.searchParams;
  const id = sp.get("id");
  const path = id
    ? `/internal/runs/${encodeURIComponent(id)}/trace`
    : `/internal/runs/recent?limit=${encodeURIComponent(sp.get("limit") ?? "50")}` +
      `&offset=${encodeURIComponent(sp.get("offset") ?? "0")}` +
      `&filter=${encodeURIComponent(sp.get("filter") ?? "all")}`;

  try {
    const res = await fetch(`${INTERNAL_URL}${path}`, {
      headers: { "X-Agent-Key": INTERNAL_KEY },
      cache: "no-store",
    });
    return NextResponse.json(await res.json(), { status: res.status });
  } catch (e) {
    return NextResponse.json({ error: `agent service unreachable: ${(e as Error).message}` }, { status: 502 });
  }
}
