"use client";

/* ═══════════════════════════════════════════════════════════════
   CompanySwitcher — the one control kept when the LiveAwsPanel strip
   was retired (12 Jun, user call: the panel wasn't part of the
   original build; only its company dropdown mattered).

   Sits in the app header in place of the static company name when
   live mode is on. ALSO owns the auto-select side effect every live
   lib depends on: if the stored riko_live_company id isn't one of the
   user's real companies, select the user's OWN first company. NEVER a
   hardcoded company — only companies returned by get_user_companies for
   THIS user are ever shown. Falls back to the static mock identity when
   live mode is off (Vercel behaviour).
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { CircleSlash } from "lucide-react";
import {
  useLiveMode,
  useLiveCompany,
  setLiveCompany,
  useRpc,
  type LiveCompanyRow,
} from "@/lib/live-data";
import { useAuth } from "@/lib/auth-context";
import { useSubscriptionStatus } from "@/lib/credits";
import { setSubscriptionLocked } from "@/lib/subscription-lock";

/* The connector stamps tally_sync_state.last_synced_at (TRUE UTC) on every
   successful extract; get_last_sync_time returns the most-recent one for the
   company. Render it as a compact "Synced 2h ago" with the exact IST time on
   hover. */
type SyncRow = { last_synced_at: string; last_status: string; entity_type: string };

function formatSync(iso: string | undefined): { rel: string; abs: string } | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  const sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
  let rel: string;
  if (sec < 60) rel = "just now";
  else if (sec < 3600) rel = `${Math.floor(sec / 60)}m ago`;
  else if (sec < 86400) rel = `${Math.floor(sec / 3600)}h ago`;
  else if (sec < 604800) rel = `${Math.floor(sec / 86400)}d ago`;
  else rel = new Date(t).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
  const abs =
    new Date(t).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) + " IST";
  return { rel, abs };
}

export function CompanySwitcher({ fallback }: { fallback: React.ReactNode }) {
  const live = useLiveMode();
  const cid = useLiveCompany();
  const companies = useRpc<LiveCompanyRow>("get_user_companies", live ? {} : null);

  // Subscription lock: get_subscription_status.is_locked flips true once
  // end_subscription_date has passed (trial or paid). When locked the connector
  // stops pulling fresh books, so the header must say "Sync stopped" rather than
  // an ever-staler "Synced Nd ago" that implies it's still live.
  const { user } = useAuth();
  const { status } = useSubscriptionStatus(user?.id ?? null);
  const locked = status?.isLocked === true;
  // Publish the lock state to the module store so non-React gated actions
  // (downloads, push-to-tally, reminder sends) can read it.
  useEffect(() => { setSubscriptionLocked(locked); }, [locked]);

  // Connector's last sync time for the selected company (header indicator).
  const sync = useRpc<SyncRow>(
    "get_last_sync_time",
    live === true && cid ? { p_company_id: cid } : null,
  );
  // Re-render once a minute so the relative "x ago" label stays current.
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const list = companies.data;
    // Stored id isn't one of THIS user's companies → select their own first
    // company. No hardcoded preference: a user only ever sees companies that
    // get_user_companies returned for them (none if they own none).
    if (list && list.length > 0 && !list.some((c) => c.id === cid)) {
      setLiveCompany(list[0].id);
    }
  }, [companies.data, cid]);

  // Live mode still resolving (checkLiveMode is async, starts null) → a neutral
  // skeleton, NEVER the static mock identity. Otherwise the mock company name
  // (e.g. "Bandra Soap") flashes in the header on every refresh in the LIVE app,
  // before get_user_companies loads the user's real company.
  if (live === null) {
    return (
      <div className="min-w-0" aria-hidden>
        <div className="h-4 w-28 rounded animate-pulse" style={{ background: "var(--bg-hover)" }} />
        <div className="h-2.5 w-16 rounded animate-pulse mt-1" style={{ background: "var(--bg-hover)" }} />
      </div>
    );
  }
  // Confirmed mock build (live off, e.g. the pure Vercel demo) → the static demo
  // identity is fine.
  if (live === false) return <>{fallback}</>;

  // Live, but this user owns NO company → show a neutral header, NEVER a
  // hardcoded/third-party company. (The onboarding gate normally routes these
  // users to Connect-your-Tally; this is the belt-and-suspenders for the header.)
  if (!companies.data || companies.data.length === 0) {
    return (
      <div className="min-w-0">
        <h1
          className="text-base md:text-lg font-bold leading-tight tracking-tight"
          style={{ color: "var(--text-1)" }}
        >
          Your workspace
        </h1>
        <p className="text-[10px] md:text-[11px] mt-0.5" style={{ color: "var(--text-4)" }}>
          No company connected
        </p>
      </div>
    );
  }

  return (
    /* min-w-0 + tight phone cap: the select shrinks with the header's
       left flex item, never pushing the right-side controls off-screen. */
    <div className="min-w-0">
      <select
        value={cid}
        onChange={(e) => setLiveCompany(Number(e.target.value))}
        className="w-full max-w-[150px] sm:max-w-[220px] md:max-w-[300px] text-sm md:text-base font-bold leading-tight tracking-tight cursor-pointer -ml-0.5 text-ellipsis"
        style={{ color: "var(--text-1)", background: "transparent", border: "none", outline: "none" }}
        aria-label="Switch company (live books)"
        title="Switch company — every screen re-reads the selected company's books"
      >
        {companies.data.map((c) => (
          /* Explicit themed colours on the option itself: the closed control
             is transparent + var(--text-1), but the native dropdown popup
             ignores that and renders the option list light — so in dark mode
             white option text landed on a white popup (invisible). Pin the
             option's own bg + text to the theme tokens so it always contrasts. */
          <option key={c.id} value={c.id} style={{ background: "var(--bg-surface)", color: "var(--text-1)" }}>
            {c.name}
          </option>
        ))}
      </select>
      {(() => {
        const row = sync.data?.[0];
        const f = formatSync(row?.last_synced_at);
        // Subscription lapsed → the connector is paused; say so plainly instead
        // of a stale "Synced Nd ago". Wins over the normal / stale sync labels.
        if (locked) {
          return (
            <p
              className="text-[10px] md:text-[11px] mt-0.5 truncate flex items-center gap-1"
              style={{ color: "var(--red)" }}
              title={`Tally sync paused — subscription ended. Subscribe to resume.${f ? ` Last synced ${f.abs}.` : ""}`}
            >
              <CircleSlash size={11} className="flex-shrink-0" />
              Sync stopped
            </p>
          );
        }
        if (!f) return null;
        const stale = row?.last_status && row.last_status !== "success";
        return (
          <p
            className="text-[10px] md:text-[11px] mt-0.5 truncate"
            style={{ color: stale ? "#F59E0B" : "var(--text-4)" }}
            title={`Last Tally sync: ${f.abs}${stale ? ` · ${row?.last_status}` : ""}`}
          >
            Synced {f.rel}
          </p>
        );
      })()}
    </div>
  );
}
