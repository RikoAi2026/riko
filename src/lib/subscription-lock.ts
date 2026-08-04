"use client";

/* ═══════════════════════════════════════════════════════════════
   subscription-lock — one place the whole app asks "is this account
   locked out?" (trial or paid subscription past its end date, i.e.
   get_subscription_status.is_locked === true).

   Kept as a tiny module-level store — NO React, no credits import — so
   plain lib functions (file downloads, push-to-tally, reminder sends)
   can gate themselves without being hooks. A single React syncer
   (setSubscriptionLocked, called from CompanySwitcher's effect) pushes
   the live status in; everything else just reads it.
   ═══════════════════════════════════════════════════════════════ */

let locked = false;

/** Message shown whenever a gated action is attempted while locked. */
export const LOCK_MESSAGE =
  "Your trial period has ended — please re-subscribe to resume the services.";

/** React syncs the live get_subscription_status.is_locked here. */
export function setSubscriptionLocked(v: boolean): void {
  locked = v;
}

export function isSubscriptionLocked(): boolean {
  return locked;
}

/** Gate a gated action: if the account is locked, surface the full-screen
 *  upgrade paywall (TrialEndedModal listens for `riko:trial-locked`) and return
 *  true (the caller should abort). Returns false when the account is active, so
 *  the caller proceeds normally. Replaces the old re-subscribe toast so there is
 *  ONE consistent lock surface — the pop-up, not a transient toast. */
export function blockIfLocked(): boolean {
  if (!locked) return false;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("riko:trial-locked"));
  }
  return true;
}
