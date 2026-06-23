/* ═══════════════════════════════════════════════════════════════
   /api/admin/kb/impact-test — the true before/after. Runs the operator's
   test query against BOTH the prod KB (baseline = what users get today)
   and the dev KB (candidate = prod + the staged change), returning both
   live RAG answers + hits side-by-side for eyeball delta judgement.
   No automated scoring in v1 (CFO-RAG-PLAN §9).

   The candidate must already be ingested into dev (via the sources /
   documents routes) before testing. Prod access here is retrieve-only.
   Each side is isolated: if prod isn't wired yet, the candidate still
   renders (the other side carries an error instead of failing the call).
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import {
  requireAdmin,
  kbErrorResponse,
  parseScope,
  kbRetrieve,
  kbRetrieveAndGenerate,
  type KbEnv,
  type KbScope,
} from "@/lib/server/bedrock-kb";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function side(env: KbEnv, scope: KbScope, query: string, companyId?: string) {
  try {
    const [rag, hits] = await Promise.all([
      kbRetrieveAndGenerate({ env, scope, query, companyId }),
      kbRetrieve({ env, scope, query, companyId }),
    ]);
    return { env, ok: true, answer: rag.answer, citations: rag.citations, hits };
  } catch (err) {
    return { env, ok: false, error: err instanceof Error ? err.message : "Retrieval failed" };
  }
}

export async function POST(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const body = (await req.json().catch(() => ({}))) as {
      scope?: string;
      query?: string;
      companyId?: string;
    };
    const scope = parseScope(body.scope);
    if (!body.query?.trim()) {
      return NextResponse.json({ error: "query is required" }, { status: 400 });
    }

    const [baseline, candidate] = await Promise.all([
      side("prod", scope, body.query, body.companyId),
      side("dev", scope, body.query, body.companyId),
    ]);
    return NextResponse.json({ scope, query: body.query, baseline, candidate });
  } catch (err) {
    return kbErrorResponse(err);
  }
}
