"use client";

/* ═══════════════════════════════════════════════════════════════
   rbac-admin — authed client for the RBAC admin RPCs (migration 004).

   Every call carries the Cognito id token (x-riko-token) so the backend
   runs as the real signed-in admin (the rbac_* SQL fns self-guard:
   user/role-management only, Owner immutable, no self-escalation, all
   audited). Returns null on no-token / error so the UI can show a state
   instead of throwing. These RPCs go live with the backend rollout (R8);
   until then they return errors and the screen shows an empty/"not live"
   state — same graceful-degradation pattern as access-live.
   ═══════════════════════════════════════════════════════════════ */

import { getValidIdToken } from "./auth-context";

async function adminRpc<T = Record<string, unknown>>(
  fn: string,
  params: Record<string, unknown> = {},
): Promise<{ ok: boolean; data: T[] | null; error: string | null }> {
  const token = await getValidIdToken();
  if (!token) return { ok: false, data: null, error: "Sign in to manage access." };
  try {
    const res = await fetch(`/api/riko/rpc/${fn}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-riko-token": token },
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
    return { ok: true, data: (j.data as T[]) ?? [], error: null };
  } catch (e) {
    return { ok: false, data: null, error: e instanceof Error ? e.message : "Request failed" };
  }
}

/* ---------- types (mirror the SQL return shapes) ---------- */

export interface RoleRow {
  id: string;
  name: string;
  description: string | null;
  is_system_role: boolean;
  default_customer_access_type: string;
  user_count: number;
  module_count: number;
}
export interface RolePerm {
  can_access?: boolean;
  can_view?: boolean;
  can_create?: boolean;
  can_edit?: boolean;
  can_delete?: boolean;
  can_export?: boolean;
  can_approve?: boolean;
}
export interface RoleDetail {
  id: string;
  name: string;
  description: string | null;
  is_system_role: boolean;
  default_customer_access_type: string;
  permissions: Record<string, RolePerm>;
}
export interface MemberRow {
  auth_user_id: string;
  email: string;
  full_name: string;
  role_id: string | null;
  role_name: string | null;
  status: string;
  company_access_type: string;
  customer_access_type: string;
  assigned_customer_count: number;
  joined_at: string | null;
}
export interface MemberDetail {
  auth_user_id: string;
  email: string;
  full_name: string;
  role_id: string | null;
  role_name: string | null;
  status: string;
  company_access_type: string;
  customer_access_type: string;
  effective_permissions: Record<string, RolePerm>;
  overrides: { module_key: string; permission_key: string; value: boolean }[];
  assigned_parties: { ledger_id: number; company_id: number; ledger_name: string }[];
}
export interface AuditRow {
  id: string;
  actor_user_id: string | null;
  actor_email: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}
export interface CompanyParty {
  ledger_id: number;
  ledger_name: string;
  ledger_group: string | null;
}

/** A module grant row sent to create/update role. */
export interface ModuleGrant {
  module_key: string;
  can_access: boolean;
  can_view?: boolean;
  can_create?: boolean;
  can_edit?: boolean;
  can_delete?: boolean;
  can_export?: boolean;
  can_approve?: boolean;
}

/* ---------- roles ---------- */
export const listRoles = () => adminRpc<RoleRow>("rbac_list_roles");
export const roleDetail = (p_role_id: string) =>
  adminRpc<RoleDetail>("rbac_role_detail", { p_role_id }).then((r) => ({ ...r, one: r.data?.[0] ?? null }));
export const createRole = (
  p_name: string,
  p_description: string,
  p_default_customer_access: string,
  p_modules: ModuleGrant[],
) => adminRpc("rbac_create_role", { p_name, p_description, p_default_customer_access, p_modules });
export const updateRole = (
  p_role_id: string,
  p_name: string | null,
  p_description: string | null,
  p_default_customer_access: string | null,
  p_modules: ModuleGrant[] | null,
) => adminRpc("rbac_update_role", { p_role_id, p_name, p_description, p_default_customer_access, p_modules });
export const duplicateRole = (p_role_id: string, p_new_name: string) =>
  adminRpc("rbac_duplicate_role", { p_role_id, p_new_name });
export const deleteRole = (p_role_id: string) => adminRpc("rbac_delete_role", { p_role_id });

/* ---------- members + invitations ---------- */
export const listMembers = () => adminRpc<MemberRow>("rbac_list_members");
export const memberDetail = (p_user_id: string) =>
  adminRpc<MemberDetail>("rbac_member_detail", { p_user_id }).then((r) => ({ ...r, one: r.data?.[0] ?? null }));
export const inviteUser = (
  p_email: string,
  p_role_id: string,
  p_company_access: string,
  p_customer_access: string,
  p_company_ids: number[],
  p_ledger_ids: number[],
) => adminRpc("rbac_invite_user", { p_email, p_role_id, p_company_access, p_customer_access, p_company_ids, p_ledger_ids });
export const updateMember = (
  p_user_id: string,
  p_role_id: string | null,
  p_status: string | null,
  p_company_access: string | null,
  p_customer_access: string | null,
) => adminRpc("rbac_update_member", { p_user_id, p_role_id, p_status, p_company_access, p_customer_access });
export const deactivateMember = (p_user_id: string) => adminRpc("rbac_deactivate_member", { p_user_id });
export const assignCustomers = (p_user_id: string, p_company_id: number, p_ledger_ids: number[]) =>
  adminRpc("rbac_assign_customers", { p_user_id, p_company_id, p_ledger_ids });
export const setOverride = (
  p_user_id: string,
  p_module_key: string,
  p_permission_key: string,
  p_value: boolean | null,
) => adminRpc("rbac_set_override", { p_user_id, p_module_key, p_permission_key, p_value });

/* ---------- customer-assignment picker + audit ---------- */
export const listCompanyParties = (p_company_id: number, p_search = "") =>
  adminRpc<CompanyParty>("rbac_list_company_parties", { p_company_id, p_search });
export const listAudit = (p_limit = 100) => adminRpc<AuditRow>("rbac_list_audit", { p_limit });
