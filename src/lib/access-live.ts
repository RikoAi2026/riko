"use client";

/* ═══════════════════════════════════════════════════════════════
   access-live — the logged-in user's REAL access (RBAC).

   Calls get_my_access (migration 004) as the authenticated Cognito
   user (x-riko-token, same path as credits.ts — NOT the fixed dev
   user). Returns the org + role + effective module permissions +
   company/customer scope, or null when:
     • not in live mode (Vercel) / not signed in, or
     • the RBAC RPCs aren't deployed yet (404).
   On null, rbac-context falls back to the existing static role — so
   this is SAFE to ship before the backend rollout (it simply uses the
   current behaviour until get_my_access goes live).

   Honesty: a legacy/unmigrated user (no org member row) comes back
   `{ legacy: true }` with all-access — the deployed demo keeps working.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { getValidIdToken } from "./auth-context";
import { useLiveMode } from "./live-data";

export interface ModulePerm {
  can_access?: boolean;
  can_view?: boolean;
  can_create?: boolean;
  can_edit?: boolean;
  can_delete?: boolean;
  can_export?: boolean;
  can_approve?: boolean;
}

export interface MyAccess {
  legacy: boolean;
  org_id?: string | null;
  org_name?: string | null;
  is_owner: boolean;
  status?: string;
  role_name?: string | null;
  role_id?: string | null;
  company_access_type?: string;
  customer_access_type?: string;
  permissions: Record<string, ModulePerm>;
  accessible_company_ids: number[];
  assigned_ledger_ids?: number[];
}

/* module-level cache + pub/sub (one current user; refresh on demand) */
let cache: MyAccess | null = null;
let fetched = false;
let pending = false;
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

async function fetchMyAccess(force = false): Promise<void> {
  if (pending) return;
  if (fetched && !force) return;
  pending = true;
  try {
    const token = await getValidIdToken();
    if (!token) {
      cache = null;
      fetched = true;
      return;
    }
    const res = await fetch("/api/riko/rpc/get_my_access", {
      method: "POST",
      headers: { "content-type": "application/json", "x-riko-token": token },
      body: "{}",
    });
    if (!res.ok) {
      cache = null; // RBAC not deployed yet (404) / unauthorised → fall back to static role
      fetched = true;
      return;
    }
    const j = (await res.json()) as { success?: boolean; data?: unknown };
    const row = Array.isArray(j.data) ? (j.data[0] as Partial<MyAccess> | undefined) : undefined;
    if (!row || typeof row !== "object" || Object.keys(row).length === 0) {
      cache = null;
      fetched = true;
      return;
    }
    cache = {
      legacy: row.legacy ?? false,
      org_id: row.org_id ?? null,
      org_name: row.org_name ?? null,
      is_owner: row.is_owner ?? false,
      status: row.status,
      role_name: row.role_name ?? null,
      role_id: row.role_id ?? null,
      company_access_type: row.company_access_type,
      customer_access_type: row.customer_access_type ?? "all_customers",
      permissions: (row.permissions as Record<string, ModulePerm>) ?? {},
      accessible_company_ids: (row.accessible_company_ids as number[]) ?? [],
      assigned_ledger_ids: (row.assigned_ledger_ids as number[]) ?? [],
    };
    fetched = true;
  } catch {
    cache = null; // network/parse failure → fall back to static role
    fetched = true;
  } finally {
    pending = false;
    notify();
  }
}

/** Force a re-fetch (after the admin UI changes a role / member / scope). */
export function refreshMyAccess(): void {
  fetched = false;
  void fetchMyAccess(true);
}

/** The current user's live access, or null (→ caller falls back to static role). */
export function useMyAccess(): { access: MyAccess | null; loading: boolean } {
  const live = useLiveMode();
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    subs.add(bump);
    return () => {
      subs.delete(bump);
    };
  }, []);
  useEffect(() => {
    if (live) void fetchMyAccess();
  }, [live]);

  return { access: live ? cache : null, loading: live === true && !fetched };
}

/** Module ON/OFF for a user's access. Owner / legacy → always true; otherwise
 *  the effective can_access for that module. */
export function canAccessModule(access: MyAccess | null, moduleKey: string): boolean {
  if (!access) return false;
  if (access.legacy || access.is_owner) return true;
  if (access.permissions["*"]?.can_access) return true;
  return access.permissions[moduleKey]?.can_access === true;
}
