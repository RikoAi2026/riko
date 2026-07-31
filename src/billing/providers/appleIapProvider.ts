/* ═══════════════════════════════════════════════════════════════
   billing/providers/appleIapProvider — Apple In-App Purchase, driven
   through the native StoreKit bridge (WebView-wrapper model).

   This module NEVER unlocks anything itself. It asks the native layer
   to run the StoreKit purchase; the native layer sends the signed
   transaction to the backend for verification and only then calls back
   with the result. See docs/IAP-BILLING-PLAN.md §6 for the message
   protocol.
   ═══════════════════════════════════════════════════════════════ */

import type { BillingProvider, PaymentInput, PaymentResult } from "../types";
import { ensureBridgeInstalled, newRequestId, registerPending } from "../bridge";
import { getAppleProductId } from "../productMap";
import { hasIOSBridge } from "../platform";
import { getValidIdToken } from "@/lib/auth-context";

function postToNative(message: Record<string, unknown>): boolean {
  if (typeof window === "undefined") return false;
  const handler = (
    window as unknown as {
      webkit?: { messageHandlers?: { rikoBilling?: { postMessage: (m: unknown) => void } } };
    }
  ).webkit?.messageHandlers?.rikoBilling;
  if (!handler) return false;
  handler.postMessage(message);
  return true;
}

/* The native layer verifies the signed transaction against the Riko
   backend THROUGH THIS WEB ORIGIN's proxy (same /api/riko path the web
   app itself uses), authenticated with the user's own Cognito token in
   x-riko-token. We hand both to native per request — Swift holds no
   credentials of its own. Without this, native has no way to tell the
   backend the purchase succeeded, so credits never update. */
function verifyUrl(): string {
  return `${window.location.origin}/api/riko/payments/apple/verify-transaction`;
}

export const appleIapProvider: BillingProvider = {
  async purchase(input: PaymentInput): Promise<PaymentResult> {
    if (!hasIOSBridge()) {
      return { status: "failed", error: "Apple purchases aren't available here." };
    }
    const appleProductId = getAppleProductId(input.planId, input.billingCycle);
    if (!appleProductId) {
      return { status: "failed", error: "This item isn't available on the App Store." };
    }
    if (!input.userId) {
      return { status: "failed", error: "Please sign in before purchasing." };
    }
    // Native never unlocks without a backend verify, and the verify needs
    // the user's token — refuse up-front rather than fail mid-StoreKit.
    const authToken = await getValidIdToken();
    if (!authToken) {
      return { status: "failed", error: "Please sign in again before purchasing." };
    }

    ensureBridgeInstalled();
    const requestId = newRequestId();
    const pending = registerPending(requestId);
    const sent = postToNative({
      type: "PURCHASE",
      requestId,
      appleProductId,
      appUserId: input.userId,
      orgId: input.orgId ?? null,
      authToken,
      verifyUrl: verifyUrl(),
    });
    if (!sent) return { status: "failed", error: "Apple purchases aren't available here." };
    return pending;
  },

  async restore(userId: string): Promise<PaymentResult> {
    if (!hasIOSBridge()) {
      return { status: "failed", error: "Restore isn't available here." };
    }
    const authToken = await getValidIdToken();
    if (!authToken) {
      return { status: "failed", error: "Please sign in again before restoring." };
    }
    ensureBridgeInstalled();
    const requestId = newRequestId();
    const pending = registerPending(requestId);
    const sent = postToNative({
      type: "RESTORE_PURCHASES",
      requestId,
      appUserId: userId,
      authToken,
      verifyUrl: verifyUrl(),
    });
    if (!sent) return { status: "failed", error: "Restore isn't available here." };
    return pending;
  },
};
