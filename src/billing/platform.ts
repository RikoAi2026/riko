/* ═══════════════════════════════════════════════════════════════
   billing/platform — runtime detection.

   The rule (confirmed): detect iOS by user-agent, but only route to
   Apple IAP when the native StoreKit bridge is actually present. This
   is what separates the App Store app from iOS Safari — the bridge
   object only exists inside the WebView wrapper, so:
     • iOS app (bridge present) → IOS_APP  → Apple IAP
     • iOS Safari (no bridge)   → IOS_BROWSER → Razorpay
   All non-iOS runtimes always use Razorpay.
   ═══════════════════════════════════════════════════════════════ */

import type { PaymentRuntime } from "./types";

/** The JS handle the native iOS layer injects (WKScriptMessageHandler
    named "rikoBilling"). Present only inside the App Store app. */
export function hasIOSBridge(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as {
    webkit?: { messageHandlers?: { rikoBilling?: unknown } };
  };
  return Boolean(w.webkit?.messageHandlers?.rikoBilling);
}

/** Android native billing bridge (future — Play Billing). */
export function hasAndroidBridge(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean((window as unknown as { RikoAndroidBilling?: unknown }).RikoAndroidBilling);
}

function isIOSUA(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  // iPhone/iPod/iPad, plus iPadOS which reports as "MacIntel" with touch.
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && (navigator.maxTouchPoints ?? 0) > 1)
  );
}

export function detectPaymentRuntime(): PaymentRuntime {
  if (typeof window === "undefined" || typeof navigator === "undefined") return "UNKNOWN";

  if (isIOSUA()) return hasIOSBridge() ? "IOS_APP" : "IOS_BROWSER";

  if (/Android/.test(navigator.userAgent || "")) {
    return hasAndroidBridge() ? "ANDROID_APP" : "ANDROID_BROWSER";
  }

  return "WEB_BROWSER";
}

/** Convenience — true only inside the iOS App Store app (Apple IAP path). */
export function isIOSApp(): boolean {
  return detectPaymentRuntime() === "IOS_APP";
}
