"use client";

/* ═══════════════════════════════════════════════════════════════
   AuthScreen — the login / signup gate, ported from the old app's
   AuthForm. Email + password, name + phone on signup, show/hide
   password, signin/signup toggle, and a "Continue to demo" bypass
   (the old app's demo_user). New accounts start on the trial tier
   (5 credits/day). Renders full-screen when no session exists.
   ═══════════════════════════════════════════════════════════════ */

import { useState } from "react";
import { Eye, EyeOff, Loader2, ArrowRight, Sparkles } from "lucide-react";
import { RikoMark } from "@/components/ui/riko-mark";
import { useAuth } from "@/lib/auth-context";
import { TIER_LIMITS } from "@/lib/credits";

export function AuthScreen() {
  const { signIn, signUp, signInDemo } = useAuth();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSignup = mode === "signup";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const res = isSignup
      ? await signUp(email, password, fullName, phone || undefined)
      : await signIn(email, password);
    setBusy(false);
    if (!res.ok) setError(res.error ?? "Something went wrong.");
    // on success the AuthProvider sets the session → this screen unmounts
  };

  const field =
    "w-full text-[13px] px-3 py-2.5 rounded-md outline-none transition-colors";
  const fieldStyle: React.CSSProperties = {
    background: "var(--bg-primary)",
    border: "1px solid var(--border)",
    color: "var(--text-1)",
  };

  return (
    <div
      className="min-h-[100dvh] w-full flex items-center justify-center px-4 py-8"
      style={{ background: "var(--bg-primary)" }}
    >
      <div
        className="w-full max-w-sm rounded-2xl overflow-hidden flex flex-col"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", boxShadow: "0 24px 60px rgba(0,0,0,0.35)" }}
      >
        {/* Header */}
        <div className="px-6 pt-7 pb-5 flex flex-col items-center text-center">
          <RikoMark size={40} mode="idle" />
          <h1
            className="text-[20px] font-bold mt-3"
            style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
          >
            {isSignup ? "Create your Riko account" : "Welcome back to Riko"}
          </h1>
          <p className="text-[12px] mt-1" style={{ color: "var(--text-3)" }}>
            {isSignup
              ? `Start free — ${TIER_LIMITS.TRIAL.dailyCredits} credits a day, no card needed.`
              : "Sign in to your books, agents and credits."}
          </p>
        </div>

        {/* Form */}
        <form onSubmit={submit} className="px-6 pb-2 flex flex-col gap-2.5">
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
            <div className="flex items-stretch gap-2">
              <span
                className="flex items-center px-2.5 text-[13px] rounded-md flex-shrink-0"
                style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-3)" }}
              >
                +91
              </span>
              <input
                className={field}
                style={fieldStyle}
                type="tel"
                placeholder="Phone (optional)"
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/[^\d]/g, "").slice(0, 10))}
                autoComplete="tel"
              />
            </div>
          )}
          <div className="relative">
            <input
              className={field}
              style={{ ...fieldStyle, paddingRight: 38 }}
              type={show ? "text" : "password"}
              placeholder="Password"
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

          {error && (
            <p
              className="text-[11.5px] px-2.5 py-1.5 rounded-md"
              style={{ background: "color-mix(in srgb, var(--red) 10%, transparent)", color: "var(--red)" }}
            >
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
            {isSignup ? "Create account" : "Sign in"}
            {!busy && <ArrowRight size={14} />}
          </button>
        </form>

        {/* Toggle + demo */}
        <div className="px-6 pb-5 pt-2 flex flex-col gap-3">
          <p className="text-[12px] text-center" style={{ color: "var(--text-3)" }}>
            {isSignup ? "Already have an account?" : "New to Riko?"}{" "}
            <button
              type="button"
              onClick={() => {
                setMode(isSignup ? "signin" : "signup");
                setError(null);
              }}
              className="font-semibold cursor-pointer"
              style={{ color: "var(--green)" }}
            >
              {isSignup ? "Sign in" : "Create one"}
            </button>
          </p>

          <div className="flex items-center gap-2">
            <div className="flex-1 h-px" style={{ background: "var(--border)" }} />
            <span className="text-[10px] uppercase tracking-wider" style={{ color: "var(--text-4)" }}>
              or
            </span>
            <div className="flex-1 h-px" style={{ background: "var(--border)" }} />
          </div>

          <button
            type="button"
            onClick={signInDemo}
            className="flex items-center justify-center gap-1.5 text-[12.5px] font-semibold px-3 py-2.5 rounded-md cursor-pointer"
            style={{ background: "var(--bg-primary)", color: "var(--text-2)", border: "1px solid var(--border)" }}
          >
            <Sparkles size={13} style={{ color: "var(--green)" }} />
            Continue to the demo
          </button>
          <p className="text-[10px] text-center leading-relaxed" style={{ color: "var(--text-4)" }}>
            Demo accounts run on a simulated credit wallet. Real Cognito login,
            OTP and card payments flip on once keys are configured.
          </p>
        </div>
      </div>
    </div>
  );
}
