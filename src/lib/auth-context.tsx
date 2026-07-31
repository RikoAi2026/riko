"use client";

/* ═══════════════════════════════════════════════════════════════
   auth-context — REAL Cognito auth (Milestone B, live).

   Talks to the Cognito User Pool directly over its public JSON API
   (SignUp → email code → ConfirmSignUp → InitiateAuth USER_PASSWORD
   → JWT). The ID token is the identity Riko's API gateway verifies;
   its `sub` is the user id that keys the RDS credit wallet (a
   PostConfirmation Lambda seeds auth.users + a trial wallet on
   signup, satisfying the user_credits FK).

   Tokens live in localStorage and auto-refresh via the refresh token.
   `getValidIdToken()` is the module-level accessor non-React code
   (credits.ts, the rpc helper) uses to attach `Authorization: Bearer`.

   Pool + client ids are PUBLIC (the client ships in every SPA), so
   they default in-code and can be overridden by NEXT_PUBLIC env.
   ═══════════════════════════════════════════════════════════════ */

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { setActiveUser } from "@/lib/use-chat-history";

const REGION = process.env.NEXT_PUBLIC_COGNITO_REGION || "ap-south-1";
const CLIENT_ID = process.env.NEXT_PUBLIC_COGNITO_CLIENT_ID || "72v9q1qorrm7m5eupp4vpp2f4u";
const COGNITO_URL = `https://cognito-idp.${REGION}.amazonaws.com/`;
const TOKENS_KEY = "riko_auth_tokens";

// Shared, always-ready demo account (pre-confirmed in Cognito, has a wallet).
// Powers the one-click "Continue to demo" button so anyone can see the full
// app without signing up. Not sensitive — a throwaway demo identity.
const DEMO_EMAIL = process.env.NEXT_PUBLIC_DEMO_EMAIL || "demo@rikoai.in";
const DEMO_PASSWORD = process.env.NEXT_PUBLIC_DEMO_PASSWORD || "RikoDemo2026";

export interface RikoUser {
  id: string; // Cognito sub — also the credit wallet key
  email: string;
  fullName: string;
  phone?: string;
  createdAt: number;
}

interface StoredTokens {
  idToken: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // epoch ms when the id/access tokens expire
  email: string;
}

export type AuthResult = { ok: boolean; error?: string; needsConfirm?: boolean };

interface AuthContextValue {
  user: RikoUser | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<AuthResult>;
  signUp: (email: string, password: string, fullName: string, phone: string) => Promise<AuthResult>;
  confirmSignUp: (email: string, code: string) => Promise<AuthResult>;
  resendCode: (email: string) => Promise<AuthResult>;
  /** Start a password reset — Cognito emails a confirmation code. */
  forgotPassword: (email: string) => Promise<AuthResult>;
  /** Finish a password reset with the emailed code + a new password. */
  confirmForgotPassword: (email: string, code: string, newPassword: string) => Promise<AuthResult>;
  signInDemo: () => Promise<AuthResult>;
  signOut: () => void;
  /** Update the signed-in user's name / phone in Cognito (email is immutable). */
  updateProfile: (fullName: string, phone: string) => Promise<AuthResult>;
  /** Change the signed-in user's password. Requires the current password. */
  changePassword: (oldPassword: string, newPassword: string) => Promise<AuthResult>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/* ───────────────────────── Cognito JSON API ───────────────────────── */

class CognitoError extends Error {
  type: string;
  constructor(type: string, message: string) {
    super(message);
    this.type = type;
  }
}

async function cognito(action: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await fetch(COGNITO_URL, {
    method: "POST",
    headers: {
      "content-type": "application/x-amz-json-1.1",
      "x-amz-target": `AWSCognitoIdentityProviderService.${action}`,
    },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const type = String(json.__type ?? "Error").split("#").pop() ?? "Error";
    throw new CognitoError(type, String(json.message ?? type));
  }
  return json;
}

/** Map Cognito error types to founder-friendly copy. */
function friendly(err: unknown): string {
  if (err instanceof CognitoError) {
    switch (err.type) {
      case "UsernameExistsException":
        return "An account with this email already exists. Sign in instead.";
      case "NotAuthorizedException":
        return /disabled/i.test(err.message) ? "This account is disabled." : "Incorrect email or password.";
      case "UserNotFoundException":
        return "No account found for that email. Create one first.";
      case "UserNotConfirmedException":
        return "Please verify your email — we just sent you a code.";
      case "CodeMismatchException":
        return "That code isn't right. Check and try again.";
      case "ExpiredCodeException":
        return "That code has expired. Resend a fresh one.";
      case "InvalidPasswordException":
        return "Password must be at least 8 characters with a lowercase letter and a number.";
      case "LimitExceededException":
        return "Too many attempts. Wait a minute and try again.";
      case "InvalidParameterException":
        return err.message || "Please check your details and try again.";
      default:
        return err.message || "Something went wrong. Try again.";
    }
  }
  return "Network error. Check your connection and try again.";
}

/* ───────────────────────── token store ───────────────────────── */

let memTokens: StoredTokens | null = null;

function readTokens(): StoredTokens | null {
  if (memTokens) return memTokens;
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(TOKENS_KEY);
    if (!raw) return null;
    memTokens = JSON.parse(raw) as StoredTokens;
    return memTokens;
  } catch {
    return null;
  }
}

function writeTokens(t: StoredTokens | null): void {
  memTokens = t;
  if (typeof window === "undefined") return;
  if (t) localStorage.setItem(TOKENS_KEY, JSON.stringify(t));
  else localStorage.removeItem(TOKENS_KEY);
}

/** Decode a JWT payload (no verification — the gateway verifies). */
function decodeJwt(token: string): Record<string, unknown> {
  try {
    const part = token.split(".")[1];
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const json = decodeURIComponent(
      atob(b64)
        .split("")
        .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
        .join(""),
    );
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function userFromIdToken(idToken: string): RikoUser {
  const c = decodeJwt(idToken);
  return {
    id: String(c.sub ?? ""),
    email: String(c.email ?? ""),
    fullName: String(c.name ?? c.email ?? "Founder"),
    phone: c.phone_number ? String(c.phone_number) : undefined,
    createdAt: typeof c.iat === "number" ? c.iat * 1000 : Date.now(),
  };
}

function storeAuthResult(authResult: Record<string, unknown>, email: string, prevRefresh?: string): StoredTokens {
  const idToken = String(authResult.IdToken ?? "");
  const accessToken = String(authResult.AccessToken ?? "");
  // REFRESH_TOKEN_AUTH does not return a new refresh token — keep the old one.
  const refreshToken = authResult.RefreshToken ? String(authResult.RefreshToken) : prevRefresh ?? "";
  const expiresIn = typeof authResult.ExpiresIn === "number" ? authResult.ExpiresIn : 3600;
  const tokens: StoredTokens = {
    idToken,
    accessToken,
    refreshToken,
    expiresAt: Date.now() + expiresIn * 1000,
    email,
  };
  writeTokens(tokens);
  return tokens;
}

/** Module-level accessor for non-React callers (credits.ts / rpc helper).
 *  Returns a valid ID token, refreshing if it's within 60s of expiry.
 *  Null when signed out or the refresh fails. */
export async function getValidIdToken(): Promise<string | null> {
  const t = readTokens();
  if (!t) return null;
  if (Date.now() < t.expiresAt - 60_000) return t.idToken;
  if (!t.refreshToken) return null;
  try {
    const res = await cognito("InitiateAuth", {
      ClientId: CLIENT_ID,
      AuthFlow: "REFRESH_TOKEN_AUTH",
      AuthParameters: { REFRESH_TOKEN: t.refreshToken },
    });
    const ar = res.AuthenticationResult as Record<string, unknown> | undefined;
    if (!ar) return null;
    const next = storeAuthResult(ar, t.email, t.refreshToken);
    return next.idToken;
  } catch {
    writeTokens(null); // refresh token expired/revoked → force re-login
    return null;
  }
}

/* ───────────────────────── provider ───────────────────────── */

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<RikoUser | null>(null);
  const [loading, setLoading] = useState(true);

  // Restore session on mount — refresh the token if it's stale.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const t = readTokens();
      if (t) {
        const valid = await getValidIdToken();
        if (!cancelled) setUser(valid ? userFromIdToken(valid) : null);
      }
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Scope chat history to the signed-in user. On sign-in / sign-out / account
  // switch this loads the right user's conversations and prevents one account
  // from ever seeing another's history (localStorage is browser-shared).
  useEffect(() => {
    setActiveUser(user?.id ?? null);
  }, [user?.id]);

  const signUp = useCallback(
    async (email: string, password: string, fullName: string, phone: string): Promise<AuthResult> => {
      email = email.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: "Enter a valid email." };
      if (password.length < 8) return { ok: false, error: "Password must be at least 8 characters." };
      if (!fullName.trim()) return { ok: false, error: "Enter your name." };
      // Cognito phone_number must be E.164; default the country code to +91 (India).
      const digits = (phone || "").replace(/[^\d]/g, "");
      const e164 = phone.trim().startsWith("+")
        ? "+" + digits
        : digits.length === 10
          ? "+91" + digits
          : digits.length === 12 && digits.startsWith("91")
            ? "+" + digits
            : "";
      if (!/^\+\d{10,15}$/.test(e164)) return { ok: false, error: "Enter a valid mobile number (10 digits)." };
      try {
        const res = await cognito("SignUp", {
          ClientId: CLIENT_ID,
          Username: email,
          Password: password,
          UserAttributes: [
            { Name: "email", Value: email },
            { Name: "name", Value: fullName.trim() },
            { Name: "phone_number", Value: e164 },
          ],
        });
        // A PreSignUp trigger may auto-confirm the user (UserConfirmed=true) —
        // then skip the email-code step. Otherwise show the code step.
        return { ok: true, needsConfirm: res.UserConfirmed !== true };
      } catch (err) {
        return { ok: false, error: friendly(err) };
      }
    },
    [],
  );

  const confirmSignUp = useCallback(async (email: string, code: string): Promise<AuthResult> => {
    email = email.trim().toLowerCase();
    if (!/^\d{4,8}$/.test(code.trim())) return { ok: false, error: "Enter the code from your email." };
    try {
      await cognito("ConfirmSignUp", {
        ClientId: CLIENT_ID,
        Username: email,
        ConfirmationCode: code.trim(),
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: friendly(err) };
    }
  }, []);

  const resendCode = useCallback(async (email: string): Promise<AuthResult> => {
    try {
      await cognito("ResendConfirmationCode", { ClientId: CLIENT_ID, Username: email.trim().toLowerCase() });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: friendly(err) };
    }
  }, []);

  // Forgot-password step 1: ask Cognito to email a reset code. Same delivery
  // path as the signup email code (Cognito → SES), so no MSG91/backend involved.
  const forgotPassword = useCallback(async (email: string): Promise<AuthResult> => {
    email = email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: "Enter a valid email." };
    try {
      await cognito("ForgotPassword", { ClientId: CLIENT_ID, Username: email });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: friendly(err) };
    }
  }, []);

  // Forgot-password step 2: confirm the emailed code + set the new password.
  const confirmForgotPassword = useCallback(
    async (email: string, code: string, newPassword: string): Promise<AuthResult> => {
      email = email.trim().toLowerCase();
      if (!/^\d{4,8}$/.test(code.trim())) return { ok: false, error: "Enter the code from your email." };
      if (newPassword.length < 8) return { ok: false, error: "Password must be at least 8 characters." };
      try {
        await cognito("ConfirmForgotPassword", {
          ClientId: CLIENT_ID,
          Username: email,
          ConfirmationCode: code.trim(),
          Password: newPassword,
        });
        return { ok: true };
      } catch (err) {
        return { ok: false, error: friendly(err) };
      }
    },
    [],
  );

  const signIn = useCallback(async (email: string, password: string): Promise<AuthResult> => {
    email = email.trim().toLowerCase();
    try {
      const res = await cognito("InitiateAuth", {
        ClientId: CLIENT_ID,
        AuthFlow: "USER_PASSWORD_AUTH",
        AuthParameters: { USERNAME: email, PASSWORD: password },
      });
      const ar = res.AuthenticationResult as Record<string, unknown> | undefined;
      if (!ar) return { ok: false, error: "Sign-in failed. Try again." };
      const tokens = storeAuthResult(ar, email);
      setUser(userFromIdToken(tokens.idToken));
      return { ok: true };
    } catch (err) {
      if (err instanceof CognitoError && err.type === "UserNotConfirmedException") {
        // Auto-resend a code so the confirm step is actionable.
        await cognito("ResendConfirmationCode", { ClientId: CLIENT_ID, Username: email }).catch(() => undefined);
        return { ok: false, needsConfirm: true, error: "Verify your email — we sent you a code." };
      }
      return { ok: false, error: friendly(err) };
    }
  }, []);

  // One-click demo: just a normal sign-in with the shared demo credentials.
  const signInDemo = useCallback(() => signIn(DEMO_EMAIL, DEMO_PASSWORD), [signIn]);

  const signOut = useCallback(() => {
    const t = readTokens();
    if (t?.accessToken) {
      // Best-effort global sign-out (revokes refresh tokens server-side).
      cognito("GlobalSignOut", { AccessToken: t.accessToken }).catch(() => undefined);
    }
    writeTokens(null);
    setUser(null);
  }, []);

  // Edit name / phone. Email is intentionally NOT updatable (it's the login id).
  // Writes to Cognito, then refreshes the session so the new values show up
  // everywhere they're read from the id token.
  const updateProfile = useCallback(async (fullName: string, phone: string): Promise<AuthResult> => {
    const t = readTokens();
    if (!t?.accessToken) return { ok: false, error: "You're signed out — please sign in again." };
    const name = fullName.trim();
    if (!name) return { ok: false, error: "Name can't be empty." };

    // Cognito requires phone_number in E.164. Normalize common Indian inputs.
    let phoneAttr: string | null = null;
    const raw = phone.replace(/[\s\-()]/g, "");
    if (raw) {
      if (raw.startsWith("+")) phoneAttr = raw;
      else if (/^\d{10}$/.test(raw)) phoneAttr = `+91${raw}`;
      else if (/^91\d{10}$/.test(raw)) phoneAttr = `+${raw}`;
      else if (/^\d{6,15}$/.test(raw)) phoneAttr = `+${raw}`;
      else return { ok: false, error: "Enter a valid phone number." };
    }

    try {
      const attrs: { Name: string; Value: string }[] = [{ Name: "name", Value: name }];
      if (phoneAttr) attrs.push({ Name: "phone_number", Value: phoneAttr });
      await cognito("UpdateUserAttributes", { AccessToken: t.accessToken, UserAttributes: attrs });
      // Refresh so the id token carries the new name/phone.
      try {
        const res = await cognito("InitiateAuth", {
          ClientId: CLIENT_ID,
          AuthFlow: "REFRESH_TOKEN_AUTH",
          AuthParameters: { REFRESH_TOKEN: t.refreshToken },
        });
        const ar = res.AuthenticationResult as Record<string, unknown> | undefined;
        if (ar) {
          const next = storeAuthResult(ar, t.email, t.refreshToken);
          setUser(userFromIdToken(next.idToken));
          return { ok: true };
        }
      } catch {
        /* refresh failed — fall back to a local update below */
      }
      setUser((u) => (u ? { ...u, fullName: name, phone: phoneAttr ?? u.phone } : u));
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error && err.message ? err.message : "Couldn't update your profile.",
      };
    }
  }, []);

  // Change password — Cognito's ChangePassword action, gated on the current
  // password (not just the access token) so a hijacked session can't silently
  // lock the real owner out.
  const changePassword = useCallback(async (oldPassword: string, newPassword: string): Promise<AuthResult> => {
    const t = readTokens();
    if (!t?.accessToken) return { ok: false, error: "You're signed out — please sign in again." };
    if (!oldPassword) return { ok: false, error: "Enter your current password." };
    if (newPassword.length < 8) return { ok: false, error: "New password must be at least 8 characters." };
    if (newPassword === oldPassword) return { ok: false, error: "New password must be different from the current one." };
    try {
      await cognito("ChangePassword", {
        AccessToken: t.accessToken,
        PreviousPassword: oldPassword,
        ProposedPassword: newPassword,
      });
      return { ok: true };
    } catch (err) {
      if (err instanceof CognitoError && err.type === "NotAuthorizedException") {
        return { ok: false, error: "Your current password is incorrect." };
      }
      return { ok: false, error: friendly(err) };
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{ user, loading, signIn, signUp, confirmSignUp, resendCode, forgotPassword, confirmForgotPassword, signInDemo, signOut, updateProfile, changePassword }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
