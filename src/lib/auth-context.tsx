"use client";

/* ═══════════════════════════════════════════════════════════════
   auth-context — the Riko login system, ported from the old app.

   Mirrors the old app's useAuth shape ({ user, loading, signOut } +
   signIn / signUp) and its demo-mode fallback (localStorage), which
   the old AuthProvider used alongside Supabase. FUNCTIONAL: real
   signup/signin/signout with per-account persistence; the user.id
   keys the credit wallet (lib/credits.ts).

   ── FLIP TO REAL (Cognito — "Milestone B") ─────────────────────
   The auth Lambdas are already deployed (auth/login-otp, msg91-otp,
   cognito-user-migration, public-password-reset). Swap signUp/signIn
   to the Cognito hosted flow / OTP endpoints and read the JWT 'sub'
   as user.id. The UI + gate below never change. Real signup also
   creates the auth.users row that the credit ledger's FK needs.
   ═══════════════════════════════════════════════════════════════ */

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

export interface RikoUser {
  id: string;
  email: string;
  fullName: string;
  phone?: string;
  createdAt: number;
  isDemo?: boolean;
}

interface Account extends RikoUser {
  /** demo-only, localStorage — NOT real security. Cognito owns this in prod. */
  password: string;
}

interface AuthContextValue {
  user: RikoUser | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  signUp: (
    email: string,
    password: string,
    fullName: string,
    phone?: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  signInDemo: () => void;
  signOut: () => void;
}

const SESSION_KEY = "riko_auth_session";
const ACCOUNTS_KEY = "riko_auth_accounts";

const AuthContext = createContext<AuthContextValue | null>(null);

function loadAccounts(): Account[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(ACCOUNTS_KEY) ?? "[]") as Account[];
  } catch {
    return [];
  }
}
function saveAccounts(a: Account[]): void {
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(a));
}
function publicUser(a: Account): RikoUser {
  const { password: _pw, ...rest } = a;
  void _pw;
  return rest;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<RikoUser | null>(null);
  const [loading, setLoading] = useState(true);

  // Restore session on mount.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (raw) setUser(JSON.parse(raw) as RikoUser);
    } catch {
      /* ignore */
    }
    setLoading(false);
  }, []);

  const persist = (u: RikoUser | null) => {
    setUser(u);
    if (typeof window === "undefined") return;
    if (u) localStorage.setItem(SESSION_KEY, JSON.stringify(u));
    else localStorage.removeItem(SESSION_KEY);
  };

  const signUp = useCallback(
    async (email: string, password: string, fullName: string, phone?: string) => {
      email = email.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: "Enter a valid email." };
      if (password.length < 6) return { ok: false, error: "Password must be at least 6 characters." };
      if (!fullName.trim()) return { ok: false, error: "Enter your name." };
      const accounts = loadAccounts();
      if (accounts.some((a) => a.email === email))
        return { ok: false, error: "An account with this email already exists. Sign in instead." };
      const acct: Account = {
        id: crypto.randomUUID(),
        email,
        fullName: fullName.trim(),
        phone,
        password,
        createdAt: Date.now(),
      };
      saveAccounts([...accounts, acct]);
      persist(publicUser(acct));
      return { ok: true };
    },
    [],
  );

  const signIn = useCallback(async (email: string, password: string) => {
    email = email.trim().toLowerCase();
    const accounts = loadAccounts();
    const acct = accounts.find((a) => a.email === email);
    if (!acct) return { ok: false, error: "No account found for that email. Sign up first." };
    if (acct.password !== password) return { ok: false, error: "Incorrect password." };
    persist(publicUser(acct));
    return { ok: true };
  }, []);

  const signInDemo = useCallback(() => {
    // A stable demo account so the wallet + history persist across the
    // session — mirrors the old app's demo_user bypass.
    persist({
      id: "demo-user",
      email: "demo@riko.ai",
      fullName: "Demo Founder",
      createdAt: Date.now(),
      isDemo: true,
    });
  }, []);

  const signOut = useCallback(() => persist(null), []);

  return (
    <AuthContext.Provider value={{ user, loading, signIn, signUp, signInDemo, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
