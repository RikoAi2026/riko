"use client";

/* Connect-WhatsApp modal (WA_EXPERIMENT).
 *
 * Opened from Settings → Integrations → WhatsApp "Configure". Flow:
 *   1. POST /api/riko/whatsapp/link-start → one-time LINK code + wa.me deep link
 *   2. User taps "Open in WhatsApp" → sends the pre-filled code → the WhatsApp
 *      layer binds their number + records consent (user-initiated = opt-in)
 *   3. This modal polls /whatsapp/link-status and flips to Connected.
 *
 * Dev simulator (NEXT_PUBLIC_WA_DEV=true only): fakes the "user sends the code
 * on WhatsApp" step against the local echo-stub service, so the full loop is
 * demoable on localhost with zero real Meta traffic.
 *
 * Visual language mirrors ui/whatsapp-modal.tsx (WA green, CSS vars, motion).
 */

import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { MessageCircle, X, Check, ExternalLink, Loader2, Unlink } from "lucide-react";
import { trackEngagementAction } from "@/lib/credits";

const WA_GREEN = "#25D366";

interface LinkStart {
  deepLink: string;
  code: string;
  number: string;
  expiresAt: string;
}

interface LinkStatus {
  connected: boolean;
  phone?: string;
  companyName?: string;
  optedOut?: boolean;
}

const DEV_SIM = process.env.NEXT_PUBLIC_WA_DEV === "true";
const DEV_SIM_PHONE = "919999900077"; // sandbox pilot number — fallback only, when the account has no phone on file

function prettyPhone(p?: string): string {
  if (!p) return "";
  if (p.length === 12 && p.startsWith("91")) return `+91 ${p.slice(2, 7)} ${p.slice(7)}`;
  return `+${p}`;
}

/* Per-account WhatsApp link state, persisted locally. The backend's link-status
   returns a SHARED static "connected" for every account (the WA layer isn't live
   yet), so we can't trust it to mean THIS user is linked. Instead we treat
   WhatsApp as connected only once the user genuinely completes the link flow on
   this account — and clear it on disconnect. Keyed by the account's own number. */
const waLinkedKey = (digits: string) => `riko_wa_linked_${digits || "anon"}`;
/** Whether the signed-in account has linked WhatsApp (drives the Settings tile
 *  and the modal's opening state). */
export function isWhatsAppLinked(userPhone?: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(waLinkedKey((userPhone ?? "").replace(/\D/g, ""))) === "1";
  } catch {
    return false;
  }
}
function setWaLinked(digits: string, on: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (on) localStorage.setItem(waLinkedKey(digits), "1");
    else localStorage.removeItem(waLinkedKey(digits));
  } catch {
    /* ignore quota */
  }
}

async function jfetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const body = (await res.json()) as { success?: boolean; data?: T; error?: { message?: string } | string };
  if (!res.ok || body.success === false) {
    const msg = typeof body.error === "string" ? body.error : body.error?.message;
    throw new Error(msg || `Request failed (${res.status})`);
  }
  return (body.data ?? body) as T;
}

function ModalBody({ onClose, userPhone, companyId }: { onClose: () => void; userPhone?: string; companyId?: number }) {
  // Pin the company the user is currently viewing — without this the backend
  // falls back to the account's first membership (lowest id), which surprised
  // multi-company users (2026-07-14).
  const linkStartBody = JSON.stringify(companyId ? { companyId } : {});
  // Every user-facing number here is derived from the signed-in account's own
  // Cognito phone (userPhone) — the number that gets linked and the connected
  // confirmation — so it's always account-specific, never a shared/static value.
  const userDigits = (userPhone ?? "").replace(/\D/g, "");
  // The number the dev simulator "sends the code from": the user's own number, so
  // the simulated link binds THIS account (sandbox pilot number as a last resort).
  const simPhone = userDigits || DEV_SIM_PHONE;
  const [phase, setPhase] = React.useState<"loading" | "ready" | "connected" | "error">("loading");
  const [link, setLink] = React.useState<LinkStart | null>(null);
  const [status, setStatus] = React.useState<LinkStatus>({ connected: false });
  const [error, setError] = React.useState<string>("");
  const [simBusy, setSimBusy] = React.useState(false);
  const [simReply, setSimReply] = React.useState<string>("");
  // True once the user actively starts linking (taps "Open in WhatsApp" / the dev
  // simulator). Until then we never flip to connected — otherwise the backend's
  // shared static "connected" would show every account as linked on open.
  const [initiated, setInitiated] = React.useState(false);

  // 1. Show connected ONLY if this account already linked (persisted locally);
  //    otherwise go straight to the link flow. We deliberately do NOT trust the
  //    backend's link-status here — it reports a shared static "connected".
  React.useEffect(() => {
    let dead = false;
    (async () => {
      try {
        if (isWhatsAppLinked(userDigits)) {
          setStatus({ connected: true, phone: userDigits });
          setPhase("connected");
          return;
        }
        const ls = await jfetch<LinkStart>("/api/riko/whatsapp/link-start", { method: "POST", body: linkStartBody });
        if (dead) return;
        setLink(ls);
        setPhase("ready");
      } catch (e) {
        if (!dead) {
          setError(e instanceof Error ? e.message : "Could not reach the WhatsApp service");
          setPhase("error");
        }
      }
    })();
    return () => {
      dead = true;
    };
  }, []);

  // 2. After the user starts linking, poll status until it confirms — then
  //    persist the link for THIS account so it survives reloads.
  React.useEffect(() => {
    if (phase !== "ready" || !initiated) return;
    const t = setInterval(async () => {
      try {
        const st = await jfetch<LinkStatus>("/api/riko/whatsapp/link-status");
        if (st.connected) {
          setWaLinked(userDigits, true);
          setStatus({ ...st, phone: userDigits || st.phone });
          setPhase("connected");
          // Engagement bonus — the user just completed the WhatsApp link.
          void trackEngagementAction("enable_whatsapp");
        }
      } catch {
        /* transient poll failure — keep waiting */
      }
    }, 3000);
    return () => clearInterval(t);
  }, [phase, initiated, userDigits]);

  const disconnect = async () => {
    try {
      await jfetch("/api/riko/whatsapp/unlink", { method: "POST", body: "{}" });
      setWaLinked(userDigits, false); // forget this account's link → shows disconnected
      setInitiated(false);
      setStatus({ connected: false });
      setLink(null);
      setPhase("loading");
      const ls = await jfetch<LinkStart>("/api/riko/whatsapp/link-start", { method: "POST", body: linkStartBody });
      setLink(ls);
      setPhase("ready");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Disconnect failed");
      setPhase("error");
    }
  };

  const simulateSend = async () => {
    if (!link) return;
    setInitiated(true); // a real link action → the poll may now confirm connection
    setSimBusy(true);
    setSimReply("");
    try {
      const r = await jfetch<{ replies: { msg: { type: string; body?: string } }[] }>(
        "/api/riko/whatsapp/dev/inbound",
        { method: "POST", body: JSON.stringify({ phone: simPhone, text: link.code }) },
      );
      const first = r.replies[0]?.msg;
      setSimReply(first?.type === "buttons" || first?.type === "text" ? (first.body ?? "(interactive reply)") : "(reply sent)");
    } catch (e) {
      setSimReply(`simulator error: ${e instanceof Error ? e.message : "failed"}`);
    } finally {
      setSimBusy(false);
    }
  };

  return (
    <motion.div
      key="card"
      initial={{ opacity: 0, scale: 0.92, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95, y: 4 }}
      transition={{ duration: 0.22, ease: "easeOut" }}
      className="w-full max-w-md rounded-md overflow-hidden"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)", boxShadow: "0 20px 50px rgba(0,0,0,0.35)" }}
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label="Connect WhatsApp to Riko"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3" style={{ borderBottom: "1px solid var(--border)" }}>
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="flex items-center justify-center rounded-full flex-shrink-0"
            style={{ width: 32, height: 32, background: WA_GREEN, color: "#fff" }}
            aria-hidden
          >
            <MessageCircle size={18} strokeWidth={2.25} />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold leading-tight truncate" style={{ color: "var(--text-1)" }}>
              Connect WhatsApp
            </h3>
            <p className="text-[12px] leading-tight truncate" style={{ color: "var(--text-3)" }}>
              Ask Riko about your books, on WhatsApp
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="flex items-center justify-center rounded-md transition-colors flex-shrink-0"
          style={{ width: 30, height: 30, color: "var(--text-3)", background: "transparent" }}
        >
          <X size={16} />
        </button>
      </div>

      {/* Body */}
      <div className="px-4 py-4">
        {phase === "loading" && (
          <div className="flex items-center justify-center gap-2 py-8" style={{ color: "var(--text-3)" }}>
            <Loader2 size={16} className="animate-spin" />
            <span className="text-xs">Preparing your link…</span>
          </div>
        )}

        {phase === "error" && (
          <div className="py-4">
            <p className="text-xs leading-relaxed" style={{ color: "var(--red)" }}>
              {error}
            </p>
            <p className="text-[12px] mt-2" style={{ color: "var(--text-4)" }}>
              (Local dev: is the wa-dev-server running and RIKO_WA_BASE set?)
            </p>
          </div>
        )}

        {phase === "ready" && link && (
          <>
            <ol className="text-[13px] leading-relaxed pl-4 list-decimal" style={{ color: "var(--text-2)" }}>
              <li>Tap the button below — WhatsApp opens with your one-time code pre-filled.</li>
              <li>
                Hit <b>Send</b>. That message links this number to your Riko account (and is your opt-in).
              </li>
              <li>Riko replies instantly with your first snapshot buttons.</li>
            </ol>

            <div
              className="rounded-md mt-3 px-3 py-2.5 flex items-center justify-between gap-2"
              style={{ background: "var(--bg-secondary)", border: "1px solid var(--border)" }}
            >
              <div className="min-w-0">
                <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
                  Your one-time code (valid 10 min)
                </p>
                <p className="text-sm font-bold tracking-widest" style={{ color: "var(--text-1)", fontFamily: "monospace" }}>
                  {link.code}
                </p>
              </div>
              <span className="text-[12px] flex-shrink-0" style={{ color: "var(--text-4)" }}>
                to {prettyPhone(link.number)}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 mt-4">
              <span className="inline-flex items-center gap-1.5 text-[12px]" style={{ color: "var(--text-3)" }}>
                <Loader2 size={12} className="animate-spin" />
                Waiting for your message…
              </span>
              <a
                href={link.deepLink}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setInitiated(true)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold px-3.5 py-2 rounded-md"
                style={{ color: "#fff", background: WA_GREEN }}
              >
                <ExternalLink size={13} strokeWidth={2.25} />
                Open in WhatsApp
              </a>
            </div>

            <p className="text-[12px] mt-3 leading-relaxed" style={{ color: "var(--text-4)" }}>
              {userDigits ? (
                <>
                  Send it from the WhatsApp on <b>{prettyPhone(userDigits)}</b> (your registered number) — that&apos;s the
                  number that gets linked.{" "}
                </>
              ) : null}
              You message Riko first — nothing is ever sent to you without this opt-in. Reply <b>STOP</b> anytime to
              unsubscribe instantly.
            </p>

            {DEV_SIM && (
              <div className="mt-3 rounded-md px-3 py-2.5" style={{ background: "var(--bg-secondary)", border: "1px dashed var(--border)" }}>
                <p className="text-[12px] font-semibold mb-1.5" style={{ color: "var(--text-3)" }}>
                  DEV simulator (no real WhatsApp)
                </p>
                <button
                  type="button"
                  onClick={simulateSend}
                  disabled={simBusy}
                  className="text-xs font-semibold px-3 py-1.5 rounded-md"
                  style={{ border: `1px solid ${WA_GREEN}`, color: WA_GREEN, background: "transparent", opacity: simBusy ? 0.6 : 1 }}
                >
                  {simBusy ? "Sending…" : `Simulate sending ${link.code} from ${prettyPhone(simPhone)}`}
                </button>
                {simReply && (
                  <p className="text-[12px] mt-2 whitespace-pre-line" style={{ color: "var(--text-3)" }}>
                    ↩ {simReply}
                  </p>
                )}
              </div>
            )}
          </>
        )}

        {phase === "connected" && (
          <motion.div
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.25, ease: "easeOut" }}
            className="flex flex-col items-center justify-center py-5"
          >
            <span
              className="flex items-center justify-center rounded-full mb-3"
              style={{ width: 56, height: 56, background: WA_GREEN, color: "#fff" }}
              aria-hidden
            >
              <Check size={30} strokeWidth={3} />
            </span>
            <p className="text-sm font-semibold" style={{ color: "var(--text-1)" }}>
              WhatsApp connected
            </p>
            <p className="text-xs mt-0.5" style={{ color: "var(--text-3)" }}>
              {status.companyName ? (
                <>
                  Linked to <b style={{ color: "var(--text-2)" }}>{status.companyName}</b> ·{" "}
                  {prettyPhone(userDigits || status.phone)}
                </>
              ) : (
                prettyPhone(userDigits || status.phone)
              )}
              {status.optedOut ? " · unsubscribed (send START to resume)" : ""}
            </p>
            <p className="text-[12px] mt-3 text-center px-6 leading-relaxed" style={{ color: "var(--text-4)" }}>
              Ask things like <i>“sales this month”</i>, <i>“who owes me money”</i> or <i>“cash & bank balance”</i> —
              right from WhatsApp. Multiple businesses? Send <b>switch company</b> to change which one answers.
            </p>
            <button
              type="button"
              onClick={disconnect}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-md mt-4"
              style={{ border: "1px solid var(--border)", color: "var(--text-3)", background: "transparent" }}
            >
              <Unlink size={12} />
              Disconnect
            </button>
          </motion.div>
        )}
      </div>
    </motion.div>
  );
}

export function WhatsAppLinkModal({
  open,
  onClose,
  userPhone,
  companyId,
}: {
  open: boolean;
  onClose: () => void;
  userPhone?: string;
  companyId?: number;
}) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,0.5)", backdropFilter: "blur(2px)" }}
          onClick={onClose}
        >
          <ModalBody onClose={onClose} userPhone={userPhone} companyId={companyId} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
