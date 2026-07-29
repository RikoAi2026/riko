import "server-only";

/* ═══════════════════════════════════════════════════════════════
   Who is asking, and which company's books may they see?

   Extracted from /api/agent/runs so the chat-thread routes share ONE copy
   (docs/CHAT-HISTORY-PERSISTENCE-PLAN.md §5). This is the most security-sensitive logic in
   the agent surface, and a second copy is exactly how it goes wrong: that route's own
   comments record a previous cross-tenant leak, where an unresolvable user fell back to
   company 77 and was served someone else's books.

   The contract, unchanged from the original:
     • userId  — from the Cognito id token (x-riko-token), never from the body.
     • companyId — the client's value is a HINT, honoured only if the backend confirms
       membership. There is NO default company.
     • null companies  → we could not REACH the backend → 503, retryable.
     • empty companies → the user genuinely has no books → 409, terminal.
   Those two were once collapsed into the same fallback; they mean different things and need
   different words, so they stay distinct.
   ═══════════════════════════════════════════════════════════════ */

import { NextRequest, NextResponse } from "next/server";
import { RIKO_MODE } from "@/lib/feature-flags";

const API_BASE = process.env.RIKO_API_BASE; // backend gateway (membership source of truth)
const DEV_USER = process.env.RIKO_DEV_USER_ID;

/* Local-workstation escape hatch (AGENT-DEV-CUTOVER D5). BOTH conditions must hold, and both
   are false on every deployed box: RIKO_MODE must be "dev" (never true on the client build),
   and AGENT_ALLOW_UNVERIFIED_COMPANY=1 is deliberately absent from every drop-in. This is the
   ONLY path that may serve a company the backend did not vouch for. */
const ALLOW_UNVERIFIED_COMPANY =
  RIKO_MODE === "dev" && process.env.AGENT_ALLOW_UNVERIFIED_COMPANY === "1";

export interface AgentOwner {
  userId: string;
  companyId: number;
}

/** Decode the signed-in user from the Cognito id token (custom header x-riko-token, the
 *  app's transport past nginx basic-auth) — mirrors resolvePlatformAdmin. */
export function decodeUser(req: NextRequest): { sub?: string; email?: string } {
  const token = req.headers.get("x-riko-token");
  if (!token) return {};
  try {
    const p = JSON.parse(
      Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"),
    ) as { sub?: string; email?: string };
    return { sub: p.sub, email: p.email };
  } catch {
    return {};
  }
}

/** The signed-in user's companies, from the backend (JWT-scoped membership). Returns null if
 *  the backend isn't reachable/configured (pure-dev) so the caller can distinguish that from
 *  "this user has no books". */
export async function userCompanies(
  req: NextRequest,
): Promise<{ id: number; name: string }[] | null> {
  if (!API_BASE) return null;
  const token = req.headers.get("x-riko-token");
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (DEV_USER) headers["x-dev-user-id"] = DEV_USER; // dev-user fallback the gateway rides
  if (token) headers["authorization"] = `Bearer ${token}`; // real user → scopes to their companies
  try {
    const res = await fetch(`${API_BASE.replace(/\/$/, "")}/rpc/get_user_companies`, {
      method: "POST",
      headers,
      body: "{}",
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = await res.json();
    const rows = Array.isArray(data) ? data : (data.rows ?? data.data ?? []);
    return (rows as Array<{ id: unknown; name?: unknown }>)
      .map((r) => ({ id: Number(r.id), name: String(r.name ?? "") }))
      .filter((c) => Number.isFinite(c.id));
  } catch {
    return null;
  }
}

/** The signed-in user id, with the dev fallbacks the rest of the surface already accepts. */
export function resolveUserId(req: NextRequest): string {
  const u = decodeUser(req);
  return u.sub ?? u.email ?? req.headers.get("x-dev-user-id") ?? DEV_USER ?? "dev";
}

/**
 * Resolve (userId, companyId) for an agent-surface request, or the error response to return.
 *
 * `companyHint` is whatever the client claimed (query param or body) — used only to pick
 * among the companies the backend says the user actually belongs to.
 */
export async function resolveOwner(
  req: NextRequest,
  companyHint?: unknown,
): Promise<{ owner: AgentOwner; error?: never } | { owner?: never; error: NextResponse }> {
  const companies = await userCompanies(req);
  const hint = Number(companyHint);

  let companyId: number;
  if (companies && companies.length) {
    companyId = companies.some((c) => c.id === hint) ? hint : companies[0].id;
  } else if (ALLOW_UNVERIFIED_COMPANY) {
    companyId = Number.isFinite(hint) && hint > 0 ? hint : Number(process.env.AGENT_DEV_COMPANY_ID ?? 77);
  } else if (companies === null) {
    return {
      error: NextResponse.json(
        { error: "cannot verify company access", code: "backend_unavailable" },
        { status: 503 },
      ),
    };
  } else {
    return {
      error: NextResponse.json(
        { error: "no company linked to this account", code: "no_company" },
        { status: 409 },
      ),
    };
  }

  return { owner: { userId: resolveUserId(req), companyId } };
}

/* ── the service seam ────────────────────────────────────────────────────────
   The internal key + service URL stay server-side, never shipped to the client — same stance
   as the /api/riko proxy. */

const INTERNAL_URL = process.env.AGENT_INTERNAL_URL;
const INTERNAL_KEY = process.env.AGENT_INTERNAL_KEY;

/** Null when the riko-agent service isn't wired up in THIS environment. Callers turn that
 *  into `code: "not_configured"`, which the chat treats as "fall back to the legacy card" —
 *  fail safe, not fail broken. */
export function agentService(): { url: string; key: string } | null {
  if (!INTERNAL_URL || !INTERNAL_KEY) return null;
  return { url: INTERNAL_URL, key: INTERNAL_KEY };
}

/** Call an /internal/* endpoint on the service with the owner already resolved. */
export async function callService(
  path: string,
  owner: AgentOwner,
  init: { method?: string; query?: Record<string, string | number | null | undefined>; body?: unknown } = {},
): Promise<Response | null> {
  const svc = agentService();
  if (!svc) return null;
  const qs = new URLSearchParams({ userId: owner.userId, companyId: String(owner.companyId) });
  for (const [k, v] of Object.entries(init.query ?? {})) {
    if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
  }
  return fetch(`${svc.url.replace(/\/$/, "")}${path}?${qs.toString()}`, {
    method: init.method ?? "GET",
    headers: { "Content-Type": "application/json", "X-Agent-Key": svc.key },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
  });
}
