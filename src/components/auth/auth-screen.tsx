"use client";

/* ═══════════════════════════════════════════════════════════════
   AuthScreen — the real Cognito login / signup gate.

   Three states in one card: sign in · sign up · confirm email code.
   Sign up emails a 6-digit code (Cognito), the confirm step verifies
   it, then we auto-sign-in. New accounts get a trial wallet (5/day)
   provisioned in RDS by the PostConfirmation trigger. Full cutover —
   no demo bypass; everyone is a real Cognito user.
   ═══════════════════════════════════════════════════════════════ */

import { useState, useEffect } from "react";
import { Eye, EyeOff, Loader2, ArrowRight, MailCheck, Sparkles } from "lucide-react";
import { RikoMark } from "@/components/ui/riko-mark";
import { useAuth } from "@/lib/auth-context";
import { TIER_LIMITS } from "@/lib/credits";
import { WIP_TABS_HIDDEN } from "@/lib/feature-flags";

type Mode = "signin" | "signup" | "confirm";

export function AuthScreen() {
  const { signIn, signUp, confirmSignUp, resendCode, signInDemo } = useAuth();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Marketing "Create account" handoff: ?signup opens signup mode, ?email prefills.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const p = new URLSearchParams(window.location.search);
    if (p.has("signup") || p.get("mode") === "signup") setMode("signup");
    const em = p.get("email");
    if (em) setEmail(em);
  }, []);

  const isSignup = mode === "signup";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);

    if (mode === "confirm") {
      const res = await confirmSignUp(email, code);
      if (!res.ok) {
        setBusy(false);
        setError(res.error ?? "Couldn't verify that code.");
        return;
      }
      // Verified → auto sign-in with the password still in state.
      const signedIn = await signIn(email, password);
      setBusy(false);
      if (!signedIn.ok) {
        setMode("signin");
        setNotice("Email verified — please sign in.");
      }
      // on success the AuthProvider sets the session → this screen unmounts
      return;
    }

    const res = isSignup ? await signUp(email, password, fullName, phone) : await signIn(email, password);
    setBusy(false);
    if (res.needsConfirm) {
      setBusy(false);
      setMode("confirm");
      setNotice(`We emailed a verification code to ${email}.`);
      return;
    }
    if (!res.ok) {
      setBusy(false);
      setError(res.error ?? "Something went wrong.");
      return;
    }
    if (isSignup) {
      // Account was auto-confirmed at signup → establish the session now so the
      // user lands straight in the app (no separate sign-in step needed).
      const signedIn = await signIn(email, password);
      setBusy(false);
      if (!signedIn.ok) {
        setMode("signin");
        setNotice("Account created — please sign in.");
      }
      return;
    }
    setBusy(false);
    // on success the AuthProvider sets the session → this screen unmounts
  };

  const doResend = async () => {
    setError(null);
    const res = await resendCode(email);
    setNotice(res.ok ? "A fresh code is on its way." : null);
    if (!res.ok) setError(res.error ?? "Couldn't resend the code.");
  };

  const doDemo = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    const res = await signInDemo();
    setBusy(false);
    if (!res.ok) setError(res.error ?? "Couldn't open the demo right now.");
    // on success the AuthProvider sets the session → this screen unmounts
  };

  const field = "w-full text-[13px] px-3 py-2.5 rounded-md outline-none transition-colors";
  const fieldStyle: React.CSSProperties = {
    background: "var(--bg-primary)",
    border: "1px solid var(--border)",
    color: "var(--text-1)",
  };

  return (
    <div className="min-h-[100dvh] w-full flex items-center justify-center px-4 py-8" style={{ background: "var(--bg-primary)" }}>
      <div
        className="w-full max-w-sm rounded-2xl overflow-hidden flex flex-col"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", boxShadow: "0 24px 60px rgba(0,0,0,0.35)" }}
      >
        {/* Header */}
        <div className="px-6 pt-7 pb-5 flex flex-col items-center text-center">
          <RikoMark size={40} mode="idle" />
          <h1 className="text-[20px] font-bold mt-3" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>
            {mode === "confirm" ? "Verify your email" : isSignup ? "Create your Riko account" : "Welcome back to Riko"}
          </h1>
          <p className="text-[12px] mt-1" style={{ color: "var(--text-3)" }}>
            {mode === "confirm"
              ? "Enter the code we just emailed you."
              : isSignup
                ? `Start free — ${TIER_LIMITS.TRIAL.dailyCredits} credits a day, no card needed.`
                : "Sign in to your books, agents and credits."}
          </p>
        </div>

        {/* Form */}
        <form onSubmit={submit} className="px-6 pb-2 flex flex-col gap-2.5">
          {mode === "confirm" ? (
            <>
              <div
                className="flex items-center gap-2 text-[12px] px-3 py-2 rounded-md"
                style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-3)" }}
              >
                <MailCheck size={14} style={{ color: "var(--green)" }} />
                {email}
              </div>
              <input
                className={field}
                style={{ ...fieldStyle, letterSpacing: "0.3em", textAlign: "center", fontSize: 16 }}
                inputMode="numeric"
                placeholder="______"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/[^\d]/g, "").slice(0, 8))}
                autoFocus
              />
            </>
          ) : (
            <>
              {isSignup && (
                <input
                  className={field}
                  style={fieldStyle}
                  placeholder="Full name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  autoComplete="name"
                />
              )}
              <input
                className={field}
                style={fieldStyle}
                type="email"
                placeholder="Email address"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
              />
              {isSignup && (
                <input
                  className={field}
                  style={fieldStyle}
                  type="tel"
                  placeholder="Mobile number (+91)"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  autoComplete="tel"
                  required
                />
              )}
              <div className="relative">
                <input
                  className={field}
                  style={{ ...fieldStyle, paddingRight: 38 }}
                  type={show ? "text" : "password"}
                  placeholder={isSignup ? "Password (8+ characters)" : "Password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={isSignup ? "new-password" : "current-password"}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShow((s) => !s)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
                  style={{ color: "var(--text-4)" }}
                  aria-label={show ? "Hide password" : "Show password"}
                >
                  {show ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </>
          )}

          {notice && (
            <p className="text-[11.5px] px-2.5 py-1.5 rounded-md" style={{ background: "color-mix(in srgb, var(--green) 10%, transparent)", color: "var(--green)" }}>
              {notice}
            </p>
          )}
          {error && (
            <p className="text-[11.5px] px-2.5 py-1.5 rounded-md" style={{ background: "color-mix(in srgb, var(--red) 10%, transparent)", color: "var(--red)" }}>
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="mt-1 flex items-center justify-center gap-1.5 text-[13px] font-semibold px-3 py-2.5 rounded-md cursor-pointer disabled:opacity-60"
            style={{ background: "var(--green)", color: "#fff" }}
          >
            {busy ? <Loader2 size={15} className="animate-spin" /> : null}
            {mode === "confirm" ? "Verify & continue" : isSignup ? "Create account" : "Sign in"}
            {!busy && <ArrowRight size={14} />}
          </button>
        </form>

        {/* Footer toggles */}
        <div className="px-6 pb-6 pt-2 flex flex-col gap-2 text-center">
          {mode === "confirm" ? (
            <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
              Didn&apos;t get it?{" "}
              <button type="button" onClick={doResend} className="font-semibold cursor-pointer" style={{ color: "var(--green)" }}>
                Resend code
              </button>
            </p>
          ) : (
            <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
              {isSignup ? "Already have an account?" : "New to Riko?"}{" "}
              <button
                type="button"
                onClick={() => {
                  setMode(isSignup ? "signin" : "signup");
                  setError(null);
                  setNotice(null);
                }}
                className="font-semibold cursor-pointer"
                style={{ color: "var(--green)" }}
              >
                {isSignup ? "Sign in" : "Create one"}
              </button>
            </p>
          )}

          {mode !== "confirm" && !WIP_TABS_HIDDEN && (
            <>
              <div className="flex items-center gap-2 py-0.5">
                <div className="flex-1 h-px" style={{ background: "var(--border)" }} />
                <span className="text-[10px] uppercase tracking-wider" style={{ color: "var(--text-4)" }}>or</span>
                <div className="flex-1 h-px" style={{ background: "var(--border)" }} />
              </div>
              <button
                type="button"
                onClick={doDemo}
                disabled={busy}
                className="flex items-center justify-center gap-1.5 text-[12.5px] font-semibold px-3 py-2.5 rounded-md cursor-pointer disabled:opacity-60"
                style={{ background: "var(--bg-primary)", color: "var(--text-2)", border: "1px solid var(--border)" }}
              >
                <Sparkles size={13} style={{ color: "var(--green)" }} />
                Continue to the demo
              </button>
            </>
          )}

          {!WIP_TABS_HIDDEN && (
            <p className="text-[10px] leading-relaxed" style={{ color: "var(--text-4)" }}>
              The demo opens a shared sample account so you can explore everything instantly. Real sign-ups get their own private books and credits.
            </p>
          )}
          {/* Build/deploy stamp — confirms which branch + build is live on this
              box (the dev box tracks dev-ip-migration). Handy for verifying a
              deploy landed at a glance. */}
          <p className="text-[10px] mt-1 tabular-nums" style={{ color: "var(--text-4)", fontFamily: "var(--font-mono), 'JetBrains Mono', monospace" }}>
            dev-ip-migration · deployed 17 Jun 2026
          </p>
        </div>
      </div>
    </div>
  );
}
