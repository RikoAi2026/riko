/* ═══════════════════════════════════════════════════════════════
   POST /api/chat/threads/[id]/turns — append a turn the AGENT did not produce
   (docs/CHAT-HISTORY-PERSISTENCE-PLAN.md §4.2).

   Agent turns are written by the service itself (it holds the answer the moment the loop
   finishes, so they survive the tab closing). This endpoint covers everything else, which
   MUST be persisted too — once localStorage is deleted, an unpersisted turn is a turn that
   vanishes on reload:
     • legacy RikoBrainCard answers, whenever the kill switch or `not_configured` falls back
     • procedure launches, voucher flows, OCR uploads, canned/mock intents
     • the one-time import of a user's existing localStorage history

   Body: { role: "user"|"assistant", payload: {...}, title?: string }
   `payload` is the versioned render snapshot ({v, kind, ...}) — see services/riko-agent/
   src/snapshot.ts for the shapes the service writes.
   ═══════════════════════════════════════════════════════════════ */

import { NextRequest, NextResponse } from "next/server";
import { callService, resolveOwner } from "@/lib/server/agent-owner";

export const dynamic = "force-dynamic";

/* A turn is one chat message, not a document. This bounds what a client can push into the
   permanent transcript; the service caps agent-authored payloads separately (shedTables). */
const MAX_PAYLOAD_BYTES = 512 * 1024;

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await ctx.params;
  let body: { role?: unknown; payload?: unknown; title?: unknown; companyId?: unknown; clientId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }

  const role = body.role === "assistant" || body.role === "user" ? body.role : null;
  if (!role) return NextResponse.json({ error: "role must be user or assistant" }, { status: 400 });
  if (!body.payload || typeof body.payload !== "object" || Array.isArray(body.payload)) {
    return NextResponse.json({ error: "payload must be an object" }, { status: 400 });
  }
  if (JSON.stringify(body.payload).length > MAX_PAYLOAD_BYTES) {
    return NextResponse.json({ error: "payload too large" }, { status: 413 });
  }

  const { owner, error } = await resolveOwner(req, body.companyId);
  if (error) return error;

  const res = await callService(`/internal/threads/${encodeURIComponent(id)}/turns`, owner, {
    method: "POST",
    body: {
      role,
      payload: body.payload,
      title: typeof body.title === "string" ? body.title : undefined,
      // Per-message idempotency key (006) — a reload must not re-post the same turn.
      clientId: typeof body.clientId === "string" ? body.clientId : undefined,
    },
  });
  if (!res) {
    return NextResponse.json(
      { error: "agent service not configured", code: "not_configured" },
      { status: 503 },
    );
  }
  // 404 = the thread id belongs to another (user, company). Same response as "no such
  // thread", deliberately: a caller must not be able to probe for other people's ids.
  if (res.status === 404) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!res.ok) return NextResponse.json({ error: `agent service error ${res.status}` }, { status: 502 });
  return NextResponse.json(await res.json());
}
