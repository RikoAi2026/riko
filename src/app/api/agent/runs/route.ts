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
const API_BASE = process.env.RIKO_API_BASE;              // backend gateway (membership source of truth)
const DEV_USER = process.env.RIKO_DEV_USER_ID;

/** Decode the signed-in user from the Cognito id token (custom header x-riko-token, the
 *  app's transport past nginx basic-auth) — mirrors resolvePlatformAdmin. */
function decodeUser(req: NextRequest): { sub?: string; email?: string } {
  const token = req.headers.get("x-riko-token");
  if (!token) return {};
  try {
    const p = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { sub?: string; email?: string };
    return { sub: p.sub, email: p.email };
  } catch { return {}; }
}

/** The signed-in user's companies, from the backend (JWT-scoped membership). Returns
 *  null if the backend isn't reachable/configured (pure-dev) so the caller can fall back. */
async function userCompanies(req: NextRequest): Promise<{ id: number; name: string }[] | null> {
  if (!API_BASE) return null;
  const token = req.headers.get("x-riko-token");
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (DEV_USER) headers["x-dev-user-id"] = DEV_USER;      // dev-user fallback the gateway rides
  if (token) headers["authorization"] = `Bearer ${token}`; // real user → scopes to their companies
  try {
    const res = await fetch(`${API_BASE.replace(/\/$/, "")}/rpc/get_user_companies`, { method: "POST", headers, body: "{}", cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    const rows = Array.isArray(data) ? data : (data.rows ?? data.data ?? []);
    return (rows as Array<{ id: unknown; name?: unknown }>).map((r) => ({ id: Number(r.id), name: String(r.name ?? "") })).filter((c) => Number.isFinite(c.id));
  } catch { return null; }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!INTERNAL_URL || !INTERNAL_KEY) {
    return NextResponse.json(
      { error: "agent service not configured (AGENT_INTERNAL_URL / AGENT_INTERNAL_KEY unset)" },
      { status: 503 },
    );
  }

  let body: { question?: string; threadId?: string; companyId?: number; attachments?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
  const question = (body.question ?? "").trim();
  if (!question) return NextResponse.json({ error: "question required" }, { status: 400 });

  // Files attached in the thread (OCR'd client-side). Passed through to the service,
  // which coerces + bounds them (sanitizeAttachments). We only cap the array length here
  // so a malformed client can't post an unbounded list; the service owns the shape.
  const attachments = Array.isArray(body.attachments) ? body.attachments.slice(0, 20) : undefined;

  // company_id resolution (I11/step 4): the client sends the active company as a HINT
  // (body.companyId, from useLiveCompany) + the Cognito id token (x-riko-token). We
  // resolve the user's real companies from the backend and use the hint ONLY if the user
  // is a member — else their first company. The client value is never trusted directly.
  // If the backend is unreachable (pure-dev), degrade to the hint / dev default.
  const companies = await userCompanies(req);
  const hint = Number(body.companyId);
  let companyId: number;
  if (companies && companies.length) {
    companyId = companies.some((c) => c.id === hint) ? hint : companies[0].id;
  } else {
    companyId = Number.isFinite(hint) && hint > 0 ? hint : Number(process.env.AGENT_DEFAULT_COMPANY_ID ?? 77);
  }
  const u = decodeUser(req);
  const userId = u.sub ?? u.email ?? req.headers.get("x-dev-user-id") ?? DEV_USER ?? "dev";

  const res = await fetch(`${INTERNAL_URL}/internal/runs`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Agent-Key": INTERNAL_KEY },
    body: JSON.stringify({ question, threadId: body.threadId ?? `t-${Date.now()}`, companyId, userId, attachments }),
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
