/* ═══════════════════════════════════════════════════════════════
   /api/admin/agent/registry — the admin console's window onto the agent registry.

   The web tier has no database driver (deliberately: no `pg` dependency, and the dev VPC has
   no route to RDS), so this proxies to the riko-agent service over the loopback internal
   endpoint — the same seam /api/agent/runs already uses. The internal key never leaves the
   server.

   Admin identity is established HERE (requireAdmin, the same platform-admin gate the KB
   console uses) and passed down as `actor`, so the service's audit trail records a real
   person rather than "the app".

   GET  ?kind=prompt|tool|pricing|config   → items + generatedAt + stale
   GET  ?audit=1&kind=..&key=..            → change history for one item
   POST {kind,key,value|active,notes}      → edit or toggle, audited
   ═══════════════════════════════════════════════════════════════ */

import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "@/lib/server/bedrock-kb";

export const dynamic = "force-dynamic";

const INTERNAL_URL = process.env.AGENT_INTERNAL_URL;
const INTERNAL_KEY = process.env.AGENT_INTERNAL_KEY;

function notConfigured() {
  return NextResponse.json(
    { error: "agent service not configured (AGENT_INTERNAL_URL / AGENT_INTERNAL_KEY unset)", code: "not_configured" },
    { status: 503 },
  );
}

/** The signed-in admin's email — the audit trail's `actor`. Same decode as /api/agent/runs. */
function adminEmail(req: NextRequest): string {
  const token = req.headers.get("x-riko-token");
  if (!token) return "unknown-admin";
  try {
    const p = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { email?: string; sub?: string };
    return p.email ?? p.sub ?? "unknown-admin";
  } catch {
    return "unknown-admin";
  }
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = requireAdmin(req);
  if (denied) return denied;
  if (!INTERNAL_URL || !INTERNAL_KEY) return notConfigured();

  const sp = req.nextUrl.searchParams;
  const path = sp.get("audit")
    ? `/internal/registry/audit?kind=${encodeURIComponent(sp.get("kind") ?? "")}&key=${encodeURIComponent(sp.get("key") ?? "")}`
    : `/internal/registry${sp.get("kind") ? `?kind=${encodeURIComponent(sp.get("kind")!)}` : ""}`;

  try {
    const res = await fetch(`${INTERNAL_URL}${path}`, { headers: { "X-Agent-Key": INTERNAL_KEY }, cache: "no-store" });
    return NextResponse.json(await res.json(), { status: res.status });
  } catch (e) {
    return NextResponse.json({ error: `agent service unreachable: ${(e as Error).message}` }, { status: 502 });
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = requireAdmin(req);
  if (denied) return denied;
  if (!INTERNAL_URL || !INTERNAL_KEY) return notConfigured();

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }

  // "apply now" — force the service to re-read, so an edit takes effect immediately rather
  // than on the next TTL tick.
  const path = body.reload ? "/internal/registry/reload" : "/internal/registry";
  const payload = body.reload ? {} : { ...body, actor: adminEmail(req) };

  try {
    const res = await fetch(`${INTERNAL_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Agent-Key": INTERNAL_KEY },
      body: JSON.stringify(payload),
    });
    return NextResponse.json(await res.json(), { status: res.status });
  } catch (e) {
    return NextResponse.json({ error: `agent service unreachable: ${(e as Error).message}` }, { status: 502 });
  }
}
