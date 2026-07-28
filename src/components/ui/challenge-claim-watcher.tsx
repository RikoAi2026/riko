"use client";

/* ═══════════════════════════════════════════════════════════════
   ChallengeClaimWatcher — GLOBAL, app-wide. Pops the celebratory
   ChallengeClaimModal the instant a challenge completes, on ANY
   screen (not just Credits). Mounted once at the app root.

   How "the second you complete it" works:
   - trackEngagementAction() records progress then dispatches
     `riko:engagement-tracked`.
   - This watcher listens for that event and refresh()es its bonus
     state, so a newly-eligible (completed) + unclaimed bonus shows
     up immediately and the modal opens.

   claimPopup is DERIVED (no setState-in-effect): eligible && !claimed
   && not acknowledged this session. sessionStorage keeps a dismissed
   popup from re-firing until the next session; a newly-completed
   different challenge still pops.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { useCredits } from "@/lib/credits";
import { ChallengeClaimModal, type ClaimableBonus } from "./challenge-claim-modal";

const toast = (message: string) =>
  window.dispatchEvent(new CustomEvent("riko:toast", { detail: { message } }));

const ACK_KEY = "riko:challenge-claim-ack";

export function ChallengeClaimWatcher() {
  const { user } = useAuth();
  const { bonuses, refresh, claimBonus } = useCredits(user?.id ?? null);

  // Re-check the moment any engagement action is recorded (fires app-wide).
  useEffect(() => {
    const handler = () => void refresh();
    window.addEventListener("riko:engagement-tracked", handler);
    return () => window.removeEventListener("riko:engagement-tracked", handler);
  }, [refresh]);

  const [ackKeys, setAckKeys] = useState<Set<string>>(() => {
    try {
      return new Set<string>(JSON.parse(sessionStorage.getItem(ACK_KEY) ?? "[]"));
    } catch {
      return new Set<string>();
    }
  });
  const [claiming, setClaiming] = useState(false);

  const claimPopup: ClaimableBonus[] = bonuses
    .filter((b) => b.eligible && !b.claimed && !ackKeys.has(b.actionKey))
    .map((b) => ({
      actionKey: b.actionKey,
      bonusId: b.bonusId,
      name: b.name,
      description: b.description,
      creditsReward: b.creditsReward,
    }));

  const acknowledge = (keys: string[]) => {
    setAckKeys((prev) => {
      const next = new Set(prev);
      keys.forEach((k) => next.add(k));
      try {
        sessionStorage.setItem(ACK_KEY, JSON.stringify([...next]));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const claimAll = async () => {
    const keys = claimPopup.map((b) => b.actionKey);
    const total = claimPopup.reduce((s, b) => s + b.creditsReward, 0);
    setClaiming(true);
    try {
      for (const b of claimPopup) {
        await claimBonus(b.bonusId, b.actionKey, b.creditsReward);
      }
      toast(`Claimed +${total} credits.`);
      void refresh();
    } finally {
      setClaiming(false);
      acknowledge(keys);
    }
  };

  return (
    <ChallengeClaimModal
      open={claimPopup.length > 0}
      bonuses={claimPopup}
      claiming={claiming}
      onClaimAll={claimAll}
      onClose={() => acknowledge(claimPopup.map((b) => b.actionKey))}
    />
  );
}
