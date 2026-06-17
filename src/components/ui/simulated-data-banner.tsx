"use client";

/* ═══════════════════════════════════════════════════════════════
   SimulatedDataBanner — global honesty strip.

   Riko reads Tally today; write-back is roadmap. The mockup shows the
   draft → approve → post flow as a labelled PREVIEW, and this banner
   keeps that honest for anyone demoing the prototype. Dismissible,
   persists via localStorage. Pattern borrowed from Ramp Stack's
   "This is a simulated chat, all business data shown is sample data."
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { Info, X } from "lucide-react";
import { useLiveMode } from "@/lib/live-data";
import { IS_CLIENT_MODE } from "@/lib/feature-flags";

const DISMISS_KEY = "riko_sim_banner_dismissed";

export function SimulatedDataBanner() {
  // Default hidden until we confirm it was NOT dismissed, so previously
  // dismissed users never see a flash.
  const [dismissed, setDismissed] = useState(true);
  const live = useLiveMode();

  useEffect(() => {
    try {
      setDismissed(localStorage.getItem(DISMISS_KEY) === "1");
    } catch {
      setDismissed(false);
    }
  }, []);

  // Client box (new.rikoai.in): hide this dev-flavoured strip ("AWS RDS dev
  // migration copy", "Panels badged LIVE", "Write-back is a preview"). The
  // honest sample-data framing for prospects is carried by the first-run
  // welcome ("real Tally data, shown as a sample"), the persistent
  // "Tally · read-only" pill, the named company, and per-panel LIVE badges.
  if (dismissed || IS_CLIENT_MODE) return null;

  return (
    <div
      className="flex items-center gap-2 px-4 md:px-6 py-1.5 text-[11px]"
      style={{
        background: "color-mix(in srgb, var(--orange) 12%, var(--bg-secondary))",
        borderBottom:
          "1px solid color-mix(in srgb, var(--orange) 28%, transparent)",
        color: "var(--text-2)",
      }}
    >
      <Info
        size={13}
        style={{ color: "var(--orange)", flexShrink: 0 }}
        aria-hidden
      />
      <span className="flex-1 min-w-0 leading-snug">
        {live === true ? (
          <>
            <strong style={{ color: "var(--text-1)", fontWeight: 600 }}>
              Hybrid demo.
            </strong>{" "}
            Panels badged LIVE show real figures from AWS RDS (dev migration
            copy); everything else is simulated. Write-back is a preview.
          </>
        ) : (
          <>
            <strong style={{ color: "var(--text-1)", fontWeight: 600 }}>
              Simulated environment.
            </strong>{" "}
            Sample data for demo. Riko reads Tally today; the write-back shown
            here is a preview.
          </>
        )}
      </span>
      <button
        onClick={() => {
          try {
            localStorage.setItem(DISMISS_KEY, "1");
          } catch {
            /* ignore */
          }
          setDismissed(true);
        }}
        className="flex items-center justify-center rounded p-0.5 cursor-pointer flex-shrink-0"
        style={{ color: "var(--text-4)" }}
        aria-label="Dismiss banner"
      >
        <X size={13} />
      </button>
    </div>
  );
}
