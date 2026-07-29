/* ═══════════════════════════════════════════════════════════════
   GET /api/chat/threads — one page of the chat side panel's history
   (docs/CHAT-HISTORY-PERSISTENCE-PLAN.md §5).

   Query: ?limit=20&cursor=<opaque>&q=<title search>&companyId=<hint>

   The browser never reaches the riko-agent service directly for threads: this route
   authenticates the session, resolves the company server-side, and passes the owner to the
   service's loopback endpoint. A client cannot ask for another user's history because it
   never gets to state whose history it wants.
   ═══════════════════════════════════════════════════════════════ */

import { NextRequest, NextResponse } from "next/server";
import { callService, resolveOwner } from "@/lib/server/agent-owner";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const { searchParams } = new URL(req.url);
  const { owner, error } = await resolveOwner(req, searchParams.get("companyId"));
  if (error) return error;

  const res = await callService("/internal/threads", owner, {
    query: {
      limit: searchParams.get("limit"),
      cursor: searchParams.get("cursor"),
      q: searchParams.get("q"),
    },
  });

  // Service not wired up in this environment. Mirrors /api/agent/runs: the chat treats
  // `not_configured` as "there is no server history here", NOT as an error to show.
  if (!res) {
    return NextResponse.json(
      { error: "agent service not configured", code: "not_configured" },
      { status: 503 },
    );
  }
  if (!res.ok) {
    return NextResponse.json({ error: `agent service error ${res.status}` }, { status: 502 });
  }
  return NextResponse.json(await res.json());
}
