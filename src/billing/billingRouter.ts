/* ═══════════════════════════════════════════════════════════════
   billing/billingRouter — the ONE entry point every payment button
   calls. It picks the provider from the runtime and delegates. No UI
   knows which provider ran; it only reads PaymentResult.status.

     IOS_APP  → Apple IAP (native StoreKit bridge)
     anything else → Razorpay (unchanged web behaviour)
   ═══════════════════════════════════════════════════════════════ */

import { detectPaymentRuntime } from "./platform";
import { appleIapProvider } from "./providers/appleIapProvider";
import { razorpayProvider } from "./providers/razorpayProvider";
import type { BillingProvider, PaymentInput, PaymentResult, PaymentRuntime } from "./types";

/** Resolve the provider for a runtime (default: detect the current one). */
export function providerForRuntime(runtime: PaymentRuntime = detectPaymentRuntime()): BillingProvider {
  return runtime === "IOS_APP" ? appleIapProvider : razorpayProvider;
}

/** Start a purchase. Routes to Apple IAP inside the iOS app, Razorpay
    everywhere else. Never throws for a normal user outcome. */
export async function startPayment(input: PaymentInput): Promise<PaymentResult> {
  return providerForRuntime().purchase(input);
}

/** Restore prior purchases — Apple only. On non-iOS-app runtimes there
    is nothing to restore (Razorpay has no client-side restore), so this
    reports a friendly failure the caller can ignore. */
export async function restorePurchases(userId: string): Promise<PaymentResult> {
  const provider = providerForRuntime();
  if (!provider.restore) {
    return { status: "failed", error: "Restore isn't available on this platform." };
  }
  return provider.restore(userId);
}
