"use client";

/* ═══════════════════════════════════════════════════════════════
   CompanySwitcher — the one control kept when the LiveAwsPanel strip
   was retired (12 Jun, user call: the panel wasn't part of the
   original build; only its company dropdown mattered).

   Sits in the app header in place of the static company name when
   live mode is on. ALSO owns the auto-select side effect every live
   lib depends on: if the stored riko_live_company id isn't one of the
   user's real companies (ids changed wholesale with the Riko Dev
   source switch), prefer the Bandra Soap books — the mock chrome
   narrates Bandra, and the first membership is a junk test company
   with garbage balances. Falls back to the static mock identity when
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
    if (list && list.length > 0 && !list.some((c) => c.id === cid)) {
      const bandra = list.find((c) => /bandra/i.test(c.name));
      setLiveCompany((bandra ?? list[0]).id);
    }
  }, [companies.data, cid]);

  if (live !== true || !companies.data || companies.data.length === 0) {
    return <>{fallback}</>;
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
      <p className="text-[10px] md:text-[11px] mt-0.5 truncate" style={{ color: "var(--text-4)" }}>
        Live books · AWS RDS dev copy · read-only
      </p>
    </div>
  );
}
