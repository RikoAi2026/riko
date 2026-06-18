"use client";

import { createContext, useContext, useState, useEffect, useCallback, useMemo, ReactNode } from "react";
import { ROLES, type Role, type Permission, hasPerm, hasAnyPerm, canSeeTab, TAB_MODULE } from "./rbac";
import { useMyAccess, canAccessModule, type MyAccess } from "./access-live";

type RbacContextValue = {
  role: Role;
  setRole: (r: Role) => void;
  can: (perm: Permission) => boolean;
  canAny: (perms: Permission[]) => boolean;
  canSee: (tabId: string) => boolean;
  roleConfig: (typeof ROLES)[Role];
  /** Live RBAC access for the signed-in user (null → static-role fallback). */
  access: MyAccess | null;
  isOwner: boolean;
};

const RbacContext = createContext<RbacContextValue | null>(null);

export function RbacProvider({ children }: { children: ReactNode }) {
  const [role, setRoleState] = useState<Role>("admin");
  // Real per-user access (get_my_access). Null when not signed in / not live /
  // the RBAC RPCs aren't deployed yet — in which case we keep the existing
  // static-role behaviour (incl. the dev role-switcher).
  const { access } = useMyAccess();

  useEffect(() => {
    const stored = typeof window !== "undefined" ? localStorage.getItem("riko-role") : null;
    if (stored && stored in ROLES) setRoleState(stored as Role);
  }, []);

  const setRole = useCallback((r: Role) => {
    setRoleState(r);
    if (typeof window !== "undefined") localStorage.setItem("riko-role", r);
  }, []);

  /* can()/canAny() stay role-based — they back the entries maker-checker
     (ENTRY_MATRIX) + approval thresholds, which remain role-driven for now
     (action-level RBAC is the deferred phase). */
  const can = useCallback((perm: Permission) => hasPerm(role, perm), [role]);
  const canAny = useCallback((perms: Permission[]) => hasAnyPerm(role, perms), [role]);

  /* Tab/module visibility: live access (a signed-in user with an org) is the
     source of truth; otherwise fall back to the static role. Owner / legacy
     users resolve to all-access inside canAccessModule. */
  const canSee = useCallback(
    (tabId: string) =>
      access ? canAccessModule(access, TAB_MODULE[tabId] ?? tabId) : canSeeTab(role, tabId),
    [role, access],
  );

  const value = useMemo<RbacContextValue>(() => ({
    role,
    setRole,
    can,
    canAny,
    canSee,
    roleConfig: ROLES[role],
    access,
    isOwner: access?.is_owner ?? false,
  }), [role, setRole, can, canAny, canSee, access]);

  return <RbacContext.Provider value={value}>{children}</RbacContext.Provider>;
}

export function useRbac() {
  const ctx = useContext(RbacContext);
  if (!ctx) throw new Error("useRbac must be used within RbacProvider");
  return ctx;
}
