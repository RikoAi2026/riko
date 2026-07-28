"use client";

/* ═══════════════════════════════════════════════════════════════
   ChallengeClaimModal — celebratory popup shown when the user has
   just completed one or more engagement challenges (bonus.eligible
   && !claimed) and can claim the reward. Forks the visual chrome of
   FollowUpModal / LiveAutoReminderModal so it feels like one product.

   Dumb component: receives the claimable bonuses + a claim callback;
   the CreditsScreen owns detection (session-dedup) and the claim call.
   ═══════════════════════════════════════════════════════════════ */

import { AnimatePresence, motion } from "framer-motion";
import { X, PartyPopper, Gift, Check } from "lucide-react";

export interface ClaimableBonus {
  actionKey: string;
  bonusId: string | null;
  name: string;
  description: string;
  creditsReward: number;
}

export interface ChallengeClaimModalProps {
  open: boolean;
  /** The challenge(s) just completed and ready to claim. */
  bonuses: ClaimableBonus[];
  /** True while the claim is in flight — disables the button. */
  claiming?: boolean;
  /** Claim every listed bonus, then close. */
  onClaimAll: () => void;
  onClose: () => void;
}

export function ChallengeClaimModal({
  open,
  bonuses,
  claiming = false,
  onClaimAll,
  onClose,
}: ChallengeClaimModalProps) {
  const total = bonuses.reduce((s, b) => s + b.creditsReward, 0);
  const multi = bonuses.length > 1;

  return (
    <AnimatePresence>
      {open && bonuses.length > 0 && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-[80]"
            style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(2px)" }}
            onClick={onClose}
          />

          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="fixed inset-0 z-[90] flex items-center justify-center p-4 pointer-events-none"
          >
            <div
              className="w-full max-w-md rounded-xl overflow-hidden pointer-events-auto flex flex-col"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border)",
                boxShadow: "0 24px 60px rgba(0,0,0,0.5)",
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Celebratory header band */}
              <div
                className="px-5 py-5 flex items-start justify-between gap-3 relative"
                style={{
                  background:
                    "linear-gradient(135deg, color-mix(in srgb, var(--green) 22%, transparent), color-mix(in srgb, var(--green) 6%, transparent))",
                  borderBottom: "1px solid var(--border)",
                }}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="flex items-center justify-center rounded-full flex-shrink-0"
                    style={{ width: 40, height: 40, background: "var(--green)" }}
                  >
                    <PartyPopper size={20} color="#fff" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-[15px] font-bold" style={{ color: "var(--text-1)" }}>
                      {multi ? `${bonuses.length} challenges complete!` : "Challenge complete!"}
                    </h3>
                    <p className="text-[12px] mt-0.5" style={{ color: "var(--text-3)" }}>
                      You&apos;ve earned{" "}
                      <span className="font-bold tabular-nums" style={{ color: "var(--green)" }}>
                        +{total} credits
                      </span>{" "}
                      — claim {multi ? "them" : "it"} now.
                    </p>
                  </div>
                </div>
                <button
                  onClick={onClose}
                  className="p-1.5 rounded-md cursor-pointer flex-shrink-0"
                  style={{ color: "var(--text-3)" }}
                  aria-label="Close"
                >
                  <X size={16} />
                </button>
              </div>

              {/* The completed challenge(s) */}
              <div className="px-5 py-4 flex flex-col gap-2">
                {bonuses.map((b) => (
                  <div
                    key={b.actionKey}
                    className="flex items-center gap-2.5 px-3 py-2.5 rounded-md"
                    style={{ background: "var(--bg-primary)", border: "1px solid var(--border)" }}
                  >
                    <div
                      className="flex items-center justify-center rounded-full flex-shrink-0"
                      style={{
                        width: 28,
                        height: 28,
                        background: "color-mix(in srgb, var(--green) 14%, transparent)",
                      }}
                    >
                      <Gift size={14} style={{ color: "var(--green)" }} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-[12px] font-semibold" style={{ color: "var(--text-1)" }}>
                        {b.name}
                      </p>
                      <p className="text-[12px]" style={{ color: "var(--text-4)" }}>
                        {b.description}
                      </p>
                    </div>
                    <span
                      className="text-[12px] font-bold tabular-nums flex-shrink-0"
                      style={{ color: "var(--green)" }}
                    >
                      +{b.creditsReward}
                    </span>
                  </div>
                ))}
              </div>

              {/* Footer */}
              <div
                className="px-5 py-3 flex items-center justify-end gap-2"
                style={{ borderTop: "1px solid var(--border)" }}
              >
                <button
                  onClick={onClose}
                  disabled={claiming}
                  className="text-[12px] font-semibold px-3 py-2 rounded-md cursor-pointer disabled:opacity-50"
                  style={{ background: "transparent", color: "var(--text-3)", border: "1px solid var(--border)" }}
                >
                  Maybe later
                </button>
                <button
                  onClick={onClaimAll}
                  disabled={claiming}
                  className="text-[12px] font-semibold px-4 py-2 rounded-md cursor-pointer flex items-center gap-1.5 disabled:opacity-60"
                  style={{ background: "var(--green)", color: "#fff" }}
                >
                  <Check size={13} />
                  {claiming ? "Claiming…" : `Claim +${total} credits`}
                </button>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
