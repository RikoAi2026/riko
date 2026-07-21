/* ═══════════════════════════════════════════════════════════════
   /api/agent/runs — the app's run-creation seam for the riko-agent service (A9).

   The app authenticates the session, resolves company_id SERVER-SIDE, and asks the
   service (loopback-only internal endpoint, shared key) to create a run. It returns
   {runId, runToken, eventsUrl, replyUrl} — the browser then opens the SSE stream
   DIRECTLY on the service with that short-lived token (SSE bypasses the app server).

   The internal key + service URL stay server-side (never shipped to the client),
   mirroring the /api/riko proxy's stance. company_id is never client-supplied in prod
   — it comes from the session; the dev harness may pass it (dev only), gated the same
   way /debug/* is.
   ═══════════════════════════════════════════════════════════════ */

import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const INTERNAL_URL = process.env.AGENT_INTERNAL_URL; // app → service (loopback in prod)
const INTERNAL_KEY = process.env.AGENT_INTERNAL_KEY;
const PUBLIC_BASE = process.env.AGENT_PUBLIC_BASE ?? ""; // browser → service (nginx /agent in prod)

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!INTERNAL_URL || !INTERNAL_KEY) {
    return NextResponse.json(
      { error: "agent service not configured (AGENT_INTERNAL_URL / AGENT_INTERNAL_KEY unset)" },
      { status: 503 },
    );
  }

  let body: { question?: string; threadId?: string; companyId?: number };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
  const question = (body.question ?? "").trim();
  if (!question) return NextResponse.json({ error: "question required" }, { status: 400 });

  // company_id resolution: PROD resolves from the authenticated session (Cognito →
  // membership). The dev harness passes it explicitly (this route sits behind the same
  // dev-only gate as /debug/*). Never trust a client-supplied company_id in prod.
  const companyId = resolveCompanyId(req, body.companyId);
  const userId = req.headers.get("x-dev-user-id") ?? process.env.RIKO_DEV_USER_ID ?? "dev";

  const res = await fetch(`${INTERNAL_URL}/internal/runs`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Agent-Key": INTERNAL_KEY },
    body: JSON.stringify({ question, threadId: body.threadId ?? `t-${Date.now()}`, companyId, userId }),
  });
  if (!res.ok) {
    return NextResponse.json({ error: `agent service error ${res.status}` }, { status: 502 });
  }
  const { runId, runToken } = (await res.json()) as { runId: string; runToken: string };

  return NextResponse.json({
    runId,
    runToken,
    eventsUrl: `${PUBLIC_BASE}/agent/runs/${runId}/events`,
    replyUrl: `${PUBLIC_BASE}/agent/runs/${runId}/reply`,
    stopUrl: `${PUBLIC_BASE}/agent/runs/${runId}/stop`,
    stateUrl: `${PUBLIC_BASE}/agent/runs/${runId}`,
  });
}

/** Dev: honor an explicit companyId (harness) or fall back to the dev default.
 *  Prod (P6): replace with session→membership resolution; ignore any client value. */
function resolveCompanyId(_req: NextRequest, fromBody?: number): number {
  if (typeof fromBody === "number" && Number.isFinite(fromBody)) return fromBody;
  return Number(process.env.AGENT_DEFAULT_COMPANY_ID ?? 77);
}
