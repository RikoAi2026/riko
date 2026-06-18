"use client";

/* ═══════════════════════════════════════════════════════════════
   ConnectTally — first-run onboarding for a self-serve signup that
   has no connected company yet (shown by useOnboardingGate in client
   mode). Riko reads Tally read-only, so the one remaining step is to
   install the connector on the PC that runs Tally; once it links and
   syncs, this screen is replaced by the dashboard.
   ═══════════════════════════════════════════════════════════════ */

import { Download, RefreshCw, LogOut, ShieldCheck } from "lucide-react";
import { RikoMark } from "@/components/ui/riko-mark";

const CONNECTOR_URL =
  "https://d1mcf8fbop7hmf.cloudfront.net/tally-sync/Riko-Tally-Sync-Setup.exe";

export function ConnectTally({
  fullName,
  email,
  onSignOut,
}: {
  fullName?: string;
  email?: string;
  onSignOut: () => void;
}) {
  const firstName = (fullName || "").trim().split(/\s+/)[0] || "there";
  const steps = [
    "Download Riko Tally Sync on the PC where Tally runs.",
    "Open it and sign in with this account — it links your company.",
    "Riko pulls your books and this screen becomes your dashboard.",
  ];

  return (
    <div
      className="min-h-[100dvh] w-full flex items-center justify-center px-4 py-8"
      style={{ background: "var(--bg-primary)" }}
    >
      <div
        className="w-full max-w-md rounded-2xl overflow-hidden flex flex-col"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", boxShadow: "0 24px 60px rgba(0,0,0,0.35)" }}
      >
        <div className="px-6 pt-7 pb-4 flex flex-col items-center text-center">
          <RikoMark size={40} mode="idle" />
          <h1 className="text-[20px] font-bold mt-3" style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}>
            Connect your Tally to get started
          </h1>
          <p className="text-[12.5px] mt-1.5 leading-relaxed" style={{ color: "var(--text-3)" }}>
            Hi {firstName} — your account is ready. Riko works by reading your Tally books
            (read-only), so the last step is to link the computer that runs Tally. About 2 minutes.
          </p>
        </div>

        <div className="px-6 pb-4 flex flex-col gap-3">
          <ol className="flex flex-col gap-2.5">
            {steps.map((s, i) => (
              <li key={i} className="flex gap-3 items-start text-[13px]" style={{ color: "var(--text-2)" }}>
                <span
                  className="flex-shrink-0 w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold mt-0.5"
                  style={{ background: "color-mix(in srgb, var(--green) 18%, transparent)", color: "var(--green)" }}
                >
                  {i + 1}
                </span>
                <span>{s}</span>
              </li>
            ))}
          </ol>

          <a
            href={CONNECTOR_URL}
            download
            className="mt-1 flex items-center justify-center gap-2 text-[13px] font-semibold px-3 py-2.5 rounded-md cursor-pointer no-underline"
            style={{ background: "var(--green)", color: "#fff" }}
          >
            <Download size={15} /> Download the connector (Windows)
          </a>
          <p className="text-[11px] text-center leading-relaxed" style={{ color: "var(--text-4)" }}>
            Tally runs on a computer — install it there. On your phone? Send this link to your
            office PC or accountant.
          </p>

          <div
            className="flex items-center gap-2 text-[11.5px] px-3 py-2 rounded-md"
            style={{ background: "var(--bg-primary)", border: "1px solid var(--border)", color: "var(--text-3)" }}
          >
            <ShieldCheck size={14} style={{ color: "var(--green)", flexShrink: 0 }} />
            Read-only — Riko never changes your books.
          </div>

          <button
            type="button"
            onClick={() => window.location.reload()}
            className="flex items-center justify-center gap-1.5 text-[12.5px] font-semibold px-3 py-2.5 rounded-md cursor-pointer"
            style={{ background: "var(--bg-primary)", color: "var(--text-2)", border: "1px solid var(--border)" }}
          >
            <RefreshCw size={13} /> I&apos;ve connected — refresh
          </button>
        </div>

        <div className="px-6 pb-6 pt-1 flex flex-col items-center gap-2 text-center">
          <button
            type="button"
            onClick={onSignOut}
            className="flex items-center gap-1.5 text-[12px] cursor-pointer"
            style={{ color: "var(--text-4)" }}
          >
            <LogOut size={12} /> Sign out{email ? ` (${email})` : ""}
          </button>
          <p className="text-[10.5px] leading-relaxed" style={{ color: "var(--text-4)" }}>
            Need the step-by-step guide?{" "}
            <a href="https://rikoai.in/install-connector" target="_blank" rel="noopener noreferrer" style={{ color: "var(--green)" }}>
              Open the install guide
            </a>
            .
          </p>
        </div>
      </div>
    </div>
  );
}
