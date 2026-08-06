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

/* ---------- per-user detail (click-through drawer) ---------- */

export interface UserDetailCredits {
  total_credits: number; used_credits: number; remaining_credits: number;
  purchased_credits: number; referral_credits: number; plan_type: string | null;
  trial_start_date: string | null; trial_end_date: string | null;
  is_trial_active: boolean; last_credit_grant: string | null;
}

/** FALLBACK available-credits estimate from user_credits columns, used only
 *  when the live wallet RPC is unreachable. purchased_credits / referral_credits
 *  are CURRENT POOL BALANCES (verified against get_user_credit_balance), so the
 *  estimate is simply their sum — it just can't see banked daily/monthly credits.
 *  used_credits is a lifetime counter and must NOT be subtracted. */
export function availableCredits(c: UserDetailCredits): { remaining: number } {
  return { remaining: (c.purchased_credits ?? 0) + (c.referral_credits ?? 0) };
}

/* ---------- the REAL spendable wallet (same source as the app header) ---------- */

export interface AdminUserWallet {
  daily: number; monthly: number; purchased: number; referral: number;
  total: number; usedCredits: number; planType: string | null;
}

/** A user's live wallet via get_user_credit_balance — the SAME pool model the
 *  app header and the chat credit-gate read, so admin numbers always agree with
 *  what the user sees. Fetched AS that user through the staff-gated
 *  x-riko-admin-user impersonation header (see the /api/riko proxy). */
export async function getUserWallet(userId: string): Promise<AdminUserWallet | null> {
  const token = await getValidIdToken().catch(() => null);
  try {
    const headers: Record<string, string> = { "content-type": "application/json", "x-riko-admin-user": userId };
    if (token) headers["x-riko-token"] = token;
    const res = await fetch(`/api/riko/rpc/get_user_credit_balance`, { method: "POST", headers, body: "{}" });
    const j = (await res.json().catch(() => ({}))) as { success?: boolean; data?: unknown };
    if (!res.ok || j.success === false) return null;
    const r = (Array.isArray(j.data) ? j.data[0] : j.data) as Record<string, unknown> | undefined;
    if (!r) return null;
    const n = (v: unknown) => Number(v ?? 0) || 0;
    return {
      daily: n(r.daily), monthly: n(r.monthly), purchased: n(r.purchased), referral: n(r.referral),
      total: n(r.total), usedCredits: n(r.used_credits),
      planType: r.plan_type == null ? null : String(r.plan_type),
    };
  } catch {
    return null;
  }
}

export interface AdminUserSubscription {
  /** Live plan_type from get_subscription_status (trial / monthly / yearly / …). */
  planType: string | null;
  isLocked: boolean;
  endDate: string | null;
  daysRemaining: number;
}

/** A user's live subscription via get_subscription_status — the SAME source the
 *  trial banner / badge use. Self-scoped, so fetched AS that user through the
 *  staff-gated x-riko-admin-user impersonation header (see the /api/riko proxy). */
export async function getUserSubscription(userId: string): Promise<AdminUserSubscription | null> {
  const token = await getValidIdToken().catch(() => null);
  try {
    const headers: Record<string, string> = { "content-type": "application/json", "x-riko-admin-user": userId };
    if (token) headers["x-riko-token"] = token;
    const res = await fetch(`/api/riko/rpc/get_subscription_status`, { method: "POST", headers, body: "{}" });
    const j = (await res.json().catch(() => ({}))) as { success?: boolean; data?: unknown };
    if (!res.ok || j.success === false) return null;
    const r = (Array.isArray(j.data) ? j.data[0] : j.data) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      planType: r.plan_type == null ? null : String(r.plan_type),
      isLocked: r.is_locked === true,
      endDate: r.end_subscription_date == null ? null : String(r.end_subscription_date),
      daysRemaining: Number(r.days_remaining ?? 0) || 0,
    };
  } catch {
    return null;
  }
}
export interface UserDetail {
  profile: {
    id: string; email: string; full_name: string | null; phone: string | null;
    created_at: string | null; email_confirmed: boolean; onboarding_completed: boolean;
    tally_connected: boolean; subscription_status: string; last_activity_date: string | null;
    migrated_to_cognito: boolean | null;
  } | null;
  credits: UserDetailCredits | null;
  companies: AdminUserCompany[];
  usage_summary: { total_events: number; credits_spent: number; first_event: string | null; last_event: string | null };
  usage_by_feature: { feature: string; events: number; credits: number }[];
  usage_by_day: { day: string; events: number }[];
  recent_events: { feature: string; credits: number; session_id: string | null; created_at: string }[];
  subscriptions: { plan: string | null; amount: number | null; status: string | null; current_period_end: string | null }[];
  invoices: { number: string | null; amount: number | null; status: string | null; date: string | null }[];
}

/** Full usage detail for one user (profile, credits, companies, usage timeline, billing). */
export function getUserDetail(userId: string) {
  return adminRpc<UserDetail>("admin_user_detail", { p_user_id: userId });
}

/** Tally serial numbers for a batch of company ids, from the sparse
 *  company_profiles table (most companies have no row at all — see
 *  docs/architecture/environments.md). Returns only companies that have one;
 *  callers should treat a missing key as "no serial on file". */
export async function getCompanyTallySerials(companyIds: number[]): Promise<Record<number, string>> {
  if (companyIds.length === 0) return {};
  const r = await adminRpc<Record<string, string>>("admin_company_tally_serials", { p_company_ids: companyIds });
  if (!r.ok || !r.data) return {};
  const out: Record<number, string> = {};
  for (const [k, v] of Object.entries(r.data)) if (v) out[Number(k)] = v;
  return out;
}

/** Total credits the user has EVER purchased — summed from credit_transactions
 *  (the purchase ledger), the source of truth, via admin_user_purchased_credits.
 *  Returns null if the RPC isn't deployed yet (caller falls back to the pool). */
export async function getUserPurchasedCredits(userId: string): Promise<number | null> {
  const r = await adminRpc<number>("admin_user_purchased_credits", { _user_id: userId });
  if (!r.ok || r.data == null) return null;
  const n = Number(r.data);
  return Number.isFinite(n) ? n : null;
}

/* ---------- write actions (separate deployed Lambdas via the proxy) ---------- */

async function adminAction(
  path: string,
  body: Record<string, unknown>,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null; error: string | null }> {
  const token = await getValidIdToken().catch(() => null);
  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (token) headers["x-riko-token"] = token;
    const res = await fetch(`/api/riko/${path}`, { method: "POST", headers, body: JSON.stringify(body) });
    const j = (await res.json().catch(() => ({}))) as { error?: { message?: string } | string } & Record<string, unknown>;
    if (!res.ok) {
      const msg = typeof j.error === "string" ? j.error : (j.error?.message ?? `HTTP ${res.status}`);
      return { ok: false, status: res.status, data: null, error: msg };
    }
    return { ok: true, status: res.status, data: j, error: null };
  } catch (e) {
    return { ok: false, status: 0, data: null, error: e instanceof Error ? e.message : "Request failed" };
  }
}

/** Send the onboarding/welcome email to a user (backend sends via Resend). */
export function sendWelcomeEmail(email: string, userId?: string) {
  return adminAction("email/welcome", { email, userId });
}

/** Set a new permanent password for a user. Backend requires the signed-in
 *  caller to hold the RDS 'admin' role — otherwise it returns 403. */
export function resetUserPassword(userEmail: string, newPassword: string) {
  return adminAction("admin/reset-user-password", { userEmail, newPassword });
}

/* ---------- plan overrides (admin test tooling) ----------
   Two admin-only RPCs that write a target user's user_credits row directly, so
   staff can move an account onto Yearly or back onto a fresh trial without a
   Razorpay round-trip (used to exercise the trial banner / expiry-lock states).

   Both are admin_*-named on purpose: the /api/riko proxy staff-gates every
   admin_* rpc (platform-admin only), and the RDS functions themselves re-check
   has_role('admin') on the caller. A self-scoped equivalent must NOT be
   catalogued — it would let any signed-in browser grant itself Yearly or
   re-roll its own trial for free (the reason activate_yearly_subscription is
   deliberately kept out of the gateway catalog). See
   docs/backend/admin-plan-override-rpcs.md for the SQL + deploy steps. */

export interface AdminPlanResult {
  plan_type: string | null;
  end_subscription_date: string | null;
  is_trial_active?: boolean | null;
  /** Upfront credits granted by admin_set_user_yearly (900, mirrors a real
   *  yearly purchase). Absent on reset-to-trial. */
  credits_granted?: number | null;
}

/** Move a user onto the Yearly plan: plan_type='yearly', is_trial_active=false,
 *  end_subscription_date = now + 1 year. */
export function setUserYearly(userId: string) {
  return adminRpc<AdminPlanResult>("admin_set_user_yearly", { p_user_id: userId });
}

/** Reset a user to a FRESH trial: plan_type='trial', is_trial_active=true,
 *  trial_start_date=now, trial_end_date / end_subscription_date = now + `days`.
 *  `days` is admin-chosen (slider, 1–30); the RDS function clamps + defaults to
 *  7 when p_days is absent, so older callers stay valid. */
export function resetUserTrial(userId: string, days = 7) {
  return adminRpc<AdminPlanResult>("admin_reset_user_trial", { p_user_id: userId, p_days: days });
}

/** Extend a user's end_subscription_date by `months` (1–24), from the LATER of
 *  now and the existing end date — so extending never shortens access. Keeps
 *  trial_end_date in sync while the account is still on trial. Does NOT change
 *  plan_type. Returns the new end date. */
export function extendSubscription(userId: string, months = 1) {
  return adminRpc<AdminPlanResult>("admin_extend_subscription", { p_user_id: userId, p_months: months });
}

/* ---------- Tools board (ai_tool_definitions CRUD, admin only) ---------- */

export interface AdminToolDef {
  tool_name: string;
  rpc_function_name: string | null;
  description: string;
  input_schema: Record<string, unknown>;
  execution_notes: string | null;
  is_active: boolean;
  is_manual_written: boolean;
  tool_category: string | null;
  source: string | null;
  /** Which product surfaces call this fn — chat / dashboard / reports / … A fn can
   *  serve several, and muting it hits all of them. Optional so the UI still renders
   *  against a gateway that predates the surfaces column. */
  surfaces?: string[] | null;
  updated_at: string | null;
}

export interface UpsertToolInput {
  tool_name: string;
  rpc_function_name: string;
  description: string;
  input_schema: Record<string, unknown>;
  execution_notes?: string | null;
  is_active?: boolean;
}

/** All tool definitions (active + inactive) for the admin Tools board.
 *
 *  Post-fetch sanitisation: admin_* / rbac_* functions are console plumbing (the
 *  gen-tool-registry sweep excludes them with `EXCLUDE_FN`). If the DB still has
 *  stale surfaces = ['chat'] on one of them we strip it here so the tools panel
 *  doesn't wrongly label them as chat tools. */
export async function listAdminTools() {
  const r = await adminRpc<AdminToolDef[]>("admin_list_tools", {});
  if (r.ok && r.data) {
    const PLUMBING = /^(admin_|rbac_)/;
    for (const t of r.data) {
      const fn = t.rpc_function_name ?? t.tool_name;
      if (PLUMBING.test(fn) && Array.isArray(t.surfaces)) {
        t.surfaces = t.surfaces.filter((s) => s !== "chat");
        if (t.surfaces.length === 0) t.surfaces = null;
      }
    }
  }
  return r;
}

/** Create or update a tool. The RPC validates that the referenced function exists,
 *  is read-only (STABLE/IMMUTABLE), and is company-scoped — otherwise it errors. */
export function upsertAdminTool(t: UpsertToolInput) {
  return adminRpc<{ success: boolean; tool_name: string; action: string }>("admin_upsert_tool", {
    _tool_name: t.tool_name,
    _rpc_function_name: t.rpc_function_name,
    _description: t.description,
    _input_schema: t.input_schema,
    _execution_notes: t.execution_notes ?? null,
    _is_active: t.is_active ?? true,
  });
}

/** Soft enable/disable a tool (no hard delete). */
export function setToolActive(toolName: string, active: boolean) {
  return adminRpc<{ success: boolean; tool_name: string; is_active: boolean }>("admin_set_tool_active", {
    _tool_name: toolName,
    _active: active,
  });
}

/** Regenerate the S3 planner catalog from ai_tool_definitions NOW (instead of waiting
 *  for the nightly run) and refresh the server cache. Hits a Next admin route directly. */
export async function regenerateChatTools(): Promise<{ ok: boolean; data: Record<string, unknown> | null; error: string | null }> {
  const token = await getValidIdToken().catch(() => null);
  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (token) headers["x-riko-token"] = token;
    const res = await fetch("/api/admin/tools/regenerate", { method: "POST", headers });
    const j = (await res.json().catch(() => ({}))) as { error?: string } & Record<string, unknown>;
    if (!res.ok) return { ok: false, data: null, error: typeof j.error === "string" ? j.error : `HTTP ${res.status}` };
    return { ok: true, data: j, error: null };
  } catch (e) {
    return { ok: false, data: null, error: e instanceof Error ? e.message : "Request failed" };
  }
}
