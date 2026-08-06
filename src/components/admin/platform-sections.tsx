"use client";

/* ═══════════════════════════════════════════════════════════════
   Platform Overview + Users & Orgs — the "finish the dashboard" panels,
   now wired to the live platform-admin RPCs (admin_platform_stats +
   admin_list_users) on the dev RDS.

   Overview = real platform KPIs + a 30-day signups histogram.
   Users & Orgs = the real signup roster (email, phone, connected
   companies, credits, plan) — the AWS-stack equivalent of the
   production "User Activity Summary" table — plus a connected-companies
   roster derived from the same data, and a deep-link to per-org role
   management (the Access screen).

   Honest by construction: live numbers where a source exists; a clear
   "live mode off / admins only" state when the RPC can't be reached
   (e.g. Vercel mock, or a non-staff caller blocked at the proxy).
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useMemo, useState } from "react";
import {
  Building2, Users, ArrowUpRight, Search, Loader2, AlertTriangle,
  CheckCircle2, Smartphone, Database, ShieldCheck, Mail, KeyRound,
} from "lucide-react";
import { StatCard, type StatCardData } from "@/components/ui/stat-card";
import {
  listAdminUsers, getPlatformStats, getUserWallet, getUserSubscription, getCompanyTallySerials, sendWelcomeEmail,
  type AdminUser, type PlatformStats,
} from "@/lib/admin-live";
import { UserDetailDrawer } from "./user-detail-drawer";

function goToAccess() {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("riko:navigate", { detail: "access" }));
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}
const fmtNum = (n: number) => n.toLocaleString("en-IN");

/** Badge tone for a live plan_type: paid plans gold, trial blue, free/other neutral. */
function planTone(plan: string): "green" | "blue" | "gold" | "neutral" {
  const p = plan.toLowerCase();
  if (p === "yearly" || p === "monthly") return "gold";
  if (p === "trial") return "blue";
  return "neutral";
}

/* Shared "can't reach the RPC" panel — same message for live-off + non-staff. */
function NotLive({ error }: { error: string }) {
  return (
    <div className="rounded-lg p-4 flex items-start gap-2.5 text-[12.5px]"
      style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-3)" }}>
      <AlertTriangle size={15} className="mt-0.5 flex-shrink-0" style={{ color: "var(--amber, #D4A853)" }} />
      <div>
        <p style={{ color: "var(--text-2)" }} className="font-semibold mb-0.5">Live admin data unavailable</p>
        <p>{error} — on the dev box this reads 40 real signups from RDS; on the static mock it stays dark.</p>
      </div>
    </div>
  );
}

/* ───────────────────────── Overview ───────────────────────── */

export function PlatformOverview() {
  const [stats, setStats] = useState<PlatformStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    void getPlatformStats().then((r) => {
      if (!alive) return;
      if (r.ok && r.data) setStats(r.data);
      else setError(r.error ?? "unavailable");
      setLoading(false);
    });
    return () => { alive = false; };
  }, []);

  if (loading) return <p className="text-[12.5px] py-8 text-center flex items-center justify-center gap-2" style={{ color: "var(--text-4)" }}><Loader2 size={14} className="animate-spin" /> Loading platform stats…</p>;
  if (!stats) return <NotLive error={error ?? "unavailable"} />;

  const cards: StatCardData[] = [
    { label: "Total users", value: fmtNum(stats.total_users), sub: `${fmtNum(stats.confirmed_users)} confirmed`, accent: "var(--green)" },
    { label: "New · last 7 days", value: fmtNum(stats.new_users_7d), sub: `${fmtNum(stats.new_users_30d)} in 30 days`, accent: "var(--blue)" },
    { label: "Companies connected", value: fmtNum(stats.connected_companies), sub: `of ${fmtNum(stats.total_companies)} Tally books`, accent: "var(--green)" },
    { label: "Onboarded users", value: fmtNum(stats.onboarded_users), sub: `${fmtNum(stats.tally_connected_users)} Tally-connected`, accent: "var(--blue)" },
    { label: "Active subscriptions", value: fmtNum(stats.active_subscriptions), sub: "razorpay status=active", accent: "var(--gold, #D4A853)" },
    { label: "Credits remaining", value: fmtNum(stats.credits_remaining_total), sub: `${fmtNum(stats.total_queries)} queries logged`, accent: "var(--purple, #9C27B0)" },
  ];

  const maxDay = Math.max(1, ...stats.signups_by_day.map((d) => d.count));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">{cards.map((c) => <StatCard key={c.label} {...c} />)}</div>

      {/* 30-day signups histogram */}
      <div className="rounded-lg p-3.5" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
        <p className="text-[12px] uppercase tracking-wider font-semibold mb-2.5" style={{ color: "var(--text-3)" }}>
          Signups · last 30 days
        </p>
        {stats.signups_by_day.length === 0 ? (
          <p className="text-[12px]" style={{ color: "var(--text-4)" }}>No signups in the last 30 days.</p>
        ) : (
          <div className="space-y-1.5">
            {stats.signups_by_day.map((d) => (
              <div key={d.day} className="flex items-center gap-2.5">
                <span className="text-[12px] tabular-nums w-20 flex-shrink-0" style={{ color: "var(--text-4)" }}>{fmtDate(d.day)}</span>
                <div className="flex-1 h-3.5 rounded-sm overflow-hidden" style={{ background: "color-mix(in srgb, var(--text-1) 6%, transparent)" }}>
                  <div className="h-full rounded-sm" style={{ width: `${(d.count / maxDay) * 100}%`, background: "var(--green)", minWidth: 6 }} />
                </div>
                <span className="text-[12px] tabular-nums w-6 text-right flex-shrink-0" style={{ color: "var(--text-2)" }}>{d.count}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-lg p-3 text-[12px] flex items-start gap-2" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-3)" }}>
        <Database size={14} className="mt-0.5 flex-shrink-0" style={{ color: "var(--text-4)" }} />
        <span>Live from the dev RDS via <code className="text-[12px]">admin_platform_stats</code>. Onboarding / Tally-connected read the migrated <code className="text-[12px]">user_activity_summary</code>; query telemetry fills in as events accrue.</span>
      </div>
    </div>
  );
}

/* ───────────────────────── Users & Orgs ───────────────────────── */

export function UsersOrgs() {
  const [page, setPage] = useState<{ total: number; users: AdminUser[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<AdminUser | null>(null);
  const [resetMode, setResetMode] = useState(false);
  // Live wallet totals per user (get_user_credit_balance — the same number the
  // user's own app header shows). The roster RPC's credits_remaining uses a
  // broken total−used formula, so the Credits column reads this map instead.
  const [wallets, setWallets] = useState<Record<string, number | null>>({});
  // Live plan_type per user from get_subscription_status (the same source the
  // trial banner/badge use). The roster's subscription_status is a stale profile
  // field that reads "free" for everyone, so the Plan column reads this instead.
  const [plans, setPlans] = useState<Record<string, string | null>>({});
  // Tally serial numbers per company id, from the sparse company_profiles
  // table — fetched once the roster's company list is known.
  const [tallySerials, setTallySerials] = useState<Record<number, string>>({});

  async function quickWelcome(u: AdminUser, e: React.MouseEvent) {
    e.stopPropagation();
    if (!window.confirm(`Send the welcome email to ${u.email}?`)) return;
    const r = await sendWelcomeEmail(u.email, u.id);
    window.dispatchEvent(new CustomEvent("riko:toast", {
      detail: r.ok ? `Welcome email sent to ${u.email}` : `Welcome email failed: ${r.error}`,
    }));
  }

  useEffect(() => {
    let alive = true;
    void listAdminUsers(200, 0).then(async (r) => {
      if (!alive) return;
      if (r.ok && r.data) setPage(r.data);
      else setError(r.error ?? "unavailable");
      setLoading(false);
      // Hydrate the live wallet total per user in parallel batches of 6 so the
      // Credits column matches what each user's own app header shows.
      const list = r.ok && r.data ? r.data.users : [];
      const BATCH = 6;
      for (let i = 0; i < list.length && alive; i += BATCH) {
        await Promise.all(list.slice(i, i + BATCH).map(async (u) => {
          // Credits from the wallet RPC; plan from get_subscription_status — both
          // fetched AS the target user via the admin impersonation header.
          const [w, sub] = await Promise.all([
            getUserWallet(u.id).catch(() => null),
            getUserSubscription(u.id).catch(() => null),
          ]);
          if (!alive) return;
          setWallets((prev) => ({ ...prev, [u.id]: w ? w.total : null }));
          setPlans((prev) => ({ ...prev, [u.id]: sub ? sub.planType : null }));
        }));
      }
    });
    return () => { alive = false; };
  }, []);

  const users = useMemo(() => page?.users ?? [], [page]);
  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return users;
    return users.filter((u) =>
      [u.email, u.full_name, u.phone].some((v) => (v ?? "").toLowerCase().includes(t)),
    );
  }, [users, q]);

  // Connected-companies roster derived from the union of users' companies.
  const companies = useMemo(() => {
    const map = new Map<number, { name: string; users: number; erp: string | null }>();
    for (const u of users) for (const c of u.companies) {
      const cur = map.get(c.id);
      if (cur) cur.users += 1;
      else map.set(c.id, { name: c.name, users: 1, erp: c.erp_status });
    }
    return [...map.entries()].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.users - a.users);
  }, [users]);

  useEffect(() => {
    if (companies.length === 0) return;
    let alive = true;
    void getCompanyTallySerials(companies.map((c) => c.id)).then((m) => { if (alive) setTallySerials(m); });
    return () => { alive = false; };
  }, [companies]);

  return (
    <div className="space-y-4">
      {/* Header strip */}
      <div className="rounded-lg p-3 flex items-center justify-between gap-3 flex-wrap" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
        <div className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--text-2)" }}>
          <Users size={15} style={{ color: "var(--text-4)" }} />
          {loading ? "Loading signups…" : page ? <><strong style={{ color: "var(--text-1)" }}>{fmtNum(page.total)}</strong> signups · {companies.length} connected companies</> : "Signups"}
        </div>
        <button onClick={goToAccess} className="text-[12.5px] font-semibold flex items-center gap-1.5 px-3 py-1.5 rounded-md cursor-pointer"
          style={{ background: "color-mix(in srgb, var(--green) 12%, transparent)", color: "var(--green)" }}>
          <ShieldCheck size={14} /> Per-org roles <ArrowUpRight size={14} />
        </button>
      </div>

      {loading ? (
        <p className="text-[12.5px] py-8 text-center flex items-center justify-center gap-2" style={{ color: "var(--text-4)" }}><Loader2 size={14} className="animate-spin" /> Loading users…</p>
      ) : !page ? (
        <NotLive error={error ?? "unavailable"} />
      ) : (
        <>
          {/* Search */}
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-4)" }} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by email, name or phone…"
              className="w-full pl-9 pr-3 py-2 rounded-md text-[13px] outline-none"
              style={{ border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-1)" }}
            />
          </div>

          {/* Signups table */}
          <div className="rounded-lg overflow-x-auto" style={{ border: "1px solid var(--border)" }}>
            <table className="w-full text-[12.5px]" style={{ borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ background: "var(--bg-secondary)", color: "var(--text-3)" }}>
                  {["User", "Phone", "Companies connected", "Queries", "Signed up", "Credits", "Plan", "Actions"].map((h) => (
                    <th key={h} className="text-left font-semibold px-3 py-2 text-[12px] uppercase tracking-wider whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((u) => (
                  <tr key={u.id}
                    onClick={() => { setSelected(u); setResetMode(false); }}
                    title="View usage detail"
                    className="cursor-pointer transition-colors"
                    style={{ borderTop: "1px solid var(--border)", background: "var(--bg-surface)" }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = "var(--bg-hover)")}
                    onMouseLeave={(e) => (e.currentTarget.style.background = "var(--bg-surface)")}>
                    <td className="px-3 py-2.5 align-top">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium truncate" style={{ color: "var(--text-1)", maxWidth: 220 }}>{u.email}</span>
                        {u.email_confirmed && <CheckCircle2 size={12} className="flex-shrink-0" style={{ color: "var(--green)" }} aria-label="confirmed" />}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className="text-[12px]" style={{ color: "var(--text-3)" }}>{u.full_name || "—"}</span>
                        {u.onboarding_completed && <Badge label="Onboarded" tone="green" />}
                        {u.tally_connected && <Badge label="Tally" tone="blue" />}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 align-top whitespace-nowrap" style={{ color: u.phone ? "var(--text-2)" : "var(--text-4)" }}>
                      <span className="flex items-center gap-1"><Smartphone size={11} style={{ color: "var(--text-4)" }} />{u.phone || "—"}</span>
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      {u.companies.length === 0 ? (
                        <span style={{ color: "var(--text-4)" }}>—</span>
                      ) : (
                        <div className="flex flex-wrap gap-1" style={{ maxWidth: 260 }}>
                          {u.companies.slice(0, 3).map((c) => (
                            <span key={c.id} className="text-[12px] px-1.5 py-0.5 rounded" style={{ background: "color-mix(in srgb, var(--text-1) 7%, transparent)", color: "var(--text-2)" }}>
                              {c.name}
                            </span>
                          ))}
                          {u.companies.length > 3 && <span className="text-[12px] px-1 py-0.5" style={{ color: "var(--text-4)" }}>+{u.companies.length - 3}</span>}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 align-top tabular-nums whitespace-nowrap" style={{ color: u.total_queries > 0 ? "var(--text-1)" : "var(--text-4)" }}>{fmtNum(u.total_queries)}</td>
                    <td className="px-3 py-2.5 align-top whitespace-nowrap tabular-nums" style={{ color: "var(--text-2)" }}>{fmtDate(u.created_at)}</td>
                    <td className="px-3 py-2.5 align-top tabular-nums whitespace-nowrap" style={{ color: (wallets[u.id] ?? u.credits_remaining) < 0 ? "var(--red)" : "var(--text-2)" }}>
                      {u.id in wallets
                        ? wallets[u.id] != null
                          ? fmtNum(wallets[u.id] as number)
                          : <span title="Live wallet unreachable — roster estimate">≈ {fmtNum(u.credits_remaining)}</span>
                        : <Loader2 size={11} className="animate-spin inline" />}
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      {u.id in plans
                        ? plans[u.id]
                          ? <Badge label={plans[u.id] as string} tone={planTone(plans[u.id] as string)} />
                          : <span title="Live plan unreachable — roster value"><Badge label={u.subscription_status} tone="neutral" /></span>
                        : <Loader2 size={11} className="animate-spin inline" style={{ color: "var(--text-4)" }} />}
                    </td>
                    <td className="px-3 py-2.5 align-top whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <button onClick={(e) => quickWelcome(u, e)} title="Send welcome email" aria-label="Send welcome email"
                          className="p-1.5 rounded-md cursor-pointer" style={{ border: "1px solid var(--border)", color: "var(--blue)" }}><Mail size={13} /></button>
                        <button onClick={(e) => { e.stopPropagation(); setSelected(u); setResetMode(true); }} title="Reset password" aria-label="Reset password"
                          className="p-1.5 rounded-md cursor-pointer" style={{ border: "1px solid var(--border)", color: "var(--text-3)" }}><KeyRound size={13} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr><td colSpan={8} className="px-3 py-6 text-center text-[12.5px]" style={{ color: "var(--text-4)", background: "var(--bg-surface)" }}>No users match “{q}”.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Connected-companies roster */}
          {companies.length > 0 && (
            <div>
              <p className="text-[12px] uppercase tracking-wider font-semibold mb-1.5 mt-1" style={{ color: "var(--text-3)" }}>
                Connected companies ({companies.length})
              </p>
              <div className="rounded-lg overflow-hidden" style={{ border: "1px solid var(--border)" }}>
                {companies.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-3 px-3.5 py-2" style={{ borderBottom: "1px solid var(--border)", background: "var(--bg-surface)" }}>
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Building2 size={14} style={{ color: "var(--text-4)" }} className="flex-shrink-0" />
                      <span className="text-[12.5px] truncate" style={{ color: "var(--text-1)" }}>{c.name}</span>
                      {tallySerials[c.id] && <span className="text-[11.5px] font-mono flex-shrink-0" style={{ color: "var(--text-4)" }}>SN {tallySerials[c.id]}</span>}
                      {c.erp && <Badge label={c.erp} tone={c.erp.toLowerCase().includes("connect") && !c.erp.toLowerCase().includes("not") ? "green" : "neutral"} />}
                    </div>
                    <span className="text-[12px] tabular-nums flex-shrink-0" style={{ color: "var(--text-4)" }}>{c.users} {c.users === 1 ? "user" : "users"}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {selected && (
        <UserDetailDrawer
          userId={selected.id}
          userEmail={selected.email}
          userName={selected.full_name}
          initialReset={resetMode}
          onClose={() => { setSelected(null); setResetMode(false); }}
        />
      )}
    </div>
  );
}

function Badge({ label, tone }: { label: string; tone: "green" | "blue" | "gold" | "neutral" }) {
  const map: Record<string, { bg: string; fg: string }> = {
    green: { bg: "color-mix(in srgb, var(--green) 15%, transparent)", fg: "var(--green)" },
    blue: { bg: "color-mix(in srgb, var(--blue) 15%, transparent)", fg: "var(--blue)" },
    gold: { bg: "color-mix(in srgb, var(--gold, #D4A853) 18%, transparent)", fg: "var(--gold, #D4A853)" },
    neutral: { bg: "color-mix(in srgb, var(--text-1) 8%, transparent)", fg: "var(--text-3)" },
  };
  const c = map[tone];
  return <span className="text-[12px] font-semibold px-1.5 py-0.5 rounded capitalize" style={{ background: c.bg, color: c.fg }}>{label}</span>;
}
