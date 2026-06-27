/* ═══════════════════════════════════════════════════════════════
   /api/admin/kb2/retrieve — query-playground retrieval over a v2 KB.
     POST json { env, kind, query, sourceType?, companyId?, searchType? }

   Single-env retrieve (the building block the UI composes into dev / prod /
   dev+prod test views). proprietary filters by source_type (optional);
   customer REQUIRES company_id (the tenant boundary). Platform-admin gated.
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, kbErrorResponse, KbValidationError } from "@/lib/server/bedrock-kb";
import {
  parseKbEnv,
  parseKind,
  parseSourceType,
  parseSearchType,
  kbV2Retrieve,
  type SourceType,
} from "@/lib/server/kb-v2";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const body = (await req.json().catch(() => ({}))) as {
      env?: string;
      kind?: string;
      query?: string;
      sourceType?: string;
      companyId?: string;
      searchType?: string;
      numberOfResults?: number;
    };
    const env = parseKbEnv(body.env);
    const kind = parseKind(body.kind);
    const query = String(body.query ?? "").trim();
    if (!query) throw new KbValidationError("query is required.");
    const sourceType: SourceType | undefined = body.sourceType ? parseSourceType(body.sourceType) : undefined;
    const searchType = parseSearchType(body.searchType);

    const hits = await kbV2Retrieve({
      env,
      kind,
      query,
      sourceType,
      companyId: body.companyId,
      searchType,
      numberOfResults: body.numberOfResults,
    });
    return NextResponse.json({ env, kind, searchType, hits });
  } catch (err) {
    return kbErrorResponse(err);
  }
}
