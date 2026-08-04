"use client";

/* ═══════════════════════════════════════════════════════════════
   TrialEndedModal — a full-screen, blocking paywall that takes over
   the app the moment the trial lapses (get_subscription_status
   is_locked === true, or daysRemaining <= 0 for a trial account).

   The single CTA opens the SAME Razorpay Yearly checkout the Credits
   screen and the top trial banner use (startPayment "yearly"), so
   there is one payment path, one price (₹5,000 + 18% GST → ₹5,900).

   Dismissal: on dev the backend does NOT flip plan_type / clear
   is_locked after a pack payment, so we cannot rely on the server to
   hide this. We hide it as soon as the payment verifies (paidNow) AND
   whenever a local paid-plan override exists (hasLocalPaidPlan) so it
   stays gone across reloads. A muted "Sign out" keeps the user from
   being trapped if they can't pay right now.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Crown, Check, ArrowRight, Loader2 } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useCredits, useSubscriptionStatus, hasLocalPaidPlan } from "@/lib/credits";
import { startPayment } from "@/billing";

const toast = (message: string) =>
  window.dispatchEvent(new CustomEvent("riko:toast", { detail: { message } }));

const PERKS = ["900 credits upfront", "2 months free", "Priority support"];

export function TrialEndedModal() {
  const { user } = useAuth();
  const { status, loading } = useSubscriptionStatus(user?.id ?? null);
  const [paying, setPaying] = useState(false);
  // Set the instant a payment verifies — hides the paywall without waiting on
  // the (dev-stale) server status. Re-checked against the local override too.
  const [paidNow, setPaidNow] = useState(false);
  const [localPaid, setLocalPaid] = useState(false);
  // "Cancel" dismisses the paywall for this session (it re-appears on reload
  // while the trial is still lapsed).
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    setLocalPaid(hasLocalPaidPlan(user?.id ?? null));
  }, [user?.id, status]);

  // A locked account tried a gated action (chat, download, push-to-Tally …) —
  // blockIfLocked fires this instead of a toast, so re-surface the paywall even
  // if the user had Cancel-dismissed it.
  useEffect(() => {
    const reopen = () => setDismissed(false);
    window.addEventListener("riko:trial-locked", reopen);
    return () => window.removeEventListener("riko:trial-locked", reopen);
  }, []);

  // Only a TRIAL account that has actually lapsed. null status = "unknown"
  // (backend blip) → never lock anyone out on a fetch failure.
  const lapsed =
    !loading &&
    status?.planType === "trial" &&
    (status.isLocked === true || status.daysRemaining <= 0);
  const open = lapsed && !paidNow && !localPaid && !dismissed;

  // Heavy wallet hook (5 RPCs) — only activate it once the account is actually
  // lapsed, so an active/paid user never pays for a paywall they'll never see.
  // useCredits(null) no-ops; we just need credits.setPlan on the upgrade path.
  const credits = useCredits(lapsed ? user?.id ?? null : null);

  const upgrade = async () => {
    if (paying) return;
    if (!user?.id) {
      toast("Please sign in to upgrade.");
      return;
    }
    setPaying(true);
    try {
      const res = await startPayment({ planId: "yearly", userId: user.id, email: user.email });
      switch (res.status) {
        case "success":
          await credits.setPlan("yearly");
          setPaidNow(true);
          window.dispatchEvent(
            new CustomEvent("riko:payment-success", { detail: { message: "You're on Yearly now!" } }),
          );
          break;
        case "pending":
          toast("Payment pending — we'll unlock your account once it's confirmed.");
          break;
        case "cancelled":
          toast("Payment cancelled.");
          break;
        case "failed":
          toast(res.error);
          break;
      }
    } finally {
      setPaying(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.3 }}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 9990,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
            background: "rgba(6, 20, 12, 0.72)",
            backdropFilter: "blur(6px)",
            WebkitBackdropFilter: "blur(6px)",
          }}
        >
          <motion.div
            initial={{ scale: 0.9, opacity: 0, y: 16 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.95, opacity: 0, y: 10 }}
            transition={{ type: "spring", stiffness: 260, damping: 22 }}
            style={{
              position: "relative",
              width: "100%",
              maxWidth: 420,
              overflow: "hidden",
              borderRadius: 24,
              background: "var(--bg-surface)",
              border: "1px solid var(--border)",
              boxShadow: "0 30px 80px rgba(0,0,0,0.45)",
            }}
          >
            {/* Ambient gradient wash at the top */}
            <div
              style={{
                position: "absolute",
                inset: "0 0 auto 0",
                height: 160,
                background:
                  "radial-gradient(120% 100% at 50% 0%, color-mix(in srgb, var(--green) 22%, transparent) 0%, transparent 70%)",
                pointerEvents: "none",
              }}
            />

            <div style={{ position: "relative", padding: "30px 26px 26px", display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center" }}>
              {/* Crown badge with a pulsing glow */}
              <motion.div
                initial={{ scale: 0, rotate: -12 }}
                animate={{ scale: 1, rotate: 0 }}
                transition={{ type: "spring", stiffness: 300, damping: 16, delay: 0.1 }}
                style={{ position: "relative", marginBottom: 16 }}
              >
                <motion.span
                  aria-hidden
                  animate={{ opacity: [0.45, 0.9, 0.45], scale: [1, 1.18, 1] }}
                  transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
                  style={{
                    position: "absolute",
                    inset: -6,
                    borderRadius: "50%",
                    background: "color-mix(in srgb, var(--green) 40%, transparent)",
                    filter: "blur(10px)",
                  }}
                />
                <div
                  style={{
                    position: "relative",
                    width: 60,
                    height: 60,
                    borderRadius: "50%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    background: "color-mix(in srgb, var(--green) 14%, var(--bg-surface))",
                    border: "2px solid var(--green)",
                  }}
                >
                  <Crown size={28} style={{ color: "var(--green)" }} strokeWidth={2.2} />
                </div>
              </motion.div>

              <motion.h2
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.18 }}
                style={{ margin: 0, fontSize: 20, fontWeight: 800, color: "var(--text-1)", fontFamily: "'Space Grotesk', sans-serif" }}
              >
                Your free trial has ended
              </motion.h2>
              <motion.p
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.24 }}
                style={{ margin: "8px 0 0", fontSize: 13.5, lineHeight: 1.5, color: "var(--text-3)", maxWidth: 320 }}
              >
                Upgrade to Riko Yearly to unlock chat, payment reminders, downloads
                and push-to-Tally again.
              </motion.p>

              {/* Price */}
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.3 }}
                style={{ marginTop: 16 }}
              >
                <span style={{ fontSize: 24, fontWeight: 800, color: "var(--green)" }}>₹5,000</span>
                <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-4)" }}> + 18% GST / yr</span>
              </motion.div>

              {/* Perks */}
              <div style={{ marginTop: 16, width: "100%", display: "flex", flexDirection: "column", gap: 8 }}>
                {PERKS.map((perk, i) => (
                  <motion.div
                    key={perk}
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.36 + i * 0.08 }}
                    style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", borderRadius: 10, background: "var(--bg-primary)", border: "1px solid var(--border)" }}
                  >
                    <span style={{ display: "flex", flexShrink: 0, width: 18, height: 18, borderRadius: "50%", alignItems: "center", justifyContent: "center", background: "color-mix(in srgb, var(--green) 16%, transparent)" }}>
                      <Check size={11} style={{ color: "var(--green)" }} strokeWidth={3} />
                    </span>
                    <span style={{ fontSize: 13, color: "var(--text-2)", fontWeight: 500 }}>{perk}</span>
                  </motion.div>
                ))}
              </div>

              {/* Upgrade CTA — shine sweep + press feedback */}
              <motion.button
                onClick={upgrade}
                disabled={paying}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.6 }}
                whileHover={{ scale: paying ? 1 : 1.02 }}
                whileTap={{ scale: paying ? 1 : 0.98 }}
                style={{
                  position: "relative",
                  overflow: "hidden",
                  marginTop: 20,
                  width: "100%",
                  height: 46,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  borderRadius: 12,
                  border: "none",
                  cursor: paying ? "wait" : "pointer",
                  background: "var(--green)",
                  color: "#fff",
                  fontSize: 14.5,
                  fontWeight: 700,
                  boxShadow: "0 10px 26px color-mix(in srgb, var(--green) 40%, transparent)",
                }}
              >
                {/* moving shine */}
                {!paying && (
                  <motion.span
                    aria-hidden
                    initial={{ x: "-120%" }}
                    animate={{ x: "220%" }}
                    transition={{ duration: 1.8, repeat: Infinity, repeatDelay: 1.1, ease: "easeInOut" }}
                    style={{
                      position: "absolute",
                      top: 0,
                      bottom: 0,
                      width: "45%",
                      background: "linear-gradient(105deg, transparent, rgba(255,255,255,0.45), transparent)",
                      transform: "skewX(-18deg)",
                    }}
                  />
                )}
                {paying ? (
                  <>
                    <Loader2 size={17} className="animate-spin" /> Opening…
                  </>
                ) : (
                  <>
                    Upgrade now <ArrowRight size={17} />
                  </>
                )}
              </motion.button>

              <motion.button
                onClick={() => setDismissed(true)}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.75 }}
                style={{ marginTop: 12, background: "none", border: "none", cursor: "pointer", fontSize: 12, color: "var(--text-4)" }}
              >
                Cancel
              </motion.button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
