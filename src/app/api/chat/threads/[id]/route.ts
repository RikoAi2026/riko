/* ═══════════════════════════════════════════════════════════════
   /api/chat/threads/[id] — one thread's turns, and its mutations
   (docs/CHAT-HISTORY-PERSISTENCE-PLAN.md §5).

     GET    ?limit=30&beforeSeq=<n>   newest-first page of turns ("load earlier")
     PATCH  {title?, pinned?}         rename / pin
     DELETE                           soft delete (agent_svc holds no DELETE grant)

   The GET also returns `openRun` when the thread has a run still in flight, with browser-
   ready URLs and a FRESH token. That is what lets a reload reattach to a live run instead of
   starting a second, separately billed one — the cost leak this whole plan exists to fix.
   ═══════════════════════════════════════════════════════════════ */

import { NextRequest, NextResponse } from "next/server";
import { callService, resolveOwner } from "@/lib/server/agent-owner";

export const dynamic = "force-dynamic";

const PUBLIC_BASE = process.env.AGENT_PUBLIC_BASE ?? ""; // browser → service (nginx /agent in prod)

const notConfigured = () =>
  NextResponse.json({ error: "agent service not configured", code: "not_configured" }, { status: 503 });

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await ctx.params;
  const { searchParams } = new URL(req.url);
  const { owner, error } = await resolveOwner(req, searchParams.get("companyId"));
  if (error) return error;

  const res = await callService(`/internal/threads/${encodeURIComponent(id)}/turns`, owner, {
    query: { limit: searchParams.get("limit"), beforeSeq: searchParams.get("beforeSeq") },
  });
  if (!res) return notConfigured();
  if (res.status === 404) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!res.ok) return NextResponse.json({ error: `agent service error ${res.status}` }, { status: 502 });

  const data = (await res.json()) as {
    thread: unknown;
    turns: unknown[];
    hasMore: boolean;
    openRun: { id: string; status: string; runToken: string } | null;
  };

  // Expand the open run into the same URL shape /api/agent/runs returns, so the card can
  // reattach with the code path it already uses for a fresh run.
  const openRun = data.openRun
    ? {
        runId: data.openRun.id,
        status: data.openRun.status,
        runToken: data.openRun.runToken,
        eventsUrl: `${PUBLIC_BASE}/agent/runs/${data.openRun.id}/events`,
        replyUrl: `${PUBLIC_BASE}/agent/runs/${data.openRun.id}/reply`,
        stopUrl: `${PUBLIC_BASE}/agent/runs/${data.openRun.id}/stop`,
        stateUrl: `${PUBLIC_BASE}/agent/runs/${data.openRun.id}`,
      }
    : null;

  return NextResponse.json({ ...data, openRun });
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await ctx.params;
  const { searchParams } = new URL(req.url);
  let body: { title?: unknown; pinned?: unknown; companyId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
  const { owner, error } = await resolveOwner(req, body.companyId ?? searchParams.get("companyId"));
  if (error) return error;

  // Only the two fields a user can change. `deleted` is deliberately NOT reachable here —
  // it has its own verb below, so a malformed rename can never delete a thread.
  const patch: { title?: string; pinned?: boolean } = {};
  if (typeof body.title === "string") patch.title = body.title;
  if (typeof body.pinned === "boolean") patch.pinned = body.pinned;
  if (!Object.keys(patch).length) return NextResponse.json({ error: "nothing to update" }, { status: 400 });

  const res = await callService(`/internal/threads/${encodeURIComponent(id)}`, owner, {
    method: "PATCH",
    body: patch,
  });
  if (!res) return notConfigured();
  if (res.status === 404) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!res.ok) return NextResponse.json({ error: `agent service error ${res.status}` }, { status: 502 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await ctx.params;
  const { searchParams } = new URL(req.url);
  const { owner, error } = await resolveOwner(req, searchParams.get("companyId"));
  if (error) return error;

  const res = await callService(`/internal/threads/${encodeURIComponent(id)}`, owner, {
    method: "PATCH",
    body: { deleted: true },
  });
  if (!res) return notConfigured();
  if (res.status === 404) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!res.ok) return NextResponse.json({ error: `agent service error ${res.status}` }, { status: 502 });
  return NextResponse.json({ ok: true });
}
