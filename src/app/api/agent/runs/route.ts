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
import { resolveOwner } from "@/lib/server/agent-owner";
import { IS_CLIENT_MODE } from "@/lib/feature-flags";

export const dynamic = "force-dynamic";

const INTERNAL_URL = process.env.AGENT_INTERNAL_URL; // app → service (loopback in prod)
const INTERNAL_KEY = process.env.AGENT_INTERNAL_KEY;
const PUBLIC_BASE = process.env.AGENT_PUBLIC_BASE ?? ""; // browser → service (nginx /agent in prod)

/* Company + user resolution moved to lib/server/agent-owner.ts, because the chat-thread
   routes need exactly the same rules and a second copy of tenancy logic is how it drifts.
   The semantics are unchanged — including the dev-only unverified-company escape hatch and
   the deliberate 503-vs-409 split. See that file for the contract. */

export async function POST(req: NextRequest): Promise<NextResponse> {
  // Runtime kill switch (docs/architecture/agent-loop.md). NEXT_PUBLIC_AGENT_CHAT is inlined at build
  // time, so it cannot roll anything back without a rebuild. This one is read per-request:
  // set AGENT_CHAT_DISABLED=1 in the systemd drop-in + `systemctl restart riko` and every
  // card falls back to the legacy RikoBrainCard within seconds.
  if (process.env.AGENT_CHAT_DISABLED === "1") {
    return NextResponse.json({ error: "agent chat disabled", code: "disabled" }, { status: 503 });
  }

  // The riko-agent service isn't wired up in THIS environment (no systemd unit / nginx route
  // yet). Carry `code: "not_configured"` so the card hands back to the legacy RikoBrainCard
  // exactly as it does for the kill switch — the user still gets an answer.
  //
  // This matters because AGENT_CHAT_ENABLED now defaults ON in dev mode: without this code,
  // merging to dev BEFORE the service is provisioned would show an error on every question
  // instead of quietly using the legacy brain. Fail safe, not fail broken.
  if (!INTERNAL_URL || !INTERNAL_KEY) {
    return NextResponse.json(
      {
        error: "agent service not configured (AGENT_INTERNAL_URL / AGENT_INTERNAL_KEY unset)",
        code: "not_configured",
      },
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

  // company_id + user resolution (docs/architecture/agent-loop.md). The client sends the active company
  // as a HINT (body.companyId, from useLiveCompany) + the Cognito id token (x-riko-token);
  // resolveOwner honours the hint ONLY if the backend confirms membership, and returns the
  // 503 (backend unreachable) / 409 (no books) split rather than defaulting to any company.
  const { owner, error } = await resolveOwner(req, body.companyId);
  if (error) return error;
  const { userId, companyId } = owner;

  const res = await fetch(`${INTERNAL_URL}/internal/runs`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Agent-Key": INTERNAL_KEY },
    /* `trace` asks the service to journal the raw LLM request/response per iteration, which the
       card renders under "Why this answer" — the same panel, and therefore the same gate:
       !IS_CLIENT_MODE. Derived here rather than passed by the browser so a client build can
       never opt in (and prod pays no SSE/journal cost for a panel it doesn't render). */
    body: JSON.stringify({ question, threadId: body.threadId ?? `t-${Date.now()}`, companyId, userId, attachments, trace: !IS_CLIENT_MODE }),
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
