/* ═══════════════════════════════════════════════════════════════
   /api/kb/source?key=<s3-key> — resolves a KB source document to a
   short-lived, signed download URL and 302-redirects to it.

   Used by the chat "Why this answer" panel: each retrieved KB hit links
   here instead of carrying a baked-in URL, so the bucket stays PRIVATE
   and the link is signed fresh on every click — a saved chat trace never
   serves a stale/expired URL.

   SECURITY: only ever signs objects under the KB env/scope layout, never
   an arbitrary key, never a metadata sidecar. Scoped to static + advisory
   (global canon). The per-tenant `customer` scope is deliberately NOT
   served here: before customer KB carries real per-tenant files, this
   route MUST verify the caller's user_companies membership (mirroring the
   RPC gateway) — until then it stays out of reach.
   ═══════════════════════════════════════════════════════════════ */
import { NextRequest, NextResponse } from "next/server";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { s3Bucket, s3Client } from "@/lib/server/bedrock-kb";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** How long a signed source link stays valid after the user clicks it. */
const TTL_SECONDS = 300;

/** Only global-canon objects (v2 layout: <env>/proprietary/<static|advisory>/…),
 *  never a metadata sidecar or an arbitrary key. Customer scope stays out of reach. */
const ALLOWED_KEY = /^(dev|prod)\/proprietary\/(static|advisory)\/[^?]+$/;

export async function GET(req: NextRequest) {
  const key = req.nextUrl.searchParams.get("key")?.trim();
  if (!key) {
    return NextResponse.json({ error: "key is required" }, { status: 400 });
  }
  if (!ALLOWED_KEY.test(key) || key.endsWith(".metadata.json")) {
    return NextResponse.json({ error: "invalid key" }, { status: 400 });
  }

  try {
    const url = await getSignedUrl(
      s3Client(),
      new GetObjectCommand({ Bucket: s3Bucket(), Key: key }),
      { expiresIn: TTL_SECONDS },
    );
    return NextResponse.redirect(url, 302);
  } catch {
    return NextResponse.json({ error: "could not resolve source" }, { status: 502 });
  }
}
