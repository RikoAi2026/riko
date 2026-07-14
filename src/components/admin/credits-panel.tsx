"use client";

/* ═══════════════════════════════════════════════════════════════
   CreditsPanel — Admin ▸ Credits: per-user credit tracking.

   One dynamic table over the whole user base: purchased / referral /
   used / remaining per user, platform totals up top, search + sortable
   columns + CSV export. Row click opens the same UserDetailDrawer as
   Users & Orgs.

   Data is 100% live and two-phase:
     1. admin_list_users     → roster + credits_remaining (fast, one call)
     2. admin_user_detail ×N → purchased/used/referral/plan per user,
        hydrated in parallel batches so the table fills in as it loads.
   A user whose detail call fails keeps "—" cells — never a made-up
   number (matches the app-wide honesty rule).
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useMemo, useState } from "react";
import { Coins, Download, Loader2, Search, ArrowUpDown, ArrowUp, ArrowDown } from "lucide-react";
import {
  listAdminUsers, getUserDetail, getUserWallet, availableCredits,
  type AdminUser, type UserDetailCredits, type AdminUserWallet,
} from "@/lib/admin-live";
import { UserDetailDrawer } from "./user-detail-drawer";

const fmtNum = (n: number | null | undefined) =>
  n == null ? "—" : n.toLocaleString("en-IN");
const fmtDate = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";

interface CreditRow {
  user: AdminUser;
  credits: UserDetailCredits | null; // detail row (plan / last grant); null until hydrated
  wallet: AdminUserWallet | null;    // the REAL spendable wallet (app parity); null → fallback
  hydrated: boolean;
}

type SortKey = "email" | "plan" | "purchased" | "referral" | "used" | "remaining" | "last_grant";

export function CreditsPanel() {
  const [rows, setRows] = useState<CreditRow[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [hydrating, setHydrating] = useState(0); // count of hydrated rows
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "remaining", dir: -1 });
  const [selected, setSelected] = useState<AdminUser | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const r = await listAdminUsers(500, 0);
      if (!alive) return;
      if (!r.ok || !r.data) { setError(r.error ?? "unavailable"); setLoading(false); return; }
      const base: CreditRow[] = r.data.users.map((u) => ({ user: u, credits: null, wallet: null, hydrated: false }));
      setRows(base); setTotal(r.data.total); setLoading(false);
      // Hydrate each user in parallel batches of 6: the LIVE wallet (app-parity
      // pools) + the detail row (plan / last grant).
      const BATCH = 6;
      for (let i = 0; i < base.length && alive; i += BATCH) {
        const slice = base.slice(i, i + BATCH);
        await Promise.all(slice.map(async (row) => {
          const [d, w] = await Promise.all([
            getUserDetail(row.user.id).catch(() => null),
            getUserWallet(row.user.id).catch(() => null),
          ]);
          if (!alive) return;
          setRows((prev) => prev.map((p) =>
            p.user.id === row.user.id
              ? { ...p, credits: d && d.ok ? d.data?.credits ?? null : null, wallet: w, hydrated: true }
              : p,
          ));
          setHydrating((h) => h + 1);
        }));
      }
    })();
    return () => { alive = false; };
  }, []);

  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    const list = t
      ? rows.filter((r) => [r.user.email, r.user.full_name, r.user.phone].some((v) => (v ?? "").toLowerCase().includes(t)))
      : rows;
    const val = (r: CreditRow): string | number => {
      switch (sort.key) {
        case "email": return r.user.email.toLowerCase();
        case "plan": return (r.wallet?.planType ?? r.credits?.plan_type ?? r.user.subscription_status ?? "").toLowerCase();
        case "purchased": return r.wallet?.purchased ?? r.credits?.purchased_credits ?? -1;
        case "referral": return r.wallet?.referral ?? r.credits?.referral_credits ?? -1;
        case "used": return r.wallet?.usedCredits ?? r.credits?.used_credits ?? -1;
        case "remaining": return r.wallet ? r.wallet.total : r.credits ? availableCredits(r.credits).remaining : r.user.credits_remaining ?? -1;
        case "last_grant": return r.credits?.last_credit_grant ?? "";
      }
    };
    return [...list].sort((a, b) => {
      const av = val(a), bv = val(b);
      const cmp = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv));
      return cmp * sort.dir;
    });
  }, [rows, q, sort]);

  // Platform totals from the hydrated rows (roster remaining as fallback).
  const totals = useMemo(() => {
    let purchased = 0, referral = 0, used = 0, remaining = 0, withCredits = 0, hydratedCount = 0;
    for (const r of rows) {
      if (r.wallet || r.credits) {
        hydratedCount += 1;
        const p = r.wallet?.purchased ?? r.credits?.purchased_credits ?? 0;
        const ref = r.wallet?.referral ?? r.credits?.referral_credits ?? 0;
        const u = r.wallet?.usedCredits ?? r.credits?.used_credits ?? 0;
        purchased += p; referral += ref; used += u;
        // The live wallet total (app parity); pool-sum fallback when unreachable.
        remaining += r.wallet ? r.wallet.total : r.credits ? availableCredits(r.credits).remaining : 0;
        if (p > 0 || u > 0) withCredits += 1;
      } else {
        remaining += r.user.credits_remaining ?? 0;
      }
    }
    return { purchased, referral, used, remaining, withCredits, hydratedCount };
  }, [rows]);

  const doneHydrating = rows.length > 0 && hydrating >= rows.length;

  const exportCsv = () => {
    const head = ["email", "name", "plan", "purchased", "referral", "used", "remaining", "last_credit_grant"];
    const lines = filtered.map((r) => [
      r.user.email, r.user.full_name ?? "", r.credits?.plan_type ?? r.user.subscription_status ?? "",
      r.credits?.purchased_credits ?? "", r.credits?.referral_credits ?? "",
      r.credits?.used_credits ?? "", r.credits?.remaining_credits ?? r.user.credits_remaining ?? "",
      r.credits?.last_credit_grant ?? "",
    ].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","));
    const blob = new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "riko-user-credits.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const th = (label: string, key: SortKey, right = false) => (
    <th
      className={`font-semibold px-3 py-2 text-[12px] uppercase tracking-wider whitespace-nowrap cursor-pointer select-none ${right ? "text-right" : "text-left"}`}
      onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : -1 }))}
      title={`Sort by ${label}`}
    >
      <span className={`inline-flex items-center gap-1 ${right ? "flex-row-reverse" : ""}`}>
        {label}
        {sort.key === key ? (sort.dir === 1 ? <ArrowUp size={11} /> : <ArrowDown size={11} />) : <ArrowUpDown size={11} style={{ opacity: 0.4 }} />}
      </span>
    </th>
  );

  if (loading) {
    return <p className="text-[12.5px] py-8 text-center flex items-center justify-center gap-2" style={{ color: "var(--text-4)" }}><Loader2 size={14} className="animate-spin" /> Loading users…</p>;
  }
  if (error) {
    return (
      <div className="rounded-lg p-6 text-center" style={{ border: "1px dashed var(--border)", background: "var(--bg-surface)" }}>
        <Coins size={22} className="mx-auto mb-2" style={{ color: "var(--text-4)" }} />
        <p className="text-[13px] font-semibold" style={{ color: "var(--text-2)" }}>Credits data unavailable</p>
        <p className="text-[12px] mt-1" style={{ color: "var(--text-4)" }}>{error}</p>
      </div>
    );
  }

  const kpis = [
    { label: "Purchased (total)", value: totals.purchased, accent: "var(--green)" },
    { label: "Referral (total)", value: totals.referral, accent: "var(--blue)" },
    { label: "Used (total)", value: totals.used, accent: "var(--orange)" },
    { label: "Remaining (total)", value: totals.remaining, accent: "var(--purple, #9C27B0)" },
  ];

  return (
    <div className="space-y-4">
      {/* Totals strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {kpis.map((k) => (
          <div key={k.label} className="rounded-lg p-3" style={{ border: "1px solid var(--border)", background: "var(--bg-surface)" }}>
            <p className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-4)" }}>{k.label}</p>
            <p className="text-xl font-bold tabular-nums mt-0.5" style={{ color: k.accent }}>
              {fmtNum(k.value)}{!doneHydrating && <span className="text-[11px] font-normal ml-1" style={{ color: "var(--text-4)" }}>…</span>}
            </p>
          </div>
        ))}
      </div>

      {/* Status + actions row */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}>
          <strong style={{ color: "var(--text-1)" }}>{fmtNum(total)}</strong> users · {fmtNum(totals.withCredits)} with credit activity
          {!doneHydrating && (
            <span className="inline-flex items-center gap-1.5 ml-2" style={{ color: "var(--text-4)" }}>
              <Loader2 size={11} className="animate-spin" /> loading details {hydrating}/{rows.length}
            </span>
          )}
        </p>
        <button onClick={exportCsv} className="text-[12.5px] font-semibold flex items-center gap-1.5 px-3 py-1.5 rounded-md cursor-pointer"
          style={{ border: "1px solid var(--border)", color: "var(--text-2)", background: "var(--bg-surface)" }}>
          <Download size={13} /> Export CSV
        </button>
      </div>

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

      {/* Credits table */}
      <div className="rounded-lg overflow-x-auto" style={{ border: "1px solid var(--border)" }}>
        <table className="w-full text-[12.5px]" style={{ borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ background: "var(--bg-secondary)", color: "var(--text-3)" }}>
              {th("User", "email")}
              {th("Plan", "plan")}
              {th("Purchased", "purchased", true)}
              {th("Referral", "referral", true)}
              {th("Used", "used", true)}
              {th("Remaining", "remaining", true)}
              {th("Last grant", "last_grant")}
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => {
              // Live wallet first (app parity); user_credits pool columns as
              // fallback — identical rule to the detail drawer.
              const purchased = r.wallet?.purchased ?? r.credits?.purchased_credits;
              const referral = r.wallet?.referral ?? r.credits?.referral_credits;
              const used = r.wallet?.usedCredits ?? r.credits?.used_credits;
              const remaining = r.wallet ? r.wallet.total : r.credits ? availableCredits(r.credits).remaining : r.user.credits_remaining;
              return (
                <tr key={r.user.id}
                  onClick={() => setSelected(r.user)}
                  title="View usage detail"
                  className="cursor-pointer transition-colors"
                  style={{ borderTop: "1px solid var(--border)", background: "var(--bg-surface)" }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = "var(--bg-hover)")}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "var(--bg-surface)")}>
                  <td className="px-3 py-2.5 align-top">
                    <span className="font-medium truncate block" style={{ color: "var(--text-1)", maxWidth: 240 }}>{r.user.email}</span>
                    <span className="text-[12px]" style={{ color: "var(--text-3)" }}>{r.user.full_name || "—"}</span>
                  </td>
                  <td className="px-3 py-2.5 align-top whitespace-nowrap" style={{ color: "var(--text-2)" }}>
                    {r.wallet?.planType ?? r.credits?.plan_type ?? r.user.subscription_status ?? "—"}
                    {r.credits?.is_trial_active ? <span className="ml-1 text-[11px]" style={{ color: "var(--blue)" }}>trial</span> : null}
                  </td>
                  <td className="px-3 py-2.5 align-top text-right tabular-nums whitespace-nowrap" style={{ color: (purchased ?? 0) > 0 ? "var(--green)" : "var(--text-4)" }}>
                    {r.hydrated ? fmtNum(purchased) : <Loader2 size={11} className="animate-spin inline" />}
                  </td>
                  <td className="px-3 py-2.5 align-top text-right tabular-nums whitespace-nowrap" style={{ color: (referral ?? 0) > 0 ? "var(--blue)" : "var(--text-4)" }}>
                    {r.hydrated ? fmtNum(referral) : <Loader2 size={11} className="animate-spin inline" />}
                  </td>
                  <td className="px-3 py-2.5 align-top text-right tabular-nums whitespace-nowrap" style={{ color: (used ?? 0) > 0 ? "var(--text-1)" : "var(--text-4)" }}>
                    {r.hydrated ? fmtNum(used) : <Loader2 size={11} className="animate-spin inline" />}
                  </td>
                  <td className="px-3 py-2.5 align-top text-right tabular-nums whitespace-nowrap font-semibold" style={{ color: remaining != null && remaining < 0 ? "var(--red)" : "var(--text-1)" }}>
                    {r.hydrated && !r.wallet ? (
                      <span title="Live wallet unreachable — estimated from the purchased + referral pool columns (banked daily/monthly credits not visible)."
                        className="inline-flex items-center gap-1">
                        <span aria-hidden style={{ fontSize: 11 }}>≈</span>{fmtNum(remaining)}
                      </span>
                    ) : fmtNum(remaining)}
                  </td>
                  <td className="px-3 py-2.5 align-top whitespace-nowrap tabular-nums" style={{ color: "var(--text-2)" }}>
                    {r.hydrated ? fmtDate(r.credits?.last_credit_grant) : "…"}
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr><td colSpan={7} className="px-3 py-6 text-center text-[12.5px]" style={{ color: "var(--text-4)", background: "var(--bg-surface)" }}>No users match “{q}”.</td></tr>
            )}
          </tbody>
          {filtered.length > 0 && doneHydrating && (
            <tfoot>
              <tr style={{ borderTop: "2px solid var(--border)", background: "var(--bg-secondary)" }}>
                <td className="px-3 py-2 font-bold" style={{ color: "var(--text-1)" }}>Total</td>
                <td />
                <td className="px-3 py-2 text-right tabular-nums font-bold" style={{ color: "var(--green)" }}>{fmtNum(totals.purchased)}</td>
                <td className="px-3 py-2 text-right tabular-nums font-bold" style={{ color: "var(--blue)" }}>{fmtNum(totals.referral)}</td>
                <td className="px-3 py-2 text-right tabular-nums font-bold" style={{ color: "var(--text-1)" }}>{fmtNum(totals.used)}</td>
                <td className="px-3 py-2 text-right tabular-nums font-bold" style={{ color: "var(--text-1)" }}>{fmtNum(totals.remaining)}</td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <p className="text-[11.5px]" style={{ color: "var(--text-4)" }}>
        Remaining / Purchased / Referral read the LIVE wallet (get_user_credit_balance — the exact pool balances the user&apos;s app header
        and chat credit-gate see); Used is the lifetime spend counter; plan / last grant come from admin_user_detail.
        Rows marked ≈ fell back to the user_credits pool columns because the live wallet was unreachable.
      </p>

      {selected && (
        <UserDetailDrawer
          userId={selected.id}
          userEmail={selected.email}
          userName={selected.full_name}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
