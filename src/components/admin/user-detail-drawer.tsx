"use client";

/* ═══════════════════════════════════════════════════════════════
   Per-user detail drawer — opens when an admin clicks a signup row.
   Shows everything we can truthfully track from the migrated data:
   profile, credit wallet, connected companies, a usage timeline
   (credit_usage_log — by feature, by day, recent events) and billing
   (subscriptions + invoices). Plus the two write actions: Send Welcome
   and Reset Password (no Delete — too destructive on shared dev data).

   All live via admin_user_detail + the gated /email/welcome and
   /admin/reset-user-password passthroughs. Honest states throughout.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useMemo, useState } from "react";
import {
  X, Loader2, AlertTriangle, Mail, KeyRound, CheckCircle2, Smartphone,
  Building2, Activity, CreditCard, Receipt, Clock, Copy, Send, RotateCcw, CalendarPlus,
} from "lucide-react";
import { getUserDetail, getUserWallet, getUserPurchasedCredits, getUserSubscription, getCompanyTallySerials, sendWelcomeEmail, resetUserPassword, resetUserTrial, extendSubscription, availableCredits, type UserDetail, type AdminUserWallet, type AdminUserSubscription } from "@/lib/admin-live";

const toast = (m: string) =>
  typeof window !== "undefined" && window.dispatchEvent(new CustomEvent("riko:toast", { detail: m }));

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}
function fmtDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "—" : d.toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}
const fmtNum = (n: number | null | undefined) => (n ?? 0).toLocaleString("en-IN");
const fmtMoney = (n: number | null | undefined) => (n == null ? "—" : "₹" + Number(n).toLocaleString("en-IN"));

function genPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789@#$%";
  const a = new Uint32Array(14);
  crypto.getRandomValues(a);
  return Array.from(a, (x) => chars[x % chars.length]).join("");
}

function Section({ icon: Icon, title, children }: { icon: typeof Activity; title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <p className="text-[12px] uppercase tracking-wider font-semibold flex items-center gap-1.5" style={{ color: "var(--text-3)" }}>
        <Icon size={12} style={{ color: "var(--text-4)" }} /> {title}
      </p>
      {children}
    </div>
  );
}

export function UserDetailDrawer({
  userId, userEmail, userName, onClose, initialReset,
}: { userId: string; userEmail: string; userName?: string | null; onClose: () => void; initialReset?: boolean }) {
  const [d, setD] = useState<UserDetail | null>(null);
  // The REAL spendable wallet (same RPC the app header reads, fetched as
  // this user) — authoritative for Remaining/Purchased; null → fallback.
  const [wallet, setWallet] = useState<AdminUserWallet | null>(null);
  // Total ever purchased, summed from credit_transactions
  // (admin_user_purchased_credits) — the source-of-truth purchased figure.
  const [purchasedTotal, setPurchasedTotal] = useState<number | null>(null);
  // Live subscription (get_subscription_status), fetched AS this user via the
  // admin-impersonation header — carries the authoritative end date.
  const [sub, setSub] = useState<AdminUserSubscription | null>(null);
  const [tallySerials, setTallySerials] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"" | "welcome" | "reset" | "trial" | "extend">("");
  const [pwOpen, setPwOpen] = useState(!!initialReset);
  const [pw, setPw] = useState(() => (initialReset ? genPassword() : ""));
  // Admin-chosen trial length (days) for the Reset-to-trial action. Default 7,
  // clamped 1–30 (matches the RDS function's own clamp).
  const [trialDays, setTrialDays] = useState(7);
  // Admin-chosen months to extend the subscription end date by (1/3/6/12).
  const [extendMonths, setExtendMonths] = useState(1);
  // Bumped after a plan override to re-pull the detail + wallet so the Current
  // plan / Credits section reflect the new state.
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setWallet(null);
    setPurchasedTotal(null);
    setSub(null);
    setTallySerials({});
    void getUserDetail(userId).then((r) => {
      if (!alive) return;
      if (r.ok && r.data) setD(r.data);
      else setError(r.error ?? "unavailable");
      setLoading(false);
      const ids = r.ok && r.data ? r.data.companies.map((c) => c.id) : [];
      void getCompanyTallySerials(ids).then((m) => { if (alive) setTallySerials(m); });
    });
    void getUserWallet(userId).then((w) => { if (alive) setWallet(w); });
    void getUserPurchasedCredits(userId).then((n) => { if (alive) setPurchasedTotal(n); });
    void getUserSubscription(userId).then((s) => { if (alive) setSub(s); });
    return () => { alive = false; };
  }, [userId, reloadKey]);

  const maxFeat = useMemo(() => Math.max(1, ...(d?.usage_by_feature ?? []).map((f) => f.events)), [d]);
  const maxDay = useMemo(() => Math.max(1, ...(d?.usage_by_day ?? []).map((x) => x.events)), [d]);

  async function doWelcome() {
    setBusy("welcome");
    const r = await sendWelcomeEmail(userEmail, userId);
    setBusy("");
    toast(r.ok ? `Welcome email sent to ${userEmail}` : `Welcome email failed: ${r.error}`);
  }
  async function doReset() {
    if (!pw || pw.length < 8) { toast("Password must be at least 8 characters"); return; }
    setBusy("reset");
    const r = await resetUserPassword(userEmail, pw);
    setBusy("");
    if (r.ok) {
      try { await navigator.clipboard.writeText(pw); } catch { /* clipboard may be blocked */ }
      toast(`Password set for ${userEmail} — copied to clipboard`);
      setPwOpen(false); setPw("");
    } else {
      toast(r.status === 403 ? "Reset needs the admin role on the backend for your account" : `Reset failed: ${r.error}`);
    }
  }

  async function resetToTrial() {
    if (!window.confirm(`Move ${userEmail} to a fresh ${trialDays}-day trial?`)) return;
    setBusy("trial");
    const r = await resetUserTrial(userId, trialDays);
    setBusy("");
    if (r.ok) {
      const ends = r.data?.end_subscription_date ? ` · ends ${fmtDate(r.data.end_subscription_date)}` : "";
      toast(`${userEmail} → ${trialDays}-day trial${ends}`);
      setReloadKey((k) => k + 1);
    } else {
      const e = (r.error ?? "").toLowerCase();
      // NOTE: don't match a bare "admin" — the RPC name contains it, so an
      // "unknown function admin_reset_user_trial" would look like a role error.
      const notDeployed = e.includes("non-allowlisted") || e.includes("not-allowlisted")
        || e.includes("unknown") || e.includes("not found") || e.includes("not_found");
      const noRole = e.includes("platform admin") || e.includes("admin role") || e.includes("forbidden");
      toast(notDeployed
        ? "Not live yet — admin_reset_user_trial isn't deployed to the backend"
        : noRole
          ? "Needs the admin role on the backend for your account"
          : `Reset failed: ${r.error ?? "unavailable"}`);
    }
  }

  async function extendPlan() {
    setBusy("extend");
    const r = await extendSubscription(userId, extendMonths);
    setBusy("");
    if (r.ok) {
      const ends = r.data?.end_subscription_date ? ` → ends ${fmtDate(r.data.end_subscription_date)}` : "";
      toast(`${userEmail} extended +${extendMonths} month${extendMonths === 1 ? "" : "s"}${ends}`);
      setReloadKey((k) => k + 1);
    } else {
      const e = (r.error ?? "").toLowerCase();
      const notDeployed = e.includes("non-allowlisted") || e.includes("not-allowlisted")
        || e.includes("unknown") || e.includes("not found") || e.includes("not_found") || e.includes("does not exist");
      const noRole = e.includes("platform admin") || e.includes("admin role") || e.includes("forbidden");
      toast(notDeployed
        ? "Not live yet — admin_extend_subscription isn't deployed to the backend"
        : noRole
          ? "Needs the admin role on the backend for your account"
          : `Extend failed: ${r.error ?? "unavailable"}`);
    }
  }

  const p = d?.profile;
  const currentPlan = (wallet?.planType ?? d?.credits?.plan_type ?? p?.subscription_status) || "—";

  return (
    <>
      <div onClick={onClose} className="fixed inset-0 z-[80]" style={{ background: "rgba(0,0,0,0.45)", backdropFilter: "blur(2px)" }} />
      <div
        className="fixed inset-y-0 right-0 z-[90] w-full max-w-md overflow-y-auto"
        style={{ background: "var(--bg-secondary)", borderLeft: "1px solid var(--border)" }}
      >
        {/* Header */}
        <div className="sticky top-0 px-4 py-3 flex items-start justify-between gap-3" style={{ background: "var(--bg-secondary)", borderBottom: "1px solid var(--border)" }}>
          <div className="min-w-0">
            <p className="text-[14px] font-bold truncate" style={{ color: "var(--text-1)" }}>{userName || p?.full_name || userEmail}</p>
            <p className="text-[12px] truncate flex items-center gap-1" style={{ color: "var(--text-3)" }}>
              {userEmail}{p?.email_confirmed && <CheckCircle2 size={11} style={{ color: "var(--green)" }} />}
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-md cursor-pointer flex-shrink-0" style={{ color: "var(--text-3)" }} aria-label="Close"><X size={18} /></button>
        </div>

        {/* Actions */}
        <div className="px-4 py-3 flex flex-wrap gap-2" style={{ borderBottom: "1px solid var(--border)" }}>
          <button onClick={doWelcome} disabled={busy !== ""} className="text-[12.5px] font-semibold flex items-center gap-1.5 px-3 py-1.5 rounded-md cursor-pointer disabled:opacity-50"
            style={{ background: "color-mix(in srgb, var(--blue) 12%, transparent)", color: "var(--blue)" }}>
            {busy === "welcome" ? <Loader2 size={14} className="animate-spin" /> : <Mail size={14} />} Send Welcome
          </button>
          <button onClick={() => { setPwOpen((v) => !v); if (!pwOpen && !pw) setPw(genPassword()); }} disabled={busy !== ""} className="text-[12.5px] font-semibold flex items-center gap-1.5 px-3 py-1.5 rounded-md cursor-pointer disabled:opacity-50"
            style={{ background: "color-mix(in srgb, var(--text-1) 8%, transparent)", color: "var(--text-2)" }}>
            <KeyRound size={14} /> Reset Password
          </button>
        </div>

        {/* Plan override (admin test tooling) — writes user_credits in RDS via
            admin_reset_user_trial. Lets staff put an account back on a fresh
            trial to exercise the trial-banner / expiry-lock states. */}
        <div className="px-4 py-3 space-y-2" style={{ borderBottom: "1px solid var(--border)" }}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[12px] uppercase tracking-wider font-semibold flex items-center gap-1.5" style={{ color: "var(--text-3)" }}>
              <CreditCard size={12} style={{ color: "var(--text-4)" }} /> Plan
            </p>
            <span className="text-[12px]" style={{ color: "var(--text-3)" }}>
              Current: <strong className="capitalize" style={{ color: "var(--text-1)" }}>{currentPlan}</strong>
            </span>
          </div>
          {/* Trial length picker — sets how many days the fresh trial runs. */}
          <div className="flex items-center gap-3 pt-0.5">
            <input
              type="range" min={1} max={30} step={1} value={trialDays}
              onChange={(e) => setTrialDays(Number(e.target.value))}
              disabled={busy !== ""}
              aria-label="Trial length in days"
              className="flex-1 cursor-pointer disabled:opacity-50"
              style={{ accentColor: "var(--green)" }}
            />
            <span className="text-[12.5px] font-semibold tabular-nums w-16 text-right flex-shrink-0" style={{ color: "var(--text-1)" }}>
              {trialDays} day{trialDays === 1 ? "" : "s"}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={resetToTrial} disabled={busy !== ""} title={`Reset to a fresh ${trialDays}-day trial from today`}
              className="text-[12.5px] font-semibold flex items-center gap-1.5 px-3 py-1.5 rounded-md cursor-pointer disabled:opacity-50"
              style={{ background: "color-mix(in srgb, var(--text-1) 8%, transparent)", color: "var(--text-2)" }}>
              {busy === "trial" ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />} Reset to {trialDays}-day Trial
            </button>
          </div>
          <p className="text-[11.5px]" style={{ color: "var(--text-4)" }}>
            Reset = a fresh {trialDays}-day trial from today. Writes <code className="text-[11px]">user_credits</code> in RDS (admin only).
          </p>

          {/* Extend subscription — pushes end_subscription_date out by N months
              from the later of now / the current end date (never shortens). */}
          <div className="pt-2 mt-1 space-y-2" style={{ borderTop: "1px dashed var(--border)" }}>
            <p className="text-[12px] font-semibold flex items-center gap-1.5" style={{ color: "var(--text-2)" }}>
              <CalendarPlus size={12} style={{ color: "var(--text-4)" }} /> Extend subscription
            </p>
            <div className="flex items-center gap-1.5">
              {[1, 3, 6, 12].map((m) => (
                <button
                  key={m}
                  onClick={() => setExtendMonths(m)}
                  disabled={busy !== ""}
                  className="text-[12px] font-semibold px-2.5 py-1 rounded-md cursor-pointer disabled:opacity-50 transition-colors"
                  style={
                    extendMonths === m
                      ? { background: "color-mix(in srgb, var(--green) 14%, transparent)", color: "var(--green)", border: "1px solid color-mix(in srgb, var(--green) 35%, transparent)" }
                      : { background: "transparent", color: "var(--text-3)", border: "1px solid var(--border)" }
                  }
                >
                  {m} mo
                </button>
              ))}
            </div>
            <button onClick={extendPlan} disabled={busy !== ""} title={`Extend end date by ${extendMonths} month(s)`}
              className="text-[12.5px] font-semibold flex items-center gap-1.5 px-3 py-1.5 rounded-md cursor-pointer disabled:opacity-50"
              style={{ background: "var(--green)", color: "#fff" }}>
              {busy === "extend" ? <Loader2 size={14} className="animate-spin" /> : <CalendarPlus size={14} />}
              Extend by {extendMonths} month{extendMonths === 1 ? "" : "s"}
            </button>
            <p className="text-[11.5px]" style={{ color: "var(--text-4)" }}>
              Pushes <code className="text-[11px]">end_subscription_date</code> out by {extendMonths} month{extendMonths === 1 ? "" : "s"} (from the later of today / current end). Never shortens.
            </p>
          </div>
        </div>

        {/* Reset password panel */}
        {pwOpen && (
          <div className="px-4 py-3 space-y-2" style={{ borderBottom: "1px solid var(--border)", background: "var(--bg-surface)" }}>
            <p className="text-[12px]" style={{ color: "var(--text-3)" }}>Sets a new permanent password (the user can change it later). Needs your account to hold the admin role.</p>
            <div className="flex items-center gap-2">
              <input value={pw} onChange={(e) => setPw(e.target.value)} className="flex-1 px-2.5 py-1.5 rounded-md text-[12.5px] font-mono outline-none" style={{ border: "1px solid var(--border)", background: "var(--bg-secondary)", color: "var(--text-1)" }} />
              <button onClick={() => setPw(genPassword())} className="text-[12px] px-2 py-1.5 rounded-md cursor-pointer" style={{ border: "1px solid var(--border)", color: "var(--text-3)" }}>Regenerate</button>
            </div>
            <button onClick={doReset} disabled={busy === "reset"} className="w-full text-[12.5px] font-semibold flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md cursor-pointer disabled:opacity-50"
              style={{ background: "var(--green)", color: "#fff" }}>
              {busy === "reset" ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Set password
            </button>
          </div>
        )}

        {/* Body */}
        {loading ? (
          <p className="text-[12.5px] py-10 text-center flex items-center justify-center gap-2" style={{ color: "var(--text-4)" }}><Loader2 size={14} className="animate-spin" /> Loading usage…</p>
        ) : !d ? (
          <div className="m-4 rounded-lg p-3 flex items-start gap-2 text-[12.5px]" style={{ border: "1px solid var(--border)", color: "var(--text-3)" }}>
            <AlertTriangle size={14} className="mt-0.5" style={{ color: "var(--amber, #D4A853)" }} /> {error ?? "No detail available."}
          </div>
        ) : (
          <div className="p-4 space-y-5">
            {/* Profile */}
            <Section icon={Smartphone} title="Profile">
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[12.5px]">
                <Field label="Phone" value={p?.phone || "—"} />
                <Field label="Signed up" value={fmtDate(p?.created_at ?? null)} />
                {/* Live plan from get_subscription_status (trial / monthly / yearly …);
                    falls back to the profile's static status until the RPC returns. */}
                <Field label="Subscription" value={sub?.planType ?? p?.subscription_status ?? "none"} />
                {/* Live subscription end (get_subscription_status.end_subscription_date),
                    with days-remaining when the RPC returns it. */}
                <Field
                  label="Subscription ends"
                  value={
                    sub?.endDate
                      ? `${fmtDate(sub.endDate)}${sub.daysRemaining > 0 ? ` · ${sub.daysRemaining}d left` : ""}`
                      : "—"
                  }
                />
                <Field label="Last active" value={fmtDate(p?.last_activity_date ?? null)} />
                <Field label="Onboarded" value={p?.onboarding_completed ? "Yes" : "No"} />
                <Field label="Tally connected" value={p?.tally_connected ? "Yes" : "No"} />
              </div>
            </Section>

            {/* Credits — read from the LIVE wallet (get_user_credit_balance, the
                same pool model the app header and chat gate use), so the numbers
                here always match what the user sees. Falls back to the
                user_credits pool columns if the wallet RPC is unreachable. */}
            {d.credits && (() => {
              const c = d.credits;
              const remaining = wallet ? wallet.total : availableCredits(c).remaining;
              // Purchased pool = the ledger-summed value from admin_user_purchased_credits.
              // Until the RPC actually returns (not deployed / not allowlisted yet), show 0
              // rather than falling back to the wallet pool.
              const purchasedShown = purchasedTotal ?? 0;
              const used = wallet ? wallet.usedCredits : c.used_credits;
              const referral = wallet ? wallet.referral : c.referral_credits;
              return (
                <Section icon={CreditCard} title="Credits">
                  <div className="grid grid-cols-2 gap-2">
                    <Stat label="Credit limit" value={fmtNum(c.total_credits)} accent="var(--blue)" />
                    <Stat label="Remaining" value={fmtNum(remaining)} accent={remaining < 0 ? "var(--red)" : "var(--green)"} />
                    <Stat label="Used (lifetime)" value={fmtNum(used)} accent="var(--orange, #f97316)" />
                    <Stat label="Purchased pool" value={fmtNum(purchasedShown)} />
                  </div>
                  <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
                    Plan {(wallet?.planType ?? c.plan_type) || "—"}{c.is_trial_active ? ` · trial ends ${fmtDate(c.trial_end_date)}` : ""}
                    {wallet
                      ? ` · pools: ${fmtNum(wallet.daily)} daily · ${fmtNum(wallet.monthly)} monthly · ${fmtNum(wallet.purchased)} purchased · ${fmtNum(wallet.referral)} referral`
                      : (referral ?? 0) > 0 ? ` · ${fmtNum(referral)} referral` : ""}
                  </p>
                  {!wallet && (
                    <p className="text-[11.5px]" style={{ color: "var(--text-4)" }}>
                      Live wallet unreachable — showing the purchased + referral pool columns (banked daily/monthly credits not visible).
                    </p>
                  )}
                </Section>
              );
            })()}

            {/* Companies */}
            <Section icon={Building2} title={`Companies connected (${d.companies.length})`}>
              {d.companies.length === 0 ? <p className="text-[12px]" style={{ color: "var(--text-4)" }}>None connected.</p> : (
                <div className="flex flex-wrap gap-1">
                  {d.companies.map((c) => (
                    <span key={c.id} className="text-[12px] px-1.5 py-0.5 rounded" style={{ background: "color-mix(in srgb, var(--text-1) 7%, transparent)", color: "var(--text-2)" }}>
                      {c.name}
                      {tallySerials[c.id] && <span className="ml-1 font-mono" style={{ color: "var(--text-4)" }}>· {tallySerials[c.id]}</span>}
                    </span>
                  ))}
                </div>
              )}
            </Section>

            {/* Usage */}
            <Section icon={Activity} title="Usage">
              <div className="grid grid-cols-3 gap-2">
                <Stat label="Total actions" value={fmtNum(d.usage_summary.total_events)} accent="var(--blue)" />
                <Stat label="Credits spent" value={fmtNum(d.usage_summary.credits_spent)} />
                <Stat label="First seen" value={fmtDate(d.usage_summary.first_event)} small />
              </div>
              {d.usage_by_feature.length > 0 && (
                <div className="space-y-1 pt-1">
                  {d.usage_by_feature.map((f) => (
                    <div key={f.feature} className="flex items-center gap-2">
                      <span className="text-[12px] w-24 truncate flex-shrink-0" style={{ color: "var(--text-3)" }}>{f.feature}</span>
                      <div className="flex-1 h-3 rounded-sm overflow-hidden" style={{ background: "color-mix(in srgb, var(--text-1) 6%, transparent)" }}>
                        <div className="h-full rounded-sm" style={{ width: `${(f.events / maxFeat) * 100}%`, background: "var(--blue)", minWidth: 4 }} />
                      </div>
                      <span className="text-[12px] tabular-nums w-10 text-right flex-shrink-0" style={{ color: "var(--text-2)" }}>{fmtNum(f.events)}</span>
                    </div>
                  ))}
                </div>
              )}
              {d.usage_by_day.length > 0 && (
                <div className="flex items-end gap-0.5 h-12 pt-2" title="Actions per day (last 30 days)">
                  {d.usage_by_day.map((x) => (
                    <div key={x.day} className="flex-1 rounded-t-sm" style={{ height: `${Math.max(6, (x.events / maxDay) * 100)}%`, background: "color-mix(in srgb, var(--green) 60%, transparent)" }} title={`${fmtDate(x.day)}: ${x.events}`} />
                  ))}
                </div>
              )}
            </Section>

            {/* Recent events */}
            {d.recent_events.length > 0 && (
              <Section icon={Clock} title="Recent activity">
                <div className="rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)" }}>
                  {d.recent_events.slice(0, 12).map((e, i) => (
                    <div key={i} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[12px]" style={{ borderBottom: i < 11 ? "1px solid var(--border)" : "none", background: "var(--bg-surface)" }}>
                      <span className="truncate" style={{ color: "var(--text-2)" }}>{e.feature}</span>
                      <span className="flex-shrink-0 tabular-nums" style={{ color: "var(--text-4)" }}>{fmtDateTime(e.created_at)}</span>
                    </div>
                  ))}
                </div>
              </Section>
            )}

            {/* Billing */}
            {(d.subscriptions.length > 0 || d.invoices.length > 0) && (
              <Section icon={Receipt} title="Billing">
                {d.subscriptions.map((s, i) => (
                  <div key={i} className="text-[12px] flex items-center justify-between" style={{ color: "var(--text-2)" }}>
                    <span>{s.plan || "Plan"} · {s.status}</span><span className="tabular-nums">{fmtMoney(s.amount)}</span>
                  </div>
                ))}
                {d.invoices.length > 0 && (
                  <p className="text-[12px]" style={{ color: "var(--text-4)" }}>{d.invoices.length} invoice{d.invoices.length === 1 ? "" : "s"} · latest {fmtDate(d.invoices[0]?.date ?? null)} {fmtMoney(d.invoices[0]?.amount)}</p>
                )}
              </Section>
            )}
          </div>
        )}
      </div>
    </>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[12px] uppercase tracking-wider" style={{ color: "var(--text-4)" }}>{label}</p>
      <p className="truncate capitalize" style={{ color: "var(--text-1)" }}>{value}</p>
    </div>
  );
}
function Stat({ label, value, accent, small }: { label: string; value: string; accent?: string; small?: boolean }) {
  return (
    <div className="rounded-lg px-2 py-1.5" style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}>
      <p className="text-[12px] uppercase tracking-wider" style={{ color: "var(--text-4)" }}>{label}</p>
      <p className={small ? "text-[12px] font-semibold tabular-nums" : "text-[15px] font-bold tabular-nums"} style={{ color: accent ?? "var(--text-1)" }}>{value}</p>
    </div>
  );
}
