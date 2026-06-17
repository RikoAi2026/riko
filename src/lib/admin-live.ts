"use client";

/* ═══════════════════════════════════════════════════════════════
   admin-live — authed client for the PLATFORM-admin RPCs
   (admin_list_users, admin_platform_stats — read-only, SECURITY DEFINER
   on the dev RDS; allow-listed + platform-admin-gated at the Next proxy).

   Every call carries the Cognito id token (x-riko-token) so the proxy can
   confirm platform-admin identity. Returns { ok, data, error } and degrades
   gracefully (null + message) when live mode is off (Vercel) or the caller
   isn't staff — the screen shows a state instead of throwing.

   Shapes mirror the SQL exactly (verified live against 40 real users on the
   dev RDS). The gateway returns RETURNS-jsonb scalars FLATTENED at data[0]
   (not wrapped under the function name), so we read data[0] directly.
   ═══════════════════════════════════════════════════════════════ */

import { getValidIdToken } from "./auth-context";

export interface AdminUserCompany {
  id: number;
  name: string;
  erp_status: string | null;
}

export interface AdminUser {
  id: string;
  email: string;
  full_name: string | null;
  phone: string | null;
  created_at: string | null;
  email_confirmed: boolean;
  onboarding_completed: boolean;
  tally_connected: boolean;
  last_activity_date: string | null;
  total_queries: number;
  credits_remaining: number;
  subscription_status: string;
  companies: AdminUserCompany[];
  company_count: number;
}

export interface AdminUsersPage {
  total: number;
  users: AdminUser[];
}

export interface PlatformStats {
  total_users: number;
  confirmed_users: number;
  new_users_7d: number;
  new_users_30d: number;
  onboarded_users: number;
  tally_connected_users: number;
  total_companies: number;
  connected_companies: number;
  total_queries: number;
  active_subscriptions: number;
  credits_remaining_total: number;
  signups_by_day: { day: string; count: number }[];
}

async function adminRpc<T>(
  fn: string,
  params: Record<string, unknown> = {},
): Promise<{ ok: boolean; data: T | null; error: string | null }> {
  // Attach the Cognito token when signed in (so a configured RIKO_PLATFORM_ADMINS
  // allowlist can match by email), but don't REQUIRE it — the proxy is the
  // enforcement point (dev-open on the dev box, 403 when locked down). This
  // mirrors the live-data screens, which ride the server-side dev-user header.
  const token = await getValidIdToken().catch(() => null);
  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (token) headers["x-riko-token"] = token;
    const res = await fetch(`/api/riko/rpc/${fn}`, {
      method: "POST",
      headers,
      body: JSON.stringify(params),
    });
    const j = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      data?: unknown;
      error?: { message?: string } | string;
    };
    if (!res.ok || j.success === false) {
      const msg = typeof j.error === "string" ? j.error : (j.error?.message ?? `HTTP ${res.status}`);
      return { ok: false, data: null, error: msg };
    }
    // RETURNS-jsonb scalar → gateway flattens it to data[0].
    const first = Array.isArray(j.data) ? (j.data[0] as T) : (j.data as T);
    return { ok: true, data: first ?? null, error: null };
  } catch (e) {
    return { ok: false, data: null, error: e instanceof Error ? e.message : "Request failed" };
  }
}

/** Paginated signups list (email, phone, connected companies, credits, …). */
export function listAdminUsers(limit = 200, offset = 0) {
  return adminRpc<AdminUsersPage>("admin_list_users", { p_limit: limit, p_offset: offset });
}

/** Platform-wide KPIs + a 30-day signups histogram. */
export function getPlatformStats() {
  return adminRpc<PlatformStats>("admin_platform_stats", {});
}
