/* ═══════════════════════════════════════════════════════════════
   /api/admin/kb/promote — the ONLY route that writes prod. Replicates a
   tested change from dev into the matching prod KB (copy the dev S3
   objects + sidecars → prod prefix, then sync prod).

   Guardrails: platform-admin gated; Customer scope rejected (view-only);
   an explicit confirm token (`KB-<SCOPE>-prod`) must accompany the call;
   every promotion is audit-logged (who / when / what → which KB) to a
   durable CloudWatch Logs group (P4.4). A dry-run/diff view is a fast follow.
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import {
  requireAdmin,
  requireWritableScope,
  kbErrorResponse,
  parseScope,
  promoteDocuments,
  KbValidationError,
} from "@/lib/server/bedrock-kb";
import { resolvePlatformAdmin } from "@/lib/server/platform-admin";
import { recordPromotionAudit } from "@/lib/server/kb-audit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const body = (await req.json().catch(() => ({}))) as {
      scope?: string;
      keys?: unknown;
      confirm?: string;
    };
    const scope = parseScope(body.scope);
    const guard = requireWritableScope(scope);
    if (guard) return guard;

    const expected = `KB-${scope.toUpperCase()}-prod`;
    if (body.confirm !== expected) {
      throw new KbValidationError(
        `Promotion requires confirm token "${expected}" (got ${body.confirm ? `"${body.confirm}"` : "none"}).`,
      );
    }
    const keys = Array.isArray(body.keys) ? body.keys.map(String).filter(Boolean) : [];
    if (!keys.length) throw new KbValidationError("keys (dev S3 keys to promote) are required.");

    const who = resolvePlatformAdmin(req);
    const result = await promoteDocuments({ scope, keys });

    // Durable audit (who / when / what → which prod KB). Best-effort: never
    // fails a promotion that already wrote prod; falls back to the app log.
    // Only audit when something actually landed in prod — a fully-failed
    // batch wrote nothing, so there is nothing to record.
    const audited = result.promoted.length
      ? await recordPromotionAudit({
          who: who.email ?? who.sub ?? "unknown",
          scope,
          target: expected,
          keys,
          promoted: result.promoted,
        })
      : false;

    // 200 with per-key results (promoted + failed); the client renders ✓/✗
    // and a Retry on the failures. Partial failure is not a request error.
    return NextResponse.json({ scope, target: expected, audited, ...result });
  } catch (err) {
    return kbErrorResponse(err);
  }
}
