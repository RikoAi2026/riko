/* ═══════════════════════════════════════════════════════════════
   /api/admin/kb/retrieve — the tenant-filtered playground retrieval
   (also the impact-test's raw-hits source). SEMANTIC|HYBRID.

   The Customer-scope company_id filter is enforced server-side in the
   seam (kbRetrieve) — a missing company_id is a 400, never a silent
   cross-tenant read. Accepts env=dev|prod (prod = read-only baseline).
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import {
  requireAdmin,
  kbErrorResponse,
  parseEnv,
  parseScope,
  kbRetrieve,
} from "@/lib/server/bedrock-kb";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const body = (await req.json().catch(() => ({}))) as {
      env?: string;
      scope?: string;
      query?: string;
      searchType?: string;
      companyId?: string;
      numberOfResults?: number;
    };
    const env = parseEnv(body.env);
    const scope = parseScope(body.scope);
    if (!body.query?.trim()) {
      return NextResponse.json({ error: "query is required" }, { status: 400 });
    }
    const searchType = body.searchType === "SEMANTIC" ? "SEMANTIC" : "HYBRID";
    const hits = await kbRetrieve({
      env,
      scope,
      query: body.query,
      searchType,
      companyId: body.companyId,
      numberOfResults: body.numberOfResults,
    });
    return NextResponse.json({ env, scope, searchType, hits });
  } catch (err) {
    return kbErrorResponse(err);
  }
}
