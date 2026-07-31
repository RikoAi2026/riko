/* ═══════════════════════════════════════════════════════════════
   /api/admin/agent/reports — read and edit report specs.

   Same shape as the recipes route: the web tier is DB-free, so this proxies to riko-agent over the
   loopback internal endpoint behind requireAdmin.

   A report spec is declarative — which primitive to read, which columns may be shown, how the
   opening/totals/closing rows are built. It cannot inject a figure into prose the way a recipe can,
   but it can render an empty column or a meaningless total, so the write path is the same two-step:

     POST { preview: true, spec, companyId, … }  → validate + BUILD the document, return it
     POST { spec, companyId }                    → validate + build + store (service re-checks)

   There is NO default company, for the same reason as everywhere else on this surface: ids differ
   per environment (77 on dev, 3 on prod), so a default would quietly build against the wrong books.
   ═══════════════════════════════════════════════════════════════ */

import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "@/lib/server/bedrock-kb";

export const dynamic = "force-dynamic";

const INTERNAL_URL = process.env.AGENT_INTERNAL_URL;
const INTERNAL_KEY = process.env.AGENT_INTERNAL_KEY;

/** The signed-in admin's email — recorded as the audit `actor`, never trusted from the client. */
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
  return proxy("/internal/reports");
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
  if (!body?.spec) return NextResponse.json({ ok: false, errors: ["spec required"] }, { status: 400 });

  const companyId = Number(body.companyId);
  if (!Number.isFinite(companyId) || companyId <= 0) {
    return NextResponse.json(
      { ok: false, errors: ["companyId required — pick the company whose books you are building against"] },
      { status: 400 },
    );
  }

  const preview = Boolean(body.preview);
  return proxy(preview ? "/internal/reports/preview" : "/internal/reports", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      spec: body.spec,
      companyId,
      from: body.from,
      to: body.to,
      columns: body.columns,
      params: body.params,
      notes: body.notes,
      actor: adminEmail(req),
    }),
  });
}
