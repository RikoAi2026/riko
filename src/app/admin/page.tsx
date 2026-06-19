"use client";

/* ═══════════════════════════════════════════════════════════════
   /admin — the internal Riko admin console, as its OWN route.

   Deliberately NOT part of the customer app shell (src/app/page.tsx):
   no customer sidebar, no company-switcher header. Just auth + a slim
   "Riko Admin" bar + the AdminScreen (which self-gates to platform
   admins via usePlatformAdmin). The root layout still wraps this with
   the providers (Auth / Rbac / Company), so the data hooks work; we
   mount our own ToastHost here since the customer shell's isn't in this
   route tree. Reach it directly at /admin (bookmark) — there is no nav
   link from the product.
   ═══════════════════════════════════════════════════════════════ */

import { LogOut } from "lucide-react";
import { RikoMark } from "@/components/ui/riko-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { ToastHost } from "@/components/ui/toast-host";
import { useAuth } from "@/lib/auth-context";
import { AuthScreen } from "@/components/auth/auth-screen";
import { AdminScreen } from "@/components/screens/admin";

export default function AdminPage() {
  const { user, loading, signOut } = useAuth();

  if (loading) return <div className="min-h-[100dvh]" style={{ background: "var(--bg-primary)" }} />;
  if (!user) return <AuthScreen />;

  return (
    <div className="min-h-[100dvh]" style={{ background: "var(--bg-primary)" }}>
      {/* Slim admin bar — intentionally minimal, nothing customer-facing. */}
      <header
        className="sticky top-0 z-40 flex items-center justify-between px-4 md:px-6 py-3 backdrop-blur-lg"
        style={{ background: "color-mix(in srgb, var(--bg-secondary) 80%, transparent)", borderBottom: "1px solid var(--border)" }}
      >
        <div className="flex items-center gap-2">
          <RikoMark size={26} mode="idle" />
          <span className="text-[13px] font-bold" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>Riko Admin</span>
          <span className="text-[12px] px-1.5 py-0.5 rounded-full" style={{ background: "var(--bg-surface)", color: "var(--text-4)", border: "1px solid var(--border)" }}>internal</span>
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <button
            onClick={signOut}
            title={user?.email ? `Sign out (${user.email})` : "Sign out"}
            aria-label="Sign out"
            className="flex items-center justify-center rounded-md cursor-pointer transition-colors"
            style={{ width: 30, height: 30, background: "var(--bg-surface)", border: "1px solid var(--border)", color: "var(--text-3)" }}
          >
            <LogOut size={14} />
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 md:px-8 py-6">
        <AdminScreen />
      </main>

      {/* Local toast host (the customer shell's lives in /, not here). */}
      <ToastHost />
    </div>
  );
}
