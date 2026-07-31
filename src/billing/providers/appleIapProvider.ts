/* ═══════════════════════════════════════════════════════════════
   billing/providers/appleIapProvider — Apple In-App Purchase, driven
   through the native StoreKit bridge (WebView-wrapper model).

   This module NEVER unlocks anything itself. It asks the native layer
   to run the StoreKit purchase; the native layer sends the signed
   transaction back, which this web module verifies with the backend proxy
   before resolving the billing flow.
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

    // Wait for the native StoreKit transaction to complete and return the signed JWS receipt
    const nativeRes = await pending;
    if (nativeRes.status === "success" && (nativeRes as any).signedTransactionJWS) {
      try {
        // Perform backend verification directly from the authenticated Web client
        const verifyRes = await fetch(verifyUrl(), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-riko-token": authToken,
          },
          body: JSON.stringify({
            userId: input.userId,
            orgId: input.orgId ?? null,
            signedTransactionJWS: (nativeRes as any).signedTransactionJWS,
            environment: "Sandbox", // TestFlight Sandbox matching
          }),
        });

        const verifyData = await verifyRes.json();
        if (verifyRes.ok && (verifyData.ok || verifyData.success)) {
          return {
            status: "success",
            creditsAdded: verifyData.creditsAdded || 100,
            newTotal: verifyData.newTotal || null,
            entitlement: verifyData.entitlement || { key: appleProductId, status: "active" },
          };
        } else {
          return {
            status: "failed",
            error: verifyData.error || verifyData.message || "Backend verification failed.",
          };
        }
      } catch (err) {
        return {
          status: "failed",
          error: "Could not connect to verification server.",
        };
      }
    }
    return nativeRes;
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
