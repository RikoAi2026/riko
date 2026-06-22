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

import { useEffect } from "react";
import {
  useLiveMode,
  useLiveCompany,
  setLiveCompany,
  useRpc,
  type LiveCompanyRow,
} from "@/lib/live-data";

export function CompanySwitcher({ fallback }: { fallback: React.ReactNode }) {
  const live = useLiveMode();
  const cid = useLiveCompany();
  const companies = useRpc<LiveCompanyRow>("get_user_companies", live ? {} : null);

  useEffect(() => {
    const list = companies.data;
    // Stored id isn't one of THIS user's companies → select their own first
    // company. No hardcoded preference: a user only ever sees companies that
    // get_user_companies returned for them (none if they own none).
    if (list && list.length > 0 && !list.some((c) => c.id === cid)) {
      setLiveCompany(list[0].id);
    }
  }, [companies.data, cid]);

  // Mock build (live off) → the static demo identity is fine.
  if (live !== true) return <>{fallback}</>;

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
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      <p className="text-[12px] md:text-[12px] mt-0.5 truncate" style={{ color: "var(--text-4)" }}>
        Live books · AWS RDS dev copy · read-only
      </p>
    </div>
  );
}
