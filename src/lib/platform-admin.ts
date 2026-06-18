"use client";

/* ═══════════════════════════════════════════════════════════════
   platform-admin — is the signed-in user a Riko *platform* admin?

   This is the gate for the internal admin console — distinct from the
   per-org RBAC (Owner/Admin of a customer org). Riko staff sit ABOVE all
   orgs. The actual decision is made server-side by the proxy's /whoami
   route (decodes the Cognito id token, checks the RIKO_PLATFORM_ADMINS
   allowlist); the client only receives a boolean, so the allowlist never
   ships to the browser.

   P1 quick-start. P2 moves the source of truth to an RDS platform_admins
   table + the AWS gateway (with full JWT verification). Until then the
   dev box treats its signed-in users as admins (it sits behind nginx
   basic-auth — only the team gets in) and the client box never qualifies.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { getValidIdToken } from "./auth-context";

export interface PlatformAdmin {
  loading: boolean;
  isPlatformAdmin: boolean;
  email: string | null;
}

// Module-level cache so the gate resolves once per session, not per mount.
let cache: { isPlatformAdmin: boolean; email: string | null } | null = null;

export function usePlatformAdmin(): PlatformAdmin {
  const [state, setState] = useState<PlatformAdmin>(
    cache
      ? { loading: false, ...cache }
      : { loading: true, isPlatformAdmin: false, email: null },
  );

  useEffect(() => {
    if (cache) return;
    let alive = true;
    (async () => {
      try {
        const token = await getValidIdToken();
        const res = await fetch("/api/riko/whoami", {
          headers: token ? { "x-riko-token": token } : {},
          cache: "no-store",
        });
        const j = (await res.json().catch(() => ({}))) as {
          is_platform_admin?: boolean;
          email?: string | null;
        };
        const next = { isPlatformAdmin: !!j.is_platform_admin, email: j.email ?? null };
        cache = next;
        if (alive) setState({ loading: false, ...next });
      } catch {
        // No session / proxy not live → not an admin (graceful, no crash).
        if (alive) setState({ loading: false, isPlatformAdmin: false, email: null });
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  return state;
}

/** Force a re-fetch of the platform-admin status (e.g. after sign-in/out). */
export function refreshPlatformAdmin(): void {
  cache = null;
}
