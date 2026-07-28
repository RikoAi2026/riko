/* ═══════════════════════════════════════════════════════════════
   /api/admin/agent/recipes — read and edit the metric recipe catalogue.

   Same shape as the other admin agent routes: the web tier is DB-free, so this proxies to
   riko-agent over the loopback internal endpoint behind requireAdmin.

   A recipe is the only registry kind that is EXECUTABLE rather than descriptive — it decides
   what a figure means. So the write path is deliberately two-step and the UI enforces it:

     POST { preview: true, recipe, companyId }  → validate + COMPUTE, returns candidate vs current
     POST { recipe, companyId }                 → validate + compute + store (service re-checks)

   The service validates again on save and on every boot, so a bad row can never reach a run
   even if this route were bypassed. Preview exists because a structurally-valid recipe can
   still be financially wrong, and seeing "0.61 → 1.64" is the only way to catch that.
   ═══════════════════════════════════════════════════════════════ */

import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "@/lib/server/bedrock-kb";

export const dynamic = "force-dynamic";

const INTERNAL_URL = process.env.AGENT_INTERNAL_URL;
const INTERNAL_KEY = process.env.AGENT_INTERNAL_KEY;

/** The signed-in admin's email — recorded as the audit `actor`. */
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

function guard() {
  if (!INTERNAL_URL || !INTERNAL_KEY) {
    return NextResponse.json(
      { error: "agent service not configured (AGENT_INTERNAL_URL / AGENT_INTERNAL_KEY unset)", code: "not_configured" },
      { status: 503 },
    );
  }
  return null;
}

async function proxy(path: string, init?: RequestInit) {
  try {
    const res = await fetch(`${INTERNAL_URL}${path}`, {
      ...init,
      headers: { ...(init?.headers ?? {}), "X-Agent-Key": INTERNAL_KEY! },
      cache: "no-store",
    });
    return NextResponse.json(await res.json(), { status: res.status });
  } catch (e) {
    return NextResponse.json({ error: `agent service unreachable: ${(e as Error).message}` }, { status: 502 });
  }
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = requireAdmin(req);
  if (denied) return denied;
  const bad = guard();
  if (bad) return bad;
  return proxy("/internal/recipes");
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const denied = requireAdmin(req);
  if (denied) return denied;
  const bad = guard();
  if (bad) return bad;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
  // A `validate` pass covers every live recipe, so it carries no `recipe` of its own.
  if (!body.validate && !body?.recipe) {
    return NextResponse.json({ ok: false, errors: ["recipe required"] }, { status: 400 });
  }

  // There is NO default company — the same rule as /api/agent/runs, and for the same reason.
  // Company ids are per-ENVIRONMENT: Bandra Soap is 77 on dev and 3 on prod, so a hardcoded
  // default does not mean "the test company", it means "whatever company happens to hold that id
  // here". An admin would then validate a recipe against the wrong books and see a plausible
  // number, which is exactly the failure the preview exists to prevent.
  const companyId = Number(body.companyId);
  if (!Number.isFinite(companyId) || companyId <= 0) {
    return NextResponse.json(
      { ok: false, errors: ["companyId required — pick the company whose books you are validating against"] },
      { status: 400 },
    );
  }

  // `validate` computes EVERY live recipe for this company and records the pass; `preview`
  // computes one candidate; neither is the same as saving.
  if (body.validate) {
    return proxy("/internal/recipes/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId,
        from: body.from, to: body.to,
        actor: adminEmail(req),
      }),
    });
  }

  const preview = Boolean(body.preview);
  return proxy(preview ? "/internal/recipes/preview" : "/internal/recipes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      recipe: body.recipe,
      companyId,
      from: body.from,
      to: body.to,
      notes: body.notes,
      // Identity is established HERE, never trusted from the client.
      actor: adminEmail(req),
    }),
  });
}
