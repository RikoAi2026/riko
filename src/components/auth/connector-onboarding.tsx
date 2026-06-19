"use client";

/* ═══════════════════════════════════════════════════════════════
   Connector onboarding — what a signed-in user with NO connected
   Tally company sees on the CLIENT build (app.rikoai.in):

     • DashboardEmpty   — the dashboard "loads empty" (ghost KPIs, a
                          connect CTA). NO data is fetched, so there is
                          zero chance of leaking shared-dev/demo books.
     • ConnectorBanner  — a persistent top-bar warning ("connector not
                          installed") that reopens the modal.
     • ConnectorModal   — the connector-download steps, as a CLOSEABLE
                          modal (X / backdrop / Esc). Auto-opens on first
                          render; the banner brings it back.

   Riko reads Tally read-only; the one remaining step for a fresh signup
   is to install the connector on the PC that runs Tally. Once it links
   and syncs, the onboarding gate flips to connected and the real
   dashboard replaces all of this.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect } from "react";
import {
  Download,
  RefreshCw,
  LogOut,
  ShieldCheck,
  X,
  AlertTriangle,
  Plug,
} from "lucide-react";
import { RikoMark } from "@/components/ui/riko-mark";

const CONNECTOR_URL =
  "https://d1mcf8fbop7hmf.cloudfront.net/tally-sync/Riko-Tally-Sync-Setup.exe";
const INSTALL_GUIDE_URL = "https://rikoai.in/install-connector";

function firstNameOf(fullName?: string): string {
  return (fullName || "").trim().split(/\s+/)[0] || "there";
}

/* ───────────────────────── shared card body ───────────────────────── */
function ConnectorCardBody({
  fullName,
  email,
  onSignOut,
}: {
  fullName?: string;
  email?: string;
  onSignOut: () => void;
}) {
  const firstName = firstNameOf(fullName);
  const steps = [
    "Download Riko Tally Sync on the PC where Tally runs.",
    "Open it and sign in with this account — it links your company.",
    "Riko pulls your books and this screen fills with your numbers.",
  ];
  return (
    <>
      <div className="px-6 pt-7 pb-4 flex flex-col items-center text-center">
        <RikoMark size={40} mode="idle" />
        <h2
          className="text-[20px] font-bold mt-3"
          style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
        >
          Connect your Tally to get started
        </h2>
        <p className="text-[12.5px] mt-1.5 leading-relaxed" style={{ color: "var(--text-3)" }}>
          Hi {firstName} — your account is ready. Riko works by reading your Tally books
          (read-only), so the last step is to link the computer that runs Tally. About 2 minutes.
        </p>
      </div>

      <div className="px-6 pb-4 flex flex-col gap-3">
        <ol className="flex flex-col gap-2.5">
          {steps.map((s, i) => (
            <li
              key={i}
              className="flex gap-3 items-start text-[13px]"
              style={{ color: "var(--text-2)" }}
            >
              <span
                className="flex-shrink-0 w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold mt-0.5"
                style={{
                  background: "color-mix(in srgb, var(--green) 18%, transparent)",
                  color: "var(--green)",
                }}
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
          Tally runs on a computer — install it there. On your phone? We&apos;ve also emailed you
          this link to forward to your office PC or accountant.
        </p>

        <div
          className="flex items-center gap-2 text-[11.5px] px-3 py-2 rounded-md"
          style={{
            background: "var(--bg-primary)",
            border: "1px solid var(--border)",
            color: "var(--text-3)",
          }}
        >
          <ShieldCheck size={14} style={{ color: "var(--green)", flexShrink: 0 }} />
          Read-only — Riko never changes your books.
        </div>

        <button
          type="button"
          onClick={() => window.location.reload()}
          className="flex items-center justify-center gap-1.5 text-[12.5px] font-semibold px-3 py-2.5 rounded-md cursor-pointer"
          style={{
            background: "var(--bg-primary)",
            color: "var(--text-2)",
            border: "1px solid var(--border)",
          }}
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
          <a
            href={INSTALL_GUIDE_URL}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: "var(--green)" }}
          >
            Open the install guide
          </a>
          .
        </p>
      </div>
    </>
  );
}

/* ───────────────────────── closeable modal ───────────────────────── */
export function ConnectorModal({
  open,
  onClose,
  fullName,
  email,
  onSignOut,
}: {
  open: boolean;
  onClose: () => void;
  fullName?: string;
  email?: string;
  onSignOut: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center px-4 py-8"
      style={{ background: "rgba(2,6,18,0.62)", backdropFilter: "blur(4px)" }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="relative w-full max-w-md rounded-2xl overflow-hidden flex flex-col"
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border)",
          boxShadow: "0 24px 60px rgba(0,0,0,0.45)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute top-3 right-3 z-10 flex items-center justify-center rounded-md cursor-pointer"
          style={{
            width: 28,
            height: 28,
            background: "var(--bg-primary)",
            border: "1px solid var(--border)",
            color: "var(--text-3)",
          }}
        >
          <X size={15} />
        </button>
        <ConnectorCardBody fullName={fullName} email={email} onSignOut={onSignOut} />
      </div>
    </div>
  );
}

/* ───────────────────────── persistent top-bar warning ───────────────────────── */
export function ConnectorBanner({ onOpen }: { onOpen: () => void }) {
  return (
    <div
      className="flex-shrink-0 flex items-center gap-3 px-4 md:px-6 py-2.5 flex-wrap"
      style={{
        background: "color-mix(in srgb, #F59E0B 13%, var(--bg-secondary))",
        borderBottom: "1px solid color-mix(in srgb, #F59E0B 35%, transparent)",
      }}
    >
      <AlertTriangle size={15} style={{ color: "#F59E0B", flexShrink: 0 }} />
      <span
        className="text-[12.5px] font-medium flex-1 min-w-[180px]"
        style={{ color: "var(--text-1)" }}
      >
        Connector not installed — connect your Tally to see your own books. Riko is read-only.
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onOpen}
          className="text-[12px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer"
          style={{ background: "transparent", color: "var(--text-2)", border: "1px solid var(--border)" }}
        >
          Show steps
        </button>
        <a
          href={CONNECTOR_URL}
          download
          className="flex items-center gap-1.5 text-[12px] font-semibold px-2.5 py-1.5 rounded-md cursor-pointer no-underline"
          style={{ background: "#F59E0B", color: "#1a1407" }}
        >
          <Download size={13} /> Download connector
        </a>
      </div>
    </div>
  );
}

/* ───────────────────────── empty dashboard ───────────────────────── */
const GHOST_KPIS = ["Revenue", "Net profit", "Cash & bank", "Receivables", "Payables", "Top customer"];

export function DashboardEmpty({
  onConnect,
  fullName,
}: {
  onConnect: () => void;
  fullName?: string;
}) {
  const firstName = firstNameOf(fullName);
  return (
    <div className="max-w-4xl mx-auto">
      <div className="mb-1 text-[13px] font-semibold" style={{ color: "var(--green)" }}>
        Welcome to Riko
      </div>
      <h1
        className="text-[22px] md:text-[26px] font-bold leading-tight"
        style={{ color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
      >
        Hi {firstName} — your dashboard is ready and waiting.
      </h1>
      <p
        className="text-[13.5px] mt-2 leading-relaxed max-w-xl"
        style={{ color: "var(--text-3)" }}
      >
        Once you connect your Tally, this fills with your real numbers — revenue, cash, who owes
        you, and what to do next. Nothing here is demo data; Riko only ever shows your own books.
      </p>

      {/* connect CTA */}
      <div
        className="mt-5 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center gap-4"
        style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
      >
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <Plug size={16} style={{ color: "var(--green)" }} />
            <h3 className="text-[15px] font-bold" style={{ color: "var(--text-1)" }}>
              Connect your Tally
            </h3>
          </div>
          <p className="text-[12.5px] mt-1 leading-relaxed" style={{ color: "var(--text-3)" }}>
            Install Riko Tally Sync on the PC that runs Tally and sign in — about 2 minutes.
            Read-only.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <button
            type="button"
            onClick={onConnect}
            className="text-[13px] font-semibold px-3 py-2.5 rounded-md cursor-pointer"
            style={{ background: "var(--green)", color: "#fff" }}
          >
            Connect now
          </button>
          <a
            href={CONNECTOR_URL}
            download
            className="flex items-center gap-1.5 text-[13px] font-semibold px-3 py-2.5 rounded-md cursor-pointer no-underline"
            style={{
              background: "var(--bg-primary)",
              color: "var(--text-2)",
              border: "1px solid var(--border)",
            }}
          >
            <Download size={14} /> Download
          </a>
        </div>
      </div>

      {/* ghost KPIs — what will fill in once connected */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mt-5">
        {GHOST_KPIS.map((k) => (
          <div
            key={k}
            className="rounded-xl p-4"
            style={{ background: "var(--bg-surface)", border: "1px dashed var(--border)" }}
          >
            <div
              className="text-[11px] font-semibold uppercase tracking-wide"
              style={{ color: "var(--text-4)" }}
            >
              {k}
            </div>
            <div className="text-[22px] font-bold mt-1.5" style={{ color: "var(--text-4)", opacity: 0.5 }}>
              —
            </div>
            <div
              className="h-1.5 rounded-full mt-2"
              style={{ background: "var(--border)", width: "60%" }}
            />
          </div>
        ))}
      </div>

      <p className="text-[11.5px] mt-4" style={{ color: "var(--text-4)" }}>
        Already installed the connector and signed in there?{" "}
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="font-semibold cursor-pointer"
          style={{ color: "var(--green)", background: "none", border: "none", padding: 0 }}
        >
          Refresh
        </button>
        .
      </p>
    </div>
  );
}
