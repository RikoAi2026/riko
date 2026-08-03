"use client";

import React from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { MessageCircle, X, Send, Check } from "lucide-react";
import { WHATSAPP_TEMPLATES } from "@/lib/data";

const WA_GREEN = "#25D366";
const WA_DARK_TEAL = "#075E54";
const WA_BUBBLE = "#DCF8C6";

/** Normalise a stored phone into a WAMe-ready digit string: strip non-digits,
 *  prefix India's 91 onto a bare 10-digit number. "" when unknown (the
 *  deep-link then opens WhatsApp's contact picker instead). Mirrors the
 *  backend's normalizeWhatsAppPhone so mock and live behave identically. */
function toWaPhone(raw?: string): string {
  if (!raw) return "";
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  return digits.length === 10 ? "91" + digits : digits;
}

/** Display form: 91XXXXXXXXXX -> "+91 XXXXX XXXXX". */
function prettyWaPhone(waPhone: string): string {
  if (waPhone.length === 12 && waPhone.startsWith("91")) {
    const n = waPhone.slice(2);
    return `+91 ${n.slice(0, 5)} ${n.slice(5)}`;
  }
  return waPhone ? `+${waPhone}` : "";
}

interface WhatsAppModalProps {
  open: boolean;
  onClose: () => void;
  partyName: string;
  amount: string;
  days: number;
  /** Recipient phone (party's primary contact). Drives the wa.me/<phone>
   *  deep-link; when absent the link opens WhatsApp's contact picker. */
  phone?: string;
}

/* ------------------------------------------------------------------ */
/*  Inner body — lives only while the modal is open.                   */
/*  Mounting/unmounting naturally resets the sent/sentTime state,      */
/*  which avoids calling setState inside an effect.                    */
/* ------------------------------------------------------------------ */
interface ModalBodyProps {
  onClose: () => void;
  partyName: string;
  amount: string;
  days: number;
  phone?: string;
}

function ModalBody({ onClose, partyName, amount, days, phone }: ModalBodyProps) {
  const [sent, setSent] = React.useState(false);
  const [sentTime, setSentTime] = React.useState<string>("");

  // Auto-close after success
  React.useEffect(() => {
    if (!sent) return;
    const id = setTimeout(() => {
      onClose();
    }, 2000);
    return () => clearTimeout(id);
  }, [sent, onClose]);

  const template = WHATSAPP_TEMPLATES.reminder(partyName, amount, days);
  const message = template.preview;
  const waPhone = toWaPhone(phone);
  // WAMe deep-link: opens WhatsApp with the message pre-filled. With a number
  // it lands on that chat; without one, WhatsApp asks who to send to.
  const waUrl = waPhone
    ? `https://wa.me/${waPhone}?text=${encodeURIComponent(message)}`
    : `https://wa.me/?text=${encodeURIComponent(message)}`;

  const handleSend = () => {
    // Open WhatsApp Web/Desktop/app with the message pre-filled so the owner
    // reviews and hits Send THERE. Riko never auto-sends — this matches
    // rikoai.in, where manual WhatsApp is paste-and-send via WAMe (no BSP API,
    // no ban risk). Honest by design: we open the draft, the human sends it.
    if (typeof window !== "undefined") {
      window.open(waUrl, "_blank", "noopener,noreferrer");
    }
    setSentTime(
      new Date().toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
      })
    );
    setSent(true);
  };

  return (
    <motion.div
      key="card"
      initial={{ opacity: 0, scale: 0.92, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95, y: 4 }}
      transition={{ duration: 0.22, ease: "easeOut" }}
      className="w-full max-w-md rounded-md overflow-hidden flex flex-col"
      style={{
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
        boxShadow: "0 20px 50px rgba(0,0,0,0.35)",
        // Never taller than the viewport — the body scrolls, the footer with
        // the "Open in WhatsApp" button stays pinned and visible (was clipped
        // under the bottom nav on short Android screens).
        maxHeight: "calc(100dvh - 32px)",
      }}
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label="Send payment reminder via WhatsApp"
    >
      {/* Header ---------------------------------------------- */}
      <div
        className="flex items-center justify-between px-4 py-3 shrink-0"
        style={{ borderBottom: "1px solid var(--border)" }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="flex items-center justify-center rounded-full flex-shrink-0"
            style={{
              width: 32,
              height: 32,
              background: WA_GREEN,
              color: "#fff",
            }}
            aria-hidden
          >
            <MessageCircle size={18} strokeWidth={2.25} />
          </span>
          <div className="min-w-0">
            <h3
              className="text-sm font-semibold leading-tight truncate"
              style={{ color: "var(--text-1)" }}
            >
              Send Payment Reminder
            </h3>
            <p
              className="text-[12px] leading-tight truncate"
              style={{ color: "var(--text-3)" }}
            >
              via WhatsApp · WAMe
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="flex items-center justify-center rounded-md transition-colors flex-shrink-0"
          style={{
            width: 30,
            height: 30,
            color: "var(--text-3)",
            background: "transparent",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = "var(--bg-hover)";
            e.currentTarget.style.color = "var(--text-1)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = "transparent";
            e.currentTarget.style.color = "var(--text-3)";
          }}
        >
          <X size={16} />
        </button>
      </div>

      {/* Body ------------------------------------------------ */}
      <div className="px-4 py-4 overflow-y-auto flex-1 min-h-0">
        {!sent ? (
          <>
            {/* Preview card mimicking WhatsApp */}
            <div
              className="rounded-lg p-3"
              style={{
                background: "#fff",
                border: `1px solid ${WA_GREEN}`,
              }}
            >
              <p
                className="text-[12px] mb-2 font-medium"
                style={{ color: WA_DARK_TEAL }}
              >
                {waPhone ? `To: ${prettyWaPhone(waPhone)}` : "WhatsApp will ask which contact to send to"}
              </p>

              <div className="flex justify-end">
                <div
                  className="max-w-[92%] rounded-lg px-3 py-2 relative"
                  style={{
                    background: WA_BUBBLE,
                    color: "#111b21",
                  }}
                >
                  <p
                    className="text-[12px] leading-relaxed whitespace-pre-line"
                    style={{
                      fontFamily:
                        "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
                    }}
                  >
                    {template.preview}
                  </p>
                  <p
                    className="text-[12px] mt-1 text-right"
                    style={{ color: "#667781" }}
                  >
                    {template.sentTime}
                  </p>
                </div>
              </div>
            </div>

            {/* Honest WAMe note — Riko opens WhatsApp, the owner sends. */}
            <p
              className="text-[12px] mt-2.5 leading-relaxed"
              style={{ color: "var(--text-4)" }}
            >
              Riko opens WhatsApp with this message ready — you review and hit
              Send. Nothing is sent automatically.
            </p>

          </>
        ) : (
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.25, ease: "easeOut" }}
            className="flex flex-col items-center justify-center py-6"
          >
            <motion.div
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{
                type: "spring",
                stiffness: 320,
                damping: 18,
                delay: 0.05,
              }}
              className="flex items-center justify-center rounded-full mb-3"
              style={{
                width: 56,
                height: 56,
                background: WA_GREEN,
                color: "#fff",
              }}
              aria-hidden
            >
              <Check size={30} strokeWidth={3} />
            </motion.div>
            <p
              className="text-sm font-semibold"
              style={{ color: "var(--text-1)" }}
            >
              Opened in WhatsApp
            </p>
            <p
              className="text-xs mt-0.5 text-center px-4"
              style={{ color: "var(--text-3)" }}
            >
              Review the message and hit Send in WhatsApp to deliver
            </p>
          </motion.div>
        )}
      </div>

      {/* Footer — pinned below the scrollable body so the primary action is
          always on-screen (was clipped under the bottom nav on Android). */}
      {!sent && (
        <div
          className="flex items-center justify-end gap-2 px-4 py-3 shrink-0"
          style={{ borderTop: "1px solid var(--border)" }}
        >
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-semibold px-3 py-2 rounded-md transition-colors"
            style={{ color: "var(--text-3)", background: "transparent" }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = "var(--bg-hover)";
              e.currentTarget.style.color = "var(--text-1)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "transparent";
              e.currentTarget.style.color = "var(--text-3)";
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSend}
            className="inline-flex items-center gap-1.5 text-xs font-semibold px-3.5 py-2 rounded-md transition-opacity"
            style={{ color: "#fff", background: WA_GREEN }}
            onMouseEnter={(e) => {
              e.currentTarget.style.opacity = "0.9";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.opacity = "1";
            }}
          >
            <Send size={13} strokeWidth={2.25} />
            Open in WhatsApp
          </button>
        </div>
      )}
    </motion.div>
  );
}

export function WhatsAppModal({
  open,
  onClose,
  partyName,
  amount,
  days,
  phone,
}: WhatsAppModalProps) {
  // Render into document.body (portal) so the overlay's z-index is compared at
  // the ROOT stacking context. Rendered inline, the modal lives inside the
  // screen's scrolling container, so its z-[60] is trapped below the root-level
  // fixed BottomNav (z-50) — which then paints over the modal's footer and hides
  // the Send button on Android. A portal lifts it above the nav.
  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-[60] flex items-center justify-center p-4"
          style={{
            background: "rgba(0,0,0,0.5)",
            backdropFilter: "blur(2px)",
            // Keep the pinned footer clear of the Android system gesture/nav bar.
            paddingBottom: "max(env(safe-area-inset-bottom), 16px)",
          }}
          onClick={onClose}
        >
          <ModalBody
            onClose={onClose}
            partyName={partyName}
            amount={amount}
            days={days}
            phone={phone}
          />
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
