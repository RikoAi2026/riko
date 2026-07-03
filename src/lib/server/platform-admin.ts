import "server-only";
import type { NextRequest } from "next/server";

/* ═══════════════════════════════════════════════════════════════
   platform-admin (server) — the single source of truth for the
   internal-admin gate, shared by the /api/riko proxy and the admin KB
   routes (src/app/api/admin/kb2/**).

   Decodes the Cognito id token (sent as x-riko-token) for its email and
   checks the RIKO_PLATFORM_ADMINS allowlist (comma-separated emails). The
   allowlist + the check stay server-side — clients only ever learn a
   boolean. Dev-box convenience: with NO allowlist configured and not in
   client mode, every signed-in dev-box user (already behind nginx
   basic-auth) qualifies; set RIKO_PLATFORM_ADMINS to lock it down. The
   client box (NEXT_PUBLIC_RIKO_MODE=client) never qualifies.
   ═══════════════════════════════════════════════════════════════ */

export interface PlatformAdminIdentity {
  is: boolean;
  email: string | null;
  sub: string | null;
}

export function resolvePlatformAdmin(req: NextRequest): PlatformAdminIdentity {
  const token = req.headers.get("x-riko-token");
  let email: string | null = null;
  let sub: string | null = null;
  if (token) {
    try {
      const payload = JSON.parse(
        Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"),
      ) as { email?: string; sub?: string };
      email = payload.email ?? null;
      sub = payload.sub ?? null;
    } catch {
      /* malformed token → not an admin */
    }
  }
  const allow = (process.env.RIKO_PLATFORM_ADMINS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  let is = !!email && allow.includes(email.toLowerCase());
  if (allow.length === 0 && process.env.NEXT_PUBLIC_RIKO_MODE !== "client") {
    is = true; // dev box / local — open until an allowlist is set
  }
  return { is, email, sub };
}
